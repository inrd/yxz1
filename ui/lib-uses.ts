import type { Span } from '../compiler/diagnostics'
import { tokenize } from '../compiler/lexer'

export interface SourceUse {
  /** The name of the lib or the machine. */
  name: string
  /** Where that stands in the code, without the quotes. */
  span: Span
}

/** Finds each `useLib('Name')` in the code of a patch or a lib, even if the rest of it has errors. */
export function findLibUses(code: string): SourceUse[] {
  return findUses(code, 'useLib')
}

/** The same for each `useMachine('Name')`. */
export function findMachineUses(code: string): SourceUse[] {
  return findUses(code, 'useMachine')
}

function findUses(code: string, creator: string): SourceUse[] {
  const tokens = tokenize(code, [])
  return tokens.flatMap(({ kind, text, span }, i) => {
    const [dot, callee, opening] = [tokens[i - 3], tokens[i - 2], tokens[i - 1]]
    if (kind !== 'symbol' || opening?.text !== '(' || callee?.text !== creator || dot?.text === '.') return []
    return [{ name: text.slice(1, -1), span: { start: span.start + 1, end: span.end - 1 } }]
  })
}

/** Lets a patch or a lib use libs by other names, which stand by the old ones. All else in the code stays as it is. */
export function renameLibUses(code: string, newNames: ReadonlyMap<string, string>): string {
  let renamed = ''
  let end = 0
  for (const { name, span } of findLibUses(code)) {
    renamed += code.slice(end, span.start) + (newNames.get(name) ?? name)
    end = span.end
  }
  return renamed + code.slice(end)
}

/**
 * Puts each lib behind those that it uses, and leaves the others in their order. Starts with some of
 * the libs, or with all, and leaves out those that none of these need. In a circle, which is an error in
 * all of its libs, one of them comes before what it uses.
 */
export function sortByUse<Lib extends { name: string; code: string }>(libs: readonly Lib[], start = libs): Lib[] {
  const libsByName = new Map(libs.map((lib) => [lib.name, lib]))
  const visited = new Set<Lib>()
  const sorted: Lib[] = []
  function visit(lib: Lib): void {
    if (visited.has(lib)) return
    visited.add(lib)
    for (const { name } of findLibUses(lib.code)) {
      const used = libsByName.get(name)
      if (used) visit(used)
    }
    sorted.push(lib)
  }
  start.forEach(visit)
  return sorted
}
