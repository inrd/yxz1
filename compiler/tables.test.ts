import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { blockSize, check, start } from './test-utils'

/** The first samples of the first output, of a patch without inputs that compiles without any warning. */
const compute = (source: string, count: number) => start(source).play(Math.ceil(count / blockSize))[0]!.slice(0, count)

/** What `read` gives for each position. */
const readAll = (creation: string, positions: number[]) =>
  positions.map((position) => compute(`const t = ${creation}; let p = ${position}; out[0] = t.read(p);`, 1)[0]!)

const inf = '1 / 0'

/** Counts the samples in "n", from 0. */
const counter = 'const c = createZbuf(); c.write(c.read() + 1); const n = c.read();'

describe('creation', () => {
  test.each([
    ['createTable(3)', [0, 0, 0]],
    ['createTable([5, -6, 7])', [5, -6, 7]],
    ['createTable([5])', [5]],
    ['createTable(3, fn(i) => i * 2 + 1)', [1, 3, 5]],
    ['createTable(3, sqrt)', [0, 1, Math.SQRT2]],
    // Rounded up.
    ['createTable(2.1)', [0, 0, 0]],
    ['createTable(2.1, fn(i) => i)', [0, 1, 2]],
    ['createTable(0.5, fn(i) => 8)', [8]],
    ["createTable(2, { ends: 'clamp' })", [0, 0]],
    ["createTable([1, 2], { ends: 'wrap' })", [1, 2]],
    ["createTable(2, fn(i) => i, { ends: 'clamp' })", [0, 1]],
    ['createTable(2, {})', [0, 0]],
    // Tiny values are flushed like written ones.
    ['createTable([1e-31, 1e-30, -1e-31])', [0, 1e-30, 0]],
  ])('%s', (creation, items) => {
    const source = `const t = ${creation}; ${counter} t.write(-1, t.read(-1)); out[0] = t.read(n); out[1] = t.length;`
    const [values, lengths] = start(source).play(1)
    expect(values!.slice(0, items.length)).toEqual(items)
    expect(lengths![0]).toBe(items.length)
  })

  test('takes the values and the function from variables', () => {
    const source = `
      const SIZE = 4;
      const list = [3, 1, 2, 0];
      fn pick(i) { return list[i] * 10; }
      const options = { ends: 'clamp' };
      const a = createTable(list);
      const b = createTable(SIZE, pick, options);
      ${counter}
      out[0] = a.read(n);
      out[1] = b.read(n);`
    const [a, b] = start(source).play(1)
    expect(a!.slice(0, 5)).toEqual([3, 1, 2, 0, 3])
    expect(b!.slice(0, 5)).toEqual([30, 10, 20, 0, 0])
  })

  test('runs a function with variables, loops and branches for each item', () => {
    const source = `
      fn harmonic(i, k) { return sin(2 * pi * i * k / 16) / k; }
      const t = createTable(16, fn(i) {
        if (i == 3) return -5;
        let sum = 0;
        for (let k = 1; k <= 3; k++) sum += harmonic(i, k);
        if (sum > 1) sum = 1; else sum *= 2;
        return sum;
      });
      ${counter}
      out[0] = t.read(n);
      let sum = 0;
      for (let k = 1; k <= 3; k++) sum += harmonic(n, k);
      if (sum > 1) sum = 1; else sum *= 2;
      out[1] = n == 3 ? -5 : sum;`
    const [table, direct] = start(source).play(1)
    expect(table!.slice(0, 16)).toEqual(direct!.slice(0, 16))
  })

  test('does not mix up the variables inside and outside of the function', () => {
    const source = `
      let a = in[0]; let b = in[0]; let c = in[0]; let d = in[0];
      fn make(x, y) {
        const z = y * 2;
        const t = createTable(3, fn(i) { let u = i; let v = u * x; u = v + z; return u; });
        ${counter}
        return t.read(n);
      }
      out[0] = make(10, 1);
      out[1] = a + b + c + d;`
    expect(start(source).play(1)[0]!.slice(0, 4)).toEqual([2, 12, 22, 2])
  })

  test('leaves nothing of the function in the patch', () => {
    const { bytes } = compile('const t = createTable(3, fn(i) { let x = i; return x * 2; }); out[0] = t.read(1);').patch!
    expect(bytes).toEqual(compile('const t = createTable([0, 2, 4]); out[0] = t.read(1);').patch!.bytes)
  })

  test('can depend on the sample rate', () => {
    // 1200 items at 48000 Hz.
    const source = `const t = createTable(msToSamples(25)); ${counter} if (n == 0) t.write(-1, 7); out[0] = t.read(1199); out[1] = t.length; out[2] = t.read(n);`
    const [last, length, all] = start(source).play(20)
    expect([last![0], length![0]]).toEqual([7, 1200])
    expect(all!.flatMap((value, i) => (value === 0 ? [] : i))).toEqual([1199, 2399])
    expect(start('const t = createTable(samplerate / 32001); t.write(0, 1); out[0] = t.length + t.read(0);').play(1)[0]![0]).toBe(3)
  })

  test('fails to start with an impossible number of items', () => {
    const use = 't.write(0, 1); out[0] = t.read(0);'
    expect(() => start(`const d = createDelay(5); d.write(1); const t = createTable(samplerate - 48000); ${use} out[1] = d.read(1);`)).toThrow(
      'At 48000 Hz, the number of items of the table "t" is not from 1 to 10000000',
    )
    expect(() => start(`fn f(x) { const t = createTable(secToSamples(x)); t.write(0, 1); return t.read(0); } out[0] = f(200) + f(100);`)).toThrow(
      'At 48000 Hz, the tables have more items together than the 10000000 that a patch can have',
    )
    // Apart from the delays, which have a limit of their own.
    start(`const d = createDelay(secToSamples(200)); d.write(1); const t = createTable(secToSamples(200)); ${use} out[1] = d.read(1);`)
  })
})

