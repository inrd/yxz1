import { HighlightStyle, StreamLanguage } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { languageNames } from '../compiler/checker'
import { keywords, tokenPattern } from '../compiler/lexer'

/** Matches only right at `lastIndex`. */
const nextToken = new RegExp(tokenPattern.source, 'uy')

/** Splits the code as the compiler does, to color it. The style names are those of `tags`. */
export const language = StreamLanguage.define({
  name: 'yxz1',
  token(stream) {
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
    if (number !== undefined) return 'number'
    if (name === undefined) return null
    if (keywords.has(text)) return 'keyword'
    return languageNames.has(text) ? 'variableName.standard' : null
  },
  languageData: { commentTokens: { line: '//' } },
})

/** For a dark background. */
export const highlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: '#f4b63a' },
  { tag: tags.standard(tags.variableName), color: '#8cc4f0' },
  { tag: tags.number, color: '#f09a78' },
  { tag: tags.lineComment, color: '#929aa6' },
])
