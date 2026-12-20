import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play, start } from './test-utils'

/** The first samples of every output. */
const first = (source: string, count = 1) => play(source).map((samples) => samples.slice(0, count))

/** Counts the samples from 0 on, in a zbuf outside of everything. */
const clock = 'const clock = createZbuf(); clock.write(clock.read() + 1); const n = clock.read();\n'

/** The outputs while this patch counts, with what stands for each sample from 0 on. */
const count = (source: string, length = 8) => first(clock + source, length)

/** A function with memory, which gives how often it ran before. */
const runs = 'fn runs() { const z = createZbuf(); z.write(z.read() + 1); return z.read(); }\n'

const samples = (values: string) => values.split(' ').map(Number)

describe('an if', () => {
  test('runs the branch whose condition holds', () => {
    expect(count('if (n < 2) out[0] = 1; else if (n < 4) { out[0] = 2; } else if (n < 5) out[0] = 3; else { out[0] = 4; }')).toEqual([samples('1 1 2 2 3 4 4 4')])
    expect(count('if (n == 1) { if (n > 5) out[0] = 1; else out[0] = 2; }', 3)).toEqual([samples('0 2 0')])
  })

  test.each([['0', 0], ['-0', 0], ['2', 1], ['-1', 1], ['0 / 0', 1]])('takes a condition of %s as "?" does', (value, expected) => {
    // Once known while compiling, and once not.
    expect(first(`if (${value}) out[0] = 1; else out[0] = 0; let x = ${value}; if (x) out[1] = 1;`)).toEqual([[expected], [expected]])
  })

  test('can assign a variable from outside', () => {
    expect(count('let x = 1; if (n > 1) { x = n; x *= 2; } out[0] = x;', 4)).toEqual([samples('1 1 4 6')])
    expect(count('let x = 1; const a = x; if (n > 1) x = 5; out[0] = a + x * 10;', 3)).toEqual([samples('11 11 51')])
  })

  test('has names of its own', () => {
    expect(count('const a = 1; if (n) { const a = n * 2; out[0] = a; } else { const a = 7; out[0] = a; } out[1] = a;', 3)).toEqual([samples('7 2 4'), samples('1 1 1')])
  })

  test('gives the same bits as the same calculation without it', () => {
    const body = 'const a = tanh(in[0] * 3); out[0] = a * 0.5; out[1] = sin(a);'
    expect(play(`if (in[0] < 9) { ${body} }`)).toEqual(play(body))
  })
})

describe('an output', () => {
  test('is silent without an assignment, and not what it was before', () => {
    expect(count('if (n == 1) out[0] = 5;', 4)).toEqual([samples('0 5 0 0')])
    expect(count('if (n == 1) { if (n == 1) out[1] = 5; }', 3)).toEqual([samples('0 0 0'), samples('0 5 0')])
  })

  test('has the last value that was assigned', () => {
    expect(count('out[0] = 1; if (n == 1) out[0] = 5;', 3)).toEqual([samples('1 5 1')])
    expect(count('if (n == 1) out[0] = 5; else out[1] = 2; if (n == 2) out[0] = 3;', 3)).toEqual([samples('0 5 3'), samples('2 0 2')])
    expect(count('if (n == 1) out[0] = 5; out[0] = 1;', 3)).toEqual([samples('1 1 1')])
  })

  test('can be changed in a branch and after it', () => {
    expect(count('out[0] = 1; if (n == 1) out[0] += 5; out[0] *= 2;', 3)).toEqual([samples('2 12 2')])
    expect(count('if (n == 1) out[0] = 5; else out[0] += 1; out[0] += 10;', 3)).toEqual([samples('11 15 11')])
    expect(count('if (n == 1) out[0] += 5; out[0] = 1; out[0] += 1;', 3)).toEqual([samples('2 2 2')])
  })
})

