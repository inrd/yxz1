import { Marked } from 'marked'
import type { Plugin } from 'vite'

/** Keeps the ids of headings apart from those of the page that shows them. */
const idPrefix = 'doc-'

const marked = new Marked({
  renderer: {
    heading({ tokens, depth, text }) {
      return `<h${depth} id="${idPrefix}${createAnchor(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`
    },
  },
  walkTokens(token) {
    if (token.type === 'link' && token.href.startsWith('#')) token.href = `#${idPrefix}${token.href.slice(1)}`
  },
})

/** Renders trusted markdown to HTML. Links to headings work as they do on GitHub. */
export function renderMarkdown(source: string): string {
  return marked.parse(source, { async: false })
}

/** The name by which links refer to a heading. */
function createAnchor(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_ -]/gu, '')
    .replaceAll(' ', '-')
}

/** Makes importing a markdown file give its HTML. Rendering at build time keeps the renderer out of the app. */
export function markdown(): Plugin {
  return {
    name: 'markdown',
    transform(source, id) {
      if (!id.endsWith('.md')) return
      return { code: `export default ${JSON.stringify(renderMarkdown(source))}`, map: null }
    },
  }
}
