import { describe, expect, test } from 'bun:test'
import { check as checkProgram } from './checker'
import { compile } from './compile'
import { tokenize } from './lexer'
import { parse } from './parser'
import { check, play, start } from './test-utils'

const source = "const source = createParam({ choices: ['main', 'low', 'high'], default: 'low' });\n"

/** The first sample of the first output for each value of the first param. */
function computeFor(code: string, values = [0, 1, 2]): number[] {
  const { instance } = start(code)
  return values.map((value) => {
    instance.setParam(0, value)
    return instance.process([])[0]![0]!
  })
}

/** The first sample of the first output. */
const compute = (code: string) => play(code)[0]![0]

describe('an object with a param as its index', () => {
  test('gives the member that the param names, whatever their order is', () => {
    const code = `${source}const signals = { high: 3, main: 1, low: 2, other: 4 }; out[0] = signals[source];`
    expect(start(code).instance.process([])[0]![0]).toBe(2)
    expect(computeFor(code)).toEqual([1, 2, 3])
    // Limited to the choices, as when it is compared.
    expect(computeFor(code, [-1, 7, NaN])).toEqual([1, 3, 3])
  })

  test('compiles to the same as a chain of comparisons', () => {
    const signals = 'const main = in[0] * 2; const low = sin(in[0]); const high = in[1] + 1;'
    expect(compile(`${source}${signals} const signals = { main, low, high }; out[0] = signals[source];`).patch!.bytes).toEqual(
      compile(`${source}${signals} out[0] = source == 'main' ? main : source == 'low' ? low : high;`).patch!.bytes,
    )
  })

  test('computes all members in every sample', () => {
    const { instance } = start(`${source}
      fn count() { const z = createZbuf(); z.write(z.read() + 1); return z.read(); }
      out[0] = { main: 0, low: count(), high: 0 }[source];`)
    instance.setParam(0, 0)
    instance.process([])
    instance.setParam(0, 1)
    expect(instance.process([])[0]![0]).toBe(128)
  })

  test('works with members that change, and in other expressions', () => {
    expect(computeFor(`${source}let a = 1; const o = { main: a, low: a + 1, high: 5 }; a = 9; out[0] = o[source] * 10 + a;`)).toEqual([19, 29, 59])
    expect(computeFor(`${source}const o = { gains: { main: 1, low: 2, high: 3 } }; let y = o.gains[source]; y += 1; out[0] = y;`)).toEqual([2, 3, 4])
    expect(computeFor(`${source}fn gains(x) { return { main: x, low: x * 2, high: x * 3 }; } out[0] = gains(5)[source];`)).toEqual([5, 10, 15])
    expect(computeFor(`${source}const list = [{ main: 1, low: 2, high: 3 }]; out[0] = list[0][source];`)).toEqual([1, 2, 3])
  })

  test('works in functions, whichever of the two they are given', () => {
    const object = '{ main: 1, low: 2, high: 3 }'
    expect(computeFor(`${source}fn pick(signals, name) { return signals[name]; } out[0] = pick(${object}, source);`)).toEqual([1, 2, 3])
    expect(computeFor(`${source}fn pick(signals) { return signals[source]; } out[0] = pick(${object});`)).toEqual([1, 2, 3])
    expect(computeFor(`${source}const signals = ${object}; fn pick(name) => signals[name]; out[0] = pick(source);`)).toEqual([1, 2, 3])
    expect(computeFor(`${source}fn pick({ from, name = 'low' }) { return from[name]; } const o = ${object}; out[0] = pick({ from: o, name: source }) * 10 + pick({ from: o });`)).toEqual([12, 22, 32])
    expect(computeFor(`${source}fn pick(o, name) { return o[name] + o.low; } fn pass(o, name) { return pick(o, name) * 2; } out[0] = pass(${object}, source);`)).toEqual([6, 8, 10])
    expect(computeFor(`${source}fn pick(o, name) { return name == 'low' ? 7 : o[name]; } out[0] = pick(${object}, source);`)).toEqual([1, 7, 3])
  })
})

