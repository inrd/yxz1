import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Libs, Machines } from '../compiler/compile'
import { standardLibs } from '../libs'
import { renderMarkdown } from '../scripts/markdown'
import { standardSources } from './code-sources'
import { createDocIndex } from './doc-index'
import { readExports } from './lib-exports'
import { findName } from './name-lookup'

const readHeadings = async (page: string) =>
  renderMarkdown(await Bun.file(join(import.meta.dir, `../docs/${page}.md`)).text(), page).headings
const { names: entries } = createDocIndex(await readHeadings('reference'), await readHeadings('libs'), await readHeadings('machines'), [])

/** Finds what describes the name at the `|`. */
function find(marked: string, libs: Libs = standardLibs, machines: Machines = standardSources.machines) {
  return findName(marked.replace('|', ''), marked.indexOf('|'), entries, { libs, machines })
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
  [`${taken} const o = { a: 1 }; out[0] = lp|f1(o['a'], 9);`],
  [`${taken} const o = { a: lpf1 }; out[0] = o[|lpf1];`],
  // In the braces, and taken out.
  ["const { hpf1, lp|f1, allpass } = useLib('std_filters');"],
  ["const {\n  lpf1|,\n} = useLib(\n  'std_filters'\n);"],
  [`${taken} out[0] = lp|f1(hpf1(in[0], 9), 9);`],
  [`${taken} out[0] = hpf1(lp|f1(in[0], 9), 9);`],
  [`${taken} const o = { |lpf1 };`],
  [`${taken} const o = { low: |lpf1 };`],
  // Only the inner one is another variable.
  [`${taken} fn f(lpf1) => lpf1 * 2; out[0] = lp|f1(in[0], 9);`],
  // The lib under another name.
  [`${filters} const f = filters; const g = f; out[0] = g.lp|f1(in[0], 9);`],
  [`${filters} const { lp|f1 } = filters;`],
  [`${filters} const { lpf1 } = filters; out[0] = lp|f1(in[0], 9);`],
  [`${filters} const libs = { filters }; out[0] = libs.filters.lp|f1(in[0], 9);`],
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
  // Variables that stand for each other.
  ['const a = a; out[0] = a.lp|f1;'],
  ['const a = b; const b = a; out[0] = a.lp|f1;'],
])('finds nothing in %j', (marked) => {
  expect(find(marked)).toBeNull()
})

test('describes the members of a bin', () => {
  const read = { id: 'doc-reference-spectral', name: 'read', usages: ['read(index)'], description: 'Another bin of the same frame' }
  expect(find('out[0] = spectral(in[0], fn(bin) => bin.re|ad(1).level);')?.entry).toEqual(read)
  expect(find('fn shift(bin) => bin.re|ad(1); out[0] = spectral(in[0], shift);')?.entry).toEqual(read)
  for (const value of ['bin.le|vel', 'bin.read(1).le|vel']) {
    expect(find(`out[0] = spectral(in[0], fn(bin) => ${value});`)?.entry).toMatchObject({ usages: ['level'], description: 'How loud the bin is' })
  }
  expect(find('fn f(bin) => bin.le|vel;')).toBeNull()
})

test('names of the language stay what they are', () => {
  expect(findId(`${filters} out[0] = m|in(1, 2);`)).toBe('doc-reference-min')
  expect(findId(`${filters} const z = createZbuf(); out[0] = z.re|ad();`)).toBe('doc-reference-createzbuf')
  expect(findId('const a = make|List(4, fn(i) => i);')).toBe('doc-reference-makelist')
  expect(findId("const filters = use|Lib('std_filters');")).toBe('doc-reference-uselib')
  expect(findId(`${taken} for (const x o|f [1]) out[0] += lpf1(x, 9);`)).toBe('doc-reference-for')
})

const places = [`${filters} out[0] = filters.lp|f1(in[0]);`, "const { lp|f1 } = useLib('std_filters');", `${taken} out[0] = lp|f1(in[0]);`]

test.each(places)('a lib of the user that replaces a standard one is described by its own code in %j', (marked) => {
  expect(findId(marked)).toBe('doc-libs-lpf1')
  const replaced = new Map([['std_filters', '// Does nothing.\nexport fn lpf1(x) => x;']])
  expect(find(marked, replaced)?.entry).toEqual({ id: null, name: 'lpf1', usages: ['lpf1(x)'], description: 'Does nothing.' })
})

