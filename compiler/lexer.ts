import { createError, type Diagnostic, type Span } from './diagnostics'

export interface Token {
  kind: 'number' | 'name' | 'keyword' | 'punctuator' | 'end'
  text: string
  span: Span
}

/** Names with a meaning in the syntax. */
export const keywords: ReadonlySet<string> = new Set(['let', 'const', 'fn', 'return'])

/**
 * Matches one token, or what is between two. No match goes past the end of a line,
 * except for whitespace. `invalidNumber` takes what starts like a number but isn't
 * one, such as 1.2.3 or 4x.
 */
export const tokenPattern = new RegExp(
  [
    /(?<skipped>\s+|\/\/.*)/,
    /(?<number>(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?(?![\w.]))/,
    /(?<invalidNumber>\.?\d[\w.]*)/,
    /(?<name>[A-Za-z_]\w*)/,
    /(?<punctuator>(?!\*\*)(?:[<>=!+\-*/]=|&&|\|\||\+\+|--|[!<>=+\-*/?:.,;()[\]{}]))/,
    /(?<unexpected>\*\*=?|[%^]=|.)/,
  ]
    .map(({ source }) => source)
    .join('|'),
  'gu',
)

/** What to write instead of operators that other languages have. */
const operatorHints = new Map([
  ['%', 'There is no "%". Write "wrap(a, 0, b)" instead'],
  ['%=', 'There is no "%=". Write "a = wrap(a, 0, b)" instead'],
  ['^', 'There is no "^". Write "pow(a, b)" instead'],
  ['^=', 'There is no "^=". Write "a = pow(a, b)" instead'],
  ['**', 'There is no "**". Write "pow(a, b)" instead'],
  ['**=', 'There is no "**=". Write "a = pow(a, b)" instead'],
])

/** Splits the source into tokens. The last one is always of the kind `end`. */
export function tokenize(source: string, diagnostics: Diagnostic[]): Token[] {
  const tokens: Token[] = []
  for (const match of source.matchAll(tokenPattern)) {
    const text = match[0]
    const span = { start: match.index, end: match.index + text.length }
    const { number, invalidNumber, name, punctuator, unexpected } = match.groups!
    if (number !== undefined) {
      if (Number.isFinite(Number(text))) tokens.push({ kind: 'number', text, span })
      else diagnostics.push(createError('Number is too large', span))
    } else if (name !== undefined) {
      tokens.push({ kind: keywords.has(text) ? 'keyword' : 'name', text, span })
    } else if (punctuator !== undefined) {
      tokens.push({ kind: 'punctuator', text, span })
    } else if (invalidNumber !== undefined) {
      diagnostics.push(createError(`Invalid number "${text}"`, span))
    } else if (unexpected !== undefined) {
      diagnostics.push(createError(operatorHints.get(text) ?? `Unexpected character "${text}"`, span))
    }
  }
  // Right after the last token, where something is missing if the source ends too early.
  const end = tokens.at(-1)?.span.end ?? 0
  tokens.push({ kind: 'end', text: '', span: { start: end, end } })
  return tokens
}