describe('the memory of a branch', () => {
  test('stands still while it does not run', () => {
    const isOn = 'n < 2 || n >= 5'
    expect(count(`if (${isOn}) { const z = createZbuf(10); z.write(z.read() + 1); out[0] = z.read(); }`)).toEqual([samples('10 11 0 0 0 12 13 14')])
    expect(count(`if (${isOn}) { const d = createDelay(4); d.write(n + 1); out[0] = d.read(2); }`)).toEqual([samples('0 0 0 0 0 1 2 6')])
    expect(count(`if (${isOn}) { const t = createTimer(); t.restart(n == 0); out[0] = min(t.read(), 99); }`)).toEqual([samples('99 0 0 0 0 1 2 3')])
  })

  test('stands still in functions and loops too', () => {
    expect(count(`${runs} if (n < 2 || n >= 5) out[0] = runs() + runs() * 10; else out[1] = runs();`)).toEqual([samples('0 11 0 0 0 22 33 44'), samples('0 0 0 1 2 0 0 0')])
    expect(count(`${runs} if (n != 1) for (let i = 1; i < 4; i++) out[0] += runs() * i;`, 4)).toEqual([samples('0 0 6 12')])
  })

  test('belongs to the innermost branch', () => {
    expect(count('if (n > 0) { const z = createZbuf(); if (n > 2) z.write(n); const t = createZbuf(); t.write(t.read() + 1); out[0] = z.read() * 10 + t.read(); }', 6)).toEqual([
      samples('0 0 1 2 33 44'),
    ])
  })

  test('is read before it is written, wherever the statements stand', () => {
    expect(count('if (n > 0) { const z = createZbuf(); z.write(n); out[0] = z.read(); if (n > 1) out[1] = z.read(); }', 4)).toEqual([samples('0 0 1 2'), samples('0 0 1 2')])
  })

  test('starts over with a reset', () => {
    const { play, instance } = start('let n = in[0]; if (n > 0) { const d = createDelay(9); d.write(d.read(3) + n); const z = createZbuf(2); z.write(z.read() + n); out[0] = d.read(3) + z.read(); }')
    const before = play()
    expect(play()).not.toEqual(before)
    instance.reset()
    expect(play()).toEqual(before)
  })

  test('stands still in the condition of an "else if" that is not reached', () => {
    expect(first(`${runs} if (runs() > 2) out[0] = 1;`, 5)).toEqual([samples('0 0 0 1 1')])
    expect(count(`${runs} if (n == 1 || n == 2) out[0] = 9; else if (runs() == 1) out[0] = 1;`, 6)).toEqual([samples('0 9 9 1 0 0')])
  })
})

describe('memory from outside', () => {
  test('keeps the value of a zbuf while nothing writes it', () => {
    expect(count('const z = createZbuf(7); if (n == 1 || n == 4) z.write(n); out[0] = z.read();')).toEqual([samples('7 7 1 1 1 4 4 4')])
    expect(count('const z = createZbuf(); if (n == 1) z.write(1e-40); out[0] = z.read();', 3)).toEqual([samples('0 0 0')])
  })

  test('moves a delay on, with silence where nothing was written', () => {
    expect(count('const d = createDelay(3); if (n == 0 || n == 2 || n == 3) d.write(n + 1); out[0] = d.read(1); out[1] = d.read(3);')).toEqual([
      samples('0 1 0 3 4 0 0 0'),
      samples('0 0 0 1 0 3 4 0'),
    ])
  })

  test('counts on with a timer, whose condition does not hold without a "restart"', () => {
    const restart = (statement: string) => count(`const t = createTimer(); ${statement} out[0] = min(t.read(), 99);`)
    expect(restart('if (n == 1 || n == 4) t.restart(1);')).toEqual([samples('99 99 0 1 2 0 1 2')])
    expect(restart('if (n > 2) t.restart(n != 5);')).toEqual(restart('t.restart(n > 2 && n != 5);'))
  })

  test('can be written in every branch', () => {
    expect(count('const z = createZbuf(); if (n < 2) z.write(1); else if (n < 4) z.write(2); else z.write(3); out[0] = z.read();')).toEqual([samples('0 1 1 2 2 3 3 3')])
    expect(count('const d = createDelay(2); if (n < 2) { if (n == 0) d.write(1); else d.write(2); } else d.write(3); out[0] = d.read(2);', 5)).toEqual([samples('0 0 1 2 3')])
    expect(count('const t = createTimer(); if (n < 2) t.restart(n == 0); else t.restart(n == 3); out[0] = min(t.read(), 9);', 6)).toEqual([samples('9 0 1 2 0 1')])
  })

  test('is read as it was before, also after a write', () => {
    expect(count('const z = createZbuf(5); if (n > 0) { z.write(n); out[0] = z.read(); } out[1] = z.read();', 4)).toEqual([samples('0 5 1 2'), samples('5 5 1 2')])
  })

  test('can be written in a branch with a value that changes later', () => {
    expect(count('const z = createZbuf(); let x = n; if (n > 0) { z.write(x); x = 100; } out[0] = z.read() + x;', 4)).toEqual([samples('0 100 101 102')])
  })
})

