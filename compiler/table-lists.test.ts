import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { blockSize, check, start } from './test-utils'

/** The first samples of the first output, of a patch without inputs that compiles without any warning. */
const compute = (source: string, count: number) => start(source).play(Math.ceil(count / blockSize))[0]!.slice(0, count)

/** Counts the samples in "n", from 0. */
const counter = 'const c = createZbuf(); c.write(c.read() + 1); const n = c.read();'

const inf = '1 / 0'
const nan = '0 / 0'

describe('creation', () => {
  test.each([
    ['createTables([[1, 2, 3], [4, 5, 6]])', [1, 2, 3, 4, 5, 6]],
    ['createTables([[7]])', [7]],
    ['createTables(2, 3)', [0, 0, 0, 0, 0, 0]],
    ['createTables(2, 3, fn(w, i) => w * 10 + i)', [0, 1, 2, 10, 11, 12]],
    ['createTables(2, 2, max)', [0, 1, 1, 1]],
    // Rounded up, as for a single table.
    ['createTables(2, 1.5, fn(w, i) => w * 10 + i)', [0, 1, 10, 11]],
    ["createTables(2, 2, fn(w, i) => w - i, { ends: 'clamp' })", [0, -1, 1, 0]],
    ["createTables([[1], [2]], { ends: 'wrap' })", [1, 2]],
    ['createTables([[1e-31, 1], [2, -1e-31]])', [0, 1, 2, 0]],
  ])('%s', (creation, items) => {
    const source = `const ts = ${creation}; ${counter} const size = ts[0].length; ts[0].write(0, ts[0].read(0));
      out[0] = ts[n / size].read(wrap(n, 0, size)); out[1] = ts.length * size;`
    const [values, counts] = start(source).play(1)
    expect(values!.slice(0, items.length)).toEqual(items)
    expect(counts![0]).toBe(items.length)
  })

  test('takes everything from variables and arguments', () => {
    const source = `
      const rows = [[1, 2], [3, 4]];
      fn pick(list, options, w, i) { const ts = createTables(list, options); return ts[w].read(i); }
      fn fill(count, size, w) { const ts = createTables(count, size, fn(w, i) => w * 10 + i); return ts[w].read(1); }
      let one = 1;
      out[0] = pick(rows, { ends: 'clamp' }, one, 9) + 100 * fill(3, 2, one);`
    expect(compute(source, 1)).toEqual([1104])
  })

  test('can depend on the sample rate', () => {
    // 1200 items at 48000 Hz.
    const source = `const ts = createTables(3, msToSamples(25)); ${counter} let w = 1; ts[w].write(-1, 7);
      out[0] = ts[1].read(1199) + 10 * ts[0].read(1199) + 100 * ts[2].read(1199) + 1000 * ts[2].read(0); out[1] = ts[w].length; out[2] = n;`
    const [sum, length] = start(source).play(1)
    expect([sum![0], length![0]]).toEqual([7, 1200])
    expect(() => start('const ts = createTables(3, secToSamples(100)); ts[0].write(0, 1); out[0] = ts[0].read(0);')).toThrow('the table "ts" is not from 1 to 10000000')
  })

  test('goes back to its content with a reset', () => {
    const { instance, play } = start('const ts = createTables([[1, 2], [3, 4]]); let w = 1; out[0] = ts[w].read(0); ts[w].write(0, ts[w].read(0) + 1);')
    expect(play(1)[0]!.slice(0, 3)).toEqual([3, 4, 5])
    instance.reset()
    expect(play(1)[0]!.slice(0, 3)).toEqual([3, 4, 5])
  })
})

/** What single tables give that are picked by hand, to compare with. */
const rows = [[10, 20, 40], [-1, -2, -4], [5, 6, 8], [100, 300, 700]]
const positions = ['0', '1', '2', '0.5', '1.75', '2.5', '3', '-1', '-0.5', '-7.25', '3e9', '1e300', '-1e300', '1e17', '4503599627370497.5', '1.9999999999999998', inf, `-${inf}`, nan]

