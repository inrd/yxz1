import { createWarning, type Diagnostic } from '../diagnostics'
import type { Branch, DeclaredName, FunctionNode, Loop, Program } from '../syntax'
import { findArgumentNames, getDeclarations } from './declarations'
import { isExported } from './libs'
import { getInitialValue, getInitialValues, writers } from './messages'
import { isFileList, isFromFile, isFunction, isStore, isStoreList, type CheckedFunction, type Scope, type StoreList, type Variable } from './values'

/**
 * A warning for each name that is never used, in the order of the source. Only for a patch or a lib without errors.
 * `rootScope` is that of its own statements. What was checked in others, such as the libs of a patch, is left out.
 */
export function findUnusedNames(
  program: Program,
  rootScope: Scope,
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
  const isInside = ([scope]: Scope[]) => findRoot(scope!) === rootScope
  // What a lib exports is there for others.
  warnAbout(program.statements.filter((statement) => !isExported(statement)).flatMap(getDeclarations), [rootScope])
  // Those of a call are not looked at, so that each warning comes once.
  for (const [declaration, { scope, isPassed }] of checkedFunctions) {
    if (!isInside([scope])) continue
    // What is passed around has to take what it is called with, whether it needs that or not.
    if (!isPassed) warnAbout(findArgumentNames(declaration), [scope])
    warnAbout(declaration.body.statements.flatMap(getDeclarations), [scope])
  }
  for (const [{ header, body }, scopes] of checkedLoops) {
    if (!isInside(scopes)) continue
    // What is done with the items of a list of stores is up to the list.
    warnAbout([header], scopes, ({ content, isUsed }) => (isUsed ? null : isStore(content) ? 'never used' : 'never read'))
    warnAbout(body.flatMap(getDeclarations), scopes)
  }
  for (const [{ statements }, scopes] of checkedBranches) if (isInside(scopes)) warnAbout(statements.flatMap(getDeclarations), scopes)
  return warnings.sort((a, b) => a.span.start - b.span.start)
}

/** The scope of the patch or the lib that another one belongs to. */
function findRoot(scope: Scope): Scope {
  while (scope.parent) scope = scope.parent
  return scope
}

function findMissingUse({ content, isUsed }: Variable): string | null {
  if (isStoreList(content)) return findMissingUseOfList(content)
  if (isFileList(content)) return content.isPassedOn || content.picked.some((sides) => findMissingUseOfList(sides) === null) ? null : 'never read'
  // All variables with an instance share its call.
  if (content?.kind === 'machine') return content.isCalled ? null : 'never called'
  if (!isStore(content)) return isUsed ? null : isFunction(content) ? 'never called' : 'never read'
  if (content.isPassedOn) return null
  // Only the page writes it.
  if (content.kind === 'matrix') return content.isRead ? null : 'never used'
  if (content.kind === 'scope') return content.writes.length > 0 ? null : 'never written, so it shows nothing'
  if (content.kind === 'curve') return content.isRead ? null : 'never read'
  const { done } = writers[content.kind]
  const isWritten = content.writes.length > 0
  // Only the page writes it.
  if (content.kind === 'table' && content.setBy !== 'patch') return content.isRead ? null : 'never read'
  if (!content.isRead) return isWritten ? 'never read' : `never read or ${done}`
  // One that already starts with its values can be there only to be read.
  if (content.kind === 'table' && content.hasContent) return null
  return isWritten ? null : `never ${done}, so reading it always gives ${getInitialValue(content)}`
}

/** It is enough if one of the items is used. Which of them should be is not clear, so there is no warning about single ones. */
function findMissingUseOfList(list: StoreList): string | null {
  const { itemKind, items, standIns, isPassedOn } = list
  const used = [...(items ?? []), ...standIns]
  if (isPassedOn || used.some((item) => item.isPassedOn)) return null
  const isRead = used.some((item) => item.isRead)
  const isWritten = used.some(({ writes }) => writes.length > 0)
  const { done } = writers[itemKind]
  if (!isRead) return isWritten || isFromFile(list) ? 'never read' : `never read or ${done}`
  if (used.some((item) => item.kind === 'table' && item.hasContent)) return null
  return isWritten ? null : `never ${done}, so reading its items always gives ${getInitialValues(items ?? standIns)}`
}
