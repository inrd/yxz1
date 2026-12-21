import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { renderMarkdown } from '../scripts/markdown'
import { createDocIndex } from './doc-index'
import { findSuggestions } from './suggestions'

const reference = await Bun.file(join(import.meta.dir, '../docs/reference.md')).text()
const { names: entries } = createDocIndex(renderMarkdown(reference, 'reference').headings, [], [])

/** Finds what can stand at the `|`. */
function find(marked: string, isLib = false) {
  const offset = marked.indexOf('|')
  return findSuggestions(marked.replace('|', ''), offset, entries, isLib)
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
    for (const name of ['in', 'createParam', 'createParamTable', 'useLib']) {
      expect(inConstant).not.toContain(name)
      expect(inFunction).not.toContain(name)
    }
    for (const name of ['createZbuf', 'createDelays', 'createTimer', 'createTable', 'noise']) expect(inConstant).not.toContain(name)
    expect(listNames('fn f(x) { |', true)).toEqual(expect.arrayContaining(['let', 'const', 'if', 'for', 'return', 'x']))
    expect(listNames('fn f(x) { |', true)).not.toContain('out')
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
  expect(find('out[0] = sam|;')).toMatchObject({ start: 9, typed: 'sam', isAfterDot: false })
  expect(find('out[0] = |;')).toMatchObject({ start: 9, typed: '' })
  expect(find('z.re|')).toMatchObject({ start: 2, typed: 're', isAfterDot: true })
})

test('describes a name of the language by its entry', () => {
  const entry = entries.find(({ name }) => name === 'tanh')!
  expect(find('out[0] = ta|')!.items).toContainEqual({ name: 'tanh', detail: entry.description, entry })
})

test('a statement starts with a keyword, an output, or what it can change', () => {
  expect(listNames('|')).toEqual(['out', 'let', 'const', 'fn', 'if', 'for'])
  const before = 'const p = createParam(0, 1, 0); const c = 1; let l = 2; const z = createZbuf(); fn f(x) { return x; }'
  expect(listOwn(`${before} |`)).toEqual(['l: let', 'z: zbuf'])
  // One that gives no value is only there to be called.
  expect(listOwn('fn f(t, x) { t.write(0, x); if (x) return; } |')).toEqual(['f: fn(t, x)'])
  const short = 'fn a(t, x) => t.write(0, x); fn b(t) => a(t, 1); const c = fn(o) => o.restart(1);'
  expect(listOwn(`${short} fn d(t) => t.read(0); fn e(a, t) => a(t); fn g(t) => d(t); fn h(t) => h(t); fn i(x) => x; |`)).toEqual([
    'a: fn(t, x)',
    'b: fn(t)',
    'c: fn(o)',
  ])
  expect(listOwn('fn f(t, x) { |')).toEqual(['t: argument', 'x: argument'])
})

test('only a function has "return", and only the patch itself declares functions', () => {
  expect(listNames('fn f() { |')).toEqual(['let', 'const', 'return', 'if', 'for'])
  expect(listNames('for (let i = 0; i < 4; i++) { |')).toEqual(['out', 'let', 'const', 'if', 'for'])
  for (const start of ['if (x) { |', 'if (x) |', 'if (x) { } else { if (x) { |']) expect(listNames(`fn f(x) { ${start}`)).toContain('return')
  for (const start of ['for (const y of x) { |', 'for (const y of x) { if (y) { |']) expect(listNames(`fn f(x) { ${start}`)).not.toContain('return')
  expect(listNames('for (|')).toEqual(['let', 'const'])
})

test('a branch can have what the code around it can, except for functions and params', () => {
  for (const start of ['if (in[0]) { |', 'if (in[0]) |', 'if (in[0]) { } else { |', 'if (in[0]) { } else |', 'if (in[0]) { } else if (in[1]) { |']) {
    expect(listNames(start)).toEqual(['out', 'let', 'const', 'if', 'for'])
  }
  expect(listNames('if (in[0]) { const a = |')).toContain('createZbuf')
  for (const name of ['createParam', 'createParamTable']) {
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
  for (const name of ['out', 'let', 'return', 'if', 'else', 'for', 'createZbuf', 'createParam', 'curve']) expect(names).not.toContain(name)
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

test('suggests "useLib" where a declaration of the patch can take a lib', () => {
  expect(listNames('const a = |')).toContain('useLib')
  expect(listNames('const { a } = |')).toContain('useLib')
  expect(listNames('fn f() { const a = |')).not.toContain('useLib')
  expect(listNames('out[0] = |')).not.toContain('useLib')
})

test('suggests "curve" as a level of "segments" only', () => {
  expect(listNames('a = segments(t, |')).toContain('curve')
  expect(listNames('a = segments(t, 1 + |')).not.toContain('curve')
})

test('a function cannot use the channels', () => {
  for (const body of ['{ return |', '{ const y = |', '=> |', '{ for (let i = 0; i < 4; i++) { const y = |']) {
    expect(listNames(`fn f(x) ${body}`)).not.toContain('in')
  }
  expect(listNames('fn f(x) { | }')).not.toContain('out')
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
  ['const t = createParamTable(4, 0, 1, 0); t.|', []],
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
  ['fn f(x) { const low = x; return { low, high: 1 }; } const o = f(1); out[0] = o.|', ['low', 'high']],
  ['const f = fn(x) => { low: x }; const o = { a: f(1) }; out[0] = o.a.|', ['low']],
  // The inner "f" is another one than the one that the object is from.
  ['fn f(x) { return { low: x }; } const o = f(1); const g = fn(f) => o.|', ['low']],
  // It can be any kind of memory.
  ['fn f(x) { return x.|', ['read', 'length']],
  ['fn f(x) { return x[0].|', ['read', 'length']],
  ['fn f(x) { x.|', ['write', 'restart']],
  ['fn f(x) { x[0].wr|', ['write', 'restart']],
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

test.each(['language', 'recipes', 'libs', 'reference'])('suggests the names that the examples in %s.md use', async (page) => {
  const text = await Bun.file(join(import.meta.dir, `../docs/${page}.md`)).text()
  const missing: string[] = []
  for (const [, lib, code] of text.matchAll(/^```c( lib .+)?\n([^]*?)^```$/gm)) {
    for (const { 0: word, index } of code!.matchAll(/\b[A-Za-z_]\w*\b/g)) {
      const offset = index + word.length
      // The name of a member or an option can be new.
      if (/^\s*:/.test(code!.slice(offset))) continue
      const suggestions = findSuggestions(code!, offset, entries, lib !== undefined)
      // Whether an argument is an object is not known.
      if (suggestions?.isAfterDot && suggestions.items.every(({ detail }) => detail === 'argument')) continue
      if (suggestions && suggestions.items.length > 0 && !suggestions.items.some(({ name }) => name === word)) {
        const lineStart = code!.lastIndexOf('\n', index) + 1
        missing.push(`${code!.slice(lineStart, offset)}|`)
      }
    }
  }
  expect(missing).toEqual([])
})
