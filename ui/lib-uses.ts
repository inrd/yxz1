import type { Span } from '../compiler/diagnostics'
import { tokenize } from '../compiler/lexer'

export interface LibUse {
  /** The name of the lib. */
  name: string
  /** Where that stands in the code, without the quotes. */
  span: Span
}

/** Finds each `useLib('Name')` in the code of a patch or a lib, even if the rest of it has errors. */
export function findLibUses(code: string): LibUse[] {
  const tokens = tokenize(code, [])
  return tokens.flatMap(({ kind, text, span }, i) => {
    const [dot, callee, opening] = [tokens[i - 3], tokens[i - 2], tokens[i - 1]]
    if (kind !== 'symbol' || opening?.text !== '(' || callee?.text !== 'useLib' || dot?.text === '.') return []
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
