import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play, start } from './test-utils'

/** Writes a statement out for each number, which takes the place of "N". */
const repeat = (count: number, statement: string) => Array.from({ length: count }, (_, i) => statement.replaceAll('N', String(i))).join('\n')

/** Expects that two patches with the same outputs are the same module, and that they play something. */
function expectSameModule(source: string, writtenOut: string) {
  expect(check(source)).toEqual([])
  expect(compile(source).patch!.bytes).toEqual(compile(writtenOut).patch!.bytes)
  expect(play(source).flat().some((value) => value !== 0)).toBe(true)
}

describe('a list of delays', () => {
  test('gives the same module as single delays', () => {
    const times = [31, 45.5, 60, 77]
    expectSameModule(
      `const lines = createDelays([${times}]);
      let sum = 0;
      for (const line of lines) sum += line.read(line.length);
      for (let i = 0; i < lines.length; i++) {
        const own = lines[i].read(lines[i].length);
        lines[i].write(in[0] * 0.25 + (own - sum * 0.5) * 0.8);
      }
      out[0] = sum * 0.5;`,
      `${times.map((time, i) => `const l${i} = createDelay(${time});`).join('')}
      let sum = 0;
      ${times.map((time, i) => `sum += l${i}.read(${time});`).join('')}
      ${times.map((time, i) => `const own${i} = l${i}.read(${time}); l${i}.write(in[0] * 0.25 + (own${i} - sum * 0.5) * 0.8);`).join('')}
      out[0] = sum * 0.5;`,
    )
  })

  test('takes the maximums from any list of fixed values', () => {
    const use = 'for (const line of lines) { line.write(in[0]); out[0] += line.read(line.length); }'
    const writtenOut = 'const a = createDelay(9); const b = createDelay(msToSamples(2)); a.write(in[0]); out[0] += a.read(9); b.write(in[0]); out[0] += b.read(msToSamples(2));'
    for (const list of ['const lines = createDelays([9, msToSamples(2)]);', 'const times = [9, msToSamples(2)]; const lines = createDelays(times);', 'const o = { times: [9, msToSamples(2)] }; const lines = createDelays(o.times);']) {
      expect(play(`${list} ${use}`)).toEqual(play(writtenOut))
    }
  })

  test('names the delays by their index', () => {
    const source = 'fn f(x) { const ds = createDelays([x]); ds[0].write(1); return ds[0].read(1); } const lines = createDelays([4, 5]); for (const l of lines) l.write(f(9)); out[0] = lines[0].read(1);'
    expect(compile(source).patch!.delayNames).toEqual(['lines[0]', 'lines[1]', 'ds[0] in f', 'ds[0] in f'])
  })

  test('has a length of its own, unlike those of its items', () => {
    expect(play('const lines = createDelays([50, 60.5]); for (const l of lines) l.write(l.read(1)); const { length } = lines; out[0] = length; out[1] = lines[0].length; out[2] = lines[length - 1].length;').map(([value]) => value)).toEqual([2, 50, 60.5])
  })
})

