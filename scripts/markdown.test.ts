import { expect, test } from 'bun:test'
import { basename, join } from 'node:path'
import { renderMarkdown } from './markdown'

test.each([
  ['# The title\n', '<h1 id="doc-page">The title</h1>\n'],
  ['## Pi and the `sample` rate, 2nd\n', '<h2 id="doc-page-pi-and-the-sample-rate-2nd">Pi and the <code>sample</code> rate, 2nd</h2>\n'],
])('gives %j the id that links use', (source, html) => {
  expect(renderMarkdown(source, 'page').html).toBe(html)
})

test.each([
  ['#b-c', '#doc-page-b-c'],
  ['other.md', '#doc-other'],
  ['other.md#b', '#doc-other-b'],
  ['https://example.com/a.md#b', 'https://example.com/a.md#b'],
])('turns a link to %s into one to %s', (href, expected) => {
  expect(renderMarkdown(`[a](${href})`, 'page').html).toBe(`<p><a href="${expected}">a</a></p>\n`)
})

test('describes each heading by what stands below it', () => {
  const source = `# Page

## A *part*

<!-- search: one, two words, && -->

### \`f\`

\`f(a)\` or \`f(a, ...)\`

\`f()\`, as a value

Adds \`1.5\` to [this](#a-part). And more.

\`x\`
`
  const { html, headings } = renderMarkdown(source, 'page')
  expect(headings).toEqual([
    { id: 'doc-page', depth: 1, title: 'Page', searchWords: [], usages: [], summary: '' },
    { id: 'doc-page-a-part', depth: 2, title: 'A part', searchWords: ['one', 'two words', '&&'], usages: [], summary: '' },
    { id: 'doc-page-f', depth: 3, title: 'f', searchWords: [], usages: ['f(a)', 'f(a, ...)', 'f()'], summary: 'Adds 1.5 to this' },
  ])
  expect(html).not.toContain('search')
})

test('leaves out the comments around what comes from the code of a machine', () => {
  const { html, headings } = renderMarkdown('### `A`\n\n<!-- code -->\n\n`a()`\n\nMakes a sound.\n\n<!-- /code -->\n\nMore.\n', 'page')
  expect(html).toBe('<h3 id="doc-page-a"><code>A</code></h3>\n<p><code>a()</code></p>\n<p>Makes a sound.</p>\n<p>More.</p>\n')
  expect(headings).toEqual([{ id: 'doc-page-a', depth: 3, title: 'A', searchWords: [], usages: ['a()'], summary: 'Makes a sound' }])
})

test.each([
  ['<!-- search: a -->\n\n# A'],
  ['# A\n\nText.\n\n<!-- search: a -->'],
  ['# A\n\n<!-- search: a -->\n\n<!-- search: b -->'],
  ['# A\n\n<!-- serach: a -->'],
])('rejects the search words in %j, which would lead nowhere', (source) => {
  expect(() => renderMarkdown(source, 'page')).toThrow('page.md: expected "<!-- search: ... -->" right after a heading')
})

test('the links in the docs lead to a heading, each with an id of its own', async () => {
  const directory = join(import.meta.dir, '../docs')
  let html = ''
  for await (const file of new Bun.Glob('*.md').scan(directory)) {
    html += renderMarkdown(await Bun.file(join(directory, file)).text(), basename(file, '.md')).html
  }
  const ids = Array.from(html.matchAll(/ id="([^"]*)"/g), ([, id]) => id!)
  const targets = Array.from(html.matchAll(/ href="([^"]*)"/g), ([, target]) => target!)
  expect(new Set(ids).size).toBe(ids.length)
  expect(targets.length).toBeGreaterThan(0)
  expect(targets.filter((target) => !target.startsWith('https://') && !ids.includes(target.slice(1)))).toEqual([])
})