describe('picking', () => {
  test.each(['wrap', 'clamp'])('reads the same as from a table by itself, with the ends "%s"', (ends) => {
    for (const position of positions) {
      const source = `const ts = createTables(${JSON.stringify(rows)}, { ends: '${ends}' }); let p = ${position}; ${counter} out[0] = ts[n].read(p); out[1] = ts[2].read(p);`
      const single = rows.map((row) => compute(`const t = createTable([${row}], { ends: '${ends}' }); let p = ${position}; out[0] = t.read(p);`, 1)[0]!)
      const [picked, constant] = start(source).play(1)
      expect([position, ...picked!.slice(0, 4)]).toEqual([position, ...single])
      expect(constant![0]).toBe(single[2]!)
    }
  })

  test.each(['wrap', 'clamp'])('never writes to another table, with the ends "%s"', (ends) => {
    for (const position of positions) {
      const write = (target: string) => `let p = ${position}; ${target}.write(p, 1);`
      const read = (name: (w: number) => string) => rows.flatMap((row, w) => row.map((_, i) => `sum = sum * 3 + ${name(w)}.read(${i});`)).join(' ')
      const listed = `const ts = createTables(4, 3, { ends: '${ends}' }); let w = 1; let sum = 0; ${write('ts[w]')} ${read((w) => `ts[${w}]`)} out[0] = sum;`
      const zeros = 'createTable([0, 0, 0]'
      const single = `const t0 = ${zeros}); const t1 = ${zeros}, { ends: '${ends}' }); const t2 = ${zeros}); const t3 = ${zeros}); let sum = 0; ${write('t1')} ${read((w) => `t${w}`)} out[0] = sum;`
      expect([position, ...compute(listed, 1)]).toEqual([position, ...compute(single, 1)])
    }
  })

  test('follows the rules of a list for the index', () => {
    const lists = 'const ts = createTables([[10], [20], [30], [40]]); const list = [10, 20, 30, 40];'
    for (const index of ['0', '1.9', '3', '4', '-1', '-0.5', '7.5', '1e300', inf, `-${inf}`, nan]) {
      const [picked, item] = start(`${lists} let w = ${index}; out[0] = ts[w].read(0); out[1] = list[w];`).play(1)
      expect([index, picked![0]]).toEqual([index, item![0]!])
    }
  })

  test('takes a param', () => {
    expect(compute('const which = createParam(0, 2, 1, { step: 1 }); const ts = createTables([[1], [2], [3]]); out[0] = ts[which].read(0);', 1)).toEqual([2])
  })

  test('happens where the index is computed', () => {
    const source = `const ts = createTables([[1, 2], [3, 4]]); let w = 0; let sum = ts[w].read(0); w = 1; sum += 10 * ts[w].read(1);
      if (w > 0) { ts[w].write(0, 7); w = 0; ts[w].write(0, 5); } out[0] = sum + 100 * ts[0].read(0) + 1000 * ts[1].read(0);`
    expect(compute(source, 1)).toEqual([1 + 40 + 500 + 7000])
  })
})

describe('use', () => {
  test('a picked table and the whole list can be passed to a function', () => {
    const source = `
      fn swap(table, x) { const old = table.read(0); table.write(0, x); return old + table.length; }
      fn read(tables, w, i) { return tables[w].read(i) * tables.length; }
      const ts = createTables([[1, 2, 3], [4, 5, 6]]);
      let w = 1;
      out[0] = swap(ts[w], 9) + 100 * read(ts, w, 0) + 10000 * read(ts, 0, 0);`
    expect(compute(source, 1)).toEqual([7 + 1800 + 20000])
  })

  test('a loop goes through the tables, and makeList through the items of one', () => {
    const source = `
      const ts = createTables(3, 2, fn(w, i) => 10 * w + i);
      let sum = 0;
      for (const t of ts) sum += t.read(1);
      let w = 2;
      for (const item of makeList(ts[w])) sum = sum * 100 + item;
      out[0] = sum;`
    expect(compute(source, 1)).toEqual([332021])
  })

  test('an "oversample" reads them, but cannot write them', () => {
    const lists = 'const ts = createTables([[1, 1], [2, 2]]); let w = 1; let x = 0;'
    expect(compute(`${lists} oversample (2) { x = ts[w].read(0.5); } out[0] = x;`, 400).at(-1)).toBeCloseTo(2, 3)
    expect(check(`${lists} oversample (2) { ts[w].write(0, 1); x = ts[0].read(0); } out[0] = x;`)).toEqual([
      expect.stringContaining('"ts[w]" is a table outside of the "oversample", which can only read it'),
    ])
  })

  test('is a single table of the patch', () => {
    expect(compile('const ts = createTables(500, 4); let w = 1; ts[w].write(0, 1); out[0] = ts[w].read(0);').patch!.tableNames).toEqual(['ts'])
  })
})

