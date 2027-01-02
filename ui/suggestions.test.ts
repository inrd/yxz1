import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { renderMarkdown } from '../scripts/markdown'
import { compile, type Libs, type Machines } from '../compiler/compile'
import { standardLibs } from '../libs'
import { standardSources } from './code-sources'
import { createDocIndex } from './doc-index'
import { findSuggestions, type Suggestions } from './suggestions'

const readDocs = (page: string) => Bun.file(join(import.meta.dir, `../docs/${page}.md`)).text()
const readHeadings = async (page: string) => renderMarkdown(await readDocs(page), page).headings
const { names: entries } = createDocIndex(await readHeadings('reference'), await readHeadings('libs'), await readHeadings('machines'), [])

/** Finds what can stand at the `|`. */
function find(marked: string, isLib = false, libs: Libs = standardLibs, machines: Machines = standardSources.machines, machineName: string | null = null) {
  const offset = marked.indexOf('|')
  return findSuggestions(marked.replace('|', ''), offset, entries, { libs, machines }, { libName: isLib ? 'Open lib' : null, machineName })
}

function listNames(marked: string, isLib = false): string[] {
  return find(marked, isLib)!.items.map(({ name }) => name)
}

/** Only what the patch declares, with what is said about it. */
function listOwn(marked: string): string[] {
  return find(marked)!.items.filter(({ entry }) => !entry).map(({ name, detail }) => `${name}: ${detail}`)
}

describe('in a lib', () => {
  test('suggests "export", and what can follow it', () => {
    expect(listNames('|', true)).toEqual(['const', 'fn', 'export'])
    expect(listNames('fn f(z) { z.write(1); } ex|', true)).toEqual(['const', 'fn', 'export'])
    expect(listNames('export |', true)).toEqual(['const', 'fn'])
    expect(listNames('const a = 1; export fn f() { return a; } export c|', true)).toEqual(['const', 'fn'])
    expect(listNames('fn f() { |', true)).not.toContain('export')
    // A patch exports nothing.
    expect(listNames('export |')).toEqual([])
  })

  test('leaves out what only a patch has, or a function', () => {
    const inConstant = listNames('const c = 1; const a = |', true)
    expect(inConstant).toEqual(expect.arrayContaining(['c', 'fn', 'samplerate', 'sin']))
    const inFunction = listNames('fn f(x) { const a = |', true)
    expect(inFunction).toEqual(expect.arrayContaining(['x', 'createZbuf', 'createTable', 'noise', 'sin']))
    for (const name of ['in', 'createParam', 'createButton', 'createParamTable', 'createParamMatrix', 'createParamCurve', 'createAudioFile', 'createScope']) {
      expect(inConstant).not.toContain(name)
      expect(inFunction).not.toContain(name)
    }
    for (const name of ['createZbuf', 'createDelays', 'createTimer', 'createTable', 'noise']) expect(inConstant).not.toContain(name)
    expect(listNames('fn f(x) { |', true)).toEqual(expect.arrayContaining(['let', 'const', 'if', 'for', 'return', 'x']))
    expect(listNames('fn f(x) { |', true)).not.toContain('out')
  })
})

describe('for a panel', () => {
  const start = "const a = createParam(0, 1, 0); const wave = createParam({ choices: ['x', 'y'] }); const view = createScope(); const k = 1; "

  test('suggests it as a statement of a patch', () => {
    expect(listNames('pan|')).toContain('panel')
    for (const marked of ['out[0] = |', 'fn f() { |', 'if (1) { |']) expect(listNames(marked)).not.toContain('panel')
    expect(listNames('|', true)).not.toContain('panel')
  })

  test.each([
    ['panel({ |', ['color', 'background', 'big', 'rows']],
    ["panel({ color: 'red', | rows: [[a]] });", ['background', 'big']],
    ["panel({ background: '|' });", ['glow', 'fade', 'slant']],
    ['panel({ rows: [[|]] });', ['a', 'wave', 'view']],
    ['panel({ big: [a], rows: [[a, |], [view]] });', ['wave']],
    ['panel({ big: [|] });', ['a']],
    ['panel({ rows: [|] });', []],
  ])('suggests what fits %j', (marked, names) => {
    expect(listNames(start + marked)).toEqual(names)
  })
})

test.each([
  ['// in| a comment'],
  ['a = 1; // |'],
  ['a = 12|;'],
  ['a = 1.|'],
  ['a = 1e|'],
  ['a = 4x|'],
  ["a = b == 'lo|"],
  ["a = b['lo|"],
  ["a = b['lo|'];"],
  ["a = b == 'lo|w';"],
  ["a = b == 'band pa|"],
  ["a = b == 'band pa|ss';"],
  ['a = sam|ple;'],
  ['a +|= 1;'],
])('finds nothing at all in %j', (marked) => {
  expect(find(marked)).toBeNull()
})

test.each([
  ['const |'],
  ['let na|'],
  ['const { lo|'],
  ['const { low, hi|'],
  ['fn |'],
  ['fn na|'],
  ['fn f(|'],
  ['fn f(x, cu|'],
  ['fn f({ ga|'],
  ['fn f({ ga: g|'],
  ['fn f({ a, ga: g|'],
  ['const f = fn(x|'],
  ['for (let i|'],
  ['for (let i = 0; i|'],
  ['for (let i = 0; i < 4; i|'],
  ['for (const x o|'],
  ['a = b |'],
  ['a = 1 |'],
  ['a = (b) |'],
  ['const a = 1 ou|'],
])('suggests nothing in %j, where no name that exists can be', (marked) => {
  expect(find(marked)!.items).toEqual([])
})

test('tells which part is typed', () => {
  expect(find('out[0] = sam|;')).toMatchObject({ start: 9, typed: 'sam', isShort: false })
  expect(find('out[0] = |;')).toMatchObject({ start: 9, typed: '' })
  expect(find('z.re|')).toMatchObject({ start: 2, typed: 're', isShort: true })
})

test('describes a name of the language by its entry', () => {
  const entry = entries.find(({ name }) => name === 'tanh')!
  expect(find('out[0] = ta|')!.items).toContainEqual({ name: 'tanh', detail: entry.description, entry })
})

test('a statement starts with a keyword, an output, or what it can change', () => {
  expect(listNames('|')).toEqual(['out', 'cv', 'let', 'const', 'fn', 'if', 'for', 'oversample', 'panel'])
  const before = 'const p = createParam(0, 1, 0); const c = 1; let l = 2; const z = createZbuf(); fn f(x) { return x; }'
  expect(listOwn(`${before} |`)).toEqual(['l: let', 'z: zbuf'])
  // One that gives no value is only there to be called.
  expect(listOwn('fn f(t, x) { t.write(0, x); if (x) return; } |')).toEqual(['f: fn(t, x)'])
  const short = 'fn a(t, x) => t.write(0, x); fn b(t) => a(t, 1); const c = fn(o) => o.restart(1);'
  expect(listOwn('fn j(row, i) => row.show(i); |')).toEqual(['j: fn(row, i)'])
  expect(listOwn(`${short} fn d(t) => t.read(0); fn e(a, t) => a(t); fn g(t) => d(t); fn h(t) => h(t); fn i(x) => x; |`)).toEqual([
    'a: fn(t, x)',
    'b: fn(t)',
    'c: fn(o)',
  ])
  expect(listOwn('const c = createParamCurve(0, 1, [[0, 0], [1, 1]]); const m = createParamMatrix(2, 2, 0, 1, 0); |')).toEqual(['c: curve'])
  expect(listOwn('fn f(t, x) { |')).toEqual(['t: argument', 'x: argument'])
  expect(listOwn('fn f(x, { min: low, max: high = |')).toEqual(['x: argument', 'low: argument'])
  expect(listOwn('fn f(x, { a: b = x ? 1 : |')).toEqual(['x: argument'])
})

