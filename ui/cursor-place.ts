import { panelName } from '../compiler/language-names'
import { tokenPattern, type Token } from '../compiler/lexer'

/**
 * What can stand at a point of the code, as far as the tokens before it tell:
 * - `statement`: a statement starts here.
 * - `exported`: what follows `export`.
 * - `header`: the declaration in the parentheses of a loop.
 * - `value`: any value.
 * - `declared value`: a value that a declaration gives to its variable.
 * - `object value`: a value whose members a declaration names in braces.
 * - `level`: a level of `segments`, which is a value too.
 * - `member`: a name in the braces of an object.
 * - `declared member`: a name in the braces of a declaration, which reads the member that it names.
 * - `after dot`: a method or a member.
 * - `nothing`: no name that exists already, as in a declaration or after a value.
 */
export type Place =
  | 'statement'
  | 'exported'
  | 'header'
  | 'value'
  | 'declared value'
  | 'object value'
  | 'level'
  | 'member'
  | 'declared member'
  | 'after dot'
  | 'nothing'

/** What an opening punctuator encloses. What `oversample` is given counts as a condition. A question mark opens what is left of the colon. */
type Enclosure = 'block' | 'header' | 'condition' | 'arguments' | 'levels' | 'object' | 'names' | 'parentheses' | 'brackets' | 'choice'

interface Opened {
  enclosure: Enclosure
  position: number
}

/** The part of a name before the cursor, which is empty between other tokens. Null inside of anything else, such as a comment. */
export function findTypedName(code: string, offset: number): { start: number; text: string } | null {
  for (const { start, end, groups } of matchLine(code, offset)) {
    if (start >= offset) break
    const { skipped, name, number, invalidNumber, openSymbol } = groups
    // The symbol may go on after its first word.
    if (openSymbol !== undefined) return null
    if (end < offset) continue
    // In the middle of a name, it is not being typed.
    if (name !== undefined) return end === offset ? { start, text: name } : null
    const isOpenEnd = number !== undefined || invalidNumber !== undefined || skipped?.startsWith('//')
    if (end > offset ? skipped === undefined || isOpenEnd : isOpenEnd) return null
  }
  return { start: offset, text: '' }
}

/**
 * The quotes around the cursor. Without a closing one, they end with the word at the cursor, because
 * what follows rather belongs to the code. Null outside of quotes.
 */
export function findQuotes(code: string, offset: number): { start: number; end: number } | null {
  for (const { start, end, groups } of matchLine(code, offset)) {
    if (start >= offset) break
    if (groups.openSymbol !== undefined) return { start, end: Math.max(end, offset) }
    if (groups.symbol !== undefined && end > offset) return { start, end }
  }
  return null
}

/** Goes through the tokens of the line that an offset is in, and what is between them. No token goes past the end of a line. */
function* matchLine(code: string, offset: number) {
  const lineStart = code.lastIndexOf('\n', offset - 1) + 1
  const [line] = code.slice(lineStart).split('\n', 1)
  for (const match of line!.matchAll(tokenPattern)) {
    const start = lineStart + match.index
    yield { start, end: start + match[0].length, groups: match.groups! }
  }
}

/** What can come after these tokens, of which the last one is right before the cursor. */
export function findPlace(tokens: readonly Token[]): Place {
  const { opened, isAfterHeader } = findOpened(tokens)
  const enclosure = opened.at(-1)?.enclosure
  const previous = tokens.at(-1)
  if (isAfterHeader) return 'statement'
  switch (previous?.text) {
    case undefined:
    case 'else':
    case '}':
      return 'statement'
    case ';':
      // In a header, the name of the counter has to follow.
      return enclosure === 'header' ? 'nothing' : 'statement'
    case 'export':
      return 'exported'
    case '.':
      return 'after dot'
    case 'return':
      return 'value'
    case '(':
      if (enclosure === 'header') return 'header'
      break
    case '{':
      if (enclosure === 'block') return 'statement'
      break
    case '=':
      if (isDeclaration(tokens)) return 'declared value'
      if (isMemberDeclaration(tokens)) return 'object value'
      break
    case ':':
      // Another name for an option, unlike what follows a "?" in its default.
      if (enclosure === 'names' && ['{', ','].includes(tokens.at(-3)!.text)) return 'nothing'
      break
    case 'of':
      return enclosure === 'header' && tokens.length - opened.at(-1)!.position === 4 ? 'value' : 'nothing'
  }
  if (previous!.kind !== 'punctuator' || [')', ']', '++', '--'].includes(previous!.text)) return 'nothing'
  if (previous!.text === '{' || previous!.text === ',') {
    if (enclosure === 'object') return 'member'
    if (enclosure === 'names' && isDeclarationKeyword(tokens[opened.at(-1)!.position - 1])) return 'declared member'
    if (enclosure === 'names' || enclosure === 'arguments') return 'nothing'
  }
  if (previous!.text === '(' && enclosure === 'arguments') return 'nothing'
  return enclosure === 'levels' && (previous!.text === '(' || previous!.text === ',') ? 'level' : 'value'
}