describe('a lib of the user', () => {
  const own = `// My favorites.

// Private.
fn getFactor(hz) { return hz; }
// Makes it darker.
//   hz: the cutoff
//
// Sounds best below 1000.
export fn lowpass(x, { hz = 100, q: width }) => getFactor(hz) * x; // Not this.
export const BRIGHT = 4000;

// Further up.

export const soften = fn(x) => tanh(x);
  // Both of them.
  export const { low, high } = { low: 1, high: 2 };
// Called like a method.
export fn read(x) => x;`
  const libs = new Map([...standardLibs, ['Mine', own]])

  /** What the hover shows for an export, with the lib as it is. */
  function describeExport(name: string, code = own): string[] | null {
    const all = new Map([['Mine', code]])
    const { entry } = find(`const my = useLib('Mine'); out[0] = my.|${name};`, all) ?? {}
    return entry ? [...entry.usages, entry.description] : null
  }

  test('shows how an export is written and the comment right above it', () => {
    expect(describeExport('lowpass')).toEqual(['lowpass(x, { hz, q })', 'Makes it darker.\n  hz: the cutoff\n\nSounds best below 1000.'])
    expect(describeExport('BRIGHT')).toEqual(['BRIGHT', ''])
    expect(describeExport('soften')).toEqual(['soften(x)', ''])
    expect(describeExport('high')).toEqual(['high', 'Both of them.'])
    expect(describeExport('read')).toEqual(['read(x)', 'Called like a method.'])
  })

  test('is described wherever the name stands, without an entry in the docs', () => {
    const entry = { id: null, name: 'read', usages: ['read(x)'], description: 'Called like a method.' }
    expect(find("const { re|ad } = useLib('Mine');", libs)?.entry).toEqual(entry)
    expect(find("const { read } = useLib('Mine'); out[0] = re|ad(1);", libs)?.entry).toEqual(entry)
    expect(find("const my = useLib('Mine'); out[0] = my.re|ad(1", libs)?.entry).toEqual(entry)
  })

  test('shows nothing for what is private or not there', () => {
    expect(describeExport('getFactor')).toBeNull()
    expect(describeExport('unknown')).toBeNull()
    expect(find("const my = useLib('Mine'); out[0] = my.lo|wpass(1);", standardLibs)).toBeNull()
  })

  test('is described in another lib as well', () => {
    const inLib = (use: string) => find(`const my = useLib('Mine'); const { sine } = useLib('std_osc'); export fn f(x) => ${use};`, libs)?.entry
    expect(inLib('my.re|ad(x)')).toEqual({ id: null, name: 'read', usages: ['read(x)'], description: 'Called like a method.' })
    expect(inLib('si|ne(x)')?.id).toBe('doc-libs-sine')
  })

  test('follows the changes of its code', () => {
    expect(describeExport('a', '// One.\nexport fn a() => 1;')).toEqual(['a()', 'One.'])
    expect(describeExport('a', '// Two.\nexport fn a(x) => x;')).toEqual(['a(x)', 'Two.'])
    expect(describeExport('a', 'fn a(x) => x;')).toBeNull()
  })

  test('reads what it can of one with an error', () => {
    const broken = '// First.\nexport fn a(x) { return x * ; }\nexport const b = ;\n// Third.\nexport fn c(y) => y;\nexport fn d('
    expect(describeExport('a', broken)).toEqual(['a(x)', 'First.'])
    expect(describeExport('c', broken)).toEqual(['c(y)', 'Third.'])
  })
})