describe('an object with a symbol as its index', () => {
  test('gives the same as a dot', () => {
    expect(compile("const o = { low: in[0] * 2, high: 3 }; const name = 'low'; out[0] = o['low'] + o[name] * o['high'];").patch!.bytes).toEqual(
      compile('const o = { low: in[0] * 2, high: 3 }; out[0] = o.low + o.low * o.high;').patch!.bytes,
    )
  })

  test('can read names that a dot cannot, and any kind of member', () => {
    expect(compute("const o = { f: fn(x) => x * 2, inner: { a: 3 }, list: [4, 5], mode: 'on' }; out[0] = o['f'](1) + o['inner'].a * 10 + o['list'][1] * 100 + (o['mode'] == 'on') * 1000;")).toBe(1532)
    expect(compute("const o = { length: 3 }; fn f(x) { return x['length']; } out[0] = f(o);")).toBe(3)
  })

  test('works with symbols from functions, options and loops', () => {
    expect(compute("const GAINS = { soft: 1, hard: 5 }; fn gain({ type = 'soft' }) { return GAINS[type]; } out[0] = gain() + gain({ type: 'hard' }) * 10;")).toBe(51)
    expect(compute("const o = { a: 1, b: 2, c: 4 }; let sum = 0; for (const name of ['a', 'c']) sum += o[name]; out[0] = sum;")).toBe(5)
    expect(compute("fn f(o) { return o['a'] + o.b; } out[0] = f({ a: 1, b: 2 });")).toBe(3)
  })

  test('is a constant if the member is', () => {
    expect(play("const o = { side: 1 }; out[o['side']] = 5;").map(([value]) => value)).toEqual([0, 5])
    expect(compute("const TIMES = { short: 2, long: 4 }; fn late({ time }) { const d = createDelay(TIMES[time]); d.write(1); return d.length + d.read(1) * 0; } out[0] = late({ time: 'long' });")).toBe(4)
  })
})

