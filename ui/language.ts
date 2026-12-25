import { HighlightStyle, StreamLanguage } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { languageNames } from '../compiler/language-names'
import { keywords, tokenPattern } from '../compiler/lexer'
import { isMemberName } from './member-names'

/** Matches only right at `lastIndex`. */
const nextToken = new RegExp(tokenPattern.source, 'uy')

/** A parenthesis, bracket or brace that is not closed yet. */
interface Opened {
  /** How many levels what it encloses is indented. */
  level: number
  /** Whether it encloses the header of a loop. */
  isHeader: boolean
  /** Whether it encloses the condition of an `if` or what `oversample` is given. */
  isCondition: boolean
  /** The tokens in it so far, up to the next one that is opened. */
  tokens: number
}

interface State {
  opened: Opened[]
  /** How many levels the current line is indented. */
  lineLevel: number
  /** The last token that is not a comment. Empty at the start. */
  previous: string
  /** Whether that token ends the header of a loop, a condition or what `oversample` is given, or is an `else`, so that a body has to follow. */
  isAfterHeader: boolean
}

/** Splits the code as the compiler does, to color and indent it. The style names are those of `tags`. */
export const language = StreamLanguage.define<State>({
  name: 'yxz1',
  startState: () => ({ opened: [], lineLevel: 0, previous: '', isAfterHeader: false }),
  copyState: (state) => ({ ...state, opened: state.opened.map((opened) => ({ ...opened })) }),
  token(stream, state) {
    nextToken.lastIndex = stream.pos
    const match = nextToken.exec(stream.string)
    if (!match) {
      stream.next()
      return null
    }
    const isFirst = stream.string.slice(0, stream.pos).trim() === ''
    stream.pos = nextToken.lastIndex
    const [text] = match
    const { skipped, number, symbol, openSymbol, name } = match.groups!
    const { previous } = state
    const isOf = text === 'of' && isAfterLoopName(state)
    if (skipped?.startsWith('//')) return 'lineComment'
    if (skipped === undefined) {
      if (isFirst) state.lineLevel = findLevel(state, text)
      updateState(state, text)
    }
    if (number !== undefined) return 'number'
    if (symbol !== undefined || openSymbol !== undefined) return 'string'
    if (name === undefined) return null
    if (keywords.has(text) || isOf) return 'keyword'
    if (isMemberName(previous, stream.string.slice(stream.pos))) return null
    return languageNames.has(text) ? 'variableName.standard' : null
  },
  indent(state, textAfter, { unit }) {
    // Null keeps the indentation of the line before, in case the statement was indented by hand.
    return isInStatement(state) && !startsWithClosing(textAfter) ? null : findLevel(state, textAfter) * unit
  },
  // Moves a closing brace back when it is typed at the start of a line.
  languageData: { commentTokens: { line: '//' }, indentOnInput: /^\s*\}$/ },
})

function startsWithClosing(text: string): boolean {
  return /^[)\]}]/.test(text)
}

/** How many levels a line is indented that starts with the text. */
function findLevel({ opened, lineLevel, isAfterHeader }: State, text: string): number {
  // The body of a loop, an `if` or an `oversample` can be a single statement without braces.
  if (isAfterHeader) return text.startsWith('{') ? lineLevel : lineLevel + 1
  const level = opened.at(-1)?.level ?? 0
  return startsWithClosing(text) ? Math.max(level - 1, 0) : level
}

function updateState(state: State, text: string): void {
  const enclosing = state.opened.at(-1)
  if (enclosing) enclosing.tokens += 1
  state.isAfterHeader = text === 'else'
  if ('([{'.includes(text)) {
    // Relative to the line, so that several that are opened in the same one indent only once.
    const isHeader = text === '(' && state.previous === 'for'
    const isCondition = text === '(' && (state.previous === 'if' || state.previous === 'oversample')
    state.opened.push({ level: state.lineLevel + 1, isHeader, isCondition, tokens: 0 })
  }
  if (')]}'.includes(text)) {
    const closed = state.opened.pop()
    state.isAfterHeader = closed !== undefined && (closed.isHeader || closed.isCondition)
  }
  state.previous = text
}

/** Whether the tokens before are like "for (const x", where "of" is not a name. */
function isAfterLoopName({ opened }: State): boolean {
  const enclosing = opened.at(-1)
  return enclosing !== undefined && enclosing.isHeader && enclosing.tokens === 2
}

/** Whether a statement goes on. After an opening punctuator or between two values, how many are open tells the indentation. */
function isInStatement({ previous, isAfterHeader }: State): boolean {
  return !'([{},;'.includes(previous) && !isAfterHeader
}

/** For a dark background. */
export const highlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#f4b63a' },
  { tag: tags.standard(tags.variableName), color: '#8cc4f0' },
  { tag: tags.number, color: '#f09a78' },
  { tag: tags.string, color: '#a5d186' },
  { tag: tags.lineComment, color: '#929aa6' },
])
