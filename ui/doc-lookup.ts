import type { Span } from '../compiler/diagnostics'
import { languageNames } from '../compiler/language-names'
import { keywords, tokenize, type Token } from '../compiler/lexer'
import { isMemberName } from './member-names'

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
  const previous = tokens[index - 1]?.text
  const isMember = isMemberName(previous, code.slice(token.span.end))
  const isLanguageName = !isMember && (keywords.has(token.text) || languageNames.has(token.text))
  // After a dot, a name can be a method. Elsewhere, it can be a variable called "read".
  const entry =
    previous === '.'
      ? findMethodEntry(tokens, index)
      : isLanguageName
        ? token.text
        : isLoopOf(tokens, index)
          ? 'for'
          : undefined
  return entry === undefined ? null : { entry, span: token.span }
}

/** Whether a token is the "of" in "for (const x of list)". Elsewhere, it is free to be a name. */
function isLoopOf(tokens: readonly Token[], index: number): boolean {
  return tokens[index]!.text === 'of' && tokens[index - 3]?.text === '(' && tokens[index - 4]?.text === 'for'
}

/** What created the variable that a method belongs to. The tokens are enough to tell, even if there are errors. */
function findMethodEntry(tokens: readonly Token[], index: number): string | undefined {
  const method = tokens[index]!.text
  if (!methods.has(method) && method !== 'length') return undefined
  const receiver = tokens[index - 2]?.text
  const isCreator = ({ text }: Token, i: number) =>
    methodOwners.has(text) && tokens[i - 1]?.text === '=' && tokens[i - 2]?.text === receiver
  // The last one before the method, because functions can use the same name for different things.
  const creator = tokens.findLast((token, i) => i < index && isCreator(token, i)) ?? tokens.find(isCreator)
  // Only a delay has a length. Elsewhere, it is that of a list.
  if (method === 'length') return creator?.text === 'createDelay' ? creator.text : undefined
  if (creator) return creator.text
  // Without parentheses, it is rather the member of an object.
  if (tokens[index + 1]?.text !== '(') return undefined
  return method === 'restart' ? 'createTimer' : 'createZbuf'
}

/** The id that the entry has in the app, from the plugin in `scripts/markdown.ts`. */
export function getEntryId(name: string): string {
  return `doc-reference-${name.toLowerCase()}`
}
