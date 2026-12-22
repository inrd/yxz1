import type { Libs } from '../compiler/compile'
import type { Span } from '../compiler/diagnostics'
import { tokenize } from '../compiler/lexer'
import { findPlace } from './cursor-place'
import { findDeclarableMembers, findPath, findScopeAt } from './cursor-scope'
import type { DocName } from './doc-index'
import { findDocumentedName } from './doc-lookup'
import { findExportEntry, listValidEntries } from './lib-exports'
import { isMemberName } from './member-names'
import { listMembers, listVisibleNames, type VisibleName } from './visible-names'

export interface FoundName {
  entry: DocName
  span: Span
}

/**
 * Finds what describes the name at an offset of the code of a patch: a name of the language, or what
 * a standard lib exports. The entries are all names in the docs. Null if there is none.
 */
export function findName(code: string, offset: number, entries: readonly DocName[], libs: Libs): FoundName | null {
  // First, because an export can be called like a method.
  const exported = findExport(code, offset, libs)
  if (exported) {
    const entry = findExportEntry(exported.name, listValidEntries(entries, libs))
    return entry && { entry, span: exported.span }
  }
  const found = findDocumentedName(code, offset)
  const entry = found && entries.find(({ kind, name }) => kind !== 'export' && name === found.entry)
  return entry ? { entry, span: found.span } : null
}

/** The name at an offset if it stands for what a lib exports. */
function findExport(code: string, offset: number, libs: Libs): { name: VisibleName; span: Span } | null {
  const tokens = tokenize(code, [])
  // Also right after the name, where the cursor is once it is typed.
  const index = tokens.findIndex(({ kind, span }) => kind === 'name' && span.start <= offset && offset <= span.end)
  const token = tokens[index]
  if (!token) return null
  const { text, span } = token
  const name = listNamesAt().find(({ name }) => name === text)
  return name && name.lib !== null ? { name, span } : null

  /** What the name can stand for, going by what comes before it. */
  function listNamesAt(): VisibleName[] {
    const before = tokens.slice(0, index)
    const place = findPlace(before)
    if (place === 'nothing') return []
    const scope = findScopeAt(before, span.start, libs)
    if (place === 'after dot') return listMembers(scope, findPath(before)?.path ?? [])
    if (place === 'declared member') return findDeclarableMembers(before, tokens.slice(index), scope)?.members ?? []
    return isMemberName(before.at(-1)?.text, code.slice(span.end)) ? [] : listVisibleNames(scope)
  }
}
