import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play, start } from './test-utils'

const source = "const source = createParam({ choices: ['main', 'low', 'high'], default: 'low' });\n"
const slot = 'const slot = createParam(0, 2, 0, { step: 1 });\n'

/** The first sample of the first output for each value of the first param. */
function computeFor(code: string, values = [0, 1, 2]): number[] {
  const { instance } = start(code)
  return values.map((value) => {
    instance.setParam(0, value)
    return instance.process([])[0]![0]!
  })
}

const compute = (code: string) => play(code)[0]![0]
const getSize = (code: string) => compile(code).patch!.bytes.length

describe('picking objects and lists', () => {
  test('by name', () => {
    const pairs = 'const o = { main: { left: 1, right: 2 }, low: { right: 4, left: 3 }, high: { left: 5, right: 6 }, other: 7 };'
    expect(computeFor(`${source}${pairs} const { left, right } = o[source]; out[0] = left * 10 + right;`)).toEqual([12, 34, 56])
    expect(computeFor(`${source}${pairs} let { left, right } = o[source]; left += 1; out[0] = left * 10 + right;`)).toEqual([22, 44, 66])
    expect(computeFor(`${source}out[0] = { main: [1, 2], low: [3, 4], high: [5, 6] }[source][1];`)).toEqual([2, 4, 6])
  })

  test('by number, going round past the ends', () => {
    const list = 'const PRESETS = [{ cutoff: 100, gain: 1 }, { cutoff: 200, gain: 2 }, { cutoff: 300, gain: 3 }];'
    expect(computeFor(`${slot}${list} const { cutoff, gain } = PRESETS[slot]; out[0] = cutoff + gain;`)).toEqual([101, 202, 303])
    expect(computeFor(`${slot}${list} const { cutoff, gain } = PRESETS[slot * 2 + 1]; out[0] = cutoff + gain;`)).toEqual([202, 101, 303])
  })

  test('with ?:, also several in a row', () => {
    const lists = 'const a = [1, 2]; const b = [3, 4]; const c = [5, 6];'
    expect(computeFor(`${slot}${lists} const x = slot == 0 ? a : slot == 1 ? b : c; out[0] = x[0] * 10 + x[1];`)).toEqual([12, 34, 56])
    expect(computeFor(`${slot}const { l } = slot > 0 ? { l: slot, r: 1 } : { r: 2, l: 9 }; out[0] = l;`)).toEqual([9, 1, 2])
  })

  test('with others in them, and through several levels', () => {
    const banks = `const BANKS = {
      main: [{ cutoff: 1, eq: [2, 3] }, { cutoff: 4, eq: [5, 6] }],
      low: [{ cutoff: 11, eq: [12, 13] }, { cutoff: 14, eq: [15, 16] }],
      high: [{ cutoff: 21, eq: [22, 23] }, { cutoff: 24, eq: [25, 26] }],
    };`
    expect(computeFor(`${source}${banks} let i = 1; out[0] = BANKS[source][i].cutoff * 100 + BANKS[source][i - 1].eq[i];`)).toEqual([403, 1413, 2423])
    expect(computeFor(`${source}${banks} fn get(banks, bank, i) => banks[bank][i].eq[i]; let i = 1; out[0] = get(BANKS, source, i) + get(BANKS, 'low', 0) * 100;`)).toEqual([1206, 1216, 1226])
  })

  test('keeps the values from when it was picked', () => {
    expect(compute('let i = 0; const x = [{ a: 1 }, { a: 2 }][i]; i = 1; out[0] = x.a;')).toBe(1)
    expect(compute('let i = 0; const x = i ? { a: 1 } : { a: 2 }; i = 1; out[0] = x.a;')).toBe(2)
    expect(compute('let y = 5; const x = in[0] < 9 ? [y] : [0]; y = 6; out[0] = x[0];')).toBe(5)
  })

  test('gives the same as picking each number by itself', () => {
    const signals = 'const a = { l: in[0], r: in[1] }; const b = { l: sin(in[1]), r: in[0] * 2 }; const x = in[0] * 5;'
    const outputs = 'out[0] = o.l; out[1] = o.r;'
    expect(play(`${signals} const o = x > 1 ? a : b; ${outputs}`)).toEqual(play(`${signals} const o = { l: x > 1 ? a.l : b.l, r: x > 1 ? a.r : b.r }; ${outputs}`))
    expect(play(`${signals} const o = [a, b][x]; ${outputs}`)).toEqual(play(`${signals} const o = { l: [a.l, b.l][x], r: [a.r, b.r][x] }; ${outputs}`))
  })

  test('works in loops, and for a list that a loop goes through', () => {
    expect(computeFor(`${slot}let y = 0; for (const x of [[1, 2], [3, 4], [5, 6]][slot]) y = y * 10 + x; out[0] = y;`)).toEqual([12, 34, 56])
    expect(computeFor(`${slot}const l = [{ a: 1 }, { a: 20 }, { a: 300 }]; let y = 0; for (let i = 0; i < 2; i++) y += l[slot + i].a; out[0] = y;`)).toEqual([21, 320, 301])
  })

  test('the length of a picked list is still constant', () => {
    expect(compute('const x = in[0] > 0 ? [1, 2] : [3, 4]; const d = createDelay(x.length); d.write(1); out[0] = d.length + d.read(1) * 0;')).toBe(2)
  })
})