describe('a machine', () => {
  const kick = '// A deep kick. Best below 60 Hz.\n\n// Starts a hit.\nconst play = createButton();\nconst hz = createParam(30, 90, 50, { step: 5 });\nout[0] = play * hz;'
  const echo = '// Repeats what comes in,\n// darker each time\nout[0] = in[0]; out[1] = in[1];'
  const machines: Machines = new Map([...standardSources.machines, ['Kick', kick], ['Echo', echo], ['Plain', 'out[0] = in[0] * createParam;'], ['Pad', 'out[0] = 1;'], ['Seq', '// Steps.\nout.note = 60; out.gate = 1;']])
  const use = "const k = useMachine('Kick'); const e = useMachine('Echo');"
  const describeAt = (marked: string) => {
    const { entry } = find(marked, standardLibs, machines) ?? {}
    return entry ? [...entry.usages, entry.description] : null
  }
  const aboutKick = ['k({ ... })', 'Kick, a machine with no inputs and 1 output. A deep kick.']
  const aboutEcho = ['e([in[0], in[1]])', 'Echo, a machine with 2 inputs and 2 outputs. Repeats what comes in, darker each time']

  test('is described by its call, its channels and the first sentence about it', () => {
    expect(describeAt(`${use} out[0] = |k({ play: 1 });`)).toEqual(aboutKick)
    expect(describeAt(`${use} out[0] = e|(1);`)).toEqual(aboutEcho)
    expect(describeAt("const k = useMachine('Ki|ck');")).toEqual(aboutKick)
    expect(describeAt("const k = useMachine(|'Kick'")).toEqual(aboutKick)
    expect(describeAt(`${use} const o = { m: k }; out[0] = o.|m();`)).toEqual(['m({ ... })', aboutKick[1]!])
    expect(find(`${use} out[0] = |k();`, standardLibs, machines)).toMatchObject({ entry: { id: 'own machine Kick' }, span: { start: 69, end: 70 } })
    expect(describeAt("const drums = useMachine('|Beat');")).toEqual([
      'drums({ ... })',
      'Beat, a machine with no inputs and 1 output (signal). Plays a loop of four bars on four FM drums: a kick, a snare, a metal and a blip.',
    ])
  })

  test('is described with the names of its outputs', () => {
    expect(describeAt("const s = useMachine('S|eq');")).toEqual(['s()', 'Seq, a machine with no inputs and 2 outputs (note, gate). Steps.'])
    const describeCode = (code: string) => find("const m = useMachine('M|');", standardLibs, new Map([['M', code]]))!.entry.description
    expect(describeCode('cv.note = 1; out.mix = in[0]; cv.gate = 2;')).toBe('M, a machine with 1 input, 1 output (mix) and 2 cv outputs (note, gate).')
    expect(describeCode('cv.note = 1;')).toBe('M, a machine with no inputs and 1 cv output (note).')
  })

  test('is described with the names of its inputs, and so are these in its call', () => {
    const all = new Map([['Vca', 'const level = createParam(0, 1, 1); out[0] = in.signal * level;'], ['Mix', 'out[0] = in.a + in.b + in.c;']])
    const describeCode = (marked: string) => {
      const { usages, description } = find(marked, standardLibs, all)!.entry
      return [usages[0], description]
    }
    expect(describeCode("const v = useMachine('V|ca');")).toEqual(['v({ signal: in[0], ... })', 'Vca, a machine with 1 input (signal) and 1 output.'])
    expect(describeCode("const m = useMachine('M|ix');")).toEqual(['m({ a: in[0], b: in[1], ... })', 'Mix, a machine with 3 inputs (a, b, c) and 1 output.'])
    expect(describeCode("const v = useMachine('Vca'); out[0] = v({ sig|nal: 1 });")).toEqual(['signal', 'An input, which takes any number and is silent if it is not set.'])
    expect(describeCode("const v = useMachine('Vca'); out[0] = v({ lev|el: 1 });")).toEqual(['level', '0 to 1'])
  })

  test('is described with its pairs', () => {
    const echo = 'cv.sides = [1, 2]; out.dry = 1; out.signal = [in.signal[0], in.signal[1]]; cv.gate = in.duck;'
    const describeCode = (marked: string) => {
      const { entry } = find(marked, standardLibs, new Map([['Echo', echo]]))!
      return [...entry.usages, entry.description]
    }
    expect(describeCode("const e = useMachine('Ec|ho');")).toEqual([
      'e({ signal: [in[0], in[1]], duck: in[1] })',
      'Echo, a machine with 2 inputs (signal in stereo, duck), 2 outputs (dry, signal in stereo) and 2 cv outputs (sides in stereo, gate).',
    ])
    expect(describeCode("const e = useMachine('Echo'); const y = e({ sig|nal: 1 });")).toEqual(['signal', 'An input for a stereo sound, as in "[left, right]". A single number goes to both sides, and it is silent if it is not set.'])
  })

  test('of the user counts before a standard one', () => {
    expect(describeAt("const p = useMachine('P|ad');")).toEqual(['p()', 'Pad, a machine with no inputs and 1 output.'])
  })

  test('is still described with an error, but not without a machine of that name', () => {
    expect(describeAt("const p = useMachine('P|lain');")).toEqual(['p', 'Plain, a machine with errors.'])
    expect(describeAt("const p = useMachine('No|ne');")).toBeNull()
    expect(describeAt("const p = 'Ki|ck';")).toBeNull()
  })

  test('has params that are described in the braces of its call', () => {
    expect(describeAt(`${use} out[0] = k({ pl|ay: 1 });`)).toEqual(['play', 'Button. Starts a hit.'])
    expect(describeAt(`${use} out[0] = k({ play: 1, h|z: 50 });`)).toEqual(['hz', '30 to 90, step 5'])
    expect(describeAt(`${use} out[0] = k({ un|known: 1 });`)).toBeNull()
    expect(describeAt("const k = useMachine('Kick', { h|z: 50 });")).toEqual(['hz', '30 to 90, step 5'])
    expect(describeAt(`${use} const o = { h|z: 1 };`)).toBeNull()
    expect(describeAt(`${use} out[0] = k({ play: m|ax(1, 2) });`)?.[0]).toStartWith('max(')
  })

  test('has nothing to do with a member that is called the same', () => {
    expect(describeAt(`${use} const o = { |k: 1 };`)).toBeNull()
    expect(describeAt(`${use} const o = { k: 1 }; out[0] = o.|k;`)).toBeNull()
  })
})