test('only a function has "return", and only the patch itself declares functions', () => {
  expect(listNames('fn f() { |')).toEqual(['let', 'const', 'return', 'if', 'for', 'oversample'])
  expect(listNames('for (let i = 0; i < 4; i++) { |')).toEqual(['out', 'cv', 'let', 'const', 'if', 'for', 'oversample'])
  for (const start of ['if (x) { |', 'if (x) |', 'if (x) { } else { if (x) { |']) expect(listNames(`fn f(x) { ${start}`)).toContain('return')
  for (const start of ['for (const y of x) { |', 'for (const y of x) { if (y) { |']) expect(listNames(`fn f(x) { ${start}`)).not.toContain('return')
  expect(listNames('for (|')).toEqual(['let', 'const'])
})

test('an "oversample" can have what a branch can, except for "return"', () => {
  for (const start of ['oversample (4) { |', 'oversample (4) |', "oversample (4, { filter: 'lowLatency' }) { |", "oversample (4, { filter: 'lowLatency' }) |", 'oversample (4) { oversample (2) { |']) {
    expect(listNames(start)).toEqual(['out', 'cv', 'let', 'const', 'if', 'for', 'oversample'])
    expect(listNames(`fn f() { ${start}`)).toEqual(['let', 'const', 'if', 'for', 'oversample'])
  }
  expect(listNames('fn f() { oversample (4) { if (samplerate) { |')).not.toContain('return')
  expect(listNames('fn f() { oversample (4) { const g = fn(x) { |')).toContain('return')
  expect(listNames('oversample (4) { const a = |')).toContain('createZbuf')
  for (const name of ['createParam', 'useLib', 'useMachine']) expect(listNames('oversample (4) { const a = |')).not.toContain(name)
  expect(listNames('if (tempo) { } oversample (2) if (tempo) { } |')).toContain('else')
  expect(listNames('oversample (2) { if (tempo) { } } |')).not.toContain('else')
})

test('the amount of an "oversample" is a value', () => {
  expect(listOwn('const amount = 4; oversample (|')).toEqual(['amount: const'])
  expect(listOwn('const amount = 4; const low = 1; oversample (amount, { filter: |')).toEqual(['amount: const', 'low: const'])
})

test('an "oversample" can only use memory from inside, and read tables', () => {
  const outside = 'let y = 0; const z = createZbuf(); const zs = createZbufs(2); const d = createDelay(9); const t = createTimer(); const table = createTable(4); const m = createParamMatrix(2, 2, 0, 1, 0);'
  expect(listOwn(`${outside} oversample (4) { const inside = createZbuf(); y = |`)).toEqual(expect.arrayContaining(['inside: zbuf', 'table: table', 'm: matrix', 'y: let']))
  for (const name of ['z', 'zs', 'd', 't']) expect(listNames(`${outside} oversample (4) { y = |`)).not.toContain(name)
  expect(listOwn(`${outside} oversample (4) { const inside = createZbuf(); const own = createTable(2); |`).toSorted()).toEqual(['inside: zbuf', 'own: table', 'y: let'])
  expect(listNames(`${outside} oversample (4) { const z = createZbuf(); oversample (2) { y = |`)).not.toContain('z')
  expect(listNames(`${outside} oversample (4) { y = table.|`)).toEqual(['read', 'length'])
  expect(listNames(`${outside} oversample (4) { table.|`)).toEqual([])
  expect(listNames(`${outside} oversample (4) { const own = createTable(2); own.|`)).toEqual(['write'])
  expect(listNames(`${outside} oversample (4) { } table.|`)).toEqual(['write'])
})

test('a branch can have what the code around it can, except for functions and params', () => {
  for (const start of ['if (in[0]) { |', 'if (in[0]) |', 'if (in[0]) { } else { |', 'if (in[0]) { } else |', 'if (in[0]) { } else if (in[1]) { |']) {
    expect(listNames(start)).toEqual(['out', 'cv', 'let', 'const', 'if', 'for', 'oversample'])
  }
  expect(listNames('if (in[0]) { const a = |')).toContain('createZbuf')
  for (const name of ['createParam', 'createButton', 'createParamTable', 'createParamMatrix', 'createParamCurve', 'createAudioFile', 'createScope']) {
    expect(listNames('const a = |')).toContain(name)
    expect(listNames('if (in[0]) { const a = |')).not.toContain(name)
  }
  expect(listOwn('let a = 1; if (a) { let b = 2; | } let c = 3;')).toEqual(['b: let', 'a: let'])
  expect(listOwn('let a = 1; if (a) { let b = 2; } else { let c = 3; |')).toEqual(['c: let', 'a: let'])
  expect(listOwn('let a = 1; if (a) { let b = 2; } |')).toEqual(['a: let'])
})

test.each([
  ['if (a) { } |', true],
  ['if (a) { } el|', true],
  ['if (a) b = 1; |', true],
  ['if (a) { } else if (b) { } |', true],
  ['fn f(x) { if (x) { } |', true],
  ['if (a) if (b) c = 1; else c = 2; |', true],
  ['for (let i = 0; i < 4; i++) if (a) b = 1; |', true],
  ['|', false],
  ['if (a) { |', false],
  ['if (a) { b = 1; |', false],
  ['if (a) { } b = 1; |', false],
  ['if (a) { } else { } |', false],
  ['if (a) { } else { if (b) c = 1; } |', false],
  ['if (a) { } else |', false],
  ['for (let i = 0; i < 4; i++) { if (a) b = 1; } |', false],
])('suggests "else" only behind a branch: %j', (marked, isSuggested) => {
  expect(listNames(marked).includes('else')).toBe(isSuggested)
})

test('a value can be anything but an output, a keyword or a creator', () => {
  const names = listNames('out[0] = |')
  expect(names).toContain('in')
  expect(names).toContain('pi')
  expect(names).toContain('tanh')
  expect(names).toContain('fn')
  for (const name of ['out', 'cv', 'let', 'return', 'if', 'else', 'for', 'createZbuf', 'createParam', 'curve']) expect(names).not.toContain(name)
})

test.each([
  ['out[|'],
  ['out[0] = tanh(|'],
  ['out[0] = min(1, |'],
  ['out[0] = 1 + |'],
  ['out[0] = -|'],
  ['out[0] = 1 ? |'],
  ['out[0] = 1 ? 2 : |'],
  ['out[0] += |'],
  ['const a = [|'],
  ['const o = { a: 1 }; out[0] = o[|'],
  ["const o = { a: 1 }; out[0] = o['a'] + o[|"],
  ['const a = [1, |'],
  ['const a = { b: |'],
  ['fn f({ a = |'],
  ['fn f(x) => |'],
  ['fn f(x) { return |'],
  ['if (|'],
  ['if (a) b = 1; else if (a > |'],
  ['for (let i = |'],
  ['for (let i = 0; i < |'],
  ['for (const x of |'],
])('suggests values in %j', (marked) => {
  expect(listNames(marked)).toContain('tanh')
})

