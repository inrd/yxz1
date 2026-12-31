import type { Span } from '../compiler/diagnostics'
import { languageNames } from '../compiler/language-names'
import { keywords, tokenize, type Token } from '../compiler/lexer'
import { isMemberName } from './member-names'

/** Those among them without a length. */
const ownersWithoutLength: ReadonlySet<string | undefined> = new Set(['createZbuf', 'createTimer', 'createParamMatrix', 'createParamCurve', 'createScope'])

const ownersWithShow: ReadonlySet<string> = new Set(['createParamTable', 'createParamCurve', 'createAudioFile', 'createAudioFiles'])

const methods: ReadonlySet<string> = new Set(['read', 'write', 'restart', 'mix', 'show'])

/** The names whose entries describe the methods of what they create. */
const methodOwners: ReadonlySet<string> = new Set(['createZbuf', 'createZbufs', 'createDelay', 'createDelays', 'createTimer', 'createTable', 'createTables', 'createAudioFile', 'createAudioFiles', 'createParamTable', 'createParamMatrix', 'createParamCurve', 'createScope'])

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
  const { name, hasIndex } = findReceiver(tokens, index - 2)
  const creator = findCreator(tokens, index, name)
  if (method === 'length') return ownersWithoutLength.has(creator) ? undefined : creator
  // Many functions of objects and libs could have this name.
  if (method === 'mix') return creator === 'createParamMatrix' ? creator : undefined
  if (method === 'show') return creator && ownersWithShow.has(creator) ? creator : undefined
  if (creator) return creator
  // Without parentheses, it is rather the member of an object.
  if (tokens[index + 1]?.text !== '(') return undefined
  if (method === 'restart') return 'createTimer'
  return hasIndex ? 'createZbufs' : 'createZbuf'
}

/** The name that the tokens have up to a position, with an index behind it or not. */
function findReceiver(tokens: readonly Token[], end: number): { name: string | undefined; hasIndex: boolean } {
  let depth = 0
  for (let i = end; i >= 0; i--) {
    const { text } = tokens[i]!
    if (text === ']') depth++
    if (depth === 0) return { name: text, hasIndex: i < end }
    if (text === '[') depth--
  }
  return { name: undefined, hasIndex: false }
}

/** What created the variable with a name, or the list that a loop takes it from. */
function findCreator(tokens: readonly Token[], index: number, name: string | undefined): string | undefined {
  const isDeclaration = ({ text }: Token, i: number) => methodOwners.has(text) && tokens[i - 1]?.text === '=' && tokens[i - 2]?.text === name
  const isLoop = (_: Token, i: number) => isLoopOf(tokens, i) && tokens[i - 1]?.text === name
  const isSource = (token: Token, i: number) => isDeclaration(token, i) || isLoop(token, i)
  // The last one before the method, because functions can use the same name for different things.
  const last = tokens.findLastIndex((token, i) => i < index && isSource(token, i))
  const source = last >= 0 ? last : tokens.findIndex(isDeclaration)
  if (source < 0) return undefined
  return isLoopOf(tokens, source) ? findCreator(tokens, source, tokens[source + 1]?.text) : tokens[source]!.text
}