describe('a list of zbufs', () => {
  test.each([
    ['createZbufs(4)', [0, 0, 0, 0]],
    ['createZbufs(2 * 2)', [0, 0, 0, 0]],
    ['createZbufs([1, -2, 1e-40, 0.5])', [1, -2, 1e-40, 0.5]],
  ])('gives the same module as single zbufs: %s', (create, values) => {
    // A lattice, where each pass reads the zbuf of another one.
    expectSameModule(
      `const zs = ${create};
      let y = in[0];
      for (let i = zs.length - 1; i >= 1; i--) {
        y -= 0.4 * zs[i - 1].read();
        zs[i].write(zs[i - 1].read() + 0.4 * y);
      }
      zs[0].write(y);
      out[0] = y;`,
      `${values.map((value, i) => `const z${i} = createZbuf(${value});`).join('')}
      let y = in[0];
      y -= 0.4 * z2.read(); z3.write(z2.read() + 0.4 * y);
      y -= 0.4 * z1.read(); z2.write(z1.read() + 0.4 * y);
      y -= 0.4 * z0.read(); z1.write(z0.read() + 0.4 * y);
      z0.write(y);
      out[0] = y;`,
    )
  })

  test('can have a single item, and up to 1000', () => {
    expect(play('const zs = createZbufs(1); zs[0].write(in[0]); out[0] = zs[0].read();')).toEqual(play('const z = createZbuf(); z.write(in[0]); out[0] = z.read();'))
    const [shifted] = play('const zs = createZbufs(1000); zs[0].write(in[0]); for (let i = 1; i < 1000; i++) zs[i].write(zs[i - 1].read()); out[0] = zs[99].read();')
    expect(shifted).toEqual(play('const d = createDelay(100); d.write(in[0]); out[0] = d.read(100);')[0]!)
  })

  test('starts over with a reset', () => {
    const { instance, play } = start('const zs = createZbufs([1, 2]); for (const z of zs) { z.write(z.read() * 0.9 + in[0]); out[0] += z.read(); }')
    const before = play()
    instance.reset()
    expect(play()).toEqual(before)
  })
})

describe('memory', () => {
  const chain = `fn chain(x, times) {
    const lines = createDelays(times);
    const zs = createZbufs(times.length);
    let y = x;
    for (let i = 0; i < lines.length; i++) {
      const last = i > 0 ? lines[i - 1].read(lines[i - 1].length) : 0;
      lines[i].write(y + zs[i].read() * 0.5);
      zs[i].write(last);
      y = lines[i].read(3);
    }
    return y;
  }`
  const writtenOut = (name: string, x: string, times: number[]) => `
    ${times.map((time, i) => `const ${name}l${i} = createDelay(${time}); const ${name}z${i} = createZbuf();`).join('')}
    let ${name} = ${x};
    ${times
      .map((_, i) => `const ${name}last${i} = ${i > 0 ? `${name}l${i - 1}.read(${times[i - 1]})` : 0};
        ${name}l${i}.write(${name} + ${name}z${i}.read() * 0.5); ${name}z${i}.write(${name}last${i}); ${name} = ${name}l${i}.read(3);`)
      .join('')}`

  test('is its own in each call of a function', () => {
    expect(play(`${chain} out[0] = chain(in[0], [7, 9.5, 12]) + chain(in[1], [4]);`)).toEqual(
      play(`${writtenOut('a', 'in[0]', [7, 9.5, 12])} ${writtenOut('b', 'in[1]', [4])} out[0] = a + b;`),
    )
  })

  test('is its own in each pass of a loop', () => {
    expect(play('for (let k = 1; k < 4; k++) { const zs = createZbufs(k); for (const z of zs) { z.write(z.read() * 0.5 + in[0] * k); out[0] += z.read(); } }')).toEqual(
      play(`${[1, 2, 2, 3, 3, 3].map((k, i) => `const z${i} = createZbuf(); z${i}.write(z${i}.read() * 0.5 + in[0] * ${k}); out[0] += z${i}.read();`).join('')}`),
    )
  })

  test('stands still in a branch that does not run', () => {
    expect(play('if (in[0] > 0) { const ds = createDelays([2, 3]); for (const d of ds) { d.write(in[1]); out[0] += d.read(d.length); } }')).toEqual(
      play('if (in[0] > 0) { const a = createDelay(2); const b = createDelay(3); a.write(in[1]); out[0] += a.read(2); b.write(in[1]); out[0] += b.read(3); }'),
    )
  })

  test('keeps its value or holds silence where a branch does not write, each item by itself', () => {
    const bodies = (z: (i: number) => string, d: (i: number) => string) =>
      [0, 1].map((i) => `if (in[0] > ${i} * 0.3) { ${z(i)}.write(in[1]); } else { ${d(i)}.write(in[0]); } out[${i}] = ${z(i)}.read() + ${d(i)}.read(2);`).join('')
    expect(play(`const zs = createZbufs(2); const ds = createDelays([2, 2]); ${bodies((i) => `zs[${i}]`, (i) => `ds[${i}]`)}`)).toEqual(
      play(`${repeat(2, 'const zN = createZbuf(); const dN = createDelay(2);')} ${bodies((i) => `z${i}`, (i) => `d${i}`)}`),
    )
  })
})

