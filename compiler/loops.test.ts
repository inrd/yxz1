import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play, start } from './test-utils'

const resonator = `fn resonator(x, hz) {
  const last = createZbuf();
  const before = createZbuf();
  const y = x * 0.01 + 1.98 * cos(hzToRadians(hz)) * last.read() - 0.98 * before.read();
  before.write(last.read());
  last.write(y);
  return y;
}
`
const freqs = 'const freqs = [220, 410, 660, 930];\n'

/** The first sample of every output. */
const first = (source: string) => play(source).map(([value]) => value!)

describe('a loop', () => {
  const writtenOut = `${resonator}
    let sum = 0;
    sum += resonator(in[0], 220);
    sum += resonator(in[0], 410);
    sum += resonator(in[0], 660);
    sum += resonator(in[0], 930);
    out[0] = sum / 4;`

  test.each([
    ['that counts', 'for (let i = 0; i < freqs.length; i++) { sum += resonator(in[0], freqs[i]); }'],
    ['that goes through a list', 'for (const hz of freqs) sum += resonator(in[0], hz);'],
  ])('%s gives the same bits as its passes written out', (_, loop) => {
    const outputs = play(`${resonator} ${freqs} let sum = 0; ${loop} out[0] = sum / freqs.length;`)
    expect(outputs).toEqual(play(writtenOut))
    expect(outputs[0]!.some((value) => value !== 0)).toBe(true)
  })

  test('puts filters in series', () => {
    const lowpass = 'fn lowpass(x, cutoff) { const z = createZbuf(); const y = lerp(z.read(), x, 1 - exp(-hzToRadians(cutoff))); z.write(y); return y; }'
    expect(play(`${lowpass} let y = in[0]; for (let i = 0; i < 4; i++) y = lowpass(y, 900); out[0] = y;`)).toEqual(
      play(`${lowpass} out[0] = lowpass(lowpass(lowpass(lowpass(in[0], 900), 900), 900), 900);`),
    )
  })

  test('has zbufs, delays, timers, tables and variables of its own in every pass', () => {
    const pass = (i: string) => `
      const z${i} = createZbuf(N);
      z${i}.write(z${i}.read() * 0.5 + in[0]);
      const d${i} = createDelay(10 + N * 37);
      d${i}.write(z${i}.read());
      const t${i} = createTimer();
      t${i}.restart(in[0] > N * 0.1);
      let y${i} = d${i}.read(5 + N * 37);
      y${i} += min(t${i}.read(), 100);
      out[0] += y${i};`
    expect(play(`for (let i = 0; i < 3; i++) { ${pass('').replaceAll('N', 'i')} }`)).toEqual(
      play([0, 1, 2].map((n) => pass(String(n)).replaceAll('N', String(n))).join('\n')),
    )
  })

  test('starts over with a reset', () => {
    const { instance, play } = start(`${resonator} ${freqs} for (const hz of freqs) out[0] += resonator(in[0], hz);`)
    const before = play()
    expect(play()).not.toEqual(before)
    instance.reset()
    expect(play()).toEqual(before)
  })

  test.each([
    ['for (let i = 0; i < 4; i++)', '0123'],
    ['for (let i = 1; i <= 4; i++)', '1234'],
    ['for (let i = 3; i >= 0; i--)', '3210'],
    ['for (let i = 3; i > 0; i--)', '321'],
    ['for (let i = 0; i < 7; i += 2)', '0246'],
    ['for (let i = 9; i > 0; i -= 3)', '963'],
    ['for (let i = 0; i < 2.5; i++)', '012'],
    ['const k = 3; for (let i = k - 1; i < k * 2; i += k - 1)', '24'],
    ['for (let i = -0; i < 1; i++)', '0'],
    ['for (let i = 0; i < 0; i++)', ''],
    ['for (let i = 5; i < 4; i++)', ''],
    ['for (const i of [3, 1, 4])', '314'],
    ['const l = [3, 1]; for (const i of l)', '31'],
    ['const o = { l: [3, 1] }; for (const i of o.l)', '31'],
    ['fn f() { return [3, 1]; } for (const i of f())', '31'],
    ['for (const i of [])', ''],
  ])('%s goes through %j', (header, digits) => {
    expect(play(`let n = 1; ${header} n = n * 10 + i; out[0] = n;`)[0]![0]).toBe(Number(`1${digits}`))
  })

  test('can be nested', () => {
    expect(first(`let n = 1;
      for (let i = 0; i < 3; i++) { for (let j = i; j < 3; j++) n = n * 10 + j; }
      out[0] = n;
      const rows = [[1, 2], [3], []];
      let sum = 0;
      for (const row of rows) for (const x of row) sum += x * row.length;
      out[1] = sum;`)).toEqual([1012122, 9])
  })

  test('works in functions, with the passes coming from the call', () => {
    expect(first(`fn power(x, n) { let y = 1; for (let i = 0; i < n; i++) y *= x; return y; }
      fn total(list) { let sum = 0; for (const x of list) { sum += x; } return sum; }
      fn both(x, n) { return power(x, n) + total([x, n]); }
      out[0] = power(2, 3);
      out[1] = power(5, 0);
      out[2] = total([1, 2, 3]) + total([]);
      out[3] = both(3, 2);`)).toEqual([8, 1, 6, 14])
  })

  test('has memory of its own in each call of its function', () => {
    const chain = `fn chain(x, list) { let y = x; for (const hz of list) y = resonator(y, hz); return y; }`
    expect(play(`${resonator} ${freqs} ${chain} out[0] = chain(in[0], freqs); out[1] = chain(in[1], [300]);`)).toEqual(
      play(`${resonator} out[0] = resonator(resonator(resonator(resonator(in[0], 220), 410), 660), 930); out[1] = resonator(in[1], 300);`),
    )
  })

  test('goes through signals, symbols, objects and functions', () => {
    expect(
      play(`for (const x of [in[0], in[1] * 2]) out[0] += x;
        for (const mode of ['a', 'b', 'a']) out[1] += mode == 'a' ? 1 : 10;
        for (const band of [{ gain: 2, x: in[0] }, { gain: 3, x: in[1] }]) { const { gain, x } = band; out[2] += x * gain; }
        for (const f of [tanh, fn(x) => x * 2]) out[3] += f(in[0]);`),
    ).toEqual(play('out[0] = in[0] + in[1] * 2; out[1] = 12; out[2] = in[0] * 2 + in[1] * 3; out[3] = tanh(in[0]) + in[0] * 2;'))
  })

  test('can read and assign channels', () => {
    const { play, channels } = start('for (let i = 0; i < 3; i++) out[i] = in[2 - i] * (i + 1);')
    expect(channels).toEqual({ inputs: 3, outputs: 3 })
    expect(play()).toEqual(start('out[0] = in[2]; out[1] = in[1] * 2; out[2] = in[0] * 3;').play())
  })

  test('has names of its own', () => {
    expect(first(`const x = 100; let y = 1;
      for (let i = 0; i < 2; i++) { const x = i; let y = x; y += 5; out[0] += y; }
      for (let i = 0; i < 2; i++) { y += x; }
      out[1] = y;`)).toEqual([11, 201])
  })

  test('lets functions in it read its counter and constants', () => {
    expect(first('const z = 2; for (let i = 0; i < 3; i++) { const k = i * z; const f = fn(x) => x + k + i; out[0] += f(100); }')).toEqual([309])
  })

  test('has a constant counter', () => {
    const source = (n: string) => `const z = createZbuf(${n} / 10); z.write(0); out[0] = z.read() + pow(2, ${n});`
    expect(play(`for (let i = 3; i < 4; i++) { ${source('i')} }`)).toEqual(play(source('3')))
  })

  test('leaves out what a condition on the pass rules out, with its memory and its errors', () => {
    const late = 'fn late(x) { const d = createDelay(x); d.write(1); return d.read(1); }'
    const source = `${late} const list = [5, 6];
      for (let i = 0; i < 4; i++) {
        const isFirst = i == 0;
        out[0] += isFirst ? 100 : i > 2 ? 1000 : list[i - 1];
        out[1] += !isFirst && i < 3 ? late(i) : 0;
        out[2] += i + 1 < list.length ? list[i + 1] : 0;
        out[3] += floor(i / 2) == 0 ? 0 : in[i - 2];
      }`
    expect(check(source)).toEqual([])
    const { patch } = compile(source)
    expect(patch!.delayNames).toEqual(['d in late', 'd in late'])
    expect(patch!.channels.inputs).toBe(2)
    expect(first(source).slice(0, 3)).toEqual([1111, 0, 6])
  })

  test('still finds the errors in what is left out that do not depend on the pass', () => {
    expect(check('for (let i = 0; i < 2; i++) out[0] += i < 5 ? 1 : foo;')).toEqual(['error 1:51 [foo] Unknown name "foo"'])
  })

  test('does nothing without any passes', () => {
    const outputs = 'const z = createZbuf(); z.write(1); out[0] = z.read();'
    const empty = 'for (let i = 0; i < 0; i++) { const d = createDelay(i * 9); d.write(i); out[i + 1] = d.read(1); out[5] = 1; out[0] += 1; }'
    expect(compile(`${outputs} ${empty} for (const x of []) { out[0] = x; }`).patch!.bytes).toEqual(compile(outputs).patch!.bytes)
    expect(check(`${outputs} ${empty}`)).toEqual([])
  })

  test('is fine without any passes in some passes of another one', () => {
    expect(first('for (let i = 0; i < 3; i++) { const a = i; const z = createZbuf(); for (let j = 0; j < i - 1; j++) { z.write(1); out[0] += a; } out[0] += z.read(); }')).toEqual([2])
  })

  test('can write a zbuf from outside if there is only one pass', () => {
    expect(play('const z = createZbuf(); for (let i = 0; i < 1; i++) z.write(5); out[0] = z.read();')[0]!.slice(0, 2)).toEqual([0, 5])
    expect(play('fn f(n) { const z = createZbuf(); for (let i = 0; i < n; i++) z.write(5); return z.read(); } out[0] = f(1) + f(0);')[0]!.slice(0, 2)).toEqual([0, 5])
  })
})