test.each([
  [512, 16],
  [1024, 8],
])('eight waves of %d items with %d harmonics can be computed', (length, harmonics) => {
  const source = `const ts = createTables(8, ${length}, fn(w, i) { let sum = 0; for (let k = 1; k <= ${harmonics}; k++) sum += sin(2 * pi * i * k / ${length}) / k; return sum; });
    out[0] = ts[7].read(0);`
  expect(check(source)).toEqual([])
})

describe('names', () => {
  const named = "const ts = createTables(['low', 'mid', 'high'], 2, fn(name, i) => (name == 'low' ? 10 : name == 'mid' ? 20 : 30) + i);"

  test('pick a table by a symbol, a param with choices and another changing symbol', () => {
    // In another order, and without one of them.
    const source = `${named} const which = createParam({ choices: ['high', 'low'] }); ${counter}
      const changing = n == 1 ? 'mid' : 'high';
      out[0] = ts['mid'].read(1); out[1] = ts[which].read(1); out[2] = ts[changing].read(0); out[3] = ts['low'].length * ts.length;`
    expect(start(source).play(1).map((output) => output.slice(0, 3))).toEqual([[21, 21, 21], [31, 31, 31], [30, 20, 30], [6, 6, 6]])
  })

  test('only write to the table that is picked', () => {
    const source = `const ts = createTables(['a', 'b', 'c'], 2); let n = 1; const name = n ? 'b' : 'a';
      ts[name].write(3, 5); ts['c'].write(0, 7);
      let sum = 0; for (const t of ts) for (let i = 0; i < t.length; i++) sum = sum * 10 + t.read(i); out[0] = sum;`
    expect(compute(source, 1)).toEqual([570])
  })

  test('work through functions, whose arguments can be the list, the name and the names', () => {
    const source = `${named}
      fn read(tables, name, i) { return tables[name].read(i); }
      fn readHigh(tables) { return tables['high'].read(0); }
      fn create(names, name) { const own = createTables(names, 1, fn(name, i) => name == 'x' ? 1 : 2); return own[name].read(0); }
      fn createAny(keys, key) { const own = createTables(keys, 1, fn(key, i) => i + 1); return own[key].read(0); }
      let n = 1; const name = n ? 'mid' : 'low';
      out[0] = read(ts, name, 1) + 100 * readHigh(ts) + 10000 * create(['x', 'y'], 'y') + 100000 * (createAny(3, 2) + createAny(['p', 'q'], 'q'));`
    expect(compute(source, 1)).toEqual([21 + 3000 + 20000 + 200000])
  })

  test('give the same patch as numbers', () => {
    const byName = "const ts = createTables(['a', 'b'], 2, fn(name, i) => name == 'a' ? i : -i); out[0] = ts['b'].read(in[0]);"
    const byNumber = 'const ts = createTables(2, 2, fn(w, i) => w == 0 ? i : -i); out[0] = ts[1].read(in[0]);'
    expect(compile(byName).patch!.bytes).toEqual(compile(byNumber).patch!.bytes)
  })

  test.each([
    ["out[0] = ts['x'].read(0);", `error 2:13 ['x'] "ts" has no table 'x'. It has 'low', 'mid' and 'high'`],
    ['out[0] = ts[0].read(0);', `error 2:13 [0] The tables of "ts" have names, so its index has to be one of them, not a number. It has 'low', 'mid' and 'high'`],
    ["const p = createParam({ choices: ['low', 'x'] }); out[0] = ts[p].read(0);", `error 2:63 [p] "ts" needs a table for every choice of "p", but has none for 'x'. It has 'low', 'mid' and 'high'`],
    ['out[0] = ts;', `error 2:10 [ts] "ts" is a list of tables, which can only be used through its items, as in "ts['low'].read(0)"`],
    ["fn f(name) { const own = createTables(['a'], 1); return own[name].read(0); } out[0] = f('b');", `error 2:87 [f('b')] This call does not fit "f". "own" has no table 'b'. It has 'a'`],
    ["fn f(list) { return list['a'].read(0); } const own = createTables([[1]]); out[0] = f(own);", `error 2:84 [f(own)] This call does not fit "f". 'a' is a symbol, not a number. It can be compared, as in "mode == 'a'"`],
    ["const a = createTables(['a', 'a'], 4);", `error 2:30 ['a'] There already is a table 'a'`],
    ["const a = createTables(['a', 1], 4);", 'error 2:30 [1] The name of a table has to be a symbol, which is a name in quotes, not a number'],
    ['const a = createTables([], 4);', 'error 2:24 [[]] "createTables" needs a list with at least one item'],
    ["const a = createTables(['a', 'b']);", `error 2:25 ['a'] "createTables" takes a list with a list of items for each table, not a list with a symbol. After a list of names has to follow the number of items in each table`],
    ["const a = createTables(['a', 'b'], 2, fn(name, i) => name == 'b' ? 1 / 0 : 1);", `error 2:39 [fn(name, i) => name == 'b' ? 1 / 0 : 1] The items of a table have to be finite, but the function gives Infinity at the position 0 of the table 'b'`],
  ])('%j', (source, error) => {
    expect(check(`${named}\n${source}`)).toEqual([error])
  })
})