test('suggests creators where a declaration gives a value', () => {
  expect(listNames('const a = |')).toContain('createParam')
  expect(listNames('const a = |')).toContain('createZbuf')
  expect(listNames('fn f(x) { const a = |')).toContain('createZbuf')
  // Where it is an error.
  expect(listNames('fn f(x) { const a = |')).not.toContain('createParam')
  expect(listNames('for (let i = 0; i < 4; i++) { const a = |')).not.toContain('createParam')
  expect(listNames('const a = 1 + |')).not.toContain('createZbuf')
  expect(listNames('a = |')).not.toContain('createZbuf')
  expect(listNames('const { a } = |')).not.toContain('createZbuf')
})

test('suggests "makeList" wherever a value can stand', () => {
  for (const marked of ['const a = |', 'a = 1 + |', 'for (const x of |', 'fn f(list) => |', 'fn f(list) { return |', 'a = reverse(|']) {
    expect(listNames(marked)).toContain('makeList')
  }
  expect(listNames('export const a = |', true)).toContain('makeList')
  expect(listNames('const a = makeList(4, fn(i) => |')).toContain('i')
})

test('suggests "useLib" where a declaration of the patch or the lib can take a lib', () => {
  for (const isLib of [false, true]) {
    expect(listNames('const a = |', isLib)).toContain('useLib')
    expect(listNames('const { a } = |', isLib)).toContain('useLib')
    expect(listNames('fn f() { const a = |', isLib)).not.toContain('useLib')
    expect(listNames('const a = 1 + |', isLib)).not.toContain('useLib')
  }
  expect(listNames('out[0] = |')).not.toContain('useLib')
  // What it uses stays private.
  expect(listNames('export const a = |', true)).not.toContain('useLib')
  expect(listNames('export const { a, b } = |', true)).not.toContain('useLib')
  expect(listNames('export const a = 1; const b = |', true)).toContain('useLib')
})

test('suggests "curve" as a level of "segments" only', () => {
  expect(listNames('a = segments(t, |')).toContain('curve')
  expect(listNames('a = segments(t, 1 + |')).not.toContain('curve')
})

test('a function cannot use the channels', () => {
  for (const body of ['{ return |', '{ const y = |', '=> |', '{ for (let i = 0; i < 4; i++) { const y = |']) {
    expect(listNames(`fn f(x) ${body}`)).not.toContain('in')
  }
  for (const name of ['out', 'cv']) expect(listNames('fn f(x) { | }')).not.toContain(name)
  expect(listNames('out[0] = |')).not.toContain('cv')
})

test('tells what the patch declares', () => {
  const code = `
const p = createParam(0, 1, 0);
const z = createZbuf();
const d = createDelay(9);
const t = createTimer();
let l = 1;
const c = 2;
const { m, n } = o;
fn f(x, { ms, gain = 1 }) { return x; }
const g = fn(x) => x;
out[0] = |`
  expect(listOwn(code)).toEqual([
    'p: param', 'z: zbuf', 'd: delay', 't: timer', 'l: let', 'c: const', 'm: const', 'n: const', 'f: fn(x, { ms, gain })', 'g: fn(x)',
  ])
})

test('a name exists from the end of its declaration on', () => {
  expect(listOwn('const a = 1; const b = |; const c = 3;')).toEqual(['a: const'])
  expect(listOwn('fn f(x) { return | } fn g(x) { return x; }')).toEqual(['x: argument'])
})

test('a function sees its arguments, and of what is outside only what it can use', () => {
  const before = 'const p = createParam(0, 1, 0); const c = 1; let l = 2; const z = createZbuf();'
  expect(listOwn(`${before} fn f(x, { ms, gain = 1 }) { const y = 1; return |`)).toEqual([
    'x: argument', 'ms: argument', 'gain: argument', 'y: const', 'p: param', 'c: const',
  ])
  expect(listOwn(`${before} const f = fn(x) => |`)).toEqual(['x: argument', 'p: param', 'c: const'])
  expect(listOwn(`${before} fn f(x) { return x; } out[0] = |`)).not.toContain('x: argument')
})

test('an inner name hides an outer one', () => {
  expect(listOwn('const a = 1; fn f(a) { return |')).toEqual(['a: argument'])
  expect(listOwn('const a = 1; fn f(x) { let a = 2; return fn(y) => |')).toEqual(['y: argument', 'x: argument'])
})

test('the default of an option can use the arguments before it', () => {
  expect(listOwn('fn f(x, { ms, max = |')).toEqual(['x: argument', 'ms: argument'])
})

test('a loop has a name of its own', () => {
  expect(listOwn('for (let i = 0; i < 4; i++) { const a = |')).toEqual(['i: counter'])
  expect(listOwn('for (let i = 0; i < 4; i++) out[i] = |')).toEqual(['i: counter'])
  expect(listOwn('const L = [1]; for (const x of L) { out[0] += |')).toEqual(['x: const', 'L: const'])
  expect(listOwn('for (let i = 0; i < 4; i++) { } out[0] = |')).toEqual([])
})

test.each([
  // What is open around the cursor is closed for the parser.
  ['fn f(abc) => tanh(abc * (1 + |', 'abc'],
  ['fn f(abc) => abc > 0 ? |', 'abc'],
  ['fn f(abc) => abc > 0 ? (abc < 1 ? |', 'abc'],
  ['fn f(abc) => abc > 0 ? 1 : |', 'abc'],
  ['fn f(abc) { return g({ a: 1, b: [1, |', 'abc'],
  ['fn f(abc) { return { |', 'abc'],
  ['const f = fn(abc) { const y = min(1, |', 'abc'],
  ['a = map([1], fn(abc) => |', 'abc'],
  // Errors elsewhere do not matter.
  ['const a = ; const abc = 1; b = * 2; out[0] = |', 'abc'],
  ['fn f(abc) { const y = (1 + ; return |', 'abc'],
  ['const abc = 1; } ) out[0] = ; out[1] = |', 'abc'],
  // Nothing is assigned yet.
  ['for (let abc = 0; abc < 2; abc++) out[|', 'abc'],
  ['if (1) for (let abc = 0; abc < 2; abc++) out[1 + |', 'abc'],
])('finds in %j the name "%s"', (marked, name) => {
  expect(listNames(marked)).toContain(name)
})

