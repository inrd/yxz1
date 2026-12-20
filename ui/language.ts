import { HighlightStyle, StreamLanguage } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { languageNames } from '../compiler/checker'
import { keywords, tokenPattern } from '../compiler/lexer'

/** Matches only right at `lastIndex`. */
const nextToken = new RegExp(tokenPattern.source, 'uy')

interface State {
  /** How many parentheses, brackets and braces are open. */
  depth: number
  isInStatement: boolean
}

/** Splits the code as the compiler does, to color and indent it. The style names are those of `tags`. */
export const language = StreamLanguage.define<State>({
  name: 'yxz1',
  startState: () => ({ depth: 0, isInStatement: false }),
  token(stream, state) {
    nextToken.lastIndex = stream.pos
    const match = nextToken.exec(stream.string)
    if (!match) {
      stream.next()
      return null
    }
    stream.pos = nextToken.lastIndex
    const [text] = match
    const { skipped, number, name } = match.groups!
    if (skipped?.startsWith('//')) return 'lineComment'
    if (skipped === undefined) updateState(state, text)
    if (number !== undefined) return 'number'
    if (name === undefined) return null
    if (keywords.has(text)) return 'keyword'
    return languageNames.has(text) ? 'variableName.standard' : null
  },
  indent({ depth, isInStatement }, textAfter, { unit }) {
    if (/^[)\]}]/.test(textAfter)) return Math.max(depth - 1, 0) * unit
    // Null keeps the indentation of the line before, in case the statement was indented by hand.
    return isInStatement ? null : depth * unit
  },
  // Moves a closing brace back when it is typed at the start of a line.
  languageData: { commentTokens: { line: '//' }, indentOnInput: /^\s*\}$/ },
})

function updateState(state: State, text: string): void {
  if ('([{'.includes(text)) state.depth++
  if (')]}'.includes(text)) state.depth = Math.max(state.depth - 1, 0)
  // After an opening symbol or between two values, how many are open tells the indentation.
  state.isInStatement = !'([{},;'.includes(text)
}

/** For a dark background. */
export const highlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#f4b63a' },
  { tag: tags.standard(tags.variableName), color: '#8cc4f0' },
  { tag: tags.number, color: '#f09a78' },
  { tag: tags.lineComment, color: '#929aa6' },
])
