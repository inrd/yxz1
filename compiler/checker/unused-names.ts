import { createWarning, type Diagnostic } from '../diagnostics'
import type { DeclaredName, FunctionNode, Program } from '../syntax'
import { findArgumentNames, getDeclarations } from './declarations'
import { getInitialValue, writers } from './messages'
import { isFunction, isStore, type CheckedFunction, type Scope, type Variable } from './values'

/** A warning for each name that is never used, in the order of the source. Only for a patch without errors. */
export function findUnusedNames(
  program: Program,
  patchScope: Scope,
  checkedFunctions: ReadonlyMap<FunctionNode, CheckedFunction>,
): Diagnostic[] {
  const warnings: Diagnostic[] = []
  const warnAbout = (names: DeclaredName[], { variables }: Scope) => {
    for (const { name, nameSpan } of names) {
      const problem = findMissingUse(variables.get(name)!)
      if (problem) warnings.push(createWarning(`"${name}" is ${problem}`, nameSpan))
    }
  }
  warnAbout(program.statements.flatMap(getDeclarations), patchScope)
  // Those of a call are not looked at, so that each warning comes once.
  for (const [declaration, { scope, isPassed }] of checkedFunctions) {
    // What is passed around has to take what it is called with, whether it needs that or not.
    if (!isPassed) warnAbout(findArgumentNames(declaration), scope)
    warnAbout(declaration.body.statements.flatMap(getDeclarations), scope)
  }
  return warnings.sort((a, b) => a.span.start - b.span.start)
}

function findMissingUse({ content, isUsed }: Variable): string | null {
  if (!isStore(content)) return isUsed ? null : isFunction(content) ? 'never called' : 'never read'
  const { done } = writers[content.kind]
  if (!content.isRead) return content.isWritten ? 'never read' : `never read or ${done}`
  return content.isWritten ? null : `never ${done}, so reading it always gives ${getInitialValue(content)}`
}
