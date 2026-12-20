import { evaluateConstant } from '../constants'
import type { IrStatement } from '../ir'
import { PatchBuilder } from '../patch-builder'
import type { Branch as BranchNode, IfStatement } from '../syntax'
import type { Branch, CodeChecker, Place } from './context'
import { findDeclaredNames } from './declarations'
import type { Scope } from './values'

/**
 * Creates what checks `if` and `else`. Each branch has variables, zbufs, delays and timers of its own.
 * If the condition is known while compiling, only one side gets into the patch, as if it stood there
 * without the `if`.
 */
export function createBranchChecker(current: Place, { checkExpression, checkStatement }: CodeChecker) {
  /** The scopes of each branch outside of calls, one for every time that it was checked, to find what is never used. */
  const checkedBranches = new Map<BranchNode, Scope[]>()

  function checkIf({ condition, whenTrue, whenFalse }: IfStatement): void {
    const checkedCondition = checkExpression(condition)
    const known = checkedCondition && evaluateConstant(checkedCondition)
    // Nests in the stack as an expression does.
    current.depth++
    if (current.depth > current.deepest) current.deepest = current.depth
    if (known === null) {
      const choice = Symbol()
      const first = translateBranch(whenTrue, choice)
      const second = whenFalse ? translateBranch(whenFalse, choice) : []
      if (checkedCondition && first.length + second.length > 0) {
        current.builder.block.body.push({ kind: 'if', condition: checkedCondition, whenTrue: first, whenFalse: second })
      }
    } else {
      if (known !== 0) checkBranch(whenTrue)
      else checkLeftOut(whenTrue)
      if (whenFalse && known === 0) checkBranch(whenFalse)
      else if (whenFalse) checkLeftOut(whenFalse)
    }
    current.depth--
  }

  /** The statements for a branch that runs in some samples only. */
  function translateBranch(branch: BranchNode, choice: symbol): IrStatement[] {
    const { branch: parent } = current
    current.branch = { parent, choice }
    const statements = current.builder.collect(() => checkBranch(branch))
    current.branch = parent
    return statements
  }

  function checkBranch(branch: BranchNode): void {
    const { scope } = current
    const { declaration, name } = scope
    current.scope = { parent: scope, block: 'branch', declaration, name, variables: new Map(), declaredNames: findDeclaredNames(branch.statements) }
    if (!current.callSpan) addScope(branch, current.scope)
    for (const statement of branch.statements) checkStatement(statement)
    current.scope = scope
  }

  function addScope(branch: BranchNode, scope: Scope): void {
    const scopes = checkedBranches.get(branch)
    if (scopes) scopes.push(scope)
    else checkedBranches.set(branch, [scope])
  }

  /** Finds the errors in a branch that never runs, apart from those that only its values cause. Nothing of it gets into the patch. */
  function checkLeftOut(branch: BranchNode): void {
    // Once is enough, and a body that is inserted has been checked before.
    if (current.callSpan || checkedBranches.has(branch)) return
    const { builder, isLeftOut } = current
    current.builder = new PatchBuilder()
    current.isLeftOut = true
    checkBranch(branch)
    Object.assign(current, { builder, isLeftOut })
  }

  return { checkedBranches, checkIf }
}

/** Whether two places are on different sides of the same `if`, so that only one of them can run in a sample. */
export function excludeEachOther(a: Branch | null, b: Branch | null): boolean {
  for (let first = a; first; first = first.parent) {
    for (let second = b; second; second = second.parent) if (first !== second && first.choice === second.choice) return true
  }
  return false
}