test.each([
  ['const z = createZbuf(); out[0] = z.|', ['read']],
  ['const z = createZbuf(); z.|', ['write']],
  ['const d = createDelay(9); d.wr|', ['write']],
  ['const d = createDelay(9); out[0] = d.|', ['read', 'length']],
  ['const t = createTimer(); t.|', ['restart']],
  ['const t = createTimer(); out[0] = 1 + t.|', ['read']],
  ['const t = createTable(4); t.|', ['write']],
  ['const t = createParamTable(4, 0, 1, 0); a = t.|', ['read', 'length']],
  ['const t = createParamTable(4, 0, 1, 0); t.|', ['show']],
  ['const m = createParamMatrix(2, 2, 0, 1, 0); a = m.|', ['mix', 'read']],
  ['const m = createParamMatrix(2, 2, 0, 1, 0); const { l } = m.|', ['mix', 'read']],
  ['const m = createParamMatrix(2, 2, 0, 1, 0); m.|', []],
  ['const c = createParamCurve(0, 1, [[0, 0], [1, 1]]); a = c.|', ['read']],
  ['const f = createAudioFile(); a = f[0].|', ['read', 'length']],
  ['const f = createAudioFile(); a = f.|', ['length']],
  ['const f = createAudioFile(); f.|', ['show']],
  ['const f = createAudioFiles(4); a = f.|', ['length']],
  ['const f = createAudioFiles(4); f.|', ['show']],
  ['const f = createAudioFiles(4); a = f[in[0]].|', ['length']],
  ['const f = createAudioFiles(4); f[0].|', []],
  ['const f = createAudioFiles(4); a = f[in[0]][1].|', ['read', 'length']],
  ['const f = createAudioFiles(4); f[0][1].|', []],
  ['const c = createParamCurve(0, 1, [[0, 0], [1, 1]]); c.|', ['show']],
  ['const v = createScope(); v.|', ['write']],
  ['const v = createScope(); a = v.|', []],
  ['const v = createScope(); if (1) { v.|', ['write']],
  ['const v = createScope(); oversample (2) { v.|', ['write']],
  ['const v = createScope(); fn f(x) { v.|', []],
  ['const m = createParamMatrix(2, 2, 0, 1, 0); fn f(x) { return m.|', []],
  ['const t = createTable(4); t.write(0, t.|', ['read', 'length']],
  ['const t = createTable(4); fn f(x) { return t.|', []],
  ['fn f(x) { const z = createZbuf(); z.|', ['write']],
  ['const zs = createZbufs(2); out[0] = zs.|', ['length']],
  ['const zs = createZbufs(2); out[0] = zs[0].|', ['read']],
  ['const zs = createZbufs(2); zs[0].|', ['write']],
  ['const ds = createDelays([9]); out[0] = ds[ds.length - 1].|', ['read', 'length']],
  ['const ds = createDelays([9]); const l = [0]; ds[l[0]].wr|', ['write']],
  ['const ds = createDelays([9]); out[0] = ds[0].read(ds[0].|', ['read', 'length']],
  ['const ds = createDelays([9]); for (const d of ds) out[0] += d.|', ['read', 'length']],
  ['const ds = createDelays([9]); for (let i = 0; i < ds.length; i++) ds[i].|', ['write']],
  ['const ds = createDelays([9]); for (let i = 0; i < ds.|', ['length']],
  ['const ts = createTables(2, 4); out[0] = ts.|', ['length']],
  ['const ts = createTables(2, 4); out[0] = ts[in[0]].|', ['read', 'length']],
  ['const ts = createTables(2, 4); ts[in[0]].|', ['write']],
  ['const ts = createTables(2, 4); let y = 0; oversample (2) { y = ts[0].|', ['read', 'length']],
  ['const ts = createTables(2, 4); let y = 0; oversample (2) { ts[0].|', []],
  ['const ds = createDelays([9]); for (const d of ds) d.|', ['write']],
  ['const ds = createDelays([9]); for (const d of ds) { d.|', ['write']],
  ['if (1) for (const x of [1]) { const ds = createDelays([9]); if (x) ds[0].|', ['write']],
  ['const ds = createDelays([9]); for (const d of [1]) out[0] += d.|', []],
  // It cannot be used there.
  ['const ds = createDelays([9]); fn f(x) { return ds[0].|', []],
  ['const z = createZbuf(); fn f(x) { z.|', []],
  ['const o = { low: 1, high: { a: 2 } }; out[0] = o.|', ['low', 'high']],
  ['const o = { low: 1, high: { a: 2 } }; out[0] = o.high.|', ['a']],
  ['const o = { low: 1, high: { a: 2 } }; out[0] = o.low.|', []],
  // Only the compiler knows which member it is.
  ["const o = { low: 1, high: { a: 2 } }; out[0] = o['high'].|", []],
  ['fn f(x) { const low = x; return { low, high: 1 }; } const o = f(1); out[0] = o.|', ['low', 'high']],
  ['const f = fn(x) => { low: x }; const o = { a: f(1) }; out[0] = o.a.|', ['low']],
  // The inner "f" is another one than the one that the object is from.
  ['fn f(x) { return { low: x }; } const o = f(1); const g = fn(f) => o.|', ['low']],
  // It can be any kind of memory.
  ['fn f(x) { return x.|', ['read', 'length', 'mix']],
  ['fn f(x) { return x[0].|', ['read', 'length', 'mix']],
  ['fn f(x) { x.|', ['write', 'restart', 'show']],
  ['fn f(x) { x[0].wr|', ['write', 'restart', 'show']],
  ['fn f(x) { return x.a.|', []],
  // What cannot be told.
  ['const c = 1; out[0] = c.|', []],
  ['out[0] = unknown.|', []],
  ['out[0] = f(1).|', []],
  ['out[0] = f(1).a.|', []],
  ['const l = [{ a: 1 }]; out[0] = l[0].|', []],
])('suggests after the dot in %j %j', (marked, names) => {
  expect(listNames(marked)).toEqual(names)
})

const ofBin = ['index', 'frequency', 'level', 're', 'im', 'read']
const ofOtherBin = ['level', 're', 'im']
const ofArgument = ['read', 'length', 'mix']

test.each([
  // The function stands in the call.
  ['out[0] = spectral(in[0], fn(bin) => bin.|', ofBin],
  ['out[0] = spectral(in[0], fn(b) => b.|', ofBin],
  ['out[0] = spectral(in[0], fn(bin) => bin.le| > 1 ? 1 : 0, { size: 2048 });', ofBin],
  ['out[0] = spectral(in[0], fn(bin) => bin.|);\nout[1] = 0;', ofBin],
  ['out[0] = spectral(in[0], fn(bin) => ({ re: bin.|', ofBin],
  ['out[0] = spectral(in[0], fn(bin) { const a = bin.|\n return a; });', ofBin],
  ['out[0] = spectral(in[0], fn(bin) { if (bin.|', ofBin],
  ['out[0] = 1 + min(1, spectral(in[0], fn(bin) => tanh(bin.|', ofBin],
  ['out[0] = spectral(in[0], fn(bin) { const f = fn(x) => bin.|', ofBin],
  ['fn f(x) => spectral(x, fn(bin) => bin.|', ofBin],
  ['out[0] = spectral([in[0], in[1]], fn(carrier, voice) => carrier.|', ofBin],
  ['out[0] = spectral([in[0], in[1]], fn(carrier, voice) => voice.|', ofBin],
  ['out[0] = spectral([in[0], in[1]], fn(carrier, voice) => carrier.level * voice.|', ofBin],
  // It has a name, and is used before or after the cursor.
  ['fn freeze(bin) => bin.|\nout[0] = spectral(in[0], freeze);', ofBin],
  ['fn freeze(bin) { return bin.| }\nout[0] = spectral(in[0], freeze, { size: 4096 });', ofBin],
  ['fn freeze(bin) { const a = tanh(bin.|\n return { re: a, im: 0 }; }\nout[0] = spectral(in[0], freeze);', ofBin],
  ['const freeze = fn(bin) => bin.|;\nout[0] = spectral(in[0], freeze);', ofBin],
  ['fn mix(a, b) => b.|;\nfn both(x, y) => spectral([x, y], mix);', ofBin],
  ['out[0] = spectral(in[0], freeze); fn freeze(bin) => bin.|', ofBin],
  // Another bin.
  ['out[0] = spectral(in[0], fn(bin) => bin.read(bin.|', ofBin],
  ['out[0] = spectral(in[0], fn(bin) => bin.read(max(bin.index - 1, 0)).|', ofOtherBin],
  ['out[0] = spectral(in[0], fn(bin) { const other = bin.read(1); return other.|', ofOtherBin],
  ['out[0] = spectral(in[0], fn(bin) { const other = bin; return other.|', ofBin],
  ['out[0] = spectral(in[0], fn(bin) { const { level, | } = bin.read(1);', ['re', 'im']],
  // A member is a number, and nothing changes a bin.
  ['out[0] = spectral(in[0], fn(bin) => bin.level.|', []],
  ['out[0] = spectral(in[0], fn(bin) { bin.|', []],
  // Any other argument.
  ['fn freeze(bin) => bin.|\nout[0] = spectral(in[0], other);', ofArgument],
  ['fn f(x) => x.|\nout[0] = spectral(f(in[0]), fn(bin) => 1);', ofArgument],
  ['out[0] = spectral(in[0], fn(bin, { x }) => x.|', ofArgument],
  ['out[0] = spectral(in[0], fn(bin) { const f = fn(bin) => bin.|', ofArgument],
  ['fn f(x) => x.read(1).|', []],
])('suggests of a bin in %j %j', (marked, names) => {
  expect(listNames(marked)).toEqual(names)
})

