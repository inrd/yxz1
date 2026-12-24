import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play, start, startPatch } from './test-utils'

/** The first sample of each output. */
const compute = (code: string) => play(code).map((output) => output[0]!)

const operators = `fn reverse(list) => makeList(list.length, fn(i) => list[list.length - 1 - i]);
  fn rotate(list, by) => makeList(list.length, fn(i) => list[wrap(i + by, 0, list.length)]);
  fn join(a, b) => makeList(a.length + b.length, fn(i) => i < a.length ? a[i] : b[i - a.length]);
  fn slice(list, start, end) => makeList(end - start, fn(i) => list[start + i]);
  fn interleave(a, b) => makeList(a.length + b.length, fn(i) => wrap(i, 0, 2) == 0 ? a[i / 2] : b[(i - 1) / 2]);
  fn digits(list) { let sum = 0; for (const x of list) sum = sum * 10 + x; return sum; }\n`

describe('a list from a function', () => {
  test('gives the same bits as a list in brackets', () => {
    const start = 'const x = in[0]; fn wave(i) => sin(x * i) + noise();'
    const end = 'out[0] = list[0] + list[1] * list[2]; out[1] = list[x * 9]; out[2] = list.length;'
    expect(play(`const x = in[0]; const list = makeList(3, fn(i) => sin(x * i)); ${end}`)).toEqual(play(`const x = in[0]; const list = [sin(x * 0), sin(x), sin(x * 2)]; ${end}`))
    // Each call of a function counts for the seeds, so also the noises are the same.
    expect(play(`${start} const list = makeList(3, wave); ${end}`)).toEqual(play(`${start} const list = [wave(0), wave(1), wave(2)]; ${end}`))
  })

  test('can hold numbers, symbols, objects, functions and lists', () => {
    expect(compute("const list = makeList(2, fn(i) => i == 0 ? 'a' : 'b'); out[0] = list[1] == 'b'; out[1] = list[0] == 'b';")).toEqual([1, 0])
    expect(compute('const list = makeList(3, fn(i) => ({ x: i, y: i * 2 })); out[0] = list[2].x; out[1] = list[2 + beats].y;')).toEqual([2, 4])
    expect(compute('const list = makeList(3, fn(i) => fn(x) => x * i); out[0] = list[1](5); out[1] = list[2](5);')).toEqual([5, 10])
    expect(compute('const list = makeList(3, fn(y) => makeList(2, fn(x) => y * 10 + x)); out[0] = list[2][1]; out[1] = list[2].length;')).toEqual([21, 2])
  })

  test('takes a function with or without a name, a part of the language or one from an argument', () => {
    expect(compute('fn double(i) { return i * 2; } out[0] = makeList(3, double)[2];')).toEqual([4])
    expect(compute('out[0] = makeList(5, sqrt)[4];')).toEqual([2])
    expect(compute('fn third(f) => makeList(3, f)[2]; out[0] = third(fn(i) => i + 1); out[1] = third(abs);')).toEqual([3, 2])
    expect(compute('fn scaled(i, { by = 3 }) => i * by; out[0] = makeList(3, scaled)[2];')).toEqual([6])
  })

  test('can stand anywhere, also where the length has to be constant', () => {
    expect(compute('let sum = 0; for (const x of makeList(4, fn(i) => i)) sum += x; out[0] = sum;')).toEqual([6])
    expect(compute('const table = createTable(makeList(4, fn(i) => i * i)); out[0] = table.read(3);')).toEqual([9])
    expect(compute('const o = { list: makeList(2, fn(i) => i + 1) }; out[o.list[0]] = o.list.length; out[0] = 3;')).toEqual([3, 2])
    expect(compute('const make = makeList; out[0] = make(2, fn(i) => i + 5)[1];')).toEqual([6])
  })

  test('can be empty', () => {
    expect(compute('const list = makeList(0, fn(i) => i); out[0] = list.length; for (const x of list) out[0] += x + 1;')).toEqual([0])
  })

  test('gives each item memory of its own', () => {
    const [first, second] = play(`const list = makeList(2, fn(i) { const z = createZbuf(i); z.write(z.read() + i + 1); return z.read(); });
      out[0] = list[0]; out[1] = list[1];`)
    expect(first!.slice(0, 3)).toEqual([0, 1, 2])
    expect(second!.slice(0, 3)).toEqual([1, 3, 5])
    const [a, b] = play('const list = makeList(2, fn(i) => noise()); out[0] = list[0]; out[1] = list[1];')
    expect(a).not.toEqual(b)
  })

  test('keeps the values that its items had when it was made', () => {
    expect(play('fn pair(x) => makeList(2, fn(i) => x * (i + 1)); let a = in[0]; const list = pair(a); a = 9; out[0] = list[1]; out[1] = a;')[0]).toEqual(
      play('out[0] = in[0] * 2;')[0]!,
    )
  })

  test('takes no time for constant items', () => {
    const size = (code: string) => compile(code).patch!.bytes.length
    expect(size('const list = makeList(100, fn(i) => sin(i)); out[0] = list[7] * in[0];')).toBe(size('const level = sin(7); out[0] = level * in[0];'))
  })
})

