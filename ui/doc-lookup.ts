import { languageNames } from '../compiler/checker'
import type { Span } from '../compiler/diagnostics'
import { keywords, tokenize } from '../compiler/lexer'

/** The methods in the language, by the name whose entry describes them. */
const methodEntries = new Map([
  ['read', 'createZbuf'],
  ['write', 'createZbuf'],
])

export interface DocumentedName {
  /** The name whose entry in the reference describes this one. */
  entry: string
  span: Span
}

/** The name at an offset of the code. Null if there is none, or none with an entry. */
export function findDocumentedName(code: string, offset: number): DocumentedName | null {
  const tokens = tokenize(code, [])
  // Also right after the name, where the cursor is once it is typed.
  const index = tokens.findIndex(
    ({ kind, span }) => (kind === 'name' || kind === 'keyword') && span.start <= offset && offset <= span.end,
  )
  const token = tokens[index]
  if (!token) return null
  // After a dot, a name is a method. Elsewhere, it can be a variable called "read".
  const isMethod = tokens[index - 1]?.text === '.'
  const isLanguageName = keywords.has(token.text) || languageNames.has(token.text)
  const entry = isMethod ? methodEntries.get(token.text) : isLanguageName ? token.text : undefined
  return entry === undefined ? null : { entry, span: token.span }
}

/** The id that the entry has in the app, from the plugin in `scripts/markdown.ts`. */
export function getEntryId(name: string): string {
  return `doc-reference-${name.toLowerCase()}`
}
