import { describe, expect, test } from 'bun:test'
import { compile, isSamePatch } from './compile'
import { blockSize, check, start } from './test-utils'

const named = "const m = createParamMatrix(['dry', 'drive'], ['left', 'right'], 0, 1, [[0.1, 0.2], [0.3, 0.4]]);\n"
const numbered = 'const m = createParamMatrix(2, 3, 0, 9, [[1, 2, 3], [4, 5, 6]]);\n'

/** The first sample of every output, after the params with these ids were set. */
function compute(source: string, settings: Array<[id: number, value: number]> = []): number[] {
  const { instance, play } = start(source)
  for (const [id, value] of settings) instance.setParam(id, value)
  return play(1).map((output) => output[0]!)
}

const getMessages = (source: string) => check(source).map((text) => text.replace(/^error \d+:\d+ /, ''))

describe('params', () => {
  test('are one for each pair from outside, one row after the other', () => {
    const { patch } = compile(`
      const a = createParam(0, 1, 0);
      const m = createParamMatrix(['x', 'y'], 2, 0, 8, [[1, 2], [3, 4]], { mid: 3, step: 1 });
      const b = createParam(0, 1, 0);
      out[0] = a + b + m.read('x', 0);`)
    const curve = { min: 0, max: 8, mid: 3, step: 1 }
    expect(patch!.params).toEqual([
      { id: 0, name: 'a', min: 0, max: 1, default: 0 },
      {
        name: 'm',
        rows: ['x', 'y'],
        columns: ['0', '1'],
        items: [
          { id: 1, name: 'm x 0', default: 1, ...curve },
          { id: 2, name: 'm x 1', default: 2, ...curve },
          { id: 3, name: 'm y 0', default: 3, ...curve },
          { id: 4, name: 'm y 1', default: 4, ...curve },
        ],
      },
      { id: 5, name: 'b', min: 0, max: 1, default: 0 },
    ])
  })

  test('can have names, numbers and defaults from variables', () => {
    const source = `const NAMES = ['a', 'b']; const COUNT = 1; const LEVELS = [[0.5], [0.25]];
      const m = createParamMatrix(NAMES, COUNT, 0, COUNT, LEVELS); out[0] = m.read('a', 0); out[1] = m.read('b', 0);`
    expect(compute(source)).toEqual([0.5, 0.25])
  })

  test('make another patch if only a name changes', () => {
    const [a, b] = ['low', 'high'].map((name) => compile(`const m = createParamMatrix(['${name}'], 1, 0, 1, 0); out[0] = m.read('${name}', 0);`).patch!)
    expect(isSamePatch(a!, b!)).toBe(false)
    expect(isSamePatch(a!, a!)).toBe(true)
  })

  test('stay through a reset', () => {
    const { instance, play } = start(`${named} out[0] = m.read('drive', 'left');`)
    instance.setParam(2, 0.75)
    instance.reset()
    expect(play(1)[0]![0]).toBe(0.75)
  })

  test('can be as many as the limit', () => {
    const list = `[${Array.from({ length: 16 }, () => 1).join(', ')}]`
    const source = `const m = createParamMatrix(16, 16, 0, 1, 0.5); const mixed = m.mix(${list}, 100); for (const x of mixed) out[0] += x;`
    expect(compute(source)).toEqual([128])
  })
})