/**
 * Where the name of a function or a machine stands whose call gets the braces of an object that the tokens end in,
 * and where these open. Null if they do not end in an object, or in one that belongs to anything else.
 */
export function findCallBraces(tokens: readonly Token[]): { callee: number; opening: number } | null {
  const { opened } = findOpened(tokens)
  const [call, braces] = opened.slice(-2)
  if (call?.enclosure !== 'parentheses' || braces?.enclosure !== 'object') return null
  const { position } = braces
  const isArgument = position === call.position + 1 || tokens[position - 1]!.text === ','
  const callee = call.position - 1
  return isArgument && tokens[callee]?.kind === 'name' ? { callee, opening: position } : null
}

/**
 * Where tokens end in the braces of `panel`: in the value of which option, where that starts, and in how many lists there.
 * The option is null where its name has to be. Null outside of these braces.
 */
export function findPanelPlace(tokens: readonly Token[]): { opening: number; option: string | null; start: number; depth: number } | null {
  const [call, braces, ...lists] = findOpened(tokens).opened
  if (!call || tokens[call.position - 1]?.text !== panelName || braces?.position !== call.position + 1 || braces.enclosure !== 'object') return null
  if (lists.some(({ enclosure }) => enclosure !== 'brackets')) return null
  const opening = braces.position
  const start = lists[0]?.position ?? tokens.length
  const option = tokens[start - 1]!.text === ':' ? tokens[start - 2]!.text : null
  return { opening, option, start, depth: lists.length }
}

/** The names of the members of an object, from the position of its opening brace on. Also of one that is not closed. */
export function listObjectNames(tokens: readonly Token[], opening: number): string[] {
  const names: string[] = []
  let depth = 0
  for (const [i, { kind, text }] of tokens.entries()) {
    if (i < opening) continue
    if (kind === 'name' && depth === 1 && [',', '{'].includes(tokens[i - 1]!.text)) names.push(text)
    if (kind !== 'punctuator') continue
    if ('([{'.includes(text)) depth++
    if (')]}'.includes(text)) depth--
    // Behind a semicolon, there is other code.
    if (depth === 0 || text === ';') break
  }
  return names
}

/** Whether the tokens end like "const { name } =". */
function isMemberDeclaration(tokens: readonly Token[]): boolean {
  return tokens.at(-2)?.text === '}' && isDeclarationKeyword(tokens[tokens.findLastIndex(({ text }) => text === '{') - 1])
}

/** Whether the tokens end like "export const name =" or "export const { name } =". */
export function isExported(tokens: readonly Token[]): boolean {
  const start = isMemberDeclaration(tokens) ? tokens.findLastIndex(({ text }) => text === '{') - 1 : tokens.length - 3
  return tokens.at(-1)?.text === '=' && isDeclarationKeyword(tokens[start]) && tokens[start - 1]?.text === 'export'
}

/** Whether the tokens end like "const name =". */
function isDeclaration(tokens: readonly Token[]): boolean {
  return isDeclarationKeyword(tokens.at(-3)) && tokens.at(-4)?.text !== '('
}

function isDeclarationKeyword(token: Token | undefined): boolean {
  return token?.text === 'let' || token?.text === 'const'
}

/**
 * Ends code that stops at the cursor, so that the parser can read what surrounds it: adds a name there,
 * and closes whatever is open. What is added has a span of one character, from the cursor on.
 */
export function completeTokens(tokens: readonly Token[], offset: number): Token[] {
  const span = { start: offset, end: offset + 1 }
  const name: Token = { kind: 'name', text: '_', span }
  const punctuate = (text: string): Token => ({ kind: 'punctuator', text, span })
  const closing = findOpened(tokens).opened.reverse().flatMap(({ enclosure, position }) => {
    if (enclosure === 'choice') return [punctuate(':'), name]
    const { text } = tokens[position]!
    // A statement like "out[0]" lacks what it assigns.
    const isTarget = enclosure === 'brackets' && tokens[position - 1]?.kind === 'name' && findPlace(tokens.slice(0, position - 1)) === 'statement'
    if (isTarget) return [punctuate(']'), punctuate('='), name]
    if (enclosure === 'block') return [punctuate(';'), punctuate('}')]
    // A function needs a body.
    if (enclosure === 'arguments') return [')', '{', '}'].map(punctuate)
    return punctuate(text === '(' ? ')' : text === '[' ? ']' : '}')
  })
  // A statement like "z.write" lacks what it is given. Behind a dot, the statement starts with the name before it.
  const isMethod = tokens.at(-1)?.text === '.' && findPlace(tokens.slice(0, findItemStart(tokens.slice(0, -1)) ?? -2)) === 'statement'
  const given = isMethod ? [punctuate('('), name, punctuate(')')] : []
  return [...tokens, name, ...given, ...closing, punctuate(';'), { kind: 'end', text: '', span: { start: span.end, end: span.end } }]
}