describe('reading', () => {
  const items = [10, 20, 40]
  const wrap = 'createTable([10, 20, 40])'
  const clamp = "createTable([10, 20, 40], { ends: 'clamp' })"

  test('gives the items at whole numbers, and blends them in between', () => {
    for (const creation of [wrap, clamp]) expect(readAll(creation, [0, 1, 2, 0.5, 0.25, 1.75])).toEqual([10, 20, 40, 15, 12.5, 35])
  })

  test('wraps around by default', () => {
    expect(readAll(wrap, [3, 4, 5, 6, 3e9, -1, -2, -3, -4, -3e9 + 1])).toEqual([10, 20, 40, 10, 10, 40, 20, 10, 40, 20])
    // Between the last and the first item.
    expect(readAll(wrap, [2.5, -0.5, 2.25, -0.75, 5.5, 3.5, -2.5])).toEqual([25, 25, 32.5, 32.5, 25, 15, 15])
    expect(readAll(wrap, [2 ** 40, 2 ** 52 + 1, -(2 ** 45)])).toEqual([2 ** 40, 2 ** 52 + 1, -(2 ** 45)].map((p) => items[((p % 3) + 3) % 3]!))
  })

  test('stops at the ends if they clamp', () => {
    expect(readAll(clamp, [2.5, 3, 1e300, -0.5, -1, -1e300])).toEqual([40, 40, 40, 10, 10, 10])
  })

  test('wraps a single item', () => {
    expect(readAll('createTable([5])', [0, 0.5, 1, -7.3])).toEqual([5, 5, 5, 5])
    expect(readAll("createTable([5], { ends: 'clamp' })", [0, 0.5, 1, -7.3])).toEqual([5, 5, 5, 5])
  })

  test.each([
    ['0 / 0', 10, 10],
    [inf, 10, 40],
    [`-${inf}`, 10, 10],
  ])('gives an item for the position %s', (position, wrapped, clamped) => {
    for (const keyword of ['let', 'const']) {
      const source = (creation: string) => `const t = ${creation}; ${keyword} p = ${position}; out[0] = t.read(p);`
      expect(compute(source(wrap), 1)).toEqual([wrapped])
      expect(compute(source(clamp), 1)).toEqual([clamped])
    }
  })

  test('is exact at a whole number, whatever is next to it', () => {
    const source = (at: number) => `const t = createTable(3); t.write(0, 1); t.write(1, ${inf}); t.write(2, 0 / 0); let p = ${at}; out[0] = t.read(p);`
    expect([0, 1, 2, -3].map((at) => compute(source(at), 1)[0])).toEqual([1, Infinity, NaN, 1])
  })

  test('gives the same for constant, fixed and changing positions', () => {
    for (const ends of ['wrap', 'clamp']) {
      for (const position of [0, 1.5, 2, 2.75, 3, -1, -0.25, 7.5]) {
        const read = (p: string) => compute(`const t = createTable([10, 20, 40], { ends: '${ends}' }); ${p} out[0] = t.read(p);`, 1)[0]
        const expected = read(`let p = ${position};`)
        expect(read(`const p = ${position};`)).toBe(expected!)
        expect(read(`const p = samplerate / 48000 * ${position};`)).toBe(expected!)
      }
    }
  })

  test('is not constant', () => {
    const table = 'const t = createTable([1, 2]); '
    expect(check(`${table}const z = createZbuf(t.read(0)); z.write(1); out[0] = z.read();`)).toEqual([
      'error 1:53 [t.read(0)] A value for "createZbuf" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables',
    ])
    expect(check(`${table}const d = createDelay(t.read(0)); d.write(1); out[0] = d.read(1);`)).toHaveLength(1)
    expect(check(`${table}out[0] = in[t.read(0)];`)).toHaveLength(1)
  })
})