describe('read', () => {
  test('gives a single amount', () => {
    const source = `${named} out[0] = m.read('dry', 'left'); out[1] = m.read('dry', 'right'); out[2] = m.read('drive', 'left'); out[3] = m.read('drive', 'right');`
    expect(compute(source)).toEqual([0.1, 0.2, 0.3, 0.4])
    expect(compute(source, [[1, 0.9], [2, 5]])).toEqual([0.1, 0.9, 1, 0.4])
    expect(compute(`${numbered} out[0] = m.read(0, 2); out[1] = m.read(1, 0);`)).toEqual([3, 4])
  })

  test('can go through the names in a loop', () => {
    expect(compute(`const m = createParamMatrix(['a', 'b'], ['x'], 0, 9, [[2], [3]]); for (const row of ['a', 'b']) out[0] += m.read(row, 'x') * 2;`)).toEqual([10])
  })

  test('takes a param with choices, in any order', () => {
    const source = `const row = createParam({ choices: ['drive', 'dry'] }); const side = createParam({ choices: ['left', 'right'] }); ${named} out[0] = m.read(row, side);`
    const read = (row: number, side: number) => compute(source, [[0, row], [1, side]])[0]
    expect([read(0, 0), read(0, 1), read(1, 0), read(1, 1)]).toEqual([0.3, 0.4, 0.1, 0.2])
  })

  test('takes a number that changes, by the rules of a list', () => {
    const columns: Array<[string, number]> = [['0', 4], ['2.9', 6], ['3', 4], ['-1', 6], ['0 / 0', 4], ['1 / 0', 4], ['-1 / 0', 4], ['1e300', 4]]
    for (const [column, expected] of columns) {
      const [amount] = compute(`${numbered} let c = ${column}; out[0] = m.read(1, c);`)
      if (column === '1e300') expect([4, 5, 6]).toContain(amount!)
      else expect([column, amount]).toEqual([column, expected])
    }
    expect(compute(`const p = createParam(0, 1, 1, { step: 1 }); ${numbered} out[0] = m.read(p, 1);`)).toEqual([5])
    expect(compute(`${numbered} let r = 0 / 0; out[0] = m.read(r, 2);`)).toEqual([3])
  })
})

describe('mix', () => {
  test('sums the signals times their amounts, for each column', () => {
    const mix = `${named} const { left, right } = m.mix({ drive: 100, dry: 10 }); out[0] = left; out[1] = right;`
    expect(compute(mix)).toEqual([0.1 * 10 + 0.3 * 100, 0.2 * 10 + 0.4 * 100])
    expect(compute(mix, [[0, 0], [1, 1], [2, 0.5], [3, 0]])).toEqual([50, 10])
  })

  test('takes and gives lists for numbers', () => {
    const source = `${numbered} const mixed = m.mix([1, 10]); for (let i = 0; i < mixed.length; i++) out[i] = mixed[i];`
    expect(compute(source)).toEqual([41, 52, 63])
    expect(compute(`const m = createParamMatrix(['a', 'b'], 1, 0, 1, 1); out[0] = m.mix({ a: 1, b: 2 })[0];`)).toEqual([3])
    expect(compute(`const m = createParamMatrix(1, ['x'], 0, 1, 1); out[0] = m.mix([5]).x;`)).toEqual([5])
  })

  test('is the same as written by hand, also with a time', () => {
    for (const time of ['', ', 50']) {
      const smooth = (amount: string) => (time ? `smooth(${amount}${time})` : amount)
      const mixed = `const o = m.mix({ dry: in[0], drive: tanh(in[1] * 4) }${time}); out[0] = o.left; out[1] = o.right;`
      const byHand = ['left', 'right'].map((side, i) => `out[${i}] = in[0] * ${smooth(`m.read('dry', '${side}')`)} + tanh(in[1] * 4) * ${smooth(`m.read('drive', '${side}')`)};`).join(' ')
      const [a, b] = [mixed, byHand].map((code) => {
        const { instance, play } = start(named + code)
        const before = play(2)
        instance.setParam(0, 1)
        instance.setParam(3, 0)
        return [before, play(3)]
      })
      expect(a).toEqual(b!)
    }
  })

  test('applies the amounts at once, or takes the time for them but not for the signals', () => {
    const play = (time: string) => {
      const patch = start(`const m = createParamMatrix(['a'], ['x'], 0, 1, 0); out[0] = m.mix({ a: 1 }${time}).x;`)
      patch.play(1)
      patch.instance.setParam(0, 1)
      return patch.play(1)[0]!
    }
    expect(play('')).toEqual(new Array(blockSize).fill(1))
    expect(play(', 0')).toEqual(new Array(blockSize).fill(1))
    const smooth = play(', 100')
    expect(smooth[0]).toBeLessThan(0.1)
    expect(smooth[99]).toBeCloseTo(0.99, 6)
    // A signal comes through right from the start.
    expect(compute(`const m = createParamMatrix(['a'], ['x'], 0, 1, 0.5); out[0] = m.mix({ a: 8 }, 10000).x;`)).toEqual([4])
  })

  test('leaves out a signal with an amount of 0, also if it is NaN or infinite', () => {
    const source = `const m = createParamMatrix(['a', 'b', 'c'], ['x'], -1, 1, [[1], [0], [0]]); out[0] = m.mix({ a: 5, b: 0 / 0, c: 1 / 0 }).x;`
    expect(compute(source)).toEqual([5])
    expect(compute(source, [[2, -1]])).toEqual([-Infinity])
    expect(compute(source, [[1, 0.5]])).toEqual([NaN])
  })

  test('takes objects and lists of the same shape', () => {
    const source = `const m = createParamMatrix(['a', 'b'], ['x', 'y'], 0, 1, [[1, 0], [0.5, 1]]);
      const { x, y } = m.mix({ a: { l: 1, r: [2] }, b: { r: [20], l: 10 } }, 10);
      out[0] = x.l; out[1] = x.r[0]; out[2] = y.l; out[3] = y.r[0];`
    expect(compute(source)).toEqual([6, 12, 10, 20])
  })

  test('keeps its result when what it was given changes', () => {
    expect(compute(`${numbered} let a = 1; const mixed = m.mix([a, 0]); a = 5; out[0] = mixed[0] + a;`)).toEqual([6])
  })

  test('works for feedback that is written out with zbufs', () => {
    const source = `const m = createParamMatrix(2, 2, 0, 1, [[0, 1], [0.5, 0]]);
      const zs = createZbufs(2);
      const next = m.mix([zs[0].read() + 1, zs[1].read()]);
      for (let i = 0; i < 2; i++) zs[i].write(next[i]);
      out[0] = zs[0].read(); out[1] = zs[1].read();`
    expect(start(source).play(1).map((output) => output.slice(0, 4))).toEqual([[0, 0, 0.5, 0.5], [0, 1, 1, 1.5]])
  })

  test('has memory of its own in each call, which stands still in a branch that does not run', () => {
    const source = `const m = createParamMatrix(['a'], ['x'], 0, 1, 0); const on = createParam(0, 1, 1);
      if (on) out[0] = m.mix({ a: 1 }, 1000).x;
      out[1] = m.mix({ a: 1 }, 1000).x;`
    const { instance, play } = start(source)
    play(1)
    instance.setParam(1, 0)
    instance.setParam(0, 1)
    const [, always] = play(1)
    instance.setParam(1, 1)
    expect(play(1)[0]).toEqual(always!)
  })
})