const inputs = 'inputs, params, zbufs, delays, timers, tables, matrices, curves'
const creation = 'as in "const patterns = createTables([[57, 60, 64], [55, 59, 62]]);"'
const usage = `"createTables" takes the number of tables or a list of their names, the number of their items and a function that gives each item, or only a list with a list of items for each table, ${creation}`
const fillExample = 'as in "const waves = createTables(8, 256, fn(w, i) => tanh(sin(2 * pi * i / 256) * (w + 1)));"'

describe('errors', () => {
  test.each([
    ['const a = createTables();', `error 2:11 [createTables()] ${usage}`],
    ['const a = createTables(4);', `error 2:11 [createTables(4)] ${usage}`],
    ['const a = createTables(4, 4, fn(w, i) => 1, 3);', `error 2:11 [createTables(4, 4, fn(w, i) => 1, 3)] ${usage}`],
    ['const a = createTables([[1]], 4);', 'error 2:31 [4] A list already gives the items of the tables, so only options can follow it'],
    ['const a = createTables([1, 2]);', 'error 2:25 [1] "createTables" takes a list with a list of items for each table, not a list with a number'],
    ['const a = createTables([]);', 'error 2:24 [[]] "createTables" needs a list with at least one item'],
    ['const a = createTables([[]]);', 'error 2:25 [[]] "createTables" needs a list with at least one item'],
    ['const a = createTables([[1, 2], [3]]);', 'error 2:33 [[3]] The tables of a list all have the same length, but the first one has 2 items, and the list 1 has only one item'],
    ['const a = createTables([[1, in[0]]]);', `error 2:29 [in[0]] A value for "createTables" has to be constant, so it cannot depend on ${inputs}, the sample rate, the tempo or "let" variables`],
    ['const a = createTables(0, 4);', 'error 2:24 [0] The number of tables has to be a whole number from 1 to 1000, not 0'],
    ['const a = createTables(1001, 4);', 'error 2:24 [1001] The number of tables has to be a whole number from 1 to 1000, not 1001'],
    ['const a = createTables(samplerate, 4);', `error 2:24 [samplerate] The number of tables has to be known while compiling, so it cannot depend on ${inputs}, the sample rate, the tempo or "let" variables`],
    ['const a = createTables(4, 0);', 'error 2:27 [0] The number of items has to be from 1 to 10000000, not 0'],
    ['const a = createTables(4, 4e6);', 'error 2:11 [createTables(4, 4e6)] The tables of a patch can have up to 10000000 items together, and with this one they have more'],
    ['const a = createTables(4, 4, 5);', `error 2:30 [5] After the number of items, "createTables" takes a function that gives each item, not a number, ${fillExample}`],
    ['const a = createTables(4, 4, fn(i) => i);', `error 2:30 [fn(i) => i] The function for the items of a table takes two values, the number or the name of the table and the position, ${fillExample}`],
    ['const a = createTables(4, 4, sin);', `error 2:30 [sin] The function for the items of a table takes two values, the number or the name of the table and the position, ${fillExample}`],
    ['const a = createTables(4, 4, fn(w, i) => 1 / (w * 4 + i - 6));', 'error 2:30 [fn(w, i) => 1 / (w * 4 + i - 6)] The items of a table have to be finite, but the function gives Infinity at the position 2 of the table 1'],
    // The index.
    ['out[0] = ts[2].read(0);', 'error 2:13 [2] "ts" has 2 items, so the index has to be a whole number from 0 to 1, not 2'],
    ['const p = createParam(0, 2, 0); out[0] = ts[p].read(0);', 'error 2:45 [p] "ts" has 2 items, so a param as the index has to stay within 0 to 1, unlike "p", which goes from 0 to 2'],
    ["out[0] = ts['a'].read(0);", `error 2:13 ['a'] 'a' is a symbol, not a number. It can be compared, as in "mode == 'a'"`],
    // Tables in the place of something else.
    ['out[0] = ts;', 'error 2:10 [ts] "ts" is a list of tables, which can only be used through its items, as in "ts[0].read(0)"'],
    ['let w = 0; out[0] = ts[w];', 'error 2:21 [ts[w]] "ts[w]" is a table, not a number. Read it at a position, as in "ts[w].read(0)"'],
    ['ts = 1;', 'error 2:1 [ts] "ts" is a list of tables, so it cannot be assigned. Write to one of its items, as in "ts[0].write(0, 1);"'],
    ['ts[1] = 1;', 'error 2:1 [ts[1]] "ts[1]" is a table, so it cannot be assigned, only written, as in "ts[1].write(0, 1);"'],
    ['ts.write(0, 1);', 'error 2:4 [write] "ts" is a list of tables, so it has no "write". Write to one of its items, as in "ts[0].write(0, 1);"'],
    ['const list = [createTable(4)];', `error 2:15 [createTable(4)] A list in brackets cannot hold a table, only numbers, symbols, objects, functions and other lists. To create several at once, write "const patterns = createTables([[57, 60, 64], [55, 59, 62]]);"`],
  ])('%j', (source, error) => {
    expect(check(`const ts = createTables([[1, 2], [3, 4]]);\n${source}`)).toEqual([error])
  })

  test('that depend on the call are reported there', () => {
    expect(check('fn f(rows, w) { const ts = createTables(rows); return ts[w].read(0); }\nlet w = 0; out[0] = f([[1], [2]], w) + f([[1], [2, 3]], w) + f([1], 0) + f([[1]], 1);')).toEqual([
      expect.stringContaining('This call cannot create "ts" in "f". The tables of a list all have the same length'),
      expect.stringContaining('This call does not fit "f". "createTables" takes a list with a list of items for each table, not a list with a number'),
      expect.stringContaining('This call does not fit "f". "ts" has only one item, so the index has to be 0, not 1'),
    ])
  })
})

test.each([
  ['const ts = createTables(2, 4);', ['warning 1:7 [ts] "ts" is never read or written']],
  ['const ts = createTables(2, 4); let w = 1; out[0] = ts[w].read(0);', ['warning 1:7 [ts] "ts" is never written, so reading its items always gives 0']],
  ['const ts = createTables(2, 4); let w = 1; ts[w].write(0, 1); out[0] = 1;', ['warning 1:7 [ts] "ts" is never read']],
  ['const ts = createTables([[1], [2]]); let w = 1; out[0] = ts[w].read(0);', []],
  ['const ts = createTables(2, 4); let w = 1; ts[w].write(0, 1); out[0] = ts[0].read(0);', []],
])('warnings for %j', (source, warnings) => {
  expect(check(source)).toEqual(warnings)
})
