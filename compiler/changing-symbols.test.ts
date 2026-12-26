import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play, start } from './test-utils'

/** The first sample of the first output for each value of the first param. */
function computeFor(source: string, values: (number | string)[]): number[] {
  const { patch } = compile(source)
  const { instance } = start(source)
  const { choices } = patch!.params[0]!
  return values.map((value) => {
    instance.setParam(0, typeof value === 'string' ? choices!.indexOf(value) : value)
    return instance.process([])[0]![0]!
  })
}

const p = 'const p = createParam(-9, 9, 0);\n'
const wave = "const wave = createParam({ choices: ['sine', 'saw', 'square'] });\n"
/** Tells the names apart, for a symbol that can be all of them. */
const number = "(m == 'a') + (m == 'b') * 2 + (m == 'c') * 3"

describe('a symbol that is picked while the patch plays', () => {
  test('can come from a condition', () => {
    expect(computeFor(`${p}const m = p > 0 ? 'a' : 'b'; out[0] = (m == 'a') + (m != 'a') * 10 + ('b' == m) * 100;`, [1, 0, 2])).toEqual([1, 110, 1])
  })

  test('can come from a list, which goes round past the ends', () => {
    const source = `${p}const LIST = ['a', 'b', 'c']; const m = LIST[floor(p + 0)]; out[0] = ${number};`
    expect(computeFor(source, [0, 1, 2, 3, 5, -1, -4, 1.9])).toEqual([1, 2, 3, 1, 3, 3, 3, 2])
  })

  test('is the first one for an index that is not a number', () => {
    expect(play(`const m = ['a', 'b', 'c'][in[0] * 0 / 0]; out[0] = ${number};`)[0]![5]).toBe(1)
  })

  test('can come from an object, by a param or by another such symbol', () => {
    const names = "const NAMES = { sine: 'c', saw: 'a', square: 'b' };"
    expect(computeFor(`${wave}${names} const m = NAMES[wave]; out[0] = ${number};`, ['sine', 'saw', 'square'])).toEqual([3, 1, 2])
    expect(computeFor(`${p}${names} const m = NAMES[p > 0 ? 'saw' : 'square']; out[0] = m == 'a' ? 1 : 2;`, [1, 0])).toEqual([1, 2])
  })

  test('can be nested, and be mixed with params', () => {
    expect(computeFor(`${p}const m = p > 1 ? 'a' : p > 0 ? 'b' : 'c'; out[0] = ${number};`, [2, 1, 0])).toEqual([1, 2, 3])
    expect(computeFor(`${p}const m = [p > 1 ? 'c' : 'b', 'a'][p]; out[0] = ${number};`.replace('[p]', '[p + 0]'), [0, 1, 2])).toEqual([2, 1, 3])
    const mixed = (condition: string) => `${wave}const m = ${condition} ? wave : 'noise'; out[0] = (m == 'sine') + (m == 'saw') * 2 + (m == 'square') * 3 + (m == 'noise') * 4;`
    expect(computeFor(mixed("wave != 'saw'"), ['sine', 'saw', 'square'])).toEqual([1, 4, 3])
    expect(computeFor(mixed('beats >= 0'), ['sine', 'saw', 'square'])).toEqual([1, 2, 3])
  })

  test('has each name once, also from several items', () => {
    expect(computeFor(`${p}const m = ['a', 'b', 'a', 'c'][p + 0]; out[0] = ${number};`, [0, 1, 2, 3])).toEqual([1, 2, 1, 3])
    // Always the same one, so it can also be compared with others, as any fixed symbol.
    expect(computeFor(`${p}const m = p > 0 ? 'a' : 'a'; out[0] = ${number};`, [0, 1])).toEqual([1, 1])
  })

  test('can be a member or an item of what is picked', () => {
    expect(computeFor(`${p}const { m, gain } = p > 0 ? { m: 'a', gain: 10 } : { m: 'b', gain: 20 }; out[0] = ${number.replaceAll("== 'c'", "== 'b'")} + gain;`, [1, 0])).toEqual([11, 25])
    expect(computeFor(`${p}const m = [['a', 'b'], ['b', 'c']][p + 0][1]; out[0] = (m == 'b') + (m == 'c') * 2;`, [0, 1])).toEqual([1, 2])
  })

  test('stays the same when what picked it changes', () => {
    expect(play("let x = 1; const m = x ? 'a' : 'b'; const n = ['a', 'b'][x]; x = 0; out[0] = (m == 'a') + (n == 'b') * 2;")[0]![0]).toBe(3)
  })

  test('goes through functions, options and objects', () => {
    const source = `${p}
      fn pick(x) => x > 0 ? 'a' : 'b';
      fn gain({ type = 'a', other }) { return (type == 'a' ? 1 : 2) + (other ? 10 : 0); }
      fn choose(x, a) { const m = x > 0 ? a : 'b'; return (m == 'a') + (m == 'b') * 2; }
      const o = { type: pick(p) };
      out[0] = gain({ type: o.type, other: 1 }) + gain({ other: 0 }) * 100 + choose(p, 'a') * 1000 + choose(1, o.type) * 10000;`
    expect(computeFor(source, [1, 0])).toEqual([11111, 22112])
  })

  test('picks a member of an object', () => {
    expect(computeFor(`${p}const o = { a: 5, b: 6, other: 7 }; out[0] = o[p > 0 ? 'a' : 'b'];`, [1, 0])).toEqual([5, 6])
    expect(computeFor(`${p}const o = { b: { x: 6 }, a: { x: 5 } }; const m = ['a', 'b'][p + 0]; out[0] = o[m].x;`, [0, 1])).toEqual([5, 6])
  })

  test('fades with crossfade', () => {
    const [output] = play("const z = createZbuf(); z.write(1); const m = z.read() ? 'b' : 'a'; out[0] = crossfade({ a: 0, b: 1 }, m, 100);")
    expect(output![0]).toBe(0)
    expect(output![40]).toBeGreaterThan(0.1)
    expect(output![40]).toBeLessThan(0.9)
    expect(output![200]).toBeCloseTo(1)
  })

  test('is a row or a column of a matrix', () => {
    const source = `${p}const m = createParamMatrix(['a', 'b'], ['l', 'r'], 0, 1, [[0.1, 0.2], [0.3, 0.4]]);
      out[0] = m.read(p > 0 ? 'b' : 'a', ['r', 'l'][p + 0]);`
    const [first, second] = computeFor(source, [0, 1])
    expect(first).toBeCloseTo(0.2)
    expect(second).toBeCloseTo(0.3)
  })

  test('is not filtered in an oversample, whether it is picked there or outside', () => {
    const chosen = "(m == 'a') + (m == 'b') * 2 + (m == 'c') * 4"
    const inside = play(`const m = ['a', 'b', 'c'][abs(in[0]) * 4]; let y = 0; oversample (2) { const x = ${chosen}; if (x != 1 && x != 2 && x != 4) y = 1; } out[0] = y;`)
    expect(new Set(inside[0])).toEqual(new Set([0]))
    const again = play(`const n = in[0] > 0 ? 'a' : 'c'; let y = 0; oversample (2) { const m = [n][in[1]]; const x = (m == 'a') + (m == 'c') * 4; if (x != 1 && x != 4) y = 1; } out[0] = y;`)
    expect(new Set(again[0])).toEqual(new Set([0]))
  })

  test('works in branches and loops', () => {
    expect(computeFor(`${p}let y = 0; if (p > 0) { const m = p > 1 ? 'a' : 'b'; y = m == 'a' ? 1 : 2; } out[0] = y;`, [0, 1, 2])).toEqual([0, 2, 1])
    expect(computeFor(`${p}let y = 0; for (let i = 0; i < 3; i++) { const m = ['a', 'b', 'c'][p + i]; y = y * 10 + ${number}; } out[0] = y;`, [0, 1])).toEqual([123, 231])
  })

  test('is only a number in the patch', () => {
    expect(compile("const m = in[0] > 0 ? 'a' : 'b'; out[0] = m == 'b';").patch!.bytes).toEqual(
      compile('const isAbove = in[0] > 0; const m = isAbove ? 0 : 1; out[0] = m == 1;').patch!.bytes,
    )
  })
})