describe('as an argument', () => {
  test('works like where it was created', () => {
    const source = `
      fn route(matrix, a, b, time) => matrix.mix({ dry: a, drive: b }, time);
      fn pass(matrix, x) { const { left, right } = route(matrix, x, x * 10, 5); return left + right; }
      fn get(matrix, row) => matrix.read(row, 'left');
      ${named} out[0] = pass(m, 1); out[1] = get(m, 'drive');`
    const [sum, amount] = compute(source)
    expect(sum).toBeCloseTo(7.3, 5)
    expect(amount).toBe(0.3)
  })

  test('is not taken for an object with functions, nor the other way round', () => {
    const source = `
      fn apply(thing, x) => thing.mix(x)[0];
      const m = createParamMatrix(1, 1, 0, 1, 0.5);
      out[0] = apply(m, [4]); out[1] = apply({ mix: fn(x) => [x[0] * 3] }, [4]);`
    expect(compute(source)).toEqual([2, 12])
  })

  test.each([
    ['fn f(m) => m.read(0); out[1] = f(m);', '[f(m)] This call does not fit "f". "m" has to be a delay, a table or a curve, not a matrix'],
    ['fn f(m) { m.write(0, 1); } f(m);', '[f(m)] This call does not fit "f". "m" has to be a table or a scope, not a matrix'],
    ["fn f(m) => m.read('dry', 'left'); out[1] = f(1);", '[f(1)] This call does not fit "f". "m" has to be a matrix, not a number'],
    ["fn f(m) => m.read('wet', 'left'); out[1] = f(m);", `[f(m)] This call does not fit "f". "m" has no row 'wet'. It has 'dry' and 'drive'`],
    ['fn f(m) => m.mix({ dry: 1 }).left; out[1] = f(m);', `[f(m)] This call does not fit "f". "m.mix" needs a signal for every row, but there is none for 'drive'`],
    ['fn f(m) => m * 2; out[1] = f(m);', '[f(m)] This call does not fit "f". "m" has to be a number, not a matrix. Mix signals with it, as in "m.mix(signals)"'],
    ["fn f(x) => m.read('dry', 'left'); out[1] = f(1);", '[m] "m" is a matrix outside of the function, which cannot use it. Pass it in as an argument instead'],
  ])('%s', (code, message) => {
    expect(getMessages(`${named} out[0] = m.read('dry', 'left'); ${code}`)).toEqual([message])
  })
})

