import { expect, test } from 'bun:test'
import { basename, join } from 'node:path'
import { renderMarkdown } from './markdown'

test.each([
  ['# The title\n', '<h1 id="doc-page">The title</h1>\n'],
  ['## Pi and the `sample` rate, 2nd\n', '<h2 id="doc-page-pi-and-the-sample-rate-2nd">Pi and the <code>sample</code> rate, 2nd</h2>\n'],
])('gives %j the id that links use', (source, html) => {
  expect(renderMarkdown(source, 'page')).toBe(html)
})

test.each([
  ['#b-c', '#doc-page-b-c'],
  ['other.md', '#doc-other'],
  ['other.md#b', '#doc-other-b'],
  ['https://example.com/a.md#b', 'https://example.com/a.md#b'],
])('turns a link to %s into one to %s', (href, expected) => {
  expect(renderMarkdown(`[a](${href})`, 'page')).toBe(`<p><a href="${expected}">a</a></p>\n`)
})

test('the links in the docs lead to a heading, each with an id of its own', async () => {
  const directory = join(import.meta.dir, '../docs')
  let html = ''
  for await (const file of new Bun.Glob('*.md').scan(directory)) {
    html += renderMarkdown(await Bun.file(join(directory, file)).text(), basename(file, '.md'))
  }
  const ids = Array.from(html.matchAll(/ id="([^"]*)"/g), ([, id]) => id!)
  const targets = Array.from(html.matchAll(/ href="([^"]*)"/g), ([, target]) => target!)
  expect(new Set(ids).size).toBe(ids.length)
  expect(targets.length).toBeGreaterThan(0)
  expect(targets.filter((target) => !target.startsWith('https://') && !ids.includes(target.slice(1)))).toEqual([])
})