describe('writing', () => {
  test('takes effect at once, in the order of the code', () => {
    const source = `
      const t = createTable(2);
      out[0] = t.read(0);
      const before = t.read(0);
      t.write(0, t.read(0) + 1);
      out[1] = t.read(0);
      t.write(0, t.read(0) * 10);
      out[2] = t.read(0);
      out[3] = before;`
    expect(start(source).play(1).map((output) => output.slice(0, 3))).toEqual([[0, 10, 110], [1, 11, 111], [10, 110, 1110], [0, 10, 110]])
  })

  test.each([
    ['wrap', [0, 0.9, 1, 2, 3, 4.5, -0.1, -1, -2, -3, 3e9], [0, 0, 1, 2, 0, 1, 2, 2, 1, 0, 0]],
    ['clamp', [0, 0.9, 1, 2, 3, 4.5, -0.1, -1, 1e300], [0, 0, 1, 2, 2, 2, 0, 0, 2]],
  ])('goes to the item at or below the position (%s)', (ends, positions, items) => {
    for (const keyword of ['let', 'const']) {
      const written = positions.map((position) => {
        const [values] = start(`const t = createTable(3, { ends: '${ends}' }); ${keyword} p = ${position}; ${counter} t.write(p, 1); out[0] = t.read(n);`).play(1)
        return values!.indexOf(1)
      })
      expect(written).toEqual(items)
    }
  })

  test.each([['wrap', '0 / 0', 0], ['wrap', inf, 0], ['wrap', `-${inf}`, 0], ['clamp', '0 / 0', 0], ['clamp', inf, 2], ['clamp', `-${inf}`, 0]] as const)(
    'stays inside of the table (%s, %s)',
    (ends, position, item) => {
      // The tables around it stay as they are.
      const source = `
        const a = createTable(3); const t = createTable(3, { ends: '${ends}' }); const b = createTable(3);
        a.write(0, 0); b.write(0, 0);
        let p = ${position}; ${counter}
        t.write(p, 1);
        out[0] = t.read(n); out[1] = a.read(n) + b.read(n);`
      const [values, others] = start(source).play(1)
      expect(values!.slice(0, 3)).toEqual([0, 1, 2].map((i) => Number(i === item)))
      expect(others!.every((value) => value === 0)).toBe(true)
    },
  )

  test('flushes tiny values, and keeps infinities and NaN', () => {
    const write = (value: string) => compute(`const t = createTable([5]); let v = ${value}; t.write(0, v); out[0] = t.read(0);`, 1)[0]
    expect(['1e-31', '-1e-31', '1e-30', inf, '0 / 0'].map(write)).toEqual([0, 0, 1e-30, Infinity, NaN])
  })

  test('happens only in the branch that runs', () => {
    const source = `
      const t = createTable(4);
      ${counter}
      if (n < 2) t.write(n, 1); else if (n == 2) { t.write(2, 5); t.write(3, t.read(2) + 1); }
      out[0] = t.read(0); out[1] = t.read(1); out[2] = t.read(2); out[3] = t.read(3);`
    expect(start(source).play(1).map((output) => output.slice(0, 4))).toEqual([[1, 1, 1, 1], [0, 1, 1, 1], [0, 0, 5, 5], [0, 0, 6, 6]])
  })

  test('happens as often as a loop repeats, and is seen by the next pass', () => {
    const source = 'const t = createTable(5, fn(i) => i == 0); for (let i = 1; i < t.length; i++) t.write(i, t.read(i - 1) * 2); out[0] = t.read(4) + t.read(3);'
    expect(compute(source, 1)).toEqual([24])
  })

  test('does not happen after a return', () => {
    const source = `fn f(n) { const t = createTable(1); if (n >= 2) return t.read(0); t.write(0, n + 10); return -1; } ${counter} out[0] = f(n);`
    expect(compute(source, 4)).toEqual([-1, -1, 11, 11])
  })
})