describe('messages', () => {
  const example = "const amounts = createParamMatrix(['dry', 'drive'], ['left', 'right'], 0, 1, 0);"
  const takes = `"createParamMatrix" takes the rows, the columns, the minimum, the maximum and the default, as in "${example}"`
  const defaults = 'The default of a matrix has to be a number for all amounts, or a list with a list for each row, not'
  test.each([
    ['createParamMatrix()', `[createParamMatrix()] ${takes}`],
    ['createParamMatrix(2, 2, 0, 1, 0, {}, 1)', `[createParamMatrix(2, 2, 0, 1, 0, {}, 1)] ${takes}. Options can follow in braces, as in "{ step: 1 }"`],
    ["createParamMatrix(['a', 'a'], 2, 0, 1, 0)", "['a'] There already is a row 'a'"],
    ["createParamMatrix(2, ['a', 1], 0, 1, 0)", '[1] A column has to be a symbol, which is a name in quotes, not a number'],
    ["createParamMatrix(['a b'], 2, 0, 1, 0)", `['a b'] The name of a row has to be one that a member of an object can have, but 'a b' does not only consist of letters, digits and "_", with no digit at the start`],
    ["createParamMatrix(['if'], 2, 0, 1, 0)", "['if'] The name of a row has to be one that a member of an object can have, but 'if' is part of the language"],
    ['createParamMatrix([], 2, 0, 1, 0)', '[[]] A matrix can have from 1 to 16 rows, not 0'],
    ['createParamMatrix(2, 17, 0, 1, 0)', '[17] The number of columns has to be a whole number from 1 to 16, not 17'],
    ["createParamMatrix('a', 2, 0, 1, 0)", `['a'] The rows of a matrix have to be a list of names, as in "['a', 'b']", or their number, not a symbol`],
    ["createParamMatrix(2, 2, 0, 1, 'x')", `['x'] ${defaults} a symbol`],
    ['createParamMatrix(2, 2, 0, 1, [0, 1])', `[0] ${defaults} a list with a number`],
    ['createParamMatrix(2, 2, 0, 1, [[0, 1]])', '[[[0, 1]]] The list has to have a list of defaults for each row, but it has only one item for 2 rows'],
    ["createParamMatrix(['a', 'b'], 2, 0, 1, [[0, 1], [0]])", "[[0]] The list for the row 'b' has to have one default for each column, but it has only one item for 2 columns"],
    ['createParamMatrix(2, 2, 0, 1, [[0, 1], [0, 2]])', '[2] The default of a matrix has to be from 0 to 1, not 2'],
    ['createParamMatrix(2, 2, 1, 1, 1)', '[1, 1] The minimum of a matrix has to be less than its maximum, but 1 is not less than 1'],
    ["createParamMatrix(2, 2, 0, 1, 0, { ends: 'wrap' })", '[ends] "createParamMatrix" has no option "ends". It has "mid", "step" and "randomize"'],
  ])('%s', (creation, message) => {
    expect(getMessages(`const m = ${creation}; out[0] = m.read(0, 0);`)).toEqual([message])
  })

  const has = "It has 'dry' and 'drive'"
  test.each([
    ['m.mix({ dry: 1 })', `[{ dry: 1 }] "m.mix" needs a signal for every row, but there is none for 'drive'`],
    ['m.mix({ dry: 1, drvie: 2 })', `[drvie] "m" has no row 'drvie'. ${has}`],
    ['m.mix({ dry: 1, drive: 2, wet: 3 })', `[wet] "m" has no row 'wet'. ${has}`],
    ['m.mix([1, 2])', '[[1, 2]] "m.mix" takes an object with a signal for each row, as in "m.mix({ dry: in[0], drive: in[1] })", not a list'],
    ['m.mix()', '[m.mix()] "m.mix" takes the signals, and a time in samples if the amounts should change smoothly, as in "m.mix({ dry: in[0], drive: in[1] })"'],
    ["m.mix({ dry: 1, drive: 'x' })", `['x'] "m.mix" can only mix numbers, or objects and lists of numbers, but the signal for 'drive' is a symbol`],
    ['m.mix({ dry: 1, drive: { a: 1 } })', `[{ a: 1 }] "m.mix" can only mix values of the same shape, but the signal for 'drive' is an object, and the signal for 'dry' is a number`],
    ['m.mix({ dry: 1, drive: 2 }, in[0])', '[in[0]] The time of "mix" has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ["m.read('dry')", `[m.read('dry')] "m.read" takes two values, the row and the column, as in "m.read('dry', 'left')"`],
    ["m.read('wet', 'left')", `['wet'] "m" has no row 'wet'. ${has}`],
    ["m.read(0, 'left')", `[0] The row of "m.read" has to be one of its names, not a number. ${has}`],
    ["m.read(side, 'left')", `[side] "m" needs a row for every choice of "side", but has none for 'x'. ${has}`],
    ['n.mix([1])[0]', '[[1]] "n" has 2 rows, so "n.mix" takes a list with 2 signals, but this one has only one item'],
    ['n.mix({ a: 1 })[0]', '[{ a: 1 }] "n" has 2 rows, so "n.mix" takes a list with 2 signals, as in "n.mix([in[0], in[1]])", not an object'],
    ['n.mix(zs)[0]', '[zs] "zs" is a list of zbufs, which can only be used through its items, as in "zs[0].read()"'],
    ['n.read(0, 2)', '[2] "n" has 2 columns, so the column has to be a whole number from 0 to 1, not 2'],
    ['n.read(p, 0)', '[p] "n" has 2 rows, so a param as the row has to stay within 0 to 1, unlike "p", which goes from 0 to 3'],
    ['m', '[m] "m" is a matrix, not a number. Mix signals with it, as in "m.mix(signals)"'],
    ['m.write(0, 1)', '[write] Unknown method "write". A matrix has "read" and "mix"'],
    ['m.length', '[length] "m" is a matrix, so it has no "length", which only delays, tables and lists have. Mix signals with it, as in "m.mix(signals)"'],
  ])('%s', (expression, message) => {
    const before = `${named} const n = createParamMatrix(2, 2, 0, 1, 0); const zs = createZbufs(2); const p = createParam(0, 3, 0, { step: 1 }); const side = createParam({ choices: ['dry', 'x'] });`
    expect(getMessages(`${before} const r = ${expression};`)).toEqual([message])
  })

  test.each([
    ['m = 1;', '[m] "m" is a matrix, whose amounts can only be changed on the page, so a patch cannot write to it'],
    ['m.mix({ dry: 1, drive: 2 });', '[m.mix({ dry: 1, drive: 2 })] "m.mix" has no effect as a statement, only as a value, as in "const mixed = m.mix(signals);"'],
    ["m.read('dry', 'left');", `[m.read('dry', 'left')] "m.read" has no effect as a statement, only as a value, as in "const amount = m.read(row, column);"`],
    ['fn f(x) { const m = createParamMatrix(1, 1, 0, 1, 0); return x; } out[0] = f(1);', '[createParamMatrix(1, 1, 0, 1, 0)] A function cannot create a matrix. Create it above "f", and pass it in as an argument'],
    ['out[0] = createParamMatrix(1, 1, 0, 1, 0).read(0, 0);', `[createParamMatrix(1, 1, 0, 1, 0)] "createParamMatrix" has to be the whole value of a declaration, as in "${example}"`],
  ])('%s', (statement, message) => {
    expect(getMessages(named + statement)).toEqual([message])
  })

  test('warn if it is never used', () => {
    expect(check(named)).toEqual(['warning 1:7 [m] "m" is never used'])
    expect(check(`${named} fn f(m) => m.read('dry', 'left'); out[0] = f(m);`)).toEqual([])
  })
})
