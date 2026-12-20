import { createWarning, type Diagnostic } from '../diagnostics'
import type { Branch, DeclaredName, FunctionNode, Loop, Program } from '../syntax'
import { findArgumentNames, getDeclarations } from './declarations'
import { getInitialValue, writers } from './messages'
import { isFunction, isStore, type CheckedFunction, type Scope, type Variable } from './values'

/** A warning for each name that is never used, in the order of the source. Only for a patch without errors. */
export function findUnusedNames(
  program: Program,
  patchScope: Scope,
  checkedFunctions: ReadonlyMap<FunctionNode, CheckedFunction>,
  checkedLoops: ReadonlyMap<Loop, Scope[]>,
  checkedBranches: ReadonlyMap<Branch, Scope[]>,
): Diagnostic[] {
  const warnings: Diagnostic[] = []
  const warnAbout = (names: DeclaredName[], scopes: Scope[]) => {
    for (const { name, nameSpan } of names) {
      const problems = scopes.map(({ variables }) => findMissingUse(variables.get(name)!))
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
  for (const [{ header, body }, scopes] of checkedLoops) warnAbout([header, ...body.flatMap(getDeclarations)], scopes)
  for (const [{ statements }, scopes] of checkedBranches) warnAbout(statements.flatMap(getDeclarations), scopes)
  return warnings.sort((a, b) => a.span.start - b.span.start)
}

function findMissingUse({ content, isUsed }: Variable): string | null {
  if (!isStore(content)) return isUsed ? null : isFunction(content) ? 'never called' : 'never read'
  const { done } = writers[content.kind]
  const isWritten = content.writes.length > 0
  if (!content.isRead) return isWritten ? 'never read' : `never read or ${done}`
  return isWritten ? null : `never ${done}, so reading it always gives ${getInitialValue(content)}`
}
