import { HighlightStyle, StreamLanguage } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { languageNames } from '../compiler/language-names'
import { keywords, tokenPattern } from '../compiler/lexer'
import { isMemberName } from './member-names'

/** Matches only right at `lastIndex`. */
const nextToken = new RegExp(tokenPattern.source, 'uy')

interface State {
  /** For every open parenthesis, bracket and brace, how many levels what it encloses is indented. */
  levels: number[]
  /** How many levels the current line is indented. */
  lineLevel: number
  /** The last token that is not a comment. Empty at the start. */
  previous: string
}

/** Splits the code as the compiler does, to color and indent it. The style names are those of `tags`. */
export const language = StreamLanguage.define<State>({
  name: 'yxz1',
  startState: () => ({ levels: [], lineLevel: 0, previous: '' }),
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
    if (skipped?.startsWith('//')) return 'lineComment'
    if (skipped === undefined) {
      if (isFirst) state.lineLevel = findLevel(state, text)
      updateState(state, text)
    }
    if (number !== undefined) return 'number'
    if (symbol !== undefined || openSymbol !== undefined) return 'string'
    if (name === undefined) return null
    if (keywords.has(text)) return 'keyword'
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
function findLevel({ levels }: State, text: string): number {
  const level = levels.at(-1) ?? 0
  return startsWithClosing(text) ? Math.max(level - 1, 0) : level
}

function updateState(state: State, text: string): void {
  // Relative to the line, so that several that are opened in the same one indent only once.
  if ('([{'.includes(text)) state.levels.push(state.lineLevel + 1)
  if (')]}'.includes(text)) state.levels.pop()
  state.previous = text
}

/** Whether a statement goes on. After an opening punctuator or between two values, how many are open tells the indentation. */
function isInStatement({ previous }: State): boolean {
  return !'([{},;'.includes(previous)
}

/** For a dark background. */
export const highlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#f4b63a' },
  { tag: tags.standard(tags.variableName), color: '#8cc4f0' },
  { tag: tags.number, color: '#f09a78' },
  { tag: tags.string, color: '#a5d186' },
  { tag: tags.lineComment, color: '#929aa6' },
])