describe('a condition that is known while compiling', () => {
  const bytes = (source: string) => compile(source).patch!.bytes
  const statements = 'const d = createDelay(500); d.write(in[0]); out[0] += d.read(500);'
  const delay = `{ ${statements} }`

  test.each([
    ['const N = 1; if (N == 1)', ''],
    ["if ('a' == 'a')", ''],
    ['if ([1, 2].length > 1)', ''],
    ['if (0) { out[3] = in[0] * 3; } else', ''],
    ['for (let i = 0; i < 1; i++) if (i == 0)', ''],
  ])('%s leaves nothing of itself', (condition) => {
    expect(bytes(`${condition} ${delay}`)).toEqual(bytes(statements))
    expect(check(`${condition} ${delay}`)).toEqual([])
  })

  test('leaves out the other side with its memory', () => {
    expect(bytes(`const N = 0; out[0] = in[0]; if (N) ${delay}`)).toEqual(bytes('out[0] = in[0];'))
    expect(compile(`out[0] = 0; if (1) ${delay} else ${delay}`).patch!.delayNames).toEqual(['d'])
  })

  test('leaves out what only the values make wrong', () => {
    expect(first('const a = [1, 2, 4]; for (let i = 0; i < 3; i++) if (i == 0) out[0] += 100; else out[0] += a[i] - a[i - 1];')).toEqual([[103]])
    expect(check('for (let i = 0; i < 3; i++) if (i > 0) { const d = createDelay(i); d.write(1); out[0] += d.read(i); }')).toEqual([])
    expect(check('const N = 0; out[0] = 1; if (N > 2) { const z = createZbuf(1 / N); z.write(1); out[40] = z.read(); for (let i = 0; i < 1 / N; i++) out[0] += [1][i]; }')).toEqual([])
    expect(check("const items = ['a', 2]; for (let i = 0; i < 2; i++) if (i == 1) out[0] = items[i] * 2;")).toEqual([])
  })

  test('still finds the errors that do not depend on the values', () => {
    expect(check('const N = 0; if (N) { out[0] = foo; } else if (0) { let a = 1; a(); }')).toEqual([
      'error 1:32 [foo] Unknown name "foo"',
      'error 1:64 [a()] "a" is a number, so it cannot be called. Without the parentheses, "a" is its value',
    ])
    expect(check('for (let i = 0; i < 2; i++) if (i > 5) out[0] = foo;')).toEqual(['error 1:49 [foo] Unknown name "foo"'])
  })

  test('picks a side for each call', () => {
    const shape = `fn shape(x, { type }) {
      let y = x;
      if (type == 'late') { const d = createDelay(3); d.write(x); y = d.read(3); }
      else if (type == 'loud') y *= 2;
      return y;
    }\n`
    const { patch } = compile(`${shape} out[0] = shape(in[0], { type: 'late' }) + shape(in[0], { type: 'loud' }) + shape(in[0], { type: 'none' });`)
    expect(patch!.delayNames).toEqual(['d in shape'])
    expect(count(`${shape} out[0] = shape(n, { type: 'late' }); out[1] = shape(n, { type: 'loud' });`, 5)).toEqual([samples('0 0 0 0 1'), samples('0 2 4 6 8')])
  })

  test('does not make a patch too large with what it leaves out', () => {
    const large = 'fn large(x) { let y = x; for (let i = 0; i < 400; i++) y += sin(y); return y; }\n'
    expect(check(`${large} for (let i = 0; i < 1000; i++) if (i == 3) out[0] = large(in[0]); else out[1] = i;`)).toEqual([])
    expect(check('out[0] = 1; const N = 1e9; if (N < 10) for (let i = 0; i < N; i++) out[0] += 1;')).toEqual([])
  })
})

describe('what is known of a value', () => {
  test('does not include what a branch may have assigned', () => {
    expect(check('let k = 1; if (in[0] > 0) k = 2; out[0] = [1, 2, 3][k];')).toEqual([expect.stringContaining('[k] The index of an item has to be known while compiling')])
    expect(check('let k = 1; if (in[0] > 0) k = 2; const d = createDelay(k); d.write(1); out[0] = d.read(1);')).toEqual([expect.stringContaining('[k] The maximum of a delay has to be fixed')])
    // Objects and lists keep what a variable was when they were created.
    expect(count('let x = 1; const a = { x }; const b = [x]; if (n == 1) x = 5; out[0] = a.x * 100 + b[0] * 10 + x;', 3)).toEqual([samples('111 115 111')])
  })

  test('includes the constants of a branch', () => {
    expect(count('if (n > 0) { const K = 1; out[0] = [4, 6][K]; }', 2)).toEqual([samples('0 6')])
  })
})

