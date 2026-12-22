import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Libs } from '../compiler/compile'
import { standardLibs } from '../libs'
import { renderMarkdown } from '../scripts/markdown'
import { createDocIndex } from './doc-index'
import { readExports } from './lib-exports'
import { findName } from './name-lookup'

const readHeadings = async (page: string) =>
  renderMarkdown(await Bun.file(join(import.meta.dir, `../docs/${page}.md`)).text(), page).headings
const { names: entries } = createDocIndex(await readHeadings('reference'), await readHeadings('libs'), [])

/** Finds what describes the name at the `|`. */
function find(marked: string, libs: Libs = standardLibs) {
  return findName(marked.replace('|', ''), marked.indexOf('|'), entries, libs)
}

const findId = (marked: string, libs?: Libs) => find(marked, libs)?.entry.id ?? null

const filters = "const filters = useLib('std_filters');"
const taken = "const { lpf1, hpf1 } = useLib('std_filters');"

describe('a standard lib', () => {
  test('has an entry for all that it exports, wherever its name stands', () => {
    for (const [lib, code] of standardLibs) {
      const names = readExports(lib, code).map(({ name }) => name)
      expect(names).not.toBeEmpty()
      for (const name of names) {
        const id = `doc-libs-${name.toLowerCase()}`
        expect(findId(`const l = useLib('${lib}'); out[0] = l.|${name}(1);`)).toBe(id)
        expect(findId(`const { |${name} } = useLib('${lib}');`)).toBe(id)
        expect(findId(`const { ${name} } = useLib('${lib}'); out[0] = |${name}(1);`)).toBe(id)
      }
    }
  })

  test('comes with where the name is', () => {
    const entry = entries.find(({ name }) => name === 'lpf1')!
    expect(entry).toMatchObject({ usages: ['lpf1(x, hz)'], description: 'A lowpass with 6 dB per octave' })
    const start = `${filters} out[0] = filters.`.length
    expect(find(`${filters} out[0] = filters.lp|f1(in[0], 9);`)).toEqual({ entry, span: { start, end: start + 4 } })
  })
})

test.each([
  // After the dot.
  [`${filters} out[0] = filters.lpf1|(in[0], 9);`],
  [`${filters} fn f(x) => filters.lp|f1(x, 9);`],
  [`${filters} fn f(x) { if (x > 0) { return filters.lp|f1(x, 9); } return 0; }`],
  [`${filters} for (let i = 0; i < 2; i++) out[i] = filters.lp|f1(in[i], 9);`],
  // In the braces, and taken out.
  ["const { hpf1, lp|f1, allpass } = useLib('std_filters');"],
  ["const {\n  lpf1|,\n} = useLib(\n  'std_filters'\n);"],
  [`${taken} out[0] = lp|f1(hpf1(in[0], 9), 9);`],
  [`${taken} out[0] = hpf1(lp|f1(in[0], 9), 9);`],
  [`${taken} const o = { |lpf1 };`],
  [`${taken} const o = { low: |lpf1 };`],
  // Only the inner one is another variable.
  [`${taken} fn f(lpf1) => lpf1 * 2; out[0] = lp|f1(in[0], 9);`],
  // Errors, as while typing.
  [`${filters} out[0] = filters.lp|f1`],
  [`${filters} out[0] = filters.lp|f1(in[0], (`],
  [`${filters} out[0] = 1 + ; const a = filters.lp|f1(; fn f(x) {`],
  [`${taken} out[0] = (lp|f1(in[0]`],
  [`${taken} fn f(x) { return lp|f1(x,`],
  ["const { lp|f1 } = useLib('std_filters')"],
  ["out[0] = ; const { lp|f1 } = useLib('std_filters'); fn f("],
])('finds the entry of "lpf1" in %j', (marked) => {
  expect(findId(marked)).toBe('doc-libs-lpf1')
})

test.each([
  ['out[0] = lp|f1(in[0], 9);'],
  ['const lp|f1 = 1;'],
  [`${filters} const lpf1 = 1; out[0] = lp|f1;`],
  [`${filters} out[0] = lp|f1(in[0], 9);`],
  [`${filters} out[0] = other.lp|f1(in[0], 9);`],
  [`${filters} out[0] = filters.lpf|(in[0], 9);`],
  [`${filters} out[0] = filters.other.lp|f1(in[0], 9);`],
  [`${filters} out[0] = f|ilters.lpf1(in[0], 9);`],
  [`${filters} fn f(filters) => filters.lp|f1;`],
  [`${filters} // filters.lp|f1`],
  [`${filters} const a = 'lp|f1';`],
  [`${taken} fn f(lpf1) => lp|f1 * 2;`],
  [`${taken} fn f(lp|f1) => 1;`],
  [`${taken} fn f({ lpf1 = 1 }) => lp|f1 * 2;`],
  [`${taken} fn f(x) { const lpf1 = x; return lp|f1; }`],
  [`${taken} for (const lpf1 of [1, 2]) out[0] += lp|f1;`],
  [`${taken} for (let lpf1 = 0; lp|f1 < 4; lpf1++) out[0] += 1;`],
  [`${taken} const o = { lp|f1: 1 };`],
  [`${taken} const o = { lpf1: 1 }; out[0] = o.lp|f1;`],
  // The one of a lib that is not there, or that has nothing like it.
  ["const l = useLib('Unknown'); out[0] = l.lp|f1(in[0], 9);"],
  ["const l = useLib('std_osc'); out[0] = l.lp|f1(in[0], 9);"],
  ["const { lp|f1 } = useLib('Unknown');"],
  ["const { lp|f1 } = useLib('std_osc'); const { lpf1 } = useLib('std_filters');"],
  ['const { lp|f1 } = { lpf1: 1 };'],
])('finds nothing in %j', (marked) => {
  expect(find(marked)).toBeNull()
})

test('names of the language stay what they are', () => {
  expect(findId(`${filters} out[0] = m|in(1, 2);`)).toBe('doc-reference-min')
  expect(findId(`${filters} const z = createZbuf(); out[0] = z.re|ad();`)).toBe('doc-reference-createzbuf')
  expect(findId("const filters = use|Lib('std_filters');")).toBe('doc-reference-uselib')
  expect(findId(`${taken} for (const x o|f [1]) out[0] += lpf1(x, 9);`)).toBe('doc-reference-for')
})

const places = [`${filters} out[0] = filters.lp|f1(in[0]);`, "const { lp|f1 } = useLib('std_filters');", `${taken} out[0] = lp|f1(in[0]);`]

test.each(places)('a lib of the user that replaces a standard one does not get its entries in %j', (marked) => {
  expect(findId(marked)).toBe('doc-libs-lpf1')
  expect(findId(marked, new Map([['std_filters', 'export fn lpf1(x) => x;']]))).toBeNull()
})

test('an export of a lib that is called like a method is none', () => {
  const libs = new Map([['My tape', 'export fn read(x) => x;']])
  expect(findId("const tape = useLib('My tape'); out[0] = tape.re|ad(1);", libs)).toBeNull()
})