const unknownCount =
  'How often a loop repeats has to be known while compiling, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'
const ownZbuf = 'Create it inside of the loop, so that every pass has a zbuf of its own'

describe('errors', () => {
  test.each([
    // The header.
    ['const p = createParam(0, 9, 1); for (let i = 0; i < p; i++) out[0] += foo;', [`error 1:53 [p] ${unknownCount}`, 'error 1:71 [foo] Unknown name "foo"']],
    ['let n = 3; for (let i = 0; i < n; i++) out[0] += i;', [`error 1:32 [n] ${unknownCount}`]],
    ['for (let i = in[0]; i < 3; i++) out[0] += i;', [`error 1:14 [in[0]] ${unknownCount}`]],
    ['for (let i = 0; i < samplerate; i++) out[0] += i;', [`error 1:21 [samplerate] ${unknownCount}`]],
    ["for (let i = 0; i < 'a'; i++) out[0] += i;", [`error 1:21 ['a'] 'a' is a symbol, not a number. It can be compared, as in "mode == 'a'"`]],
    ['for (let i = 0; i < 1 / 0; i++) out[0] += i;', ['error 1:21 [1 / 0] The end of a loop has to be finite, not Infinity']],
    ['for (let i = 0.5; i < 2; i++) out[0] += i;', ['error 1:14 [0.5] The start of a loop has to be a whole number, not 0.5. For fractions, compute them from the counter, as in "i / 10"']],
    ['for (let i = 0; i < 2; i += 0.1) out[0] += i;', ['error 1:29 [0.1] The step of a loop has to be a whole number, not 0.1. For fractions, compute them from the counter, as in "i / 10"']],
    ['for (let i = 0; i < 2; i += 0) out[0] += i;', ['error 1:29 [0] The step of a loop cannot be 0, because the loop would never end']],
    ['for (let i = 0; i < 2; i--) out[0] += i;', ['error 1:19 [<] "i" gets less with every pass, so the condition needs ">" or ">=", not "<"']],
    ['for (let i = 0; i >= 2; i++) out[0] += i;', ['error 1:19 [>=] "i" gets greater with every pass, so the condition needs "<" or "<=", not ">="']],
    ['for (let i = 0; i < 2; i -= -1) out[0] += i; for (let i = 0; i < 2; i += -1) out[0] += i;', ['error 1:64 [<] "i" gets less with every pass, so the condition needs ">" or ">=", not "<"']],
    ['for (let i = i; i < 2; i++) out[0] += i;', ['error 1:14 [i] "i" is used before its declaration']],
    ['for (let pi = 0; pi < 2; pi++) out[0] += pi;', ['error 1:10 [pi] "pi" is part of the language, so it cannot be declared']],
    ['const n = 4; for (const x of n) out[0] += x;', ['error 1:30 [n] "n" is a number, not a list, so a loop cannot go through it. To count, write "for (let i = 0; i < n; i++)"']],
    ['for (const x of { a: 1 }) out[0] += x;', ['error 1:17 [{ a: 1 }] This is an object, not a list, so a loop cannot go through it']],
    ['for (const x of [1, foo]) out[0] += x;', ['error 1:21 [foo] Unknown name "foo"']],
    // The counter and the names.
    ['for (let i = 0; i < 2; i++) { i = 1; i++; }', [
      'error 1:31 [i] "i" counts the passes of the loop, so it cannot be changed inside of it. Declare a variable for another value, as in "let next = i;"',
      'error 1:38 [i] "i" counts the passes of the loop, so it cannot be changed inside of it. Declare a variable for another value, as in "let next = i;"',
    ]],
    ['for (const x of [1, 2]) x = 1;', ['error 1:25 [x] "x" is declared with const, so it cannot be assigned again']],
    ['for (let i = 0; i < 2; i++) { const a = i; } out[0] = a + i;', ['error 1:55 [a] Unknown name "a"', 'error 1:59 [i] Unknown name "i"']],
    ['for (let i = 0; i < 2; i++) { const i = 1; out[0] = i; }', ['error 1:37 [i] "i" is already declared']],
    ['const a = 1; for (let i = 0; i < 2; i++) { out[0] = a; const a = 2; }', ['error 1:53 [a] "a" is used before its declaration']],
    // What the body cannot contain.
    ['for (let i = 0; i < 2; i++) { const p = createParam(0, 1, 0); out[0] = p; }', ['error 1:41 [createParam(0, 1, 0)] A loop cannot create a param. Create it above the loop, which can then read it']],
    ['for (let i = 0; i < 2; i++) return 1;', ['error 1:28 [] This loop has nothing to repeat. A statement or a block in braces has to follow']],
    ['fn f(x) { for (let i = 0; i < 2; i++) out[0] = in[0]; return x; } out[1] = f(1);', [
      'error 1:39 [out[0]] A function cannot use "out". Return the value instead, and assign it where "f" is called, as in "out[0] = f(...);"',
      'error 1:48 [in[0]] A function cannot use "in". Give it an argument for the input, and pass "in[0]" in where "f" is called',
    ]],
    ['let a = 1; fn f(x) { for (let i = 0; i < 2; i++) a = x; return 1; } out[0] = f(a);', ['error 1:50 [a] "a" is declared with let outside of the function, which cannot change it. Return the new value instead']],
    ['for (let i = 0; i < 2; i++) { let a = i; const f = fn(x) => x * a; out[0] = f(a); }', ['error 1:65 [a] "a" is declared with let outside of the function, which cannot read it. Pass it in as an argument instead']],
    // What can only be done once.
    ['const z = createZbuf(); for (let i = 0; i < 2; i++) z.write(i); out[0] = z.read();', [`error 1:53 [z.write(i)] "z" is written in every pass of the loop, but a zbuf can only be written once. ${ownZbuf}`]],
    ['const t = createTimer(); for (const x of [1, 2]) t.restart(x); out[0] = t.read();', ['error 1:50 [t.restart(x)] "t" is restarted in every pass of the loop, but a timer can only have one "restart". Create it inside of the loop, so that every pass has a timer of its own']],
    ['const z = createZbuf(); z.write(1); for (let i = 0; i < 2; i++) z.write(i); out[0] = z.read();', ['error 1:65 [z.write(i)] "z" is already written, and a zbuf can only be written once']],
    // Once, and not for every pass.
    ['for (let i = 0; i < 9; i++) { out[0] = foo; out[1] = bar; } out[2] = baz;', [
      'error 1:40 [foo] Unknown name "foo"',
      'error 1:54 [bar] Unknown name "bar"',
      'error 1:70 [baz] Unknown name "baz"',
    ]],
    ['for (let i = 0; i < 0; i++) out[0] = foo;', ['error 1:38 [foo] Unknown name "foo"']],
    ['for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[0] = foo;', ['error 1:66 [foo] Unknown name "foo"']],
  ])('%j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })

  const list = 'const list = [1, 2, 3];\n'

  test.each([
    ['for (let i = 0; i <= list.length; i++) out[0] += list[i];', ['error 2:55 [i] "list" has 3 items, so the index has to be a whole number from 0 to 2, not 3. This happens at i = 3']],
    ['for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[0] += list[i + j];', [
      'error 2:72 [i + j] "list" has 3 items, so the index has to be a whole number from 0 to 2, not 3. This happens at i = 1 and j = 2',
    ]],
    ['for (const n of list) out[0] += list[n];', ['error 2:38 [n] "list" has 3 items, so the index has to be a whole number from 0 to 2, not 3. This happens at n = list[2]']],
    ["for (const n of [1, 'a']) out[0] += n;", [`error 2:37 [n] "n" is a symbol, not a number. It can be compared, as in "n == 'a'". This happens at item 1 of the list`]],
    ['for (let i = 30; i < 99; i++) out[i] = 1;', ['error 2:35 [i] A channel has to be a whole number from 0 to 31, not 32. This happens at i = 32']],
    ['for (let i = 1; i >= 0; i--) { const d = createDelay(i); d.write(1); out[0] += d.read(1); }', ['error 2:54 [i] The maximum of a delay has to be from 1 to 10000000 samples, not 0. This happens at i = 0']],
    ['fn f(i) { return list[i]; }\nfor (let i = 0; i < 9; i++) out[0] += f(i) + f(i);', [
      'error 3:39 [f(i)] This call does not fit "f". "list" has 3 items, so the index has to be a whole number from 0 to 2, not 3. This happens at i = 3',
      'error 3:46 [f(i)] This call does not fit "f". "list" has 3 items, so the index has to be a whole number from 0 to 2, not 3. This happens at i = 3',
    ]],
  ])('name the pass: %j', (source, errors) => {
    expect(check(list + source)).toEqual(errors)
  })

  const total = 'fn total(list, n) {\n  let sum = 0;\n  for (let i = 0; i < n; i++) sum += list[i];\n  return sum;\n}\n'

  test.each([
    ['out[0] = total([1, 2], 2) + total([1, 2], 4);', ['error 6:29 [total([1, 2], 4)] This call does not fit "total". "list" has 2 items, so the index has to be a whole number from 0 to 1, not 2. This happens at i = 2']],
    ['out[0] = total([1, 2], in[0]);', [`error 6:10 [total([1, 2], in[0])] This call does not fit "total". ${unknownCount}`]],
    ['out[0] = total([1, 2], 1 / 0);', ['error 6:10 [total([1, 2], 1 / 0)] This call does not fit "total". The end of a loop has to be finite, not Infinity']],
    ['fn f(l) { let y = 0; for (const x of l) y += x; return y; }\nout[0] = f([1]) + f(2) + f([[1]]);', [
      'error 7:19 [f(2)] This call does not fit "f". "l" is a number, not a list, so a loop cannot go through it. To count, write "for (let i = 0; i < l; i++)"',
      'error 7:26 [f([[1]])] This call does not fit "f". "x" is a list, not a number. Use one of its items, as in "x[0]"',
    ]],
    ['fn f(n) { const z = createZbuf(); for (let i = 0; i < n; i++) z.write(i); return z.read(); }\nout[0] = f(1) + f(2);', [
      `error 7:17 [f(2)] This call does not fit "f". "z" is written in every pass of the loop, but a zbuf can only be written once. ${ownZbuf}`,
    ]],
  ])('that depend on the call are reported there: %j', (source, errors) => {
    expect(check(total + source).filter((error) => !error.startsWith('warning'))).toEqual(errors)
  })
})

describe('warnings', () => {
  test.each([
    // A loop can just as well only repeat something.
    ['for (let i = 0; i < 4; i++) out[0] += 1;', []],
    ['for (const x of [1, 2]) out[0] += 1;', ['warning 1:12 [x] "x" is never read']],
    ['for (let i = 0; i < 4; i++) { const a = i; let b = a; }', ['warning 1:48 [b] "b" is never read']],
    ['for (let i = 0; i < 4; i++) { const z = createZbuf(); out[0] += z.read(); const f = fn(x) => x; }', [
      'warning 1:37 [z] "z" is never written, so reading it always gives 0',
      'warning 1:81 [f] "f" is never called',
    ]],
    ['const a = 1; fn f(n) { for (let i = 0; i < n; i++) { const b = a; } return 1; } out[0] = f(2) + f(3);', ['warning 1:60 [b] "b" is never read']],
    ['const a = 1; for (let i = 0; i < 0; i++) { const b = a; out[0] = 1; }', ['warning 1:50 [b] "b" is never read']],
    // Enough if one of the passes uses it.
    ['for (let i = 0; i < 3; i++) { const a = i; const b = i; for (let j = 0; j < i; j++) out[0] += a; }', ['warning 1:50 [b] "b" is never read']],
  ])('%j', (source, warnings) => {
    expect(check(source)).toEqual(warnings)
  })
})

describe('the growth of loops', () => {
  const tooLarge = 'The patch gets too large with this loop. Each pass inserts the whole body of the loop, and of all functions that it calls'
  const tooLargeCall = 'The patch gets too large with this call, because of a loop in "f". Each pass inserts the whole body of the loop, and of all functions that it calls'

  test('leaves room for more than a processor can play', () => {
    expect(check(`${resonator} for (let i = 0; i < 1000; i++) out[0] += resonator(in[0], 99 + i);`)).toEqual([])
  })

  test.each([
    ['for (let i = 0; i < 1e15; i++) out[0] += resonator(in[0], 220);', `error 9:2 [for (let i = 0; i < 1e15; i++)] ${tooLarge}`],
    ['for (let i = 0; i < 1e15; i++) { let a = i; out[0] = a; }', `error 9:2 [for (let i = 0; i < 1e15; i++)] ${tooLarge}`],
    ['for (let i = 0; i < 1e15; i++) {}', `error 9:2 [for (let i = 0; i < 1e15; i++)] ${tooLarge}`],
    ['for (let i = 0; i < 1000; i++) for (let j = 0; j < 1000; j++) out[0] += 1;', `error 9:2 [for (let i = 0; i < 1000; i++)] ${tooLarge}`],
    [`${'for (let i = 0; i < 2; i++) '.repeat(199)} out[0] += 1;`, null],
    ['fn f(n) { let y = 0; for (let i = 0; i < n; i++) y += i; return y; } out[0] = f(3) + f(1e9);', `error 9:87 [f(1e9)] ${tooLargeCall}`],
    ['fn f() { let y = 0; for (let i = 0; i < 1e9; i++) y += i; return y; } out[0] = f();', `error 9:22 [for (let i = 0; i < 1e9; i++)] ${tooLarge}`],
  ])('is limited for %j, with a single error', (source, error) => {
    const before = performance.now()
    const errors = check(`${resonator} ${source}`)
    expect(performance.now() - before).toBeLessThan(2000)
    expect(errors).toHaveLength(1)
    if (error) expect(errors[0]).toBe(error)
    else expect(errors[0]).toEndWith(tooLarge)
  })

  test('is the fault of the call if that is too large already in the first pass', () => {
    const doubling = ['fn f0(x) { return x; }', ...Array.from({ length: 12 }, (_, i) => `fn f${i + 1}(x) { return f${i}(x) + f${i}(x); }`)].join('\n')
    expect(check(`${doubling}\nfor (let i = 0; i < 2; i++) out[0] += ${'f12(1) + '.repeat(20)} 1;`)).toEqual([expect.stringContaining('[f12(1)] The patch gets too large with this call. Each call')])
  })
})