describe('memory', () => {
  test('is separate for each call and each pass, and for each table', () => {
    const source = `
      fn count(step) { const t = createTable([step]); t.write(0, t.read(0) + step); return t.read(0); }
      out[0] = count(1);
      out[1] = count(10);
      for (let i = 0; i < 2; i++) { const t = createTable(2); t.write(i, t.read(i) + i + 1); out[2 + i] = t.read(0) * 100 + t.read(1); }`
    expect(start(source).play(1).map((output) => output.slice(0, 2))).toEqual([[2, 3], [20, 30], [100, 200], [2, 4]])
  })

  test('stands still in a branch that does not run', () => {
    const source = `${counter} if (n != 1) { const t = createTable(1); t.write(0, t.read(0) + 1); out[0] = t.read(0); }`
    expect(compute(source, 4)).toEqual([1, 0, 2, 3])
  })

  test('starts over with a reset', () => {
    const source = `
      const a = createTable([1, 2, 3]); const b = createTable(msToSamples(1)); const c = createTable(3, fn(i) => i + 7);
      const d = createDelay(4); d.write(in[0]);
      a.write(1, a.read(1) + in[0]); b.write(47, b.read(47) + in[0]); c.write(2, in[0]);
      out[0] = a.read(1); out[1] = b.read(47); out[2] = c.read(2) + c.read(1); out[3] = d.read(4);`
    const { play, instance } = start(source)
    const first = play(3)
    expect(play(3)).not.toEqual(first)
    instance.reset()
    expect(play(3)).toEqual(first)
  })
})

test('does the same as a model with random positions and values', () => {
  let seed = 1
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  for (const ends of ['wrap', 'clamp'] as const) {
    for (const length of [1, 2, 7, 64]) {
      const { instance } = start(`
        const t = createTable(${length}, fn(i) => i, { ends: '${ends}' });
        t.write(in[0], in[1]);
        if (in[2] > 0) t.write(in[2], t.read(in[0]));
        out[0] = t.read(in[2]);`)
      const model = Array.from({ length }, (_, i) => i)
      const place = (p: number) => (ends === 'wrap' ? ((p % length) + length) % length : Math.min(Math.max(p, 0), length - 1))
      const read = (p: number) => {
        const [low, fraction] = [Math.floor(p), p - Math.floor(p)]
        if (ends === 'clamp' && (p < 0 || p > length - 1)) return model[place(p)]!
        return fraction === 0 ? model[place(low)]! : model[place(low)]! * (1 - fraction) + model[place(low + 1)]! * fraction
      }
      for (let block = 0; block < 20; block++) {
        const inputs = [4, 1, 4].map((scale) =>
          Float32Array.from({ length: blockSize }, () => {
            const value = (random() - 0.5) * scale * (scale === 1 ? 1 : length)
            return random() < 0.3 ? Math.round(value) : value
          }),
        )
        const expected = Array.from({ length: blockSize }, (_, i) => {
          const [a, value, b] = inputs.map((input) => input[i]!) as [number, number, number]
          // Adding 0 turns -0 into 0, as flushing does.
          model[place(Math.floor(a))] = value + 0
          if (b > 0) model[place(Math.floor(b))] = read(a) + 0
          return read(b)
        })
        expect(Array.from(instance.process(inputs)[0]!)).toEqual(expected)
      }
    }
  }
})

