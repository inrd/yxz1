import { createError, type Diagnostic, type Span } from './diagnostics'

export interface Token {
  kind: 'number' | 'symbol' | 'name' | 'keyword' | 'punctuator' | 'end'
  /** As in the source, so that of a symbol includes its quotes. */
  text: string
  span: Span
}

/** Names with a meaning in the syntax. */
export const keywords: ReadonlySet<string> = new Set(['let', 'const', 'fn', 'return', 'if', 'else', 'for', 'oversample', 'export'])

/**
 * Matches one token, or what is between two. No match goes past the end of a line,
 * except for whitespace. `invalidNumber` takes what starts like a number but isn't
 * one, such as 1.2.3 or 4x. `openSymbol` takes a quote without a second one, and only
 * the word after it, because the rest of the line rather belongs to the code.
 */
export const tokenPattern = new RegExp(
  [
    /(?<skipped>\s+|\/\/.*)/,
    /(?<number>(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?(?![\w.]))/,
    /(?<invalidNumber>\.?\d[\w.]*)/,
    /(?<name>[A-Za-z_]\w*)/,
    /(?<symbol>'.*?'|".*?")/,
    /(?<openSymbol>['"]\w*)/,
    /(?<punctuator>(?!\*\*)(?:[<>=!+\-*/]=|=>|&&|\|\||\+\+|--|[!<>=+\-*/?:.,;()[\]{}]))/,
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

/** Other characters that can be meant as quotes. */
const otherQuotes = new Set('`´‘’‚“”„')

/** What is wrong with the name of a symbol. Null if it is right. */
function findSymbolProblem(name: string): string | null {
  if (name === '') return 'A symbol cannot be empty'
  if (name.trim() !== name) return 'A symbol cannot start or end with a space'
  return /['"\\\p{Cc}]/u.test(name) ? 'A symbol cannot contain quotes, backslashes or tabs' : null
}

/** Splits the source into tokens. The last one is always of the kind `end`. */
export function tokenize(source: string, diagnostics: Diagnostic[]): Token[] {
  const tokens: Token[] = []
  for (const match of source.matchAll(tokenPattern)) {
    const text = match[0]
    const span = { start: match.index, end: match.index + text.length }
    const { number, invalidNumber, name, symbol, openSymbol, punctuator, unexpected } = match.groups!
    if (number !== undefined) {
      if (Number.isFinite(Number(text))) tokens.push({ kind: 'number', text, span })
      else diagnostics.push(createError('Number is too large', span))
    } else if (name !== undefined) {
      tokens.push({ kind: keywords.has(text) ? 'keyword' : 'name', text, span })
    } else if (symbol !== undefined) {
      const problem = findSymbolProblem(text.slice(1, -1))
      if (problem) diagnostics.push(createError(problem, span))
      else tokens.push({ kind: 'symbol', text, span })
    } else if (openSymbol !== undefined) {
      diagnostics.push(createError('This symbol has no closing quote', span))
    } else if (punctuator !== undefined) {
      tokens.push({ kind: 'punctuator', text, span })
    } else if (invalidNumber !== undefined) {
      diagnostics.push(createError(`Invalid number "${text}"`, span))
    } else if (unexpected !== undefined) {
      const hint = otherQuotes.has(text) ? `Symbols have straight quotes, as in 'name', not ${text}` : operatorHints.get(text)
      diagnostics.push(createError(hint ?? `Unexpected character "${text}"`, span))
    }
  }
  // Right after the last token, where something is missing if the source ends too early.
  const end = tokens.at(-1)?.span.end ?? 0
  tokens.push({ kind: 'end', text: '', span: { start: end, end } })
  return tokens
}