test.each([
  ['bin', ofBin],
  ['bin.read(1)', ofOtherBin],
])('a bin has the members that the compiler gives "%s"', (owner, names) => {
  const [diagnostic] = compile(`out[0] = spectral(in[0], fn(bin) => ${owner}.unknown);`).diagnostics
  const [, listed] = diagnostic!.message.split(' It has ')
  expect(Array.from(listed!.matchAll(/"(\w+)"/g), ([, name]) => name!).sort()).toEqual([...names].sort())
})

test('describes the members of a bin, with the entry of "spectral"', () => {
  const entry = entries.find(({ name }) => name === 'spectral')!
  expect(find('out[0] = spectral(in[0], fn(bin) => bin.|')!.items).toContainEqual({ name: 're', detail: 'The real part of the bin', entry })
})

test('a method leads to the entry of what it belongs to', () => {
  const entry = entries.find(({ name }) => name === 'createDelay')!
  expect(find('const d = createDelay(9); out[0] = d.|')!.items).toEqual([
    { name: 'read', detail: 'delay', entry },
    { name: 'length', detail: 'delay', entry },
  ])
  const listEntry = entries.find(({ name }) => name === 'createZbufs')!
  expect(find('const zs = createZbufs(2); for (const z of zs) z.|')!.items).toEqual([{ name: 'write', detail: 'zbuf', entry: listEntry }])
  expect(find('const zs = createZbufs(2); out[0] = zs.|')!.items).toEqual([{ name: 'length', detail: 'zbufs', entry: listEntry }])
})

