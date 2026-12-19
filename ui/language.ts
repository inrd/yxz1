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

/** Follows the `color-scheme` of the page. */
export const highlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: 'light-dark(#8250df, #d2a8ff)' },
  { tag: tags.standard(tags.variableName), color: 'light-dark(#0550ae, #79c0ff)' },
  { tag: tags.number, color: 'light-dark(#953800, #ffa657)' },
  { tag: tags.lineComment, color: 'light-dark(#59636e, #9198a1)' },
])