describe('writing', () => {
  test.each([
    ['in separate loops, to different items', 'for (let i = 0; i < 2; i++) zs[i].write(i); for (let i = 2; i < 4; i++) zs[i].write(i);'],
    ['in different branches', 'for (const z of zs) { if (in[0]) z.write(1); else z.write(2); }'],
    ['with a known condition', 'for (let i = 0; i < 4; i++) { if (i == 0) zs[0].write(in[0]); else zs[i].write(zs[i - 1].read()); }'],
    ['in all but the first pass', 'zs[0].write(in[0]); for (let i = 1; i < 4; i++) zs[i].write(zs[i - 1].read());'],
    ['in nested loops', 'for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) zs[i * 2 + j].write(i + j);'],
  ])('is fine %s', (_, statements) => {
    expect(check(`const zs = createZbufs(4); ${statements} for (const z of zs) out[0] += z.read();`)).toEqual([])
  })

  const advice = 'Every pass has to write to another item, as with "zs[i]" and "i" as the counter'
  const moreThanOnce = (item: string) => `"${item}" is written in more than one pass of the loop, but a zbuf can only be written once. ${advice}`

  test.each([
    ['zs[2].write(1);\nzs[2].write(2);', 'error 3:1 [zs[2].write(2)] "zs[2]" is already written, and a zbuf can only be written once'],
    ['for (let i = 0; i < 4; i++) zs[0].write(i);', `error 2:29 [zs[0].write(i)] ${moreThanOnce('zs[0]')}. This happens at i = 1`],
    ['for (let i = 0; i < 4; i++) zs[wrap(i, 0, 3)].write(i);', `error 2:29 [zs[wrap(i, 0, 3)].write(i)] ${moreThanOnce('zs[0]')}. This happens at i = 3`],
    ['for (let i = 0; i < 2; i++) for (const z of zs) z.write(1);', `error 2:49 [z.write(1)] ${moreThanOnce('zs[0]')}. This happens at i = 1 and z = zs[0]`],
    ['for (const z of zs) z.write(1);\nzs[2].write(2);', 'error 3:1 [zs[2].write(2)] "zs[2]" is already written, and a zbuf can only be written once'],
    ['zs[3].write(1);\nfor (const z of zs) z.write(2);', 'error 3:21 [z.write(2)] "zs[3]" is already written, and a zbuf can only be written once. This happens at z = zs[3]'],
    ['for (const z of zs) { z.write(1); z.write(2); }', 'error 2:35 [z.write(2)] "zs[0]" is already written, and a zbuf can only be written once'],
    ['if (in[0]) zs[1].write(1);\nif (in[1]) zs[1].write(2);', 'error 3:12 [zs[1].write(2)] "zs[1]" is already written, and a zbuf can only be written once. More than one can only be in different branches of the same "if"'],
  ])('can only happen once per item: %j', (statements, error) => {
    expect(check(`const zs = createZbufs(4); out[0] = zs[0].read();\n${statements}`)).toEqual([error])
  })
})

const lines = 'const lines = createDelays([10, 20, 30]);\n'
const inputs = 'inputs, params, zbufs, delays, timers, tables, matrices, curves'