describe('of a lib', () => {
  const own = `
fn getFactor(hz) { return hz; }
const HIDDEN = 1;
fn split(x) { return { low: x, high: 1 }; }
export const BRIGHT = 4000;
export const bands = split(2);
export const curves = { soft: 1, sharp: { knee: 2 } };
export fn lowpass(x, { hz = 100 }) => getFactor(hz) * x;
export fn fill(t, x) { t.write(0, x); }`
  const libs = new Map([...standardLibs, ['My libs (old), 2', own], ['Älter // 2', 'export fn f() => 1;']])
  const describeAll = (marked: string, all: Libs = libs) => find(marked, false, all)!.items.map(({ name, detail }) => `${name}: ${detail}`)
  const exported = ['BRIGHT: const', 'bands: const', 'curves: const', 'lowpass: fn(x, { hz })', 'fill: fn(t, x)']
  const use = "const my = useLib('My libs (old), 2');"

  test('suggests what it exports after the dot, and nothing private', () => {
    expect(describeAll(`${use} out[0] = my.|`)).toEqual(exported)
    expect(describeAll(`${use} fn f(x) { return my.lo|`)).toEqual(exported)
    expect(describeAll("const filters = useLib('std_filters'); out[0] = filters.|")).toEqual([
      'lpf1: fn(x, hz)', 'hpf1: fn(x, hz)', 'allpass: fn(x, hz)', 'svf: fn(x, hz, { resonance, drive })', 'lpf4: fn(x, hz)', 'hpf4: fn(x, hz)', 'splitBands: fn(x, freqs)', 'ladder: fn(x, hz, { resonance, drive, keepBass })', 'diodeLadder: fn(x, hz, { resonance, drive, keepBass })', 'sallenKeyLow: fn(x, hz, { resonance, drive })', 'sallenKeyHigh: fn(x, hz, { resonance, drive })', 'comb: fn(x, hz, { feedback, damping, drive })', 'hilbert: fn(x)', 'freqShift: fn(x, hz)', 'lowpassGate: fn(x, level, { decay, resonance, mode })', 'biquad: fn(x, hz, { type, q, gain })', 'rawBiquad: fn(x, { b0, b1, b2, a1, a2 })', 'dcBlocker: fn(x)',
    ])
    expect(describeAll("const o = { osc: useLib('std_osc') }; out[0] = o.osc.|")).toContain('sine: fn(hz, { phase, reset, sync, syncTo })')
    expect(describeAll("const osc = useLib('std_osc'); const o = osc; out[0] = o.|")).toContain('sine: fn(hz, { phase, reset, sync, syncTo })')
  })

  test('goes on with the members of an object that it exports', () => {
    expect(describeAll(`${use} out[0] = my.curves.|`)).toEqual(['soft: ', 'sharp: '])
    expect(describeAll(`${use} out[0] = my.curves.sharp.|`)).toEqual(['knee: '])
    expect(describeAll(`${use} out[0] = my.bands.|`)).toEqual(['low: ', 'high: '])
    expect(describeAll(`${use} out[0] = my.BRIGHT.|`)).toEqual([])
    expect(describeAll(`${use} out[0] = my.HIDDEN.|`)).toEqual([])
  })

  const inBraces = (names: string, rest = "useLib('std_filters');") => describeAll(`const { ${names} } = ${rest}`)

  test('suggests in the braces what is not there yet', () => {
    expect(inBraces('|')).toEqual(['lpf1: fn(x, hz)', 'hpf1: fn(x, hz)', 'allpass: fn(x, hz)', 'svf: fn(x, hz, { resonance, drive })', 'lpf4: fn(x, hz)', 'hpf4: fn(x, hz)', 'splitBands: fn(x, freqs)', 'ladder: fn(x, hz, { resonance, drive, keepBass })', 'diodeLadder: fn(x, hz, { resonance, drive, keepBass })', 'sallenKeyLow: fn(x, hz, { resonance, drive })', 'sallenKeyHigh: fn(x, hz, { resonance, drive })', 'comb: fn(x, hz, { feedback, damping, drive })', 'hilbert: fn(x)', 'freqShift: fn(x, hz)', 'lowpassGate: fn(x, level, { decay, resonance, mode })', 'biquad: fn(x, hz, { type, q, gain })', 'rawBiquad: fn(x, { b0, b1, b2, a1, a2 })', 'dcBlocker: fn(x)'])
    expect(inBraces('lpf1, | ')).toEqual(['hpf1: fn(x, hz)', 'allpass: fn(x, hz)', 'svf: fn(x, hz, { resonance, drive })', 'lpf4: fn(x, hz)', 'hpf4: fn(x, hz)', 'splitBands: fn(x, freqs)', 'ladder: fn(x, hz, { resonance, drive, keepBass })', 'diodeLadder: fn(x, hz, { resonance, drive, keepBass })', 'sallenKeyLow: fn(x, hz, { resonance, drive })', 'sallenKeyHigh: fn(x, hz, { resonance, drive })', 'comb: fn(x, hz, { feedback, damping, drive })', 'hilbert: fn(x)', 'freqShift: fn(x, hz)', 'lowpassGate: fn(x, level, { decay, resonance, mode })', 'biquad: fn(x, hz, { type, q, gain })', 'rawBiquad: fn(x, { b0, b1, b2, a1, a2 })', 'dcBlocker: fn(x)'])
    expect(inBraces('lpf1, hp|, allpass')).toEqual(['hpf1: fn(x, hz)', 'svf: fn(x, hz, { resonance, drive })', 'lpf4: fn(x, hz)', 'hpf4: fn(x, hz)', 'splitBands: fn(x, freqs)', 'ladder: fn(x, hz, { resonance, drive, keepBass })', 'diodeLadder: fn(x, hz, { resonance, drive, keepBass })', 'sallenKeyLow: fn(x, hz, { resonance, drive })', 'sallenKeyHigh: fn(x, hz, { resonance, drive })', 'comb: fn(x, hz, { feedback, damping, drive })', 'hilbert: fn(x)', 'freqShift: fn(x, hz)', 'lowpassGate: fn(x, level, { decay, resonance, mode })', 'biquad: fn(x, hz, { type, q, gain })', 'rawBiquad: fn(x, { b0, b1, b2, a1, a2 })', 'dcBlocker: fn(x)'])
    // Without the comma that has to follow.
    expect(inBraces('| lpf1')).toEqual(['hpf1: fn(x, hz)', 'allpass: fn(x, hz)', 'svf: fn(x, hz, { resonance, drive })', 'lpf4: fn(x, hz)', 'hpf4: fn(x, hz)', 'splitBands: fn(x, freqs)', 'ladder: fn(x, hz, { resonance, drive, keepBass })', 'diodeLadder: fn(x, hz, { resonance, drive, keepBass })', 'sallenKeyLow: fn(x, hz, { resonance, drive })', 'sallenKeyHigh: fn(x, hz, { resonance, drive })', 'comb: fn(x, hz, { feedback, damping, drive })', 'hilbert: fn(x)', 'freqShift: fn(x, hz)', 'lowpassGate: fn(x, level, { decay, resonance, mode })', 'biquad: fn(x, hz, { type, q, gain })', 'rawBiquad: fn(x, { b0, b1, b2, a1, a2 })', 'dcBlocker: fn(x)'])
    expect(inBraces('|', "useLib('My libs (old), 2');")).toEqual(exported)
    expect(inBraces('lpf1 |')).toEqual([])
  })

  test('finds the lib behind the braces, whatever else is there', () => {
    expect(inBraces('|', "useLib('std_osc')")).toContain('sine: fn(hz, { phase, reset, sync, syncTo })')
    expect(inBraces('|', "useLib('std_osc'); out[0] = ; fn f(x) { return")).toContain('sine: fn(hz, { phase, reset, sync, syncTo })')
    expect(describeAll("fn f(x) { return x; } const { | }\n  = useLib('std_osc');  \n")).toContain('sine: fn(hz, { phase, reset, sync, syncTo })')
    expect(describeAll("const a = (1 + ; const { | } = useLib('std_osc');")).toContain('sine: fn(hz, { phase, reset, sync, syncTo })')
  })

  test.each([
    ['const { |'],
    ['const { | }'],
    ['const { | } ='],
    ['const { | } = useLib('],
    ["const { | } = useLib('std_fil"],
    ["const { | } = useLib('Unknown');"],
    ['const { | } = 1;'],
    ["const { |\nconst { sine } = useLib('std_osc');"],
    ["const { | } = ;\nconst { sine } = useLib('std_osc');"],
    ["fn f({ | }) { } const { sine } = useLib('std_osc');"],
  ])('suggests nothing in %j', (marked) => {
    expect(describeAll(marked)).toEqual([])
  })

  test('what the braces name is a name of the patch then', () => {
    const code = `const { lowpass, curves, BRIGHT, fill, nothing } = useLib('My libs (old), 2');`
    const names = ['lowpass: fn(x, { hz })', 'curves: const', 'BRIGHT: const', 'fill: fn(t, x)', 'nothing: const']
    expect(describeAll(`${code} out[0] = |`)).toEqual(expect.arrayContaining(names))
    expect(describeAll(`${code} out[0] = curves.|`)).toEqual(['soft: ', 'sharp: '])
    // Only one that gives no value can be called on its own.
    expect(listNames(`${code} |`, false)).not.toContain('lowpass')
    expect(find(`${code} |`, false, libs)!.items.map(({ name }) => name)).toEqual(['fill', 'out', 'cv', 'let', 'const', 'fn', 'if', 'for', 'oversample', 'panel'])
  })

  test('reads what it can of one with an error', () => {
    const broken = new Map([['Broken', 'export fn a(x) { return x * ; } export const b = ; export fn c(y) => y; export fn d(']])
    expect(describeAll("const l = useLib('Broken'); out[0] = l.|", broken)).toEqual(['a: fn(x)', 'c: fn(y)'])
  })

  test('follows its changes, and one of the user counts instead of a standard one', () => {
    const marked = "const l = useLib('std_osc'); out[0] = l.|"
    expect(describeAll(marked, new Map([['std_osc', 'export fn a() => 1;']]))).toEqual(['a: fn()'])
    expect(describeAll(marked, new Map([['std_osc', 'export fn b() => 1;']]))).toEqual(['b: fn()'])
    expect(describeAll(marked, new Map())).toEqual([])
    expect(describeAll(marked)).toContain('sine: fn(hz, { phase, reset, sync, syncTo })')
  })

  test('has the entries of the docs for a standard one only', () => {
    const entry = entries.find(({ name }) => name === 'sine')!
    const item = { name: 'sine', detail: 'fn(hz, { phase, reset, sync, syncTo })', entry }
    const places = ["const o = useLib('std_osc'); out[0] = o.|", "const { | } = useLib('std_osc');", "const { sine } = useLib('std_osc'); out[0] = |"]
    const replaced = new Map([['std_osc', 'export fn sine(hz) => hz;']])
    for (const place of places) {
      expect(find(place)!.items).toContainEqual(item)
      expect(find(place, false, replaced)!.items).toContainEqual({ ...item, detail: 'fn(hz)', entry: null })
    }
    // On its own, it is no name.
    expect(listNames('out[0] = |')).not.toContain('sine')
  })

  test('is there for another lib too', () => {
    const list = (marked: string) => find(marked, true, libs)!.items.map(({ name, detail }) => `${name}: ${detail}`)
    expect(list(`${use} export fn f(x) => my.|`)).toEqual(exported)
    expect(list("const { | } = useLib('My libs (old), 2');")).toEqual(exported)
    expect(list("const { sine } = useLib('std_osc'); export fn f(x) { return |")).toContain('sine: fn(hz, { phase, reset, sync, syncTo })')
  })

  test('does not include what the lib uses itself', () => {
    const nested = new Map([...libs, ['Outer', `${use} const { lowpass } = my; export fn dark(x) => lowpass(x, {});`]])
    expect(describeAll("const o = useLib('Outer'); out[0] = o.|", nested)).toEqual(['dark: fn(x)'])
  })
})