describe('a list with an index that is not constant', () => {
  /** What the first output gives for each value of `i`. */
  function computeAt(code: string, values: (number | string)[]): number[] {
    return values.map((value) => compute(`let i = ${value}; ${code}`)!)
  }

  test('gives the item, rounds down and goes round past the ends', () => {
    const pick = 'const list = [10, 20, 30]; out[0] = list[i];'
    expect(computeAt(pick, [0, 1, 2])).toEqual([10, 20, 30])
    expect(computeAt(pick, [0.9, 1.5, 2.9999999999999996])).toEqual([10, 20, 30])
    expect(computeAt(pick, [3, 4, 5.5, 300, 302])).toEqual([10, 20, 30, 10, 30])
    expect(computeAt(pick, ['-1', '-3', '-4', '-0.1', '-2.5', '-1e-20', '-0'])).toEqual([30, 10, 30, 30, 10, 30, 10])
  })

  test('gives the first item for NaN and infinities, as a table does', () => {
    for (const value of ['0 / 0', '1 / 0', '-1 / 0']) {
      expect(computeAt('out[0] = [10, 20, 30][i];', [value])).toEqual([10])
      expect(computeAt('const t = createTable([10, 20, 30]); out[0] = t.read(floor(i));', [value])).toEqual([10])
    }
  })

  test.each([1, 2, 3, 4, 5, 7, 8, 100])('gives the same as a table with %d items', (count) => {
    const items = Array.from({ length: count }, (_, i) => i * 3 + 1).join(', ')
    const index = 'const x = in[0] * 300;'
    expect(play(`${index} out[0] = [${items}][x];`)).toEqual(play(`${index} const t = createTable([${items}]); out[0] = t.read(floor(x));`))
  })

  test('stops at the ends with clamp', () => {
    expect(computeAt('const list = [10, 20, 30]; out[0] = list[clamp(i, 0, list.length - 1)];', [-5, 1, 7])).toEqual([10, 20, 30])
  })

  test('can be chosen by a param, a signal, a timer and the sample rate', () => {
    const which = 'const which = createParam(0, 2, 1, { step: 1 });'
    expect(computeFor(`${which} const list = [in[0] + 1, 2, 3]; out[0] = list[which];`)).toEqual([1, 2, 3])
    // A range that is only used up to a fraction.
    expect(computeFor('const which = createParam(0, 2.5, 0); out[0] = [1, 2, 3][which];', [0.5, 2, 2.5])).toEqual([1, 3, 3])
    // What is computed from a param goes round.
    expect(computeFor('const which = createParam(-2, 9, 0); out[0] = [1, 2, 3][which + 0];', [-1, 1, 5])).toEqual([3, 2, 3])
    expect(play('const z = createZbuf(); z.write(z.read() + 0.5); out[0] = [1, 2, 3][z.read()];')[0]!.slice(0, 8)).toEqual([1, 1, 2, 2, 3, 3, 1, 1])
    expect(play('const time = createTimer(); time.restart(time.read() >= 5); out[0] = [1, 2, 3][time.read()];')[0]!.slice(1, 8)).toEqual([1, 2, 3, 1, 2, 3, 1])
    expect(compute('out[0] = [1, 2, 3][samplerate + 1];')).toBe(2)
  })

  test('a param that fits needs no rounding', () => {
    const size = (index: string) => compile(`const p = createParam(0, 2, 0); out[0] = [in[0], in[1], in[2]][${index}];`).patch!.bytes.length
    expect(size('p')).toBeLessThan(size('p + 0'))
  })

  test('works in functions, whichever of the two they are given', () => {
    const p = 'const p = createParam(0, 2, 1, { step: 1 });'
    expect(computeFor(`${p} fn pick(list, i) { return list[i]; } out[0] = pick([1, 2, 3], p) + pick([10, 20, 30], 1) + pick({ a: 100 }, 'a');`)).toEqual([121, 122, 123])
    expect(computeFor(`${p} fn pick(list) => list[p] * 2; out[0] = pick([1, 2, 3]);`)).toEqual([2, 4, 6])
    expect(computeFor(`${p} const list = [1, 2, 3]; fn pick(i) => list[i + 1]; out[0] = pick(p);`)).toEqual([2, 3, 1])
    expect(computeFor(`${p} fn pick(list) { let i = p; i += 1; return list[i] + list.length * 10; } fn pass(list) => pick(list); out[0] = pass([1, 2, 3]) + pass([4, 5, 6, 7]) * 100;`)).toEqual([4532, 4633, 4731])
    expect(computeFor(`${p} fn pick({ from = [7, 8, 9], at = 0 }) { return from[at]; } out[0] = pick({ at: p }) * 10 + pick();`)).toEqual([77, 87, 97])
    expect(computeFor(`${p} fn mix(a, b, i) { return [a, b, a + b][i]; } out[0] = mix(1, 2, p);`)).toEqual([1, 2, 3])
  })

  test('works in loops and branches', () => {
    expect(computeFor('const p = createParam(0, 9, 0); const list = [1, 20, 300]; let y = 0; for (let i = 0; i < 2; i++) y += list[p + i]; out[0] = y;')).toEqual([21, 320, 301])
    expect(computeFor('const p = createParam(0, 1, 0); let y = 0; for (const list of [[1, 2], [30, 40, 50]]) y += list[p]; out[0] = y;', [0, 1])).toEqual([31, 42])
    expect(computeFor('const p = createParam(0, 1, 0); let y = 5; if (p > 0.5) { const list = [1, y]; y = list[p] * 2; } out[0] = y;', [0, 1])).toEqual([5, 10])
  })

  test('works for the items that a function computes for a table', () => {
    expect(play('const t = createTable(4, fn(n) { let i = n; i += 1; return [1, 2, 3][i]; }); const z = createZbuf(); z.write(z.read() + 1); out[0] = t.read(z.read());')[0]!.slice(0, 4)).toEqual([2, 3, 1, 2])
  })

  test('computes all items in every sample, and the index once', () => {
    const { instance } = start(`const p = createParam(0, 1, 0);
      fn count() { const z = createZbuf(); z.write(z.read() + 1); return z.read(); }
      out[0] = [0, count()][p];`)
    instance.process([])
    instance.setParam(0, 1)
    expect(instance.process([])[0]![0]).toBe(128)
    const size = (index: string) => compile(`out[0] = [in[0], in[1], in[2], in[3]][${index}];`).patch!.bytes.length
    const sine = compile('out[0] = sin(in[0]);').patch!.bytes.length
    expect(size('sin(in[0])') - size('in[0]')).toBeLessThan(sine)
  })

  test('can be long', () => {
    const items = Array.from({ length: 5000 }, (_, i) => i).join(', ')
    expect(computeAt(`const list = [${items}]; out[0] = list[i];`, [0, 2499, 2500, 4999, 5001])).toEqual([0, 2499, 2500, 4999, 1])
    // Each of the passes inserts a selection from the whole list, unless that is constant.
    expect(check(`const list = [${items}, in[0]]; let y = 0; for (let i = 0; i < 1000; i++) y += list[in[0] + i]; out[0] = y;`)).toEqual([
      expect.stringContaining('The patch gets too large with this loop'),
    ])
    expect(check(`const list = [${items}]; let y = 0; for (let i = 0; i < 1000; i++) y += list[in[0] + i]; out[0] = y;`)).toEqual([])
  })
})

