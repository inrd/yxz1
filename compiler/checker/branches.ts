import { evaluateConstant } from '../constants'
import { combine, createConstant, type IrExpression, type IrStatement } from '../ir'
import { PatchBuilder, type Block } from '../patch-builder'
import type { Branch as BranchNode, IfStatement, Statement } from '../syntax'
import type { Branch, CodeChecker, Place } from './context'
import { findDeclaredNames } from './declarations'
import type { Reporter } from './reporter'
import { alwaysReturns, type ReturnChecker, type Returns } from './returns'
import type { SeedTracker } from './seeds'
import type { ValueTracker } from './value-tracker'
import type { Scope } from './values'

export type BranchChecker = ReturnType<typeof createBranchChecker>

/**
 * Creates what checks `if` and `else`, and the statements in them. Each branch has variables, zbufs, delays, timers and tables of its own.
 * If the condition is known while compiling, only one side gets into the patch, as if it stood there
 * without the `if`.
 */
export function createBranchChecker(
  current: Place,
  { report }: Reporter,
  { isUndecided }: ValueTracker,
  { nameStatement }: SeedTracker,
  { createReturns, checkReturn }: ReturnChecker,
  { checkExpression, checkStatement }: CodeChecker,
) {
  /** The scopes of each branch outside of calls, one for every time that it was checked, to find what is never used. */
  const checkedBranches = new Map<BranchNode, Scope[]>()

  /** Whether the function that it is in always ends with it. */
  function checkIf({ condition, whenTrue, whenFalse }: IfStatement): boolean {
    const checkedCondition = checkExpression(condition)
    const known = checkedCondition && evaluateConstant(checkedCondition)
    let isLast: boolean
    // Nests in the stack as an expression does.
    current.depth++
    if (current.depth > current.deepest) current.deepest = current.depth
    if (known === null) {
      const choice = Symbol()
      const isOpen = !checkedCondition || isUndecided(checkedCondition)
      const first = translateBranch(whenTrue, checkedCondition, choice, isOpen)
      const second = whenFalse ? translateBranch(whenFalse, checkedCondition, choice, isOpen) : { statements: [], isLast: false }
      if (checkedCondition && first.statements.length + second.statements.length > 0) {
        current.builder.block.body.push({ kind: 'if', condition: checkedCondition, whenTrue: first.statements, whenFalse: second.statements })
      }
      isLast = first.isLast && second.isLast
    } else {
      const isTrue = known !== 0
      isLast = checkKnownBranch(whenTrue, isTrue)
      if (whenFalse && checkKnownBranch(whenFalse, !isTrue)) isLast = true
    }
    current.depth--
    return isLast
  }

  /** The statements for a branch that runs in some samples only. The condition is null if it has an error. */
  function translateBranch(branch: BranchNode, condition: IrExpression | null, choice: symbol, isUndecided: boolean): { statements: IrStatement[]; isLast: boolean } {
    const { builder, branch: parent } = current
    const outerBlock = builder.openBlock(condition ?? createConstant(0))
    const own: Branch = { parent, choice, isUndecided, returned: null }
    current.branch = own
    const isLast = checkBranch(branch)
    if (isLast) current.returns?.returned.add(own)
    current.branch = parent
    return { statements: builder.closeBlock(outerBlock), isLast }
  }

  function checkKnownBranch(branch: BranchNode, isChosen: boolean): boolean {
    if (isChosen) return checkBranch(branch)
    // Once is enough, and a body that is inserted has been checked before.
    if (!current.callSpan && !checkedBranches.has(branch)) checkLeftOut(() => checkBranch(branch))
    return false
  }

  /** Like `checkStatements`, with names of its own. Also for an `oversample`. */
  function checkBranch(branch: BranchNode, block: 'branch' | 'oversample' = 'branch'): boolean {
    const { scope } = current
    const { declaration, name } = scope
    current.scope = { parent: scope, block, declaration, name, variables: new Map(), declaredNames: findDeclaredNames(branch.statements) }
    if (!current.callSpan) addScope(branch, current.scope)
    const isLast = checkStatements(branch.statements)
    current.scope = scope
    return isLast
  }

  /**
   * Checks the statements of a function or a branch. Once a `return` may have been reached, the rest
   * only runs if it was not. Returns whether the function always ends with them.
   */
  function checkStatements(statements: Statement[]): boolean {
    const { builder, branch, depth, returns } = current
    /** The blocks around each of those that only run without a `return` before. */
    const outerBlocks: Block[] = []
    let isLast = false
    for (const [i, statement] of statements.entries()) {
      const count = returns?.branchValues.length
      isLast = checkAny(statement)
      const next = statements[i + 1]
      if (!next) break
      if (!current.callSpan && alwaysReturns(statement)) reportUnreachable(statement, next)
      if (isLast) {
        if (!current.callSpan) checkLeftOut(() => statements.slice(i + 1).forEach(checkAny))
        break
      }
      if (!returns || returns.branchValues.length === count) continue
      outerBlocks.push(builder.openBlock(createReturnCondition(returns)))
      const isOpen = returns.branchValues.every(({ isUndecided }) => isUndecided)
      current.branch = { parent: current.branch, choice: Symbol(), isUndecided: isOpen, returned: returns.returned }
      current.depth++
      if (current.depth > current.deepest) current.deepest = current.depth
    }
    for (const outer of outerBlocks.reverse()) {
      const whenTrue = builder.closeBlock(outer)
      if (whenTrue.length > 0) builder.block.body.push({ kind: 'if', condition: createReturnCondition(returns!), whenTrue, whenFalse: [] })
    }
    Object.assign(current, { branch, depth })
    return isLast
  }

  function checkAny(statement: Statement): boolean {
    nameStatement(statement)
    if (statement.kind === 'if') return checkIf(statement)
    if (statement.kind === 'return') return checkReturn(statement)
    checkStatement(statement)
    return false
  }

  function reportUnreachable(statement: Statement, next: Statement): void {
    // Anywhere else, it is an error already.
    if (!current.returns) return
    if (statement.kind === 'return') report('Nothing can follow "return", because the function ends there', next.span)
    else report('Nothing can follow this "if", because the function ends in each of its branches', next.span)
  }

  function addScope(branch: BranchNode, scope: Scope): void {
    const scopes = checkedBranches.get(branch)
    if (scopes) scopes.push(scope)
    else checkedBranches.set(branch, [scope])
  }

  /** Finds the errors in code that never runs, apart from those that only its values cause. Nothing of it gets into the patch. */
  function checkLeftOut(check: () => void): void {
    const { builder, isLeftOut, returns } = current
    current.builder = new PatchBuilder()
    current.isLeftOut = true
    current.returns = returns && createReturns()
    check()
    Object.assign(current, { builder, isLeftOut, returns })
  }

  return { checkedBranches, checkIf, checkBranch, checkStatements }
}

/** Holds as long as no `return` in a branch was reached. There is at least one. */
function createReturnCondition({ locals }: Returns): IrExpression {
  return combine('equal', { kind: 'local', type: 'sample', local: locals!.isDone }, createConstant(0))
}

/**
 * Whether code in `next` can run in the same sample as code before it in `previous`. Not on different
 * sides of the same `if`, and not if the function has returned in between.
 */
export function canFollow(previous: Branch | null, next: Branch | null): boolean {
  for (let first = previous; first; first = first.parent) {
    for (let second = next; second; second = second.parent) {
      if ((first !== second && first.choice === second.choice) || second.returned?.has(first)) return false
    }
  }
  return true
}