describe('the name of a lib', () => {
  const libs = new Map([['std_osc', 'export fn a() => 1;'], ['std_filters', standardLibs.get('std_filters')!], ['Älter // (2)', '']])
  const findName = (marked: string) => find(marked, false, libs)

  test('is suggested in the quotes of "useLib"', () => {
    expect(findName("const a = useLib('|');")!.items).toEqual([
      { name: 'std_osc', detail: 'lib', entry: null },
      { name: 'std_filters', detail: 'standard lib', entry: null },
      { name: 'Älter // (2)', detail: 'lib', entry: null },
    ])
  })

  test('is suggested in a lib too, without its own', () => {
    const suggestions = findSuggestions("const a = useLib('');", 18, entries, { ...standardSources, libs }, { libName: 'std_osc', machineName: null })
    expect(suggestions!.items.map(({ name }) => name)).toEqual(['std_filters', 'Älter // (2)'])
  })

  /** The code once the name is taken. */
  function take(marked: string, name: string): string {
    const code = marked.replace('|', '')
    const { start, end, suffix } = findName(marked)!
    return code.slice(0, start) + name + suffix + code.slice(end)
  }

  test.each([
    ["const a = useLib('|');", "const a = useLib('New lib');", ''],
    ["const a = useLib('std|');", "const a = useLib('New lib');", 'std'],
    ["const a = useLib('Älter /|/ (2)'); // It's", "const a = useLib('New lib'); // It's", 'Älter /'],
    ['const a = useLib("st|d");', 'const a = useLib("New lib");', 'st'],
    // Without the closing quote.
    ["const a = useLib('|", "const a = useLib('New lib'", ''],
    ["const a = useLib('|);\nb = 'c';", "const a = useLib('New lib');\nb = 'c';", ''],
    ["const a = useLib('st|d);", "const a = useLib('New lib');", 'st'],
    ["const a = useLib('Älter // (|", "const a = useLib('New lib'", 'Älter // ('],
    ["const { a } = useLib(\n  '|'\n);", "const { a } = useLib(\n  'New lib'\n);", ''],
  ])('replaces what is in the quotes in %j', (marked, code, typed) => {
    expect(take(marked, 'New lib')).toBe(code)
    expect(findName(marked)!.typed).toBe(typed)
  })

  test.each([["a = '|';"], ["a = b('|');"], ["const a = useLib(1, '|');"], ["// useLib('|');"], ["const a = 'useLib(' + '|"]])('is not suggested in %j', (marked) => {
    expect(findName(marked)).toBeNull()
  })
})