describe('a list of constants with an index that is not constant', () => {
  const getTables = (code: string) => {
    const { ir } = checkProgram(parse(tokenize(code, []), []), [])
    return ir.tables.map(({ content }) => content)
  }

  test('is read from memory from four items on, once for equal lists', () => {
    expect(getTables('out[0] = [1, 2, 3][in[0]];')).toEqual([])
    expect(getTables('out[0] = [1, 2, 3, in[0]][in[0]];')).toEqual([])
    expect(getTables('fn f(i) => [1, 2, 3, 2 * 2][i]; out[0] = f(in[0]) + f(in[1]) + [1, 2, 3, 4][in[2]];')).toEqual([[1, 2, 3, 4]])
    expect(getTables('out[0] = [0, 1, 2, 3][in[0]] + [-0, 1, 2, 3][in[0]];')).toEqual([[0, 1, 2, 3], [-0, 1, 2, 3]])
  })

  test('gives the same bits as one that is not constant', () => {
    const items = ['-0', '1e-40', '0 / 0', '1 / 0', '-1 / 0', '0.1', '5e-324']
    const run = (first: string, index: string) => play(`let first = -0; const list = [${[first, ...items.slice(1)].join(', ')}]; const y = list[${index}]; out[0] = y; out[1] = 1 / y; out[2] = first;`)
    for (const index of ['in[0] * 300', 'in[0] / 0', 'in[0] * 1e300', 'floor(in[0] * 9) + 0.9999999999999999', 'in[0] * 0 / 0']) {
      const [fromMemory, chosen] = [run(items[0]!, index), run('first', index)]
      expect(fromMemory.every((output, channel) => output.every((value, i) => Object.is(value, chosen[channel]![i])))).toBe(true)
    }
  })

  test('works with symbols, objects and a param', () => {
    const p = 'const p = createParam(0, 3, 0);'
    expect(computeFor(`${p} const s = ['a', 'b', 'a', 'c'][p]; out[0] = s == 'a' ? 1 : s == 'b' ? 2 : 3;`, [0, 1.9, 2, 3])).toEqual([1, 2, 1, 3])
    expect(computeFor(`${p} const o = [{ x: 1, y: [2, 3] }, { x: 4, y: [5, 6] }, { x: 7, y: [8, 9] }, { x: 10, y: [11, 12] }][p]; out[0] = o.x * 10000 + o.y[0] * 100 + o.y[1];`, [0, 1, 2, 3])).toEqual([10203, 40506, 70809, 101112])
  })

  test('keeps its values through a reset, and next to a table and a delay', () => {
    const { instance } = start('const t = createTable(3); t.write(0, 5); const d = createDelay(9); d.write(1); let i = t.read(0) + d.read(1); out[0] = [1, 2, 3, 4, 5, 6, 7][i];')
    const first = Array.from(instance.process([])[0]!)
    expect(first.slice(0, 3)).toEqual([6, 7, 7])
    instance.reset()
    expect(Array.from(instance.process([])[0]!)).toEqual(first)
  })

  test('can still be used where nothing but a constant or a fixed value can be', () => {
    expect(play('const t = createTable(4, fn(n) { let i = n; i += 1; return [1, 2, 3, 4, 5][i]; }); out[0] = t.read(0) * 1000 + t.read(1) * 100 + t.read(2) * 10 + t.read(3);')[0]![0]).toBe(2345)
    expect(play('const d = createDelay([10, 20, 30, 40, 50][samplerate / 24000]); d.write(1); out[0] = d.length + d.read(1) * 0;')[0]![0]).toBe(30)
  })

  test('does not count towards the limit of the tables', () => {
    expect(compute('const t = createTable(10000000); t.write(0, 1); out[0] = [1, 2, 3, 4][t.read(0)];')).toBe(2)
  })

  test('is no memory of a lib', () => {
    const libs = new Map([['l', 'const step = [1, 2, 3, 4][tempo]; export fn f() => step;']])
    expect(compile("const { f } = useLib('l'); out[0] = f();", libs).diagnostics).toEqual([])
  })
})