/**
 * Splits a declaration like "const { name, | } = value;" with the cursor in its braces into the names
 * there, and tokens for the parser that have a single other name instead of them. These go on to the
 * end of the code. Null if the braces are not closed.
 */
export function splitMemberDeclaration(before: readonly Token[], after: readonly Token[]): { names: string[]; tokens: Token[] } | null {
  const opening = before.findLastIndex(({ text }) => text === '{')
  const closing = after.findIndex(({ kind, text }) => kind !== 'name' && text !== ',')
  if (after[closing]?.text !== '}') return null
  const names = [...before.slice(opening + 1), ...after.slice(0, closing)].filter(({ kind }) => kind === 'name').map(({ text }) => text)
  const { span } = before[opening]!
  const { end } = after.at(-1)!.span
  const tokens: Token[] = [
    ...before.slice(opening - 1, opening + 1),
    { kind: 'name', text: '_', span },
    ...after.slice(closing, -1),
    // The last semicolon may not be there yet.
    { kind: 'punctuator', text: ';', span: { start: end, end } },
    { kind: 'end', text: '', span: { start: end, end } },
  ]
  return { names, tokens }
}

/** Where a name with an index starts that ends the tokens, as in "name[...]", or with several. Null if they end with anything else. */
export function findItemStart(tokens: readonly Token[]): number | null {
  const opening = findOpening(tokens)
  if (opening === null || tokens[opening]!.text !== '[') return null
  if (tokens[opening - 1]?.text === ']') return findItemStart(tokens.slice(0, opening))
  return tokens[opening - 1]?.kind === 'name' && tokens[opening - 2]?.text !== '.' ? opening - 1 : null
}

/** How many indices the tokens end with, one right after the other. */
export function countIndices(tokens: readonly Token[]): number {
  const opening = findOpening(tokens)
  return opening === null || tokens[opening]!.text !== '[' ? 0 : 1 + countIndices(tokens.slice(0, opening))
}

/** The position of the bracket or the parenthesis that the last token closes. Null if it closes none. */
export function findOpening(tokens: readonly Token[]): number | null {
  const closing = tokens.at(-1)?.text
  const opening = closing === ']' ? '[' : closing === ')' ? '(' : null
  let depth = 0
  for (let i = tokens.length - 1; opening && i >= 0; i--) {
    if (tokens[i]!.text === closing) depth++
    if (tokens[i]!.text === opening) depth--
    if (depth === 0) return i
  }
  return null
}

/** What is not closed at the end of the tokens, and whether they end with the header of a loop, the condition of an `if` or what `oversample` is given. */
function findOpened(tokens: readonly Token[]): { opened: Opened[]; isAfterHeader: boolean } {
  const opened: Opened[] = []
  let isAfterHeader = false
  for (const [position, { kind, text }] of tokens.entries()) {
    isAfterHeader = false
    if (kind !== 'punctuator') continue
    if ('([{?'.includes(text)) {
      opened.push({ enclosure: findEnclosure(tokens, position, opened.at(-1)?.enclosure), position })
    } else if (text === ':') {
      if (opened.at(-1)?.enclosure === 'choice') opened.pop()
    } else if (text === ';') {
      while (opened.at(-1)?.enclosure === 'choice') opened.pop()
    } else if (')]}'.includes(text)) {
      const opening = text === ')' ? '(' : text === ']' ? '[' : '{'
      const index = opened.findLastIndex(({ position }) => tokens[position]!.text === opening)
      // One that closes nothing is an error, and changes nothing here.
      if (index < 0) continue
      isAfterHeader = opened[index]!.enclosure === 'header' || opened[index]!.enclosure === 'condition'
      opened.length = index
    }
  }
  return { opened, isAfterHeader }
}

function findEnclosure(tokens: readonly Token[], position: number, outer: Enclosure | undefined): Enclosure {
  const previous = tokens[position - 1]?.text
  switch (tokens[position]!.text) {
    case '?':
      return 'choice'
    case '[':
      return 'brackets'
    case '(':
      if (previous === 'for') return 'header'
      if (previous === 'if' || previous === 'oversample') return 'condition'
      if (previous === 'fn' || tokens[position - 2]?.text === 'fn') return 'arguments'
      return previous === 'segments' ? 'levels' : 'parentheses'
    default:
      // The only braces after a parenthesis are those of a function, a loop, an `if` or an `oversample`.
      if (previous === ')' || previous === 'else') return 'block'
      if (previous === 'let' || previous === 'const' || outer === 'arguments') return 'names'
      return 'object'
  }
}
