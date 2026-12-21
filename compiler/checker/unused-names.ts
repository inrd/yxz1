import { createWarning, type Diagnostic } from '../diagnostics'
import type { Branch, DeclaredName, FunctionNode, Loop, Program } from '../syntax'
import { findArgumentNames, getDeclarations } from './declarations'
import { getInitialValue, getInitialValues, writers } from './messages'
import { isFunction, isStore, isStoreList, type CheckedFunction, type Scope, type StoreList, type Variable } from './values'

/** A warning for each name that is never used, in the order of the source. Only for a patch without errors. */
export function findUnusedNames(
  program: Program,
  patchScope: Scope,
  checkedFunctions: ReadonlyMap<FunctionNode, CheckedFunction>,
  checkedLoops: ReadonlyMap<Loop, Scope[]>,
  checkedBranches: ReadonlyMap<Branch, Scope[]>,
): Diagnostic[] {
  const warnings: Diagnostic[] = []
  const warnAbout = (names: DeclaredName[], scopes: Scope[], findProblem = findMissingUse) => {
    for (const { name, nameSpan } of names) {
      const problems = scopes.map(({ variables }) => findProblem(variables.get(name)!))
      const [problem] = problems
      // It is enough if one pass of a loop uses it.
      if (problem && !problems.includes(null)) warnings.push(createWarning(`"${name}" is ${problem}`, nameSpan))
    }
  }
  warnAbout(program.statements.flatMap(getDeclarations), [patchScope])
  // Those of a call are not looked at, so that each warning comes once.
  for (const [declaration, { scope, isPassed }] of checkedFunctions) {
    // What is passed around has to take what it is called with, whether it needs that or not.
    if (!isPassed) warnAbout(findArgumentNames(declaration), [scope])
    warnAbout(declaration.body.statements.flatMap(getDeclarations), [scope])
  }
  for (const [{ header, body }, scopes] of checkedLoops) {
    // What is done with the items of a list of stores is up to the list.
    warnAbout([header], scopes, ({ content, isUsed }) => (isUsed ? null : isStore(content) ? 'never used' : 'never read'))
    warnAbout(body.flatMap(getDeclarations), scopes)
  }
  for (const [{ statements }, scopes] of checkedBranches) warnAbout(statements.flatMap(getDeclarations), scopes)
  return warnings.sort((a, b) => a.span.start - b.span.start)
}

function findMissingUse({ content, isUsed }: Variable): string | null {
  if (isStoreList(content)) return findMissingUseOfList(content)
  if (!isStore(content)) return isUsed ? null : isFunction(content) ? 'never called' : 'never read'
  if (content.isPassedOn) return null
  const { done } = writers[content.kind]
  const isWritten = content.writes.length > 0
  // Only its sliders write it.
  if (content.kind === 'table' && content.isParam) return content.isRead ? null : 'never read'
  if (!content.isRead) return isWritten ? 'never read' : `never read or ${done}`
  // One that already starts with its values can be there only to be read.
  if (content.kind === 'table' && content.hasContent) return null
  return isWritten ? null : `never ${done}, so reading it always gives ${getInitialValue(content)}`
}

/** It is enough if one of the items is used. Which of them should be is not clear, so there is no warning about single ones. */
function findMissingUseOfList({ itemKind, items, standIns, isPassedOn }: StoreList): string | null {
  const used = [...(items ?? []), ...standIns]
  if (isPassedOn || used.some((item) => item.isPassedOn)) return null
  const isRead = used.some((item) => item.isRead)
  const isWritten = used.some(({ writes }) => writes.length > 0)
  const { done } = writers[itemKind]
  if (!isRead) return isWritten ? 'never read' : `never read or ${done}`
  return isWritten ? null : `never ${done}, so reading its items always gives ${getInitialValues(items ?? standIns)}`
}