test('a zbuf that is passed for a list or an object is an error', () => {
  expect(check('fn at(x, i) { return x[i].read(); } const z = createZbuf(); z.write(1); out[0] = at(z, 0);')).toEqual([
    'error 1:82 [at(z, 0)] This call does not fit "at". "x" is a zbuf, not a list, so it has no items',
  ])
})

test('a function can take a list with a number or an object with a name', () => {
  expect(compute("fn at(x, i) { return x[i]; } out[0] = at([1, 2], 1) + at({ a: 3 }, 'a') * 10;")).toBe(32)
  expect(compute('fn at(x, i) { return x[i].read(); } const zs = createZbufs([1, 2]); zs[0].write(1); zs[1].write(2); out[0] = at(zs, 1);')).toBe(2)
})

describe('errors', () => {
  const only = 'A param with choices can only pick numbers and symbols, or objects and lists of them, but'
  const sameShape = 'A param with choices can only pick values of the same shape, but'
  const isObject = '"o" is an object, so its index has to be a symbol or a param with choices, not'

  test.each([
    // A choice without a member.
    ['const o = { main: 1, low: 2 }; out[0] = o[source];', [`2:43 [source] "o" needs a member for every choice of "source", but has none for 'high'. It has "main" and "low"`]],
    ['out[0] = { low: 2 }[source];', [`2:21 [source] This needs a member for every choice of "source", but has none for 'main' and 'high'. It has "low"`]],
    ['const o = {}; const p = { s: source }; out[0] = o[p.s];', [`2:51 [p.s] "o" needs a member for every choice of "p.s", but has none for 'main', 'low' and 'high'. It has none`]],
    ["const o = { low: 2 }; out[0] = o['lwo'];", ['2:34 [\'lwo\'] "o" has no member "lwo". It has "low"']],
    // Members that cannot be picked.
    ["const o = { main: 1, low: 'a', high: 2 }; out[0] = o[source];", [`2:54 [source] ${sameShape} "o.low" is a symbol, and "o.main" is a number`]],
    ['const o = { main: 1, low: 1, high: tanh }; out[0] = o[source];', [`2:55 [source] ${only} "o.high" is a function. Choose between the results instead, as in "{ high: o.high(x), ... }[source]"`]],
    ['out[0] = { main: 1, low: [1], high: 2 }[source];', [`2:26 [[1]] ${sameShape} the member "low" is a list, and the member "main" is a number`]],
    // An error in a member is not reported again.
    ['const o = { main: 1, low: foo, high: 2 }; out[0] = o[source];', ['2:27 [foo] Unknown name "foo"']],
    ['fn f(o) { return o[foo] + o.low; } out[0] = f({ low: 1 });', ['2:20 [foo] Unknown name "foo"']],
    // The wrong index, or nothing to pick from.
    ['const o = { low: 1 }; out[0] = o[0] + o[in[0]] + o[tanh];', [
      `2:34 [0] ${isObject} a number`,
      `2:41 [in[0]] ${isObject} a number`,
      `2:52 [tanh] ${isObject} a function`,
    ]],
    ['const o = { low: 1 }; out[0] = o[foo];', ['2:34 [foo] Unknown name "foo"']],
    ["const a = [1, 2]; out[0] = a['x'] + a[source];", [
      `2:30 ['x'] "a" is a list, so its index has to be a number, not a symbol`,
      '2:39 [source] "a" is a list, so its index has to be a number, not a param with choices',
    ]],
    ["const a = [1, 2]; out[0] = a['length'];", [`2:30 ['length'] "a" is a list, so its index has to be a number, not a symbol`]],
    ["const x = 1; out[0] = x['a'];", [`2:23 [x['a']] "x" is a number, not an object, so it has no members`]],
    ['const o = { source }; out[0] = o.source[0];', ['2:32 [o.source[0]] "o.source" is a param with choices, not a list, so it has no items']],
    // Never changes.
    ["const o = { low: 1 }; o['low'] = 2;", [`2:23 [o['low']] A member cannot be assigned, because an object never changes`]],
    ["const o = { p: { low: 1 } }; o.p['low'] = 2;", [`2:30 [o.p['low']] A member cannot be assigned, because an object never changes`]],
    // In functions that are checked by themselves.
    ['fn f(o) { return o[source] + o; } out[0] = f({ main: 1, low: 2, high: 3 });', ['2:30 [o] "o" is also used as an object, so it cannot be a number']],
    ['fn f(o) { return o * o[source]; } out[0] = f(1);', ['2:22 [o[source]] "o" is also used as a number, so it has no members']],
    ['fn f(o) { return o[0] + o[source]; } out[0] = f([1]);', ['2:27 [source] "o" is also used as a list, so its index has to be a number, not a param with choices']],
    ['fn f(o) { return o.low + o[0]; } out[0] = f({ low: 1 });', ['2:28 [0] "o" is also used as an object, so its index has to be a symbol or a param with choices, not a number']],
    ['fn f(o) { return o.low.a + o[source]; } out[0] = f(1);', ['2:28 [o[source]] "o[source]" is also used as an object, so it cannot be a number']],
    ['const o = { low: 1 }; fn f(name) { return o[name] + name; } out[0] = f(1);', ['2:53 [name] "name" is also used as a symbol, so it cannot be a number']],
    ['const o = { low: 1 }; fn f(name) { return name * o[name]; } out[0] = f(1);', [`2:52 [name] ${isObject} a number`]],
  ])('%j', (code, errors) => {
    expect(check(source + code)).toEqual(errors.map((error) => `error ${error}`))
  })

  const onlyByNumber = 'An index that is not constant can only pick numbers and symbols, or objects and lists of them, but'
  const sameShapeByNumber = 'An index that is not constant can only pick values of the same shape, but'
  const fits = 'so a param as the index has to stay within 0 to 1, unlike'

  test.each([
    // The range of a param.
    ['const p = createParam(0, 2, 0); out[0] = a[p];', [`2:44 [p] "a" has 2 items, ${fits} "p", which goes from 0 to 2`]],
    ['const p = createParam(-1, 1, 0); const o = { p }; out[0] = [1, 2][o.p];', [`2:67 [o.p] This list has 2 items, ${fits} "o.p", which goes from -1 to 1`]],
    ['const p = createParam(1, 2, 1); out[0] = [5][p];', ['2:46 [p] This list has only one item, so the index can only be 0, unlike "p", which goes from 1 to 2']],
    ['const p = createParam(0, 2, 0); fn f(x, i) => x[i]; out[0] = f(a, p) + f([1, 2, 3], p);', [`2:62 [f(a, p)] This call does not fit "f". "x" has 2 items, ${fits} "i", which goes from 0 to 2`]],
    // Not the kind of items that can be picked.
    ["const b = [1, 'x']; out[0] = b[in[0]];", [`2:32 [in[0]] ${sameShapeByNumber} "b[1]" is a symbol, and "b[0]" is a number`]],
    ['out[0] = [tanh, sin][in[0]](1);', [`2:11 [tanh] ${onlyByNumber} the item 0 is a function. Choose between the results instead, as in "[tanh(x), ...][i]"`]],
    ["const b = [[1], ['x']]; fn f(x, i) => x[i][0]; out[0] = f(b, 0) + f(b, in[0]);", [`2:67 [f(b, in[0])] This call does not fit "f". ${sameShapeByNumber} "x[1][0]" is a symbol, and "x[0][0]" is a number`]],
    // Nothing to pick from.
    ['const b = []; out[0] = b[in[0]];', ['2:26 [in[0]] "b" has no items, so there is none to read']],
    ['const x = 1; out[0] = x[in[0]];', ['2:23 [x[in[0]]] "x" is a number, not a list, so it has no items']],
    // An error in an item or the index is not reported again.
    ['const b = [1, foo]; out[0] = b[in[0]] + a[bar];', ['2:15 [foo] Unknown name "foo"', '2:43 [bar] Unknown name "bar"']],
    // Still constant.
    ['out[0] = a[2] + a[0.5] + a[-1];', [
      '2:12 [2] "a" has 2 items, so the index has to be a whole number from 0 to 1, not 2',
      '2:19 [0.5] "a" has 2 items, so the index has to be a whole number from 0 to 1, not 0.5',
      '2:28 [-1] "a" has 2 items, so the index has to be a whole number from 0 to 1, not -1',
    ]],
    // What it gives is not constant.
    ['const d = createDelay(a[in[0]]); d.write(1); out[0] = d.read(1);', [expect.stringContaining('The maximum of a delay has to be fixed')]],
    ['fn f(x) { let i = 1; const d = createDelay(x[i]); d.write(1); return d.read(1); } out[0] = f(a);', [expect.stringContaining('[f(a)] This call cannot create "d" in "f". The maximum of a delay has to be fixed')]],
  ])('by number: %j', (code, errors) => {
    expect(check(`const a = [1, 2];\n${code}`)).toEqual(errors.map((error) => (typeof error === 'string' ? `error ${error}` : error)))
  })

  const misfit = 'This call does not fit "f".'

  test.each([
    ['out[0] = f({ main: 1, low: 2 }, source);', `[f({ main: 1, low: 2 }, source)] ${misfit} "o" needs a member for every choice of "name", but has none for 'high'. It has "main" and "low"`],
    ["out[0] = f({ low: 2 }, 'high');", `[f({ low: 2 }, 'high')] ${misfit} "o" has no member "high". It has "low"`],
    ["out[0] = f({ main: 1, low: {}, high: 2 }, source);", `[f({ main: 1, low: {}, high: 2 }, source)] ${misfit} ${sameShape} "o.low" is an object, and "o.main" is a number`],
    ['out[0] = f({ low: 2 }, 0);', `[f({ low: 2 }, 0)] ${misfit} "o" is an object, so its index has to be a symbol or a param with choices, not a number`],
    ["out[0] = f([1], 'low');", `[f([1], 'low')] ${misfit} "o" is a list, so its index has to be a number, not a symbol`],
    ['out[0] = f(1, source);', `[f(1, source)] ${misfit} "o" is a number, not an object, so it has no members`],
    ['const z = createZbuf(); z.write(1); out[0] = f(z, 0);', `[f(z, 0)] ${misfit} "o" is a zbuf, not a number. Its value is "o.read()"`],
  ])('that depend on the call are reported there: %j', (code, error) => {
    expect(check(`${source}fn f(o, name) { return o[name]; } ${code}`)).toEqual([expect.stringContaining(error)])
  })

  test.each([
    ['out[0] = o[', '2:35 [] Expected a value, found the end of the code'],
    ["out[0] = o['lo", "2:35 ['lo] This symbol has no closing quote"],
    ['out[0] = o[source;', '2:41 [;] Expected "]", found ";"'],
  ])('while typing: %j', (code, error) => {
    expect(check(`${source}const o = { main: 1 }; ${code}`)).toContain(`error ${error}`)
  })
})
