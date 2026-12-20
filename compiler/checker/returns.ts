import { isFixed } from '../constants'
import { createConstant, type IrExpression } from '../ir'
import type { Block } from '../patch-builder'
import type { Expression, FunctionNode, ReturnStatement, Statement } from '../syntax'
import type { Branch, CodeChecker, Place } from './context'
import type { Reporter } from './reporter'
import type { ValueTracker } from './value-tracker'
import { isNumber, valueNames, type Value } from './values'

/** What the `return` statements of a function give, while its body is checked. */
export interface Returns {
  /** Where the body is. A `return` in the same branch always runs, unless another one came before it. */
  branch: Branch | null
  block: Block
  /** What such a `return` gives. Null if there is none, or if it has an error. */
  value: Value | null
  /** What those in branches of the body give. */
  branchValues: BranchValue[]
  /** The branches that always end the function. */
  returned: Set<Branch>
  /** The locals for the number that one of them gives, and for whether one was reached. Null as long as there is none. */
  locals: { result: number; isDone: number } | null
}

interface BranchValue {
  value: Value | null
  /** Whether it is known in each call if the `return` is reached, although it is not while the function is checked by itself. */
  isUndecided: boolean
}

export type ReturnChecker = ReturnType<typeof createReturnChecker>

/**
 * Creates what checks `return`. One in a branch sets a local, and what comes after the `if` only runs
 * if none was reached, see `checkStatements`.
 */
export function createReturnChecker(
  current: Place,
  { report, reportMismatch }: Reporter,
  { createUnknown, findUnknown, findKind, requireNumber, isUndecided }: ValueTracker,
  { checkValue }: CodeChecker,
) {
  /** Starts with the body of another function, or with code of it that never runs. */
  function createReturns(): Returns {
    return { branch: current.branch, block: current.builder.block, value: null, branchValues: [], returned: new Set(), locals: null }
  }

  /** Whether the function ends there. Not in a wrong place, which is reported. */
  function checkReturn({ value, span }: ReturnStatement): boolean {
    const { returns } = current
    const problem = findMisplacement()
    if (problem) report(problem, span)
    const checkedValue = checkValue(value)
    if (problem || !returns) return false
    if (current.branch === returns.branch) returns.value = checkedValue
    else addBranchValue(returns, checkedValue, value)
    return true
  }

  function findMisplacement(): string | null {
    for (let { scope } = current; scope.block; scope = scope.parent!) {
      if (scope.block === 'loop') return 'A loop cannot contain "return". Keep the value in a variable, and return that after the loop'
    }
    return current.returns ? null : '"return" can only stand in a function'
  }

  function addBranchValue(returns: Returns, value: Value | null, expression: Expression): void {
    const { builder } = current
    if (!returns.locals) {
      returns.locals = { result: builder.addLocal(), isDone: builder.addLocal() }
      // In front of the outermost `if` of the function.
      returns.block.body.push({ kind: 'setLocal', local: returns.locals.isDone, value: createConstant(0) })
    }
    let isDecided = false
    for (let branch = current.branch; branch !== returns.branch; branch = branch!.parent) isDecided ||= !branch!.isUndecided
    const number = value && (isDecided ? requireReturnedNumber(value, expression) : isNumber(value) ? value : null)
    returns.branchValues.push({ value: isDecided ? number : value, isUndecided: !isDecided })
    const { result, isDone } = returns.locals
    if (number) builder.block.body.push({ kind: 'setLocal', local: result, value: number })
    builder.block.body.push({ kind: 'setLocal', local: isDone, value: createConstant(1) })
  }

  /** Null if there was an error. */
  function requireReturnedNumber(value: Value, expression: Expression): IrExpression | null {
    const kind = findKind(value)
    if (kind === null || kind === 'number') return requireNumber(value, expression)
    const hint = kind === 'object' || kind === 'list' ? '. Choose its values before, in variables declared with "let", and return it at the end' : ''
    reportMismatch(
      `Which "return" is reached can change while the patch plays, so it can only give a number, not ${valueNames[kind]}${hint}`,
      expression.span,
    )
    return null
  }

  /** What the function gives. Null if there was an error. */
  function getResult({ value, branchValues, locals }: Returns): Value | null {
    if (!locals) return value
    const values = branchValues.flatMap(({ value }) => value ?? [])
    if (values.length < branchValues.length) return null
    const areNumbers = values.every((value) => findKind(value) === 'number')
    const canBeFixed = values.every((value) => isNumber(value) && (isFixed(value) || isUndecided(value)))
    const isEachUndecided = branchValues.every(({ isUndecided }) => isUndecided)
    if (areNumbers && !(isEachUndecided && canBeFixed)) return { kind: 'local', type: 'sample', local: locals.result }
    // Only while the function is checked by itself, or one that calls it.
    const unknown = createUnknown()
    if (areNumbers) findUnknown(unknown)!.use = 'number'
    return unknown
  }

  /** Reports a function that can get to its end without a `return`. */
  function checkEnd({ name, body }: FunctionNode): void {
    if (current.callSpan || body.statements.some(alwaysReturns)) return
    const subject = name === null ? 'the function' : `"${name}"`
    const problem = body.statements.some(containsReturn)
      ? `Not every way through ${subject} ends with "return". Add one for the rest at the end`
      : `${name === null ? 'A function' : subject} has to end with the value that it returns`
    report(`${problem}, as in "return 1;"`, body.endSpan)
  }

  return { createReturns, checkReturn, getResult, checkEnd }
}

/** Whether a statement contains a `return` of the function that it is in. Those in loops are errors anyway. */
export function containsReturn(statement: Statement): boolean {
  if (statement.kind !== 'if') return statement.kind === 'return'
  return statement.whenTrue.statements.some(containsReturn) || !!statement.whenFalse?.statements.some(containsReturn)
}

/** Whether a function cannot go on after a statement, whatever the conditions in it are. */
export function alwaysReturns(statement: Statement): boolean {
  if (statement.kind !== 'if') return statement.kind === 'return'
  return statement.whenTrue.statements.some(alwaysReturns) && !!statement.whenFalse?.statements.some(alwaysReturns)
}
