import { findTraits, Trait } from './held-values'
import type { IrExpression, IrPatch, IrStatement } from './ir'

/**
 * Expressions with fewer nodes stay where they are used, because keeping the value for the whole block can
 * cost more than computing it again.
 */
const minimumNodes = 6

/**
 * Moves what cannot change during a block from the `body` to the `blockBody`, because it only depends on params,
 * the tempo, constant tables, audio files and what is fixed. The results stay the same, bit for bit.
 */
export function moveToBlockBody(patch: IrPatch): IrPatch {
  const { tables } = patch
  const locals = [...patch.locals]
  const assignments = countAssignments(patch.body)
  /** Whether a local gets several values in a sample, so that it matters where it is read. */
  const isReassigned = (local: number) => assignments.get(local)! > 1
  const steadyLocals = findSteadyLocals(patch, isReassigned)
  const isSteady = (expression: IrExpression) => isSteadyWith(steadyLocals, tables, expression)

  /** Replaces the parts of an expression that are steady, and adds the statements that compute them to `target`. */
  const split = (expression: IrExpression, target: IrStatement[]): IrExpression => {
    if (!isSteady(expression)) return mapOperands(expression, (operand) => split(operand, target))
    // The body runs after all assignments in the block, so it needs a copy of what such a local was here.
    if (!readsLocal(expression, isReassigned) && countNodes(expression) < minimumNodes) return expression
    const local = locals.push(expression.type) - 1
    target.push({ kind: 'setLocal', local, value: expression })
    return { kind: 'local', type: expression.type, local }
  }

  /** Returns the statements that remain, and adds the others to `target`, in the same order. */
  const splitAll = (body: IrStatement[], target: IrStatement[]): IrStatement[] => body.flatMap((statement) => splitStatement(statement, target))

  const splitStatement = (statement: IrStatement, target: IrStatement[]): IrStatement[] => {
    switch (statement.kind) {
      case 'setLocal':
        if (!steadyLocals.has(statement.local)) return [{ ...statement, value: split(statement.value, target) }]
        target.push(statement)
        return []
      case 'if': {
        const condition = split(statement.condition, target)
        // If a signal decides, both sides are computed for the block, because either can run in it.
        const isSteadyBranch = isSteady(statement.condition)
        const [trueTarget, falseTarget]: [IrStatement[], IrStatement[]] = isSteadyBranch ? [[], []] : [target, target]
        const whenTrue = splitAll(statement.whenTrue, trueTarget)
        const whenFalse = splitAll(statement.whenFalse, falseTarget)
        if (isSteadyBranch && trueTarget.length + falseTarget.length > 0) target.push({ kind: 'if', condition, whenTrue: trueTarget, whenFalse: falseTarget })
        return whenTrue.length + whenFalse.length > 0 ? [{ kind: 'if', condition, whenTrue, whenFalse }] : []
      }
      case 'repeat':
        return [{ ...statement, body: splitAll(statement.body, target) }]
      case 'writeTable':
        return [{ ...statement, index: split(statement.index, target), value: split(statement.value, target) }]
      default:
        return [{ ...statement, value: split(statement.value, target) }]
    }
  }

  const blockBody = [...patch.blockBody]
  const body = splitAll(patch.body, blockBody)
  return { ...patch, locals, blockBody, body }
}

/** How many statements set each local. The index of a `repeat` counts as set several times. */
function countAssignments(body: IrStatement[], counts = new Map<number, number>()): Map<number, number> {
  const add = (local: number, count: number) => counts.set(local, (counts.get(local) ?? 0) + count)
  for (const statement of body) {
    if (statement.kind === 'setLocal') add(statement.local, 1)
    if (statement.kind === 'if') for (const side of [statement.whenTrue, statement.whenFalse]) countAssignments(side, counts)
    if (statement.kind === 'repeat') {
      add(statement.index, 2)
      countAssignments(statement.body, counts)
    }
  }
  return counts
}

/** The locals that get the same values in every sample of a block. Starts with all, and removes those that do not until none is left. */
function findSteadyLocals({ body, locals, tables }: IrPatch, isReassigned: (local: number) => boolean): ReadonlySet<number> {
  const steady = new Set(locals.keys())
  /** With `isAlways`, the statements run in every sample of the block, or in none. */
  const removeIn = (statements: IrStatement[], isAlways: boolean): void => {
    for (const statement of statements) {
      if (statement.kind === 'setLocal') {
        // One with a single value has it wherever it is read, so it does not matter in which samples it is set.
        if (!isSteadyWith(steady, tables, statement.value) || (isReassigned(statement.local) && !isAlways)) steady.delete(statement.local)
      } else if (statement.kind === 'if') {
        const isAlwaysInside = isAlways && isSteadyWith(steady, tables, statement.condition)
        removeIn(statement.whenTrue, isAlwaysInside)
        removeIn(statement.whenFalse, isAlwaysInside)
      } else if (statement.kind === 'repeat') {
        steady.delete(statement.index)
        removeIn(statement.body, false)
      }
    }
  }
  let size: number
  do {
    size = steady.size
    removeIn(body, true)
  } while (steady.size < size)
  return steady
}

function isSteadyWith(steadyLocals: ReadonlySet<number>, tables: IrPatch['tables'], expression: IrExpression): boolean {
  const findLocal = (local: number) => (steadyLocals.has(local) ? Trait.steady : Trait.none)
  const findItems = (table: number) => (tables[table]!.params || tables[table]!.isConstant || tables[table]!.file !== null ? Trait.steady : Trait.none)
  return (findTraits(expression, findLocal, findItems) & Trait.steady) !== 0
}

function getOperands(expression: IrExpression): IrExpression[] {
  if ('operand' in expression) return [expression.operand]
  if ('left' in expression) return [expression.left, expression.right]
  if ('condition' in expression) return [expression.condition, expression.whenTrue, expression.whenFalse]
  if ('time' in expression) return [expression.time]
  return 'index' in expression ? [expression.index] : []
}

function mapOperands(expression: IrExpression, map: (operand: IrExpression) => IrExpression): IrExpression {
  if ('operand' in expression) return { ...expression, operand: map(expression.operand) }
  if ('left' in expression) return { ...expression, left: map(expression.left), right: map(expression.right) }
  if ('condition' in expression) return { ...expression, condition: map(expression.condition), whenTrue: map(expression.whenTrue), whenFalse: map(expression.whenFalse) }
  if ('time' in expression) return { ...expression, time: map(expression.time) }
  return 'index' in expression ? { ...expression, index: map(expression.index) } : expression
}

function countNodes(expression: IrExpression): number {
  return getOperands(expression).reduce((count, operand) => count + countNodes(operand), 1)
}

function readsLocal(expression: IrExpression, isMatch: (local: number) => boolean): boolean {
  return expression.kind === 'local' ? isMatch(expression.local) : getOperands(expression).some((operand) => readsLocal(operand, isMatch))
}