describe('in functions that are given', () => {
  test.each([
    ['the values', "fn f(a, b, c) { const { l, r } = { main: a, low: b, high: c }[source]; return l * 10 + r; } out[0] = f({ l: 1, r: 2 }, { l: 3, r: 4 }, { l: 5, r: 6 });"],
    ['the object', 'fn f(o) { const { l, r } = o[source]; return l * 10 + r; } out[0] = f({ main: { l: 1, r: 2 }, low: { l: 3, r: 4 }, high: { l: 5, r: 6 } });'],
    ['some of the values', "fn f(a, c) { const x = source == 'main' ? a : source == 'low' ? { l: 3, r: 4 } : c; return x.l * 10 + x.r; } out[0] = f({ l: 1, r: 2 }, { l: 5, r: 6 });"],
    ['parts of the values', "fn f(x) { const o = { main: { l: 1, r: x }, low: { l: 3, r: x + 2 }, high: { l: 5, r: 6 } }[source]; return o.l * 10 + o.r; } out[0] = f(2);"],
    ['the values and the name', 'fn pick(o, name) => o[name]; fn f(o, name) { const x = pick(o, name); return x[0] * 10 + x[1]; } out[0] = f({ main: [1, 2], low: [3, 4], high: [5, 6] }, source);'],
  ])('%s', (_, code) => {
    expect(computeFor(source + code)).toEqual([12, 34, 56])
  })

  test('numbers in one call and objects or lists in another', () => {
    expect(computeFor(`${slot}fn pick(a, b) => slot > 0 ? a : b; out[0] = pick(1, 2) + pick({ x: 10 }, { x: 20 }).x + pick([100], [200])[0];`)).toEqual([222, 111, 111])
    expect(computeFor(`${slot}fn pick(list, i) => list[i]; out[0] = pick([1, 2, 3], slot) + pick([[10], [20], [30]], slot)[0] + pick([[100], tanh], 0)[0];`)).toEqual([111, 122, 133])
  })

  test('a condition that is constant in one call only', () => {
    expect(computeFor(`${slot}fn pick(c, a, b) => c ? a : b; out[0] = pick(1, { x: 1 }, [2]).x + pick(slot, { x: 10 }, { x: 20 }).x;`)).toEqual([21, 11, 11])
  })
})

describe('the size of the patch', () => {
  test('the condition and the position are computed once', () => {
    const cost = getSize('out[0] = sin(in[0]);')
    const list = (count: number) => `[${Array.from({ length: count }, (_, i) => `in[${i % 2}]`).join(', ')}]`
    const sum = 'let y = 0; for (const v of x) y += v; out[0] = y;'
    for (const pick of [(index: string) => `${index} ? ${list(8)} : ${list(8)}`, (index: string) => `[${list(8)}, ${list(8)}][${index}]`]) {
      expect(getSize(`const x = ${pick('sin(in[0])')}; ${sum}`) - getSize(`const x = ${pick('in[0]')}; ${sum}`)).toBeLessThan(cost)
    }
  })

  const items = Array.from({ length: 1000 }, (_, i) => i).join(', ')

  test('every number counts in loops and calls', () => {
    const lists = `const a = [${items}]; const b = [${items}]; let y = 0;`
    expect(check(`${lists} for (let i = 0; i < 100; i++) { const x = in[0] > i ? a : b; y += x[0]; } out[0] = y;`)).toEqual([
      expect.stringContaining('The patch gets too large with this loop'),
    ])
    const calls = Array.from({ length: 100 }, (_, i) => `f(a, b, ${i})`).join(' + ')
    expect(check(`${lists} const level = createParam(0, 1, 0); fn f(a, b, i) { const x = level > i ? a : b; return x[0]; } out[0] = ${calls} + y;`)).toEqual([
      expect.stringContaining('The patch gets too large with this call'),
    ])
  })

  test('objects that double in size with each line are an error', () => {
    let code = 'const a0 = { x: 1 }; const b0 = { x: 2 };'
    for (let i = 1; i <= 40; i++) code += `const a${i} = in[0] > ${i} ? { x: a${i - 1}, y: b${i - 1} } : { x: b${i - 1}, y: a${i - 1} }; const b${i} = { x: a${i - 1}, y: a${i - 1} };`
    expect(check(code)).toEqual([expect.stringContaining('The patch gets too large here, because each number of an object or a list is picked separately')])
  })
})

