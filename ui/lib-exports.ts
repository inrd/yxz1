import { getDeclarations } from '../compiler/checker/declarations'
import { isExported } from '../compiler/checker/libs'
import { tokenize } from '../compiler/lexer'
import { parse } from '../compiler/parser'
import { findScope, type VisibleName } from './visible-names'

interface ReadLib {
  code: string
  exports: readonly VisibleName[]
}

/** What was read of each lib, so that typing in a patch does not read it again until its code changes. */
const readLibs = new Map<string, ReadLib>()

/** What a lib exports, as far as its code can be read. */
export function readExports(lib: string, code: string): readonly VisibleName[] {
  const known = readLibs.get(lib)
  if (known?.code === code) return known.exports
  const exports = findExports(lib, code)
  readLibs.set(lib, { code, exports })
  return exports
}

function findExports(lib: string, code: string): VisibleName[] {
  const program = parse(tokenize(code, []), [])
  const { names } = findScope(program, Infinity)
  const exported = new Set(program.statements.filter(isExported).flatMap(getDeclarations).map(({ name }) => name))
  return Array.from(exported, (name) => ({ ...names.get(name)!, lib }))
}