test('a constant condition or index still picks a fixed symbol', () => {
  const heavy = 'fn echo(x) { const line = createDelay(9000); line.write(x); return line.read(5); }'
  const bytes = (code: string) => compile(`${heavy} ${code}`).patch!.bytes
  for (const pick of ["1 ? 'a' : 'b'", "['a', 'b'][0]", "{ x: 'a' }['x']"]) {
    expect(bytes(`const m = ${pick}; out[0] = m == 'a' ? in[0] : echo(in[0]);`)).toEqual(bytes('out[0] = in[0];'))
  }
})

describe('errors', () => {
  const hasBoth = "It has 'a' and 'b'"

  test.each([
    ["out[0] = m == 'c';", [`2:15 ['c'] "m" has no choice 'c'. ${hasBoth}`]],
    ["out[0] = (in[0] > 0 ? 'a' : 'b') == 'c';", [`2:37 ['c'] This has no choice 'c'. ${hasBoth}`]],
    ['out[0] = m;', [`2:10 [m] "m" is a changing symbol, not a number. It can be compared, as in "m == 'a'"`]],
    ["out[0] = in[0] > 0 ? 'a' : 'b';", [`2:10 [in[0] > 0 ? 'a' : 'b'] This is a changing symbol, not a number. It can be compared, as in "mode == 'a'"`]],
    ['out[0] = m == 1;', [`2:15 [1] This is a number, so it cannot be compared with "m", only a symbol can, as in "m == 'a'"`]],
    ["out[0] = ['a', 'b'][in[0]] == 1;", ['2:31 [1] This is a number, so it cannot be compared with a symbol']],
    ['out[0] = m == m;', [`2:10 [m == m] Two symbols that can both change while the patch plays cannot be compared with each other, only with a fixed one, as in "m == 'a'"`]],
    ['let n = m;', ['2:9 [m] "n" is declared with let, so it cannot be a changing symbol. Use const instead']],
    ["m = 'a';", ['2:1 [m] "m" is declared with const, so it cannot be assigned again']],
    ['const o = { a: 1 }; out[0] = o[m];', [`2:32 [m] "o" needs a member for every choice of "m", but has none for 'b'. It has "a"`]],
    ["out[0] = { a: 1 }[in[0] > 0 ? 'a' : 'b'];", [`2:19 [in[0] > 0 ? 'a' : 'b'] This needs a member for every choice of this symbol, but has none for 'b'. It has "a"`]],
    ['out[0] = { a: 1, b: tanh }[m];', ['2:21 [tanh] A changing symbol can only pick numbers and symbols, or objects and lists of them, but the member "b" is a function. Choose between the results instead, as in "{ b: tanh(x), ... }[m]"']],
    ["out[0] = in[0] > 0 ? 1 : 'b';", [`2:26 ['b'] 'b' is a symbol, not a number. It can be compared, as in "mode == 'b'"`]],
    ["out[0] = ['a', 1][in[0]] == 'a';", ['2:16 [1] An index that is not constant can only pick values of the same shape, but the item 1 is a number, and the item 0 is a symbol']],
    ["out[0] = crossfade(['a', 'b'], in[0], 5) == 'a';", [`2:21 ['a'] "crossfade" can only fade between numbers, or objects and lists of numbers, but the item 0 is a symbol`]],
    ['const t = createTable(4, { ends: m }); t.write(0, 1); out[0] = t.read(0);', [
      `2:34 [m] The option "ends" of "createTable" has to be 'wrap' or 'clamp', not a changing symbol. To change it while the patch plays, limit the position yourself, with "clamp" or "wrap"`,
    ]],
    ["fn f(x) { return x == 'low'; } out[0] = f(m);", [`2:41 [f(m)] This call does not fit "f". "x" has no choice 'low'. ${hasBoth}`]],
    ["fn f(x) { if (x > 0) return 'a'; return 'b'; } out[0] = f(in[0]) == 'a';", [
      `2:57 [f(in[0])] This call does not fit "f". Which "return" is reached can change while the patch plays, so it can only give a number, not a symbol. Choose between symbols in a single "return" instead, as in "return x > 0 ? 'a' : 'b';"`,
    ]],
  ])('%j', (code, errors) => {
    const messages = check(`const m = in[0] > 0 ? 'a' : 'b';\n${code}`).filter((message) => !message.startsWith('warning'))
    expect(messages).toEqual(errors.map((error) => `error ${error}`))
  })
})