describe('errors', () => {
  const byName = 'A param with choices can only pick'
  const byNumber = 'An index that is not constant can only pick'
  const byCondition = 'This condition can change while the patch plays, so it can only choose between'
  const numbers = 'numbers and symbols, or objects and lists of them, but'
  const shape = 'values of the same shape, but'

  test.each([
    // The difference between two shapes.
    ['const o = { main: { l: 1, r: 2 }, low: { l: 1 }, high: { l: 1, r: 2 } }; out[0] = o[source].l;', `2:85 [source] ${byName} ${shape} "o.low" has no member "r", unlike "o.main"`],
    ['const o = { main: { l: 1 }, low: { l: 1, r: 2 }, high: { l: 1 } }; out[0] = o[source].l;', `2:79 [source] ${byName} ${shape} "o.main" has no member "r", unlike "o.low"`],
    ['out[0] = [[1, 2], [1]][in[0]][0];', `2:19 [[1]] ${byNumber} ${shape} the item 1 has only one item, and the item 0 has 2 items`],
    ['const a = { p: [1] }; out[0] = (in[0] > 0 ? a : { p: [1, 2] }).p[0];', `2:33 [in[0] > 0] ${byCondition} ${shape} the member "p" of the second value has 2 items, and "a.p" has only one item`],
    ['out[0] = [{ p: 1 }, { p: [1] }][in[0]].p;', `2:26 [[1]] ${byNumber} ${shape} the member "p" of the item 1 is a list, and the member "p" of the item 0 is a number`],
    ['const x = in[0] > 0 ? { a: 1 } : [1]; out[0] = x.a;', `2:11 [in[0] > 0] ${byCondition} ${shape} the second value is a list, and the first value is an object`],
    // Functions, and symbols next to numbers, also in objects.
    ["const x = in[0] > 0 ? { a: 'b' } : { a: 1 }; out[0] = x.a == 'b';", `2:11 [in[0] > 0] ${byCondition} ${shape} the member "a" of the second value is a number, and the member "a" of the first value is a symbol`],
    ['const a = { f: tanh }; const b = { f: sin }; const x = in[0] > 0 ? a : b; out[0] = x.f(1);', `2:56 [in[0] > 0] ${byCondition} ${numbers} "a.f" is a function. Choose between the results instead, as in "... ? a.f(x) : ..."`],
    ['const o = { main: [1], low: [tanh], high: [1] }; out[0] = o[source][0];', `2:61 [source] ${byName} ${numbers} "o.low[0]" is a function. Choose between the results instead, as in "{ low: o.low[0](x), ... }[source]"`],
    // An error in what is picked is not reported again.
    ['const x = in[0] > 0 ? { a: foo } : { b: 1 }; out[0] = x.a;', '2:28 [foo] Unknown name "foo"'],
    // In functions.
    ['fn f(a) { const x = source == \'low\' ? a : { l: 1 }; return x.r; } out[0] = f({ l: 1 });', '2:62 [r] "x" has no member "r". It has "l"'],
    ['fn f(a) { const x = source == \'low\' ? a : { l: 1 }; return x.l; } out[0] = f({ r: 1 });', `2:76 [f({ r: 1 })] This call does not fit "f". ${byCondition} ${shape} the second value has no member "r", unlike "a"`],
    ["fn f(a, b) => source == 'low' ? a : b; out[0] = f([1], [2, 3])[0];", `2:49 [f([1], [2, 3])] This call does not fit "f". ${byCondition} ${shape} "b" has 2 items, and "a" has only one item`],
  ])('%j', (code, error) => {
    expect(check(source + code).filter((message) => !message.startsWith('warning'))).toEqual([`error ${error}`])
  })
})