describe('errors', () => {
  const elsewhere = 'More than one can only be in different branches of the same "if"'
  const writtenOnce = `"z" is already written, and a zbuf can only be written once. ${elsewhere}`

  test.each([
    ['const z = createZbuf(); if (in[0]) z.write(1); z.write(2); out[0] = z.read();', [`error 1:48 [z.write(2)] ${writtenOnce}`]],
    ['const z = createZbuf(); z.write(2); if (in[0]) z.write(1); out[0] = z.read();', [`error 1:48 [z.write(1)] ${writtenOnce}`]],
    ['const z = createZbuf(); if (in[0]) z.write(1); if (in[1]) z.write(2); out[0] = z.read();', [`error 1:59 [z.write(2)] ${writtenOnce}`]],
    ['const z = createZbuf(); if (in[0]) z.write(1); else { z.write(3); if (in[1]) z.write(2); } out[0] = z.read();', [`error 1:78 [z.write(2)] ${writtenOnce}`]],
    ['const t = createTimer(); if (in[0]) t.restart(1); if (in[1]) t.restart(2); out[0] = t.read();', [
      `error 1:62 [t.restart(2)] "t" already has a "restart", and a timer can only have one. ${elsewhere}`,
    ]],
    ['const z = createZbuf(); for (let i = 0; i < 2; i++) if (in[i]) z.write(1); out[0] = z.read();', [
      'error 1:64 [z.write(1)] "z" is written in every pass of the loop, but a zbuf can only be written once. Create it inside of the loop, so that every pass has a zbuf of its own',
    ]],
    ['const z = createZbuf(); for (let i = 0; i < 2; i++) if (i == 0) z.write(1); else z.write(2); out[0] = z.read();', [
      'error 1:82 [z.write(2)] "z" is already written, and a zbuf can only be written once. This happens at i = 1',
    ]],
    ['if (in[0]) { const a = 1; out[0] = a; } out[0] = a;', ['error 1:50 [a] Unknown name "a"']],
    ['if (in[0]) { out[0] = a; const a = 1; }', ['error 1:23 [a] "a" is used before its declaration']],
    ['if (in[0]) { const p = createParam(0, 1, 0); out[0] = p; }', [
      'error 1:24 [createParam(0, 1, 0)] A branch of an "if" cannot create a param. Create it above the "if", which can then read it',
    ]],
    ["if ('a') out[0] = 1;", [`error 1:5 ['a'] 'a' is a symbol, not a number. It can only be compared, as in "mode == 'a'"`]],
    ['if (foo) out[0] = bar; else out[0] = baz;', ['error 1:5 [foo] Unknown name "foo"', 'error 1:19 [bar] Unknown name "bar"', 'error 1:38 [baz] Unknown name "baz"']],
    ['fn f(x) { if (x) out[0] = 1; return x; } out[1] = f(1);', [
      'error 1:18 [out[0]] A function cannot use "out". Return the value instead, and assign it where "f" is called, as in "out[0] = f(...);"',
    ]],
    ['let a = 1; fn f(x) { if (x) a = 2; return x; } out[0] = f(a);', [
      'error 1:29 [a] "a" is declared with let outside of the function, which cannot change it. Return the new value instead',
    ]],
    // The call decides whether both can happen.
    ['fn f(n) { const z = createZbuf(); for (let i = 0; i < n; i++) if (i == 0) z.write(1); else z.write(2); return z.read(); } out[0] = f(1) + f(2);', [
      'error 1:139 [f(2)] This call does not fit "f". "z" is already written, and a zbuf can only be written once. This happens at i = 1',
    ]],
  ])('%j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })

  test.each([
    ['if (in[0]) { let a = 1; let b = a; } out[0] = 1;', ['warning 1:29 [b] "b" is never read']],
    ['if (0) { let a = 1; } out[0] = 1;', ['warning 1:14 [a] "a" is never read']],
    ['fn f(x) { if (x) { let a = x; } return x; } out[0] = f(1) + f(in[0]);', ['warning 1:24 [a] "a" is never read']],
    ['if (in[0]) { const z = createZbuf(); out[0] = z.read(); }', ['warning 1:20 [z] "z" is never written, so reading it always gives 0']],
    // What is left out is used all the same.
    ['const a = 1; const z = createZbuf(); if (0) { out[0] = a; z.write(1); } out[0] = z.read();', []],
    // Enough if one of the passes uses it.
    ['for (let i = 0; i < 3; i++) if (in[0]) { const a = i; if (i == 1) out[0] = a; }', []],
  ])('warnings: %j', (source, warnings) => {
    expect(check(source)).toEqual(warnings)
  })
})

test('a patch gets too large with branches as well', () => {
  const body = 'if (in[0] > i) out[0] += i; else out[0] -= i;'
  expect(check(`for (let i = 0; i < 1000; i++) ${body}`)).toEqual([])
  expect(check(`for (let i = 0; i < 100000; i++) ${body}`)).toEqual([expect.stringContaining('The patch gets too large with this loop')])
})

test('a branch of a patch with many of them is a branch in the module', () => {
  const { patch } = compile(`out[0] = 0; ${'if (in[0] > 0) out[0] += 1; else '.repeat(150)} out[0] = 2;`)
  expect(WebAssembly.validate(patch!.bytes)).toBe(true)
})