describe('a function that makes a list from others', () => {
  const digits = (list: string) => {
    const { patch, diagnostics } = compile(`${operators}out[0] = digits(${list});`)
    // Not every operator is used.
    expect(diagnostics.filter(({ severity }) => severity === 'error')).toEqual([])
    return startPatch(patch!).play(1)[0]![0]
  }

  test.each([
    ['reverse([1, 2, 3])', 321],
    ['rotate([1, 2, 3], 1)', 231],
    ['rotate([1, 2, 3], -1)', 312],
    ['join([1, 2], [3])', 123],
    ['join([], [1, 2])', 12],
    ['slice([1, 2, 3, 4], 1, 3)', 23],
    ['slice([1, 2, 3, 4], 2, 2)', 0],
    ['interleave([1, 2], [3, 4])', 1324],
    ['reverse(join([1, 2], rotate(slice([3, 4, 5, 6], 0, 3), 1)))', 35421],
  ])('%s', (list, expected) => expect(digits(list)).toBe(expected))

  test('works for objects and functions as well', () => {
    const reverse = 'fn reverse(list) => makeList(list.length, fn(i) => list[list.length - 1 - i]);'
    expect(compute(`${reverse} out[0] = reverse([{ x: 1 }, { x: 2 }])[0].x; out[1] = reverse([sin, fn(x) => x * 2])[0](4);`)).toEqual([2, 8])
  })
})

describe('a list from a table', () => {
  test('has its items as they are at this point', () => {
    const code = (list: string) => `const t = createTable([1, 2, 3]); t.write(1, in[0]); const list = ${list}; t.write(1, 9); out[0] = list[0] + list[1] * list[2]; out[1] = list.length;`
    expect(play(code('makeList(t)'))).toEqual(play(code('[t.read(0), t.read(1), t.read(2)]')))
  })

  test('follows the sliders of a param table', () => {
    const { instance, play } = start('const weights = createParamTable(3, 0, 10, [1, 2, 3]); let sum = 0; for (const x of makeList(weights)) sum += x; out[0] = sum;')
    expect(play(1)[0]![0]).toBe(6)
    instance.setParam(1, 7)
    expect(play(1)[0]![0]).toBe(11)
  })

  test('can be made of a table that a function is given or creates', () => {
    expect(compute('fn last(table) { const list = makeList(table); return list[list.length - 1]; } const a = createTable([1, 2]); const b = createTable([3, 4, 5]); out[0] = last(a); out[1] = last(b);')).toEqual([2, 5])
    expect(compute('fn make(count) { const t = createTable(count, fn(i) => i + 1); return makeList(t); } out[0] = make(3)[2]; out[1] = make(5).length;')).toEqual([3, 5])
  })
})

