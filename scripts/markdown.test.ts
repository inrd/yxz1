import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { renderMarkdown } from './markdown'

test('gives headings the anchors that links use', () => {
  expect(renderMarkdown('## Pi and the `sample` rate, 2nd\n')).toBe(
    '<h2 id="doc-pi-and-the-sample-rate-2nd">Pi and the <code>sample</code> rate, 2nd</h2>\n',
  )
  expect(renderMarkdown('[a](#b-c) [d](https://example.com/#e)\n')).toBe(
    '<p><a href="#doc-b-c">a</a> <a href="https://example.com/#e">d</a></p>\n',
  )
})

test('the links within the language page lead to a heading', async () => {
  const html = renderMarkdown(await Bun.file(join(import.meta.dir, '../docs/language.md')).text())
  const ids = Array.from(html.matchAll(/ id="([^"]*)"/g), ([, id]) => id!)
  const targets = Array.from(html.matchAll(/ href="#([^"]*)"/g), ([, target]) => target!)
  expect(new Set(ids).size).toBe(ids.length)
  expect(targets.length).toBeGreaterThan(0)
  expect(targets.filter((target) => !ids.includes(target))).toEqual([])
})
