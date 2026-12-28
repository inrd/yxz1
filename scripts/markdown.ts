import { basename } from 'node:path'
import { Marked, type Token, type Tokens } from 'marked'
import type { Plugin } from 'vite'
import type { DocHeading } from '../ui/doc-heading.ts'

/** Can stand between a heading and its text. Pages that only show the markdown hide it. */
const searchComment = /^<!-- search: (.*\S) -->$/

/** Stand around what `machine-docs.ts` writes into an entry. */
const codeComment = /^<!-- \/?code -->$/

/** The first sentence of a text, without the period or colon at its end. */
const firstSentence = /^.*?(?=[.:](?:\s|$))/s

export interface RenderedMarkdown {
  html: string
  headings: DocHeading[]
}

/**
 * Renders trusted markdown to HTML, and describes its headings. Links to headings and to other
 * markdown files work as they do on GitHub, if all the pages are shown in the same document.
 * `page` is the name of the file without its extension.
 */
export function renderMarkdown(source: string, page: string): RenderedMarkdown {
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        return `<h${depth} id="${createHeadingId(page, depth, text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`
      },
    },
  })
  const tokens = marked.lexer(source)
  marked.walkTokens(tokens, (token) => {
    if (token.type !== 'link') return
    const match = /^(?:([\w-]+)\.md)?(?:#(.*))?$/.exec(token.href)
    if (match) token.href = `#${createId(match[1] ?? page, match[2] ?? '')}`
  })
  const headings = describeHeadings(tokens, page)
  return { html: marked.parser(tokens.filter(({ type }) => type !== 'html')), headings }
}

function describeHeadings(tokens: readonly Token[], page: string): DocHeading[] {
  const headings: DocHeading[] = []
  let previous = ''
  for (const token of tokens) {
    if (token.type === 'space' || (token.type === 'html' && codeComment.test(token.raw.trim()))) continue
    const heading = headings.at(-1)
    if (token.type === 'heading') {
      const { depth, text, tokens: title } = token as Tokens.Heading
      headings.push({
        id: createHeadingId(page, depth, text),
        depth,
        title: getText(title),
        searchWords: [],
        usages: [],
        summary: '',
      })
    } else if (token.type === 'html') {
      const words = searchComment.exec(token.raw.trim())?.[1]
      if (!heading || previous !== 'heading' || words === undefined) {
        throw new Error(`${page}.md: expected "<!-- search: ... -->" right after a heading, not ${token.raw.trim()}`)
      }
      heading.searchWords = words.split(', ')
    } else if (token.type === 'paragraph' && heading?.summary === '') {
      const parts = (token as Tokens.Paragraph).tokens
      const text = getText(parts)
      // Only how a name is written comes before the first sentence, in paragraphs that do not end like one.
      if (/[.:]$/.test(text)) heading.summary = firstSentence.exec(text)![0]
      else heading.usages.push(...parts.filter(({ type }) => type === 'codespan').map((part) => getText([part])))
    }
    previous = token.type
  }
  return headings
}

/** The text without any formatting. */
function getText(tokens: readonly Token[]): string {
  return tokens.map((token) => ('tokens' in token && token.tokens ? getText(token.tokens) : 'text' in token ? token.text : '')).join('')
}

/** The title stands for the whole page. */
function createHeadingId(page: string, depth: number, text: string): string {
  return createId(page, depth === 1 ? '' : createAnchor(text))
}

/** The id of a heading, kept apart from those of other pages and of the app. */
function createId(page: string, anchor: string): string {
  return anchor ? `doc-${page}-${anchor}` : `doc-${page}`
}

/** The name by which links refer to a heading. */
function createAnchor(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_ -]/gu, '')
    .replaceAll(' ', '-')
}

/** Makes importing a markdown file give its HTML and its headings. Rendering at build time keeps the renderer out of the app. */
export function markdown(): Plugin {
  return {
    name: 'markdown',
    transform(source, id) {
      if (!id.endsWith('.md')) return
      const { html, headings } = renderMarkdown(source, basename(id, '.md'))
      return {
        code: `export default ${JSON.stringify(html)}\nexport const headings = ${JSON.stringify(headings)}`,
        map: null,
      }
    },
  }
}