describe('a list from a matrix', () => {
  const named = "const m = createParamMatrix(['a', 'b'], ['c', 'd', 'e'], 0, 9, [[1, 2, 3], [4, 5, 6]]);"
  const numbered = 'const m = createParamMatrix(2, 3, 0, 9, [[1, 2, 3], [4, 5, 6]]);'

  test('has a list for each row, with names as with numbers', () => {
    for (const matrix of [named, numbered]) {
      expect(compute(`${matrix} const list = makeList(m); out[0] = list.length; out[1] = list[0].length; out[2] = list[1][0]; out[3] = list[0][2];`)).toEqual([2, 3, 4, 3])
    }
    expect(compute('const m = createParamMatrix(1, 1, 0, 9, 5); const list = makeList(m); out[0] = list.length; out[1] = list[0][0];')).toEqual([1, 5])
  })

  test('gives the same as reading each amount', () => {
    const code = (list: string) => `${numbered} const list = ${list}; const row = list[in[0] * 9]; out[0] = row[in[1] * 9] + list[1][2];`
    expect(play(code('makeList(m)'))).toEqual(play(code('[[m.read(0, 0), m.read(0, 1), m.read(0, 2)], [m.read(1, 0), m.read(1, 1), m.read(1, 2)]]')))
  })

  test('follows the amounts', () => {
    const { instance, play } = start(`${named} const list = makeList(m); out[0] = list[1][0] * 10 + list[0][1];`)
    expect(play(1)[0]![0]).toBe(42)
    instance.setParam(3, 7)
    expect(play(1)[0]![0]).toBe(72)
  })

  test('can be made in a function, which then takes a table or a matrix', () => {
    const count = 'fn count(x) => makeList(x).length;'
    expect(compute(`${count} ${named} const t = createTable([1, 2, 3, 4, 5]); out[0] = count(m); out[1] = count(t);`)).toEqual([2, 5])
    expect(compute(`fn read(x) { const list = makeList(x); return list[1][2] + x.read('a', 'c'); } ${named} out[0] = read(m);`)).toEqual([7])
  })
})