describe('a machine', () => {
  const drum = `// A drum.
const play = createButton();
const hz = createParam(40, 0.1 + 0.2 + 80, 50);
const steps = createParam(0, 12, 3, { step: 1 });
const wave = createParam({ choices: ['sine', 'saw'] });
const levels = createParamTable(4, 0, 1, 0);
const routes = createParamMatrix(['a'], ['b'], 0, 1, 0);
const beat = useMachine('Beat');
out[0] = play * hz * steps * levels.read(0) * routes.mix({ a: 1 }).b * beat().signal + (wave == 'sine' ? 1 : 0);`
  const echo = 'const feedback = createParam(0, 0.9, 0.5); const mix = createParam(0, 1, 0.5); out[0] = in[0] * feedback * mix;'
  const machines = new Map([...standardSources.machines, ['Drum', drum], ['Dub Echo', echo], ['Broken', `${echo} out[0] = ;`]])
  const list = (marked: string, all: Machines = machines, name?: string) =>
    find(marked, false, standardLibs, all, name)?.items.map(({ name, detail }) => `${name}: ${detail}`) ?? null
  const use = "const kick = useMachine('Drum'); const echo = useMachine('Dub Echo');"
  const allOfDrum = ['play: button', 'hz: 40 to 80.3', 'steps: 0 to 12, step 1', "wave: 'sine', 'saw'"]
  const allOfEcho = ['feedback: 0 to 0.9', 'mix: 0 to 1']

  test('is suggested by its name in the quotes', () => {
    const all = [...Array.from(standardSources.machines.keys(), (name) => `${name}: standard machine`), 'Drum: machine', 'Dub Echo: machine', 'Broken: machine']
    expect(list("const a = useMachine('|');")).toEqual(all)
    expect(list("const a = useMachine('Dub E|")).toEqual(all)
    // One of the user can have the name of a standard one.
    expect(list("const a = useMachine('|');", new Map([['Beat', drum]]))).toEqual(['Beat: machine'])
    expect(list("const a = useMachine('|');", new Map([['Drum', drum], ['Dub Echo', echo]]), 'Drum')).toEqual(['Dub Echo: machine'])
    expect(find("const a = useMachine('|');", true)).toBeNull()
    expect(find("const a = useMachine('D|r');")).toMatchObject({ start: 22, end: 25, typed: 'D', suffix: "'", isShort: true })
  })

  test('is only created by a declaration of the patch itself', () => {
    expect(listNames('const a = |')).toContain('useMachine')
    for (const marked of ['fn f() { const a = |', 'if (tempo > 1) { const a = |', 'for (let i = 0; i < 2; i++) { const a = |', 'const { a } = |', 'out[0] = |']) {
      expect(listNames(marked)).not.toContain('useMachine')
    }
    expect(listNames('const a = |', true)).not.toContain('useMachine')
    expect(listNames('fn f() { const a = |', true)).not.toContain('useMachine')
  })

  test('is only suggested itself where it can be called', () => {
    expect(listOwn(`${use} out[0] = |`)).toEqual(['kick: machine', 'echo: machine'])
    expect(listOwn(`${use} if (tempo > 1) { out[0] = |`)).toEqual(['kick: machine', 'echo: machine'])
    expect(listOwn(`${use} fn f(x) { return |`)).toEqual(['x: argument'])
    expect(listOwn(`${use} for (let i = 0; i < 2; i++) { out[i] = |`)).toEqual(['i: counter'])
  })

  test('is suggested as a statement if it has a scope', () => {
    const all = new Map([['Drum', drum], ['Show', 'const view = createScope(); view.write(in.a);'], ['Outer', "const s = useMachine('Show'); s({ a: 1 }); out[0] = 1;"]])
    const start = "const kick = useMachine('Drum'); const show = useMachine('Show'); const outer = useMachine('Outer');"
    expect(list(`${start} |`, all)).toEqual(expect.arrayContaining(['show: machine', 'outer: machine']))
    expect(list(`${start} |`, all)).not.toContain('kick: machine')
    expect(list(`${start} for (let i = 0; i < 2; i++) { |`, all)).not.toContain('show: machine')
  })

  test('suggests what its call can set, right away', () => {
    expect(list(`${use} out[0] = kick({ | });`)).toEqual(allOfDrum)
    expect(list(`${use} out[0] = kick({|`)).toEqual(allOfDrum)
    expect(list(`${use} out[0] = echo(in[0], { | });`)).toEqual(allOfEcho)
    expect(list(`${use} out[0] = echo(kick({ play: 1 }), { | });`)).toEqual(allOfEcho)
    expect(list(`${use} out[0] = echo(kick({ | }), { mix: 1 });`)).toEqual(allOfDrum)
    expect(list(`${use} if (tempo > 1) { out[0] = kick({ | }); }`)).toEqual(allOfDrum)
    expect(list(`${use} const k = kick; const o = { k }; out[0] = o.k({ | });`)).toEqual(allOfDrum)
    expect(find(`${use} out[0] = kick({ | });`)).toMatchObject({ isShort: true, suffix: '' })
  })

  test('suggests what its knobs can start at, in the braces of "useMachine"', () => {
    const start = "const kick = useMachine('Drum', {"
    const startsOfDrum = [...allOfDrum.slice(1), 'levels: 4 values, 0 to 1', 'routes: matrix of 1 by 1']
    expect(list(`${start} | });`)).toEqual(startsOfDrum)
    expect(list(`${start}|`)).toEqual(startsOfDrum)
    expect(list(`${start} hz: 50, | });`)).toEqual(startsOfDrum.slice(1))
    expect(list(`const a = 1; const m = useMachine('Unknown', { | });`)).toEqual([])
    const drawn = new Map([['Seq', 'const row = createParamTable(8, 0, 1, 0); const shape = createParamCurve(0, 1, [[0, 0], [1, 1]]); const file = createAudioFile(); out[0] = row.read(0) + shape.read(0) + file[0].read(0);']])
    expect(list("const s = useMachine('Seq', { | });", drawn)).toEqual(['row: 8 values, 0 to 1', 'shape: curve'])
    expect(list("const s = useMachine('Seq'); out[0] = s({ | });", drawn)).toEqual([])
    const all = new Map([['Vca', 'const level = createParam(0, 1, 1); out[0] = in.signal * level;']])
    expect(list("const vca = useMachine('Vca', { | });", all)).toEqual(['level: 0 to 1'])
  })

  test('leaves out what the call sets already, before and after the cursor', () => {
    expect(list(`${use} out[0] = kick({ hz: max(1, tempo), |, wave: 'saw' });`)).toEqual(['play: button', 'steps: 0 to 12, step 1'])
    expect(list(`${use} const mix = 1; out[0] = echo(in[0], { mix, f| });`)).toEqual(['feedback: 0 to 0.9'])
    expect(list(`${use} const steps = 1; out[0] = kick({ hz: { steps }, | });`)).toEqual(['play: button', 'steps: 0 to 12, step 1', "wave: 'sine', 'saw'"])
    // What belongs to other code.
    expect(list(`${use} out[0] = kick({ |;\nconst o = { hz: 1, play: 2 };`)).toEqual(allOfDrum)
  })

  test('suggests names of the patch for the values', () => {
    expect(listNames(`${use} const hit = 1; out[0] = kick({ play: | });`)).toEqual(expect.arrayContaining(['hit', 'sin']))
    expect(listNames(`${use} const hit = 1; out[0] = kick({ play: | });`)).not.toContain('hz')
    expect(listNames(`${use} fn f(o) => 1; const hit = 1; out[0] = f({ | });`)).toContain('hit')
  })

  test('without a known param, suggests none', () => {
    for (const name of ['Unknown', 'Broken']) expect(list(`const a = 1; const m = useMachine('${name}'); out[0] = m({ | });`)).toEqual([])
  })

  test('suggests its inputs that have names before its params', () => {
    const all = new Map([['Vca', 'const level = createParam(0, 1, 1); out[0] = in.signal * level + in.offset;']])
    const start = "const vca = useMachine('Vca'); out[0] ="
    expect(list(`${start} vca({ | });`, all)).toEqual(['signal: input', 'offset: input', 'level: 0 to 1'])
    expect(list(`${start} vca({ signal: 1, | });`, all)).toEqual(['offset: input', 'level: 0 to 1'])
  })

  test('suggests its outputs that have names', () => {
    const all = new Map([['Seq', "const n = useMachine('Pad'); out.note = 60; if (n() > 0) cv.gate = 1;"], ['Pad', 'out[0] = 1;']])
    const start = "const seq = useMachine('Seq'); const pad = useMachine('Pad');"
    for (const code of ['out[0] = seq().|', 'const s = seq(); out[0] = s.|', 'const o = { seq }; out[0] = o.seq({}).|;', 'const { | } = seq();']) {
      expect([code, list(`${start} ${code}`, all)]).toEqual([code, ['note: ', 'gate: ']])
    }
    expect(list(`${start} const { note, | } = seq();`, all)).toEqual(['gate: '])
    expect(list(`${start} out[0] = pad().|`, all)).toEqual([])
    expect(list(`${start} out[0] = seq.|`, all)).toEqual([])
  })

  test('tells pairs from single numbers', () => {
    const all = new Map([['Echo', 'out.signal = [in.signal[0], in.signal[1] * in.duck]; cv.level = 1;']])
    const start = "const echo = useMachine('Echo'); out[0] ="
    expect(list(`${start} echo({ | });`, all)).toEqual(['signal: stereo input', 'duck: input'])
    expect(list(`${start} echo().|;`, all)).toEqual(['signal: stereo output', 'level: '])
  })

  test('follows the changes of its code', () => {
    const listOf = (code: string) => list("const m = useMachine('M'); out[0] = m({ | });", new Map([['M', code]]))
    expect(listOf('const a = createParam(0, 1, 0); out[0] = a;')).toEqual(['a: 0 to 1'])
    expect(listOf('const b = createParam(-1, 1, 0); out[0] = b;')).toEqual(['b: -1 to 1'])
  })
})

test('the braces and the names of an object of the patch work the same', () => {
  const before = 'const o = { low: 1, shape: fn(x) => x }; fn split(x) { return { low: x, high: 1 }; }'
  expect(listOwn(`${before} out[0] = o.|`)).toEqual(['low: ', 'shape: fn(x)'])
  expect(listOwn(`${before} const { low, | } = split(1);`)).toEqual(['high: '])
  expect(listOwn(`const { shape, low } = { low: 1, shape: fn(x) => x }; out[0] = |`)).toEqual(['shape: fn(x)', 'low: const'])
})

test.each(['language', 'recipes', 'libs', 'reference'])('suggests the names that the examples in %s.md use', async (page) => {
  const blocks = [...(await readDocs(page)).matchAll(/^```c(?: (lib|machine) (.+))?\n([^]*?)^```$/gm)]
  const findBlocks = (wanted: string) => blocks.flatMap(([, kind, name, code]) => (kind === wanted ? [[name!, code!] as const] : []))
  const sources = { libs: new Map([...standardLibs, ...findBlocks('lib')]), machines: new Map([...standardSources.machines, ...findBlocks('machine')]) }
  const missing: string[] = []
  // The name of a machine can have several words.
  const isInQuotes = ({ suffix, typed }: Suggestions, name: string) => suffix !== '' && name.startsWith(typed)
  for (const [, kind, name, code] of blocks) {
    for (const { 0: word, index } of code!.matchAll(/\b[A-Za-z_]\w*\b/g)) {
      const offset = index + word.length
      // The name of a member or an option can be new.
      if (/^\s*:/.test(code!.slice(offset))) continue
      const suggestions = findSuggestions(code!, offset, entries, sources, { libName: kind === 'lib' ? name! : null, machineName: kind === 'machine' ? name! : null })
      // Whether an argument is an object is not known.
      if (suggestions?.isShort && suggestions.items.every(({ detail }) => detail === 'argument')) continue
      if (suggestions && suggestions.items.length > 0 && !suggestions.items.some(({ name }) => name === word || isInQuotes(suggestions, name))) {
        const lineStart = code!.lastIndexOf('\n', index) + 1
        missing.push(`${code!.slice(lineStart, offset)}|`)
      }
    }
  }
  expect(missing).toEqual([])
})
