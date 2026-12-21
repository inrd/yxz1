import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { languageNames } from '../compiler/language-names'
import { keywords } from '../compiler/lexer'
import { renderMarkdown } from '../scripts/markdown'
import { findDocumentedName, getEntryId } from './doc-lookup'

/** The `|` marks the offset. */
test.each([
  ['|const a = 1;', 'const'],
  ['co|nst a = 1;', 'const'],
  ['const| a = 1;', 'const'],
  ['const |a = 1;', null],
  ['out|[0] = in[0];', 'out'],
  ['out[0|] = in[0];', null],
  ['out[0] = -|pi;', 'pi'],
  ['const z = createZbuf|();', 'createZbuf'],
  ['out[0] = z.re|ad();', 'createZbuf'],
  ['z.|write(1);', 'createZbuf'],
  ['z|.write(1);', null],
  ['const d = createDelay|(9);', 'createDelay'],
  ['let z = createZbuf(); let d = createDelay(9); out[0] = d.re|ad(1) + z.read();', 'createDelay'],
  ['let z = createZbuf(); let d = createDelay(9); out[0] = d.read(1) + z.re|ad();', 'createZbuf'],
  ['const d = createDelay(1 2); d.|write(', 'createDelay'],
  ['const t = createTimer|();', 'createTimer'],
  ['const z = createZbuf(); const t = createTimer(); t.re|start(1);', 'createTimer'],
  ['const z = createZbuf(); const t = createTimer(); out[0] = t.re|ad();', 'createTimer'],
  ['t.restart|(1);', 'createTimer'],
  ['const t = createTable|(4);', 'createTable'],
  ['const z = createZbuf(); const t = createTable(4); t.wr|ite(0, z.read());', 'createTable'],
  ['const z = createZbuf(); const t = createTable(4); t.write(z.re|ad(), 1);', 'createZbuf'],
  ['const t = createTable(4); a = t.len|gth;', 'createTable'],
  ['const t = createParamTa|ble(4, 0, 1, 0);', 'createParamTable'],
  ['const t = createParamTable(4, 0, 1, 0); a = t.re|ad(0);', 'createParamTable'],
  ['const t = createParamTable(4, 0, 1, 0); a = t.len|gth;', 'createParamTable'],
  ['const restart| = 1;', null],
  ['fn f(x) { const a = createZbuf(); return a.re|ad(); } fn g(x) { const a = createTimer(); return a.read(); }', 'createZbuf'],
  ['fn f(x) { const a = createZbuf(); return a.read(); } fn g(x) { const a = createTimer(); return a.re|ad(); }', 'createTimer'],
  ['fn| f(x) { return x; }', 'fn'],
  ['fn f(x) { ret|urn x; }', 'return'],
  ['fn f|(x) { return x; }', null],
  ['fo|r (let i = 0; i < 4; i++) x = i;', 'for'],
  ['for (const x o|f list) y = x;', 'for'],
  ['for (const o|f of list) y = of;', null],
  ['for (const of of o|f) y = of;', null],
  ['o|f = 1;', null],
  ['const f = f|n(x) { return x; };', 'fn'],
  ['const o = { a: tan|h };', 'tanh'],
  ['const o = { tanh| };', 'tanh'],
  ['const d = createDelay(9); a = d.len|gth;', 'createDelay'],
  ['const z = createZbuf(); a = z.len|gth;', null],
  ['const ds = createDelays|([9]);', 'createDelays'],
  ['const ds = createDelays([9]); a = ds.len|gth;', 'createDelays'],
  ['const ds = createDelays([9]); a = ds[0].len|gth;', 'createDelays'],
  ['const ds = createDelays([9]); a = ds[ds.len|gth - 1].read(1);', 'createDelays'],
  ['const z = createZbuf(); const ds = createDelays([9]); ds[list[0]].wr|ite(z.read());', 'createDelays'],
  ['const z = createZbuf(); const ds = createDelays([9]); ds[0].write(z.re|ad());', 'createZbuf'],
  ['const zs = createZbufs(2); for (const z of zs) a += z.re|ad();', 'createZbufs'],
  ['const z = createZbuf(); const zs = createZbufs(2); for (const z of zs) a += z.re|ad();', 'createZbufs'],
  ['for (const z of zs) { const z = createDelay(9); z.wr|ite(1); }', 'createDelay'],
  ['for (const z of z) a += z.re|ad();', 'createZbuf'],
  ['zs[0].re|ad();', 'createZbufs'],
  ['const l = [1]; a = l.len|gth;', null],
  ['const d = createDelay(9); d.pe|ek();', null],
  ['let re|ad = 1;', null],
  ['a = b.mi|n;', null],
  ['a = b.min|(c);', null],
  ['a = { mi|n: 0 };', null],
  ['a = { b, min| : 0 };', null],
  ['a = { min: p|i };', 'pi'],
  ['a = b ? p|i : 1;', 'pi'],
  ['a = b.re|ad;', null],
  ['const b = createZbuf(); a = b.re|ad', 'createZbuf'],
  ['a.p|i();', null],
  ['// in| a comment', null],
  ['int|o = 1;', null],
  ["a = b == 'mi|n';", null],
  ["a = b == 'x' ? p|i : 'min;", 'pi'],
  // Errors elsewhere do not matter.
  ['? 1.2.3 let|', 'let'],
  ['|', null],
])('finds for %j the entry %p', (marked, name) => {
  expect(findDocumentedName(marked.replace('|', ''), marked.indexOf('|'))?.entry ?? null).toBe(name)
})

test('tells where the name is', () => {
  expect(findDocumentedName('out[0] = z.read();', 13)).toEqual({ entry: 'createZbuf', span: { start: 11, end: 15 } })
})

test('every name leads to its entry', async () => {
  const { html } = renderMarkdown(await Bun.file(join(import.meta.dir, '../docs/reference.md')).text(), 'reference')
  for (const name of [...keywords, ...languageNames]) expect(html).toContain(`<h3 id="${getEntryId(name)}">`)
})