describe('errors', () => {
  const known = 'so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'

  test.each([
    ['makeList()', 'error 1:16 [makeList()] "makeList" takes the number of items and a function that gives each, or a table or a matrix, as in "makeList(8, fn(i) => i * 100)"'],
    ['makeList(1, abs, 2)', 'error 1:16 [makeList(1, abs, 2)] "makeList" takes the number of items and a function that gives each, or a table or a matrix, as in "makeList(8, fn(i) => i * 100)"'],
    ['makeList(8)', 'error 1:25 [8] This is a number, but by itself, "makeList" only takes a table or a matrix. After the number of items has to follow a function that gives each, as in "makeList(8, fn(i) => i * 100)"'],
    ['makeList([1, 2])', 'error 1:25 [[1, 2]] This is already a list, so it needs no "makeList"'],
    ["makeList('a')", `error 1:25 ['a'] 'a' is a symbol, but by itself, "makeList" only takes a table or a matrix`],
    ['makeList([1, 2], abs)', 'error 1:25 [[1, 2]] This is a list, not the number of items. To compute something from each of its items, write "makeList(list.length, fn(i) => list[i] * 2)"'],
    ['makeList(2.5, abs)', 'error 1:25 [2.5] The number of items in a list has to be a whole number from 0 on, not 2.5'],
    ['makeList(-1, abs)', 'error 1:25 [-1] The number of items in a list has to be a whole number from 0 on, not -1'],
    ['makeList(1 / 0, abs)', 'error 1:25 [1 / 0] The number of items in a list has to be a whole number from 0 on, not Infinity'],
    ['makeList(in[0], abs)', `error 1:25 [in[0]] The number of items in a list has to be known while compiling, ${known}`],
    ['makeList(samplerate, abs)', `error 1:25 [samplerate] The number of items in a list has to be known while compiling, ${known}`],
    ['makeList(2, 3)', 'error 1:28 [3] After the number of items, "makeList" takes a function that gives each item, not a number, as in "makeList(8, fn(i) => i * 100)"'],
    ['makeList(2, max)', 'error 1:28 [max] The function for the items of a list takes one value, the position, as in "makeList(8, fn(i) => i * 100)"'],
    ['makeList(2, fn() => 1)', 'error 1:28 [fn() => 1] The function for the items of a list takes one value, the position, as in "makeList(8, fn(i) => i * 100)"'],
    ['makeList(2, fn(i) {})', 'error 1:28 [fn(i) {}] The function for the items of a list has to return the value of each, as in "return 1;"'],
    ['makeList(2, fn(i) => x)', 'error 1:37 [x] Unknown name "x"'],
  ])('%s', (code, expected) => expect(check(`const list =   ${code}; out[0] = list.length;`)).toEqual([expected]))

  test('tell at which item they are', () => {
    expect(check('const a = [1, 2];\nconst b = makeList(3, fn(i) => a[i]);\nout[0] = b[0];')).toEqual([
      'error 2:11 [makeList(3, fn(i) => a[i])] This call does not fit the function. "a" has 2 items, so the index has to be a whole number from 0 to 1, not 2. This happens at i = 2',
    ])
    expect(check('fn first(a) => makeList(3, fn(i) => a[i])[0];\nout[0] = first([1, 2]);')).toEqual([
      'error 2:10 [first([1, 2])] This call does not fit the function. "a" has 2 items, so the index has to be a whole number from 0 to 1, not 2. This happens at i = 2',
    ])
  })

  test('are at the call of a function that passes in the wrong thing', () => {
    expect(check('fn count(n) => makeList(n, abs).length;\nout[0] = count(2.5);')).toEqual([
      'error 2:10 [count(2.5)] This call does not fit "count". The number of items in a list has to be a whole number from 0 on, not 2.5',
    ])
    expect(check('fn count(t) => makeList(t).length;\nout[0] = count([1, 2]);')).toEqual(['error 2:10 [count([1, 2])] This call does not fit "count". "t" has to be a table or a matrix, not a list'])
    expect(check('fn count(f) => makeList(2, f).length;\nout[0] = count(2);')).toEqual([
      'error 2:10 [count(2)] This call does not fit "count". After the number of items, "makeList" takes a function that gives each item, not a number, as in "makeList(8, fn(i) => i * 100)"',
    ])
  })

  test('of a table or other memory', () => {
    expect(check('const t = createTable(samplerate);\nout[0] = makeList(t)[0];')).toEqual([
      'error 2:19 [t] The length of "t" depends on the sample rate, but how many items a list has needs to be known while compiling',
    ])
    expect(check('const zs = createZbufs(2);\nzs[0].write(1);\nzs[1].write(1);\nout[0] = makeList(zs)[0];')).toEqual([
      'error 4:19 [zs] "zs" is a list of zbufs, but by itself, "makeList" only takes a table or a matrix',
    ])
  })

  test('for a list that can change or that has no effect', () => {
    expect(check('let a = makeList(2, abs); out[0] = 1;')).toEqual(['error 1:9 [makeList(2, abs)] "a" is declared with let, so it cannot be a list, which never changes. Use const instead'])
    expect(check('makeList(2, abs); out[0] = 1;')).toEqual(['error 1:1 [makeList(2, abs)] "makeList" has no effect as a statement, only as a value, as in "out[0] = makeList(8, fn(i) => i * 100);"'])
  })

  test('do not count in code that never runs', () => {
    expect(compute('fn rest(list) => list.length == 0 ? 0 : makeList(list.length - 1, abs).length; out[0] = rest([]); out[1] = rest([1, 2, 3]);')).toEqual([0, 2])
    expect(compute('fn size(n) { if (n < 0) return 0; return makeList(n, abs).length; } out[0] = size(-3); out[1] = size(3);')).toEqual([0, 3])
  })
})

describe('a list that is too long', () => {
  const reason = 'Each item inserts the whole body of the function that gives it, and of all functions that it calls'

  test('is reported once', () => {
    expect(check('const a = makeList(1e9, fn(i) => i);\nconst b = makeList(1e9, abs);\nout[0] = a[0] + b[0];')).toEqual([
      `error 1:11 [makeList(1e9, fn(i) => i)] The patch gets too large with this list. ${reason}`,
    ])
    expect(check('fn size(n) => makeList(n, fn(i) => noise()).length;\nout[0] = size(1e9);')).toEqual([
      `error 2:10 [size(1e9)] The patch gets too large with this call, because of a list in "size". ${reason}`,
    ])
    expect(check('const t = createTable(1e6);\nout[0] = makeList(t)[0];')).toEqual([`error 2:10 [makeList(t)] The patch gets too large with this list. ${reason}`])
  })
})