describe('diagnostics', () => {
  const table = 'const t = createTable(4);\n'
  const creation = 'as in "const notes = createTable([57, 60, 64]);"'
  const count = `"createTable" takes the number of items or a list of them, and after a number also a function that gives each item, ${creation}`
  const access = 'is a table, not a list. Its items are read with'
  const fill = 'as in "const wave = createTable(256, fn(i) => sin(2 * pi * i / 256));"'
  const constant = 'The items of a table are computed before the patch starts, so the function for them cannot use inputs, params, the sample rate, noise, or anything else that is not constant'

  test.each([
    ['out[0] = t[1];', 'error 2:10 [t[1]] "t" is a table, not a list. Its items are read with "t.read(1)", and written with "t.write(1, 1);"'],
    ['const step = in[0]; out[0] = t[step];', `error 2:30 [t[step]] "t" ${access} "t.read(step)", and written with "t.write(step, 1);"`],
    ['t[1] = 2;', `error 2:1 [t[1]] "t" ${access} "t.read(1)", and written with "t.write(1, 1);"`],
    ['out[0] = t[1].read();', `error 2:10 [t[1]] "t" ${access} "t.read(1)", and written with "t.write(1, 1);"`],
    ['t = 1;', 'error 2:1 [t] "t" is a table, so it cannot be assigned, only written, as in "t.write(0, 1);"'],
    ['out[0] = t;', 'error 2:10 [t] "t" is a table, not a number. Read it at a position, as in "t.read(0)"'],
    ['out[0] = t.read();', 'error 2:10 [t.read()] "t.read" takes one value, the position, as in "t.read(0)"'],
    ['t.write(1);', 'error 2:1 [t.write(1)] "t.write" takes two values, the position and the value, as in "t.write(0, 1);"'],
    ['t.write(0, [1, 2]);', 'error 2:12 [[1, 2]] "t.write" takes a single number, not a list. Write its items one after the other, as in "for (let i = 0; i < 4; i++) t.write(i, list[i]);"'],
    ['out[0] = t.write(0, 1);', 'error 2:10 [t.write(0, 1)] "t.write" gives no value, so it has to be a statement of its own'],
    ['t.read(0);', 'error 2:1 [t.read(0)] "t.read" has no effect as a statement, only as a value, as in "out[0] = t.read(0);"'],
    ['t.set(0, 1);', 'error 2:3 [set] Unknown method "set". A table has "read" and "write"'],
    ['for (const x of t) out[0] += x;', 'error 2:17 [t] "t" is a table, not a list, so a loop cannot go through it. To count through its items, write "for (let i = 0; i < t.length; i++)"'],
    ['const l = [t]; out[0] = 1;', 'error 2:12 [t] A list in brackets cannot hold a table, only numbers, symbols, objects, functions and other lists'],
    ['fn f(x) { return t.read(x); } out[0] = f(1);', 'error 2:18 [t] "t" is a table outside of the function, which cannot use it. Pass it in as an argument instead'],
  ])('%s', (source, error) => {
    expect(check(table + source)).toEqual([error])
  })

  test.each([
    ['const t = createTable();', `error 1:11 [createTable()] ${count}`],
    ["const t = createTable({ ends: 'wrap' });", `error 1:11 [createTable({ ends: 'wrap' })] ${count}`],
    ['const t = createTable(1, fn(i) => i, {}, 3);', `error 1:11 [createTable(1, fn(i) => i, {}, 3)] ${count}`],
    ["const t = createTable(4, { ends: 'warp' });", `error 1:34 ['warp'] The option "ends" of "createTable" has to be 'wrap' or 'clamp', not 'warp'`],
    ['const t = createTable(4, { ends: 1 });', `error 1:34 [1] The option "ends" of "createTable" has to be 'wrap' or 'clamp', not a number`],
    ["const t = createTable(4, { end: 'wrap' });", 'error 1:28 [end] "createTable" has no option "end". It has "ends"'],
    [
      "const m = createParam({ choices: ['wrap', 'clamp'] }); const t = createTable(4, { ends: m });",
      `error 1:89 [m] The option "ends" of "createTable" has to be 'wrap' or 'clamp', not a param with choices. To change it while the patch plays, limit the position yourself, with "clamp" or "wrap"`,
    ],
    ['const t = createTable(0);', 'error 1:23 [0] The number of items has to be from 1 to 10000000, not 0'],
    ['const t = createTable(-0.5);', 'error 1:23 [-0.5] The number of items has to be from 1 to 10000000, not -0.5'],
    ['const t = createTable(1e8);', 'error 1:23 [1e8] The number of items has to be from 1 to 10000000, not 100000000'],
    ['const t = createTable(in[0]);', 'error 1:23 [in[0]] The number of items has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ['const a = createTable(6e6); const b = createTable(6e6);', 'error 1:39 [createTable(6e6)] The tables of a patch can have up to 10000000 items together, and with this one they have more'],
    ['const t = createTable([]);', 'error 1:23 [[]] "createTable" needs a list with at least one item'],
    ['const t = createTable([1, 1 / 0]);', 'error 1:27 [1 / 0] A value for "createTable" has to be finite, not Infinity'],
    ['const l = [1, 1 / 0]; const t = createTable(l);', 'error 1:45 [l] A value for "createTable" has to be finite, not Infinity. This happens at "l[1]"'],
    ['const t = createTable([1, 2], fn(i) => i);', 'error 1:31 [fn(i) => i] A list already gives the items of a table, so no function can follow it, only options'],
    ['const t = createTable(8, 5);', `error 1:26 [5] After the number of items, "createTable" takes a function that gives each item, not a number, ${fill}`],
    ['const t = createTable(8, min);', `error 1:26 [min] The function for the items of a table takes one value, the position, ${fill}`],
    ['const t = createTable(8, fn(i) => [i]);', 'error 1:26 [fn(i) => [i]] The function for the items of a table has to give numbers, not a list'],
    ['const t = createTable(8, fn(i) => i * samplerate);', `error 1:26 [fn(i) => i * samplerate] ${constant}`],
    ['const t = createTable(8, fn(i) => noise());', `error 1:26 [fn(i) => noise()] ${constant}`],
    ['const x = in[0]; const t = createTable(8, fn(i) => x * i);', `error 1:43 [fn(i) => x * i] ${constant}`],
    ['const t = createTable(8, fn(i) => 1 / i);', 'error 1:26 [fn(i) => 1 / i] The items of a table have to be finite, but the function gives Infinity at the position 0'],
    ['const t = createTable(samplerate, fn(i) => i);', 'error 1:23 [samplerate] The number of items has to be constant if a function gives them, so it cannot depend on the sample rate'],
    [
      'const l = [1, 2]; const t = createTable(3, fn(i) => l[i]);',
      'error 1:29 [createTable(3, fn(i) => l[i])] This call does not fit the function. "l" has 2 items, so the index has to be a whole number from 0 to 1, not 2',
    ],
    [
      'const t = createTable(200000, fn(i) => i + 1 + 1 + 1);',
      'error 1:31 [fn(i) => i + 1 + 1 + 1] Computing the items of the tables takes too long. Use fewer items, or a function with less to compute for each',
    ],
    ['out[0] = createTable(4).read(1);', `error 1:10 [createTable(4)] "createTable" has to be the whole value of a declaration, ${creation}`],
  ])('%s', (source, error) => {
    expect(check(source)).toEqual([error])
  })

  test('are about the call if that is what does not fit', () => {
    const range = 'The number of items has to be from 1 to 10000000, not'
    expect(check('fn f(n) { const t = createTable(n); t.write(0, 1); return t.read(0); } out[0] = f(0) + f(3) + f([1, 2]);')).toEqual([
      `error 1:81 [f(0)] This call cannot create "t" in "f". ${range} 0`,
    ])
    expect(check('fn f(n) { const t = createTable(8, fn(i) => i / n); return t.read(0); } out[0] = f(1) + f(0) + f(in[0]);')).toEqual([
      'error 1:89 [f(0)] This call cannot create "t" in "f". The items of a table have to be finite, but the function gives NaN at the position 0',
      `error 1:96 [f(in[0])] This call cannot create "t" in "f". ${constant}`,
    ])
    expect(check("fn f(e) { const t = createTable(8, sqrt, { ends: e }); return t.read(0); } out[0] = f('wrap') + f('x');")).toEqual([
      `error 1:97 [f('x')] This call does not fit "f". The option "ends" of "createTable" has to be 'wrap' or 'clamp', not 'x'`,
    ])
  })

  test('find an error in a function that is never called', () => {
    expect(check('fn f(n) { const x = n * 2; const t = createTable(8, fn(i) => i * samplerate * x); return t.read(0); }')).toEqual([
      `error 1:53 [fn(i) => i * samplerate * x] ${constant}`,
    ])
  })

  test('leave out what only a value makes wrong in code that never runs', () => {
    expect(check('if (0) { const t = createTable(9, fn(i) => 1 / i); out[0] = t.read(0); }')).toEqual([])
  })

  test.each([
    ['const t = createTable(4);', ['warning 1:7 [t] "t" is never read or written']],
    ['const t = createTable(4); t.write(0, 1);', ['warning 1:7 [t] "t" is never read']],
    ['const t = createTable(4); out[0] = t.read(1);', ['warning 1:7 [t] "t" is never written, so reading it always gives 0']],
    ['const t = createTable([4]); out[0] = t.read(1);', []],
    ['const t = createTable(4, sqrt); out[0] = t.read(1);', []],
    ['fn f(x) { const t = createTable(x); return t.read(1); } out[0] = f([1, 2]);', []],
  ])('warn about %s', (source, warnings) => {
    expect(check(source)).toEqual(warnings)
  })
})
