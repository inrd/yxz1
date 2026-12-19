import { basename } from 'node:path'
import { Marked } from 'marked'
import type { Plugin } from 'vite'

/**
 * Renders trusted markdown to HTML. Links to headings and to other markdown files
 * work as they do on GitHub, if all the pages are shown in the same document.
 * `page` is the name of the file without its extension.
 */
export function renderMarkdown(source: string, page: string): string {
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        // The title stands for the whole page.
        const id = createId(page, depth === 1 ? '' : createAnchor(text))
        return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`
      },
    },
    walkTokens(token) {
      if (token.type !== 'link') return
      const match = /^(?:([\w-]+)\.md)?(?:#(.*))?$/.exec(token.href)
      if (match) token.href = `#${createId(match[1] ?? page, match[2] ?? '')}`
    },
  })
  return marked.parse(source, { async: false })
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

/** Makes importing a markdown file give its HTML. Rendering at build time keeps the renderer out of the app. */
export function markdown(): Plugin {
  return {
    name: 'markdown',
    transform(source, id) {
      if (!id.endsWith('.md')) return
      return { code: `export default ${JSON.stringify(renderMarkdown(source, basename(id, '.md')))}`, map: null }
    },
  }
}