describe('errors', () => {
  test.each([
    // A list can only be used through its items, and those as single delays.
    ['out[0] = lines;', 'error 2:10 [lines] "lines" is a list of delays, which can only be used through its items, as in "lines[0].read(100)"'],
    ['const other = lines;', 'error 2:15 [lines] "lines" is a list of delays, which can only be used through its items, as in "lines[0].read(100)"'],
    ['const o = { lines };', 'error 2:13 [lines] An object cannot hold a list of delays, only a value that is read from it, as in "{ lines: lines[0].read(100) }". Pass a list of delays to a function as an argument of its own'],
    ['fn f(x) { return x; } out[0] = f(lines);', 'error 2:32 [f(lines)] This call does not fit "f". A function cannot return a list of delays, only a value that is read from it, as in "return x[0].read(100);"'],
    ['fn f(x) { return x; } out[0] = f(lines[1]);', 'error 2:32 [f(lines[1])] This call does not fit "f". A function cannot return a delay, only a value that is read from it, as in "return x.read(100);"'],
    ['const first = lines[0];', 'error 2:15 [lines[0]] "lines[0]" is a delay, not a number. Read it at a time in samples, as in "lines[0].read(100)"'],
    ['const l = [lines[0]];', 'error 2:12 [lines[0]] A list in brackets cannot hold a delay, only numbers, symbols, objects, functions and other lists'],
    ['for (const line of lines) out[0] = line;', 'error 2:36 [line] "line" is a delay, not a number. Read it at a time in samples, as in "line.read(100)"'],
    ['fn f(x) { return lines[0].read(x); } out[0] = f(1);', 'error 2:18 [lines[0]] "lines" is a list of delays outside of the function, which cannot use it. Pass it in as an argument instead'],
    ['for (const line of lines) { const f = fn(x) => line.read(x); out[0] = f(1); }', 'error 2:48 [line] "line" is a delay outside of the function, which cannot use it. Pass it in as an argument instead'],
    ['out[0] = lines.read(1);', 'error 2:16 [read] "lines" is a list of delays, so it has no "read". Read one of its items, as in "lines[0].read(100)"'],
    ['lines.write(1);', 'error 2:7 [write] "lines" is a list of delays, so it has no "write". Write to one of its items, as in "lines[0].write(1);"'],
    ['out[0] = lines.size;', 'error 2:16 [size] "lines" is a list of delays, so it has no "size", only "length"'],
    ['out[0] = lines[0].read();', 'error 2:10 [lines[0].read()] "lines[0].read" takes one value, the time in samples, as in "lines[0].read(100)"'],
    ['for (const line of lines) line.write();', 'error 2:27 [line.write()] "line.write" takes one value, as in "line.write(1);"'],
    ['lines[0].push(1);', 'error 2:10 [push] Unknown method "push". A delay has "read" and "write"'],
    ['const zs = createZbufs(2); out[0] = zs[0].length;', 'error 2:43 [length] "zs[0]" is a zbuf, so it has no "length", which only delays, tables and lists have. Its value is "zs[0].read()"'],
    ['lines(1);', 'error 2:1 [lines(1)] "lines" is not a function'],
    // Assignments.
    ['lines = 1;', 'error 2:1 [lines] "lines" is a list of delays, so it cannot be assigned. Write to one of its items, as in "lines[0].write(1);"'],
    ['lines[0] = 1;', 'error 2:1 [lines[0]] "lines[0]" is a delay, so it cannot be assigned, only written, as in "lines[0].write(1);"'],
    ['const zs = createZbufs(2); zs[1] += 1;', 'error 2:28 [zs[1]] "zs[1]" is a zbuf, so it cannot be assigned, only written, as in "zs[1].write(zs[1].read() + 1);"'],
    ['for (const line of lines) line = 1;', 'error 2:27 [line] "line" is a delay, so it cannot be assigned, only written, as in "line.write(1);"'],
    // The index.
    ['out[0] = lines[3].read(1);', 'error 2:16 [3] "lines" has 3 items, so the index has to be a whole number from 0 to 2, not 3'],
    ['for (let i = 0; i < 3; i++) lines[i].write(lines[i + 1].read(1));', 'error 2:50 [i + 1] "lines" has 3 items, so the index has to be a whole number from 0 to 2, not 3. This happens at i = 2'],
    ['out[0] = lines[in[0]].read(1);', `error 2:16 [in[0]] Which delay of a list is meant has to be known while compiling, so the index cannot depend on ${inputs}, the sample rate, the tempo or "let" variables. Only a list of values or of tables can have an index that changes`],
    ['fn f(list, i) { return list[i].read(1); } out[0] = f(lines, 1) + f(lines, in[0]);', `error 2:66 [f(lines, in[0])] This call does not fit "f". Which delay of a list is meant has to be known while compiling, so the index cannot depend on ${inputs}, the sample rate, the tempo or "let" variables. Only a list of values or of tables can have an index that changes`],
    ['fn f(list) { let i = 1; return list[i].read(1); } out[0] = f(lines);', `error 2:60 [f(lines)] This call does not fit "f". Which delay of a list is meant has to be known while compiling, so the index cannot depend on ${inputs}, the sample rate, the tempo or "let" variables. Only a list of values or of tables can have an index that changes`],
    ['const z = createZbuf(); for (const x of z) out[0] = 1;', 'error 2:41 [z] "z" is a zbuf, not a list, so a loop cannot go through it'],
    // Creating.
    ['const zs = createZbufs();', 'error 2:12 [createZbufs()] "createZbufs" takes one value, the number of zbufs or a list of their initial values, as in "const zs = createZbufs(4);"'],
    ['const zs = createZbufs(0);', 'error 2:24 [0] The number of zbufs has to be a whole number from 1 to 1000, not 0'],
    ['const zs = createZbufs(1.5);', 'error 2:24 [1.5] The number of zbufs has to be a whole number from 1 to 1000, not 1.5'],
    ['const zs = createZbufs(1001);', 'error 2:24 [1001] The number of zbufs has to be a whole number from 1 to 1000, not 1001. A delay can keep more values'],
    ['const n = createParam(1, 4, 2); const zs = createZbufs(n);', `error 2:56 [n] The number of zbufs has to be known while compiling, so it cannot depend on ${inputs}, the sample rate, the tempo or "let" variables`],
    ["const zs = createZbufs('a');", `error 2:24 ['a'] 'a' is a symbol, not a number. It can be compared, as in "mode == 'a'"`],
    ['const zs = createZbufs([]);', 'error 2:24 [[]] "createZbufs" needs a list with at least one item'],
    ['const zs = createZbufs([1, samplerate]);', `error 2:28 [samplerate] A value for "createZbufs" has to be constant, so it cannot depend on ${inputs}, the sample rate, the tempo or "let" variables`],
    ['const a = [1, 1 / 0]; const zs = createZbufs(a);', 'error 2:46 [a] A value for "createZbufs" has to be finite, not Infinity. This happens at "a[1]"'],
    ['const ds = createDelays(4);', 'error 2:25 [4] "createDelays" takes a list with the maximum time of each delay in samples, as in "const lines = createDelays([1031, 1327]);"'],
    ['const ds = createDelays([5, 0]);', 'error 2:29 [0] The maximum of a delay has to be from 1 to 10000000 samples, not 0'],
    ['const a = [5, 0]; const ds = createDelays(a);', 'error 2:43 [a] The maximum of a delay has to be from 1 to 10000000 samples, not 0. This happens at "a[1]"'],
    ['const ds = createDelays([5, in[0]]);', 'error 2:29 [in[0]] The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ['const ds = createDelays([5e6, 4e6, 2e6]);', 'error 2:36 [2e6] The delays of a patch can be up to 10000000 samples long together, and with this one they are longer'],
    ["const ds = createDelays([5, 'a']);", `error 2:29 ['a'] 'a' is a symbol, not a number. It can be compared, as in "mode == 'a'"`],
    ['const ds = createDelays([5, foo]);', 'error 2:29 [foo] Unknown name "foo"'],
    // What follows from an error is none of its own.
    ['const ds = createDelays([0]); for (const d of ds) { d.write(1); out[0] = d.read(d.length); } ds[4].write(1);', 'error 2:26 [0] The maximum of a delay has to be from 1 to 10000000 samples, not 0'],
    ['out[0] = 1 + createDelays([5]);', 'error 2:14 [createDelays([5])] "createDelays" has to be the whole value of a declaration, as in "const lines = createDelays([1031, 1327]);"'],
    ['for (const line of createDelays([5])) out[0] = 1;', 'error 2:20 [createDelays([5])] "createDelays" has to be the whole value of a declaration, as in "const lines = createDelays([1031, 1327]);"'],
  ])('%j', (source, error) => {
    expect(check(lines + source)).toEqual([error])
  })

  test.each([
    ['fn f(n) { const zs = createZbufs(n); for (const z of zs) z.write(z.read() + 1); return zs[1].read(); }\nout[0] = f(3) + f([1, 2]) + f(0) + f(1);', [
      'error 2:29 [f(0)] This call cannot create "zs" in "f". The number of zbufs has to be a whole number from 1 to 1000, not 0',
      'error 2:36 [f(1)] This call does not fit "f". "zs" has only one item, so the index has to be 0, not 1',
    ]],
    ['fn f(times) { const ds = createDelays(times); let sum = 0; for (const d of ds) { d.write(1); sum += d.read(d.length); } return sum; }\nout[0] = f([4, 5]) + f(4) + f([4, 0]);', [
      'error 2:22 [f(4)] This call does not fit "f". "createDelays" takes a list with the maximum time of each delay in samples, as in "const lines = createDelays([1031, 1327]);"',
      'error 2:29 [f([4, 0])] This call cannot create "ds[1]" in "f". The maximum of a delay has to be from 1 to 10000000 samples, not 0',
    ]],
    ['fn f(n) { const zs = createZbufs(4); for (let i = 0; i < n; i++) zs[0].write(1); return zs[0].read(); }\nout[0] = f(1) + f(2);', [
      'error 2:17 [f(2)] This call does not fit "f". "zs[0]" is written in more than one pass of the loop, but a zbuf can only be written once. Every pass has to write to another item, as with "zs[i]" and "i" as the counter. This happens at i = 1',
    ]],
  ])('that depend on the call are reported there: %j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })

  test('are found in a function whose list is not known yet', () => {
    expect(check('fn f(n) { const zs = createZbufs(n); for (const z of zs) { z.write(foo); z.size(); } zs[0].write(bar); return zs.width; }')).toEqual([
      'error 1:68 [foo] Unknown name "foo"',
      'error 1:76 [size] Unknown method "size". A zbuf has "read" and "write"',
      'error 1:98 [bar] Unknown name "bar"',
      'error 1:114 [width] "zs" is a list of zbufs, so it has no "width", only "length"',
    ])
  })
})

describe('warnings', () => {
  test.each([
    ['', ['warning 1:7 [lines] "lines" is never read or written']],
    ['out[0] = lines[0].read(1);', ['warning 1:7 [lines] "lines" is never written, so reading its items always gives 0']],
    ['for (const line of lines) line.write(1);', ['warning 1:7 [lines] "lines" is never read']],
    ['const zs = createZbufs([1, 1]); for (const line of lines) line.write(line.read(zs[0].read()));', ['warning 2:7 [zs] "zs" is never written, so reading its items always gives 1']],
    ['const zs = createZbufs([1, 2]); for (const line of lines) line.write(line.read(zs[0].read()));', ['warning 2:7 [zs] "zs" is never written, so reading its items always gives their initial values']],
    ['lines[0].write(lines[1].read(1)); for (const line of lines) out[0] = 1;', ['warning 2:46 [line] "line" is never used']],
    // Enough if some are used.
    ['lines[0].write(lines[0].read(1));', []],
    ['lines[0].write(1); out[0] = lines[2].read(1);', []],
    // Also in what is left out.
    ['if (0) for (const line of lines) line.write(line.read(1));', []],
    ['fn f(n) { const zs = createZbufs(n); const ys = createZbufs(n); for (const z of zs) z.write(1); return zs[0].read(); }', ['warning 1:7 [lines] "lines" is never read or written', 'warning 2:4 [f] "f" is never called', 'warning 2:44 [ys] "ys" is never read or written']],
  ])('%j', (source, warnings) => {
    expect(check(lines + source)).toEqual(warnings)
  })
})

test('the items count towards the size of a patch', () => {
  const before = performance.now()
  expect(check('for (let i = 0; i < 1e9; i++) { const zs = createZbufs(1000); zs[0].write(zs[1].read()); }')).toEqual([expect.stringContaining('The patch gets too large with this loop')])
  expect(performance.now() - before).toBeLessThan(2000)
})
