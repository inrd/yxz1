import { languageNames } from '../compiler/checker'
import type { Span } from '../compiler/diagnostics'
import { keywords, tokenize, type Token } from '../compiler/lexer'

const methods: ReadonlySet<string> = new Set(['read', 'write', 'restart'])

/** The names whose entries describe the methods of what they create. */
const methodOwners: ReadonlySet<string> = new Set(['createZbuf', 'createDelay', 'createTimer'])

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
  const entry = isMethod ? findMethodEntry(tokens, index) : isLanguageName ? token.text : undefined
  return entry === undefined ? null : { entry, span: token.span }
}

/** What created the variable that a method belongs to. The tokens are enough to tell, even if there are errors. */
function findMethodEntry(tokens: readonly Token[], index: number): string | undefined {
  const method = tokens[index]!.text
  if (!methods.has(method)) return undefined
  const receiver = tokens[index - 2]?.text
  const isCreator = ({ text }: Token, i: number) =>
    methodOwners.has(text) && tokens[i - 1]?.text === '=' && tokens[i - 2]?.text === receiver
  // The last one before the method, because functions can use the same name for different things.
  const creator = tokens.findLast((token, i) => i < index && isCreator(token, i)) ?? tokens.find(isCreator)
  return creator?.text ?? (method === 'restart' ? 'createTimer' : 'createZbuf')
}

/** The id that the entry has in the app, from the plugin in `scripts/markdown.ts`. */
export function getEntryId(name: string): string {
  return `doc-reference-${name.toLowerCase()}`
}
