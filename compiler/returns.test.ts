import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play } from './test-utils'

/** The first output while `n` counts the samples from 0 on. */
const count = (functions: string, call: string, length = 6) =>
  play(`${functions} const clock = createZbuf(); clock.write(clock.read() + 1); const n = clock.read(); out[0] = ${call};`)[0]!.slice(0, length)

/** A function with memory, which gives how often it ran before. */
const runs = 'fn runs() { const z = createZbuf(); z.write(z.read() + 1); return z.read(); }'

const samples = (values: string) => values.split(' ').map(Number)

describe('a return in a branch', () => {
  test('ends the function', () => {
    expect(count('fn f(x) { if (x < 3) return -x; return x * 10; }', 'f(n)')).toEqual(samples('0 -1 -2 30 40 50').map((value) => (value === 0 ? -0 : value)))
    expect(count('fn f(x) { if (x < 2) return 1; if (x < 4) { return 2; } return 3; }', 'f(n)')).toEqual(samples('1 1 2 2 3 3'))
    expect(count('fn f(x) { if (x < 2) { return 1; } else if (x < 4) { return 2; } else { return 3; } }', 'f(n)')).toEqual(samples('1 1 2 2 3 3'))
  })

  test('can go on after the branches that do not have one', () => {
    const body = 'let y = 1; if (x > 1) { y = 2; if (x > 3) return 9; y = 3; } else y = 5; y *= 10; return y;'
    expect(count(`fn f(x) { ${body} }`, 'f(n)')).toEqual(samples('50 50 30 30 9 9'))
  })

  test('only ends the function that it is in', () => {
    const functions = 'fn f(x) { if (x < 2) return 1; return 2; } fn g(x) { const y = f(x); if (x == 4) return 0; return y * 10; }'
    expect(count(functions, 'g(n) + f(n - 2)')).toEqual(samples('11 11 21 21 2 22'))
  })

  test('makes the memory after it stand still', () => {
    expect(count(`${runs} fn f(x) { if (wrap(x, 0, 2)) return -1; return runs(); }`, 'f(n)')).toEqual(samples('0 -1 1 -1 2 -1'))
    expect(count('fn f(x) { if (wrap(x, 0, 2)) return -1; const d = createDelay(4); d.write(x); return d.read(1); }', 'f(n)')).toEqual(samples('0 -1 0 -1 2 -1'))
  })

  test('leaves the memory before it going', () => {
    expect(count(`${runs} fn f(x) { const r = runs(); if (wrap(x, 0, 2)) return -1; return r; }`, 'f(n)')).toEqual(samples('0 -1 2 -1 4 -1'))
  })

  test('lets the rest write to the same zbuf', () => {
    const body = 'const z = createZbuf(); const last = z.read(); if (wrap(x, 0, 2)) { z.write(x); return last; } z.write(-x * 10); return last;'
    expect(count(`fn f(x) { ${body} }`, 'f(n)').map((value) => value + 0)).toEqual(samples('0 0 1 -20 3 -40'))
  })

  test('can read a zbuf that is written before', () => {
    expect(count('fn f(x) { const z = createZbuf(); z.write(x); if (x < 3) return z.read(); return 7; }', 'f(n)')).toEqual(samples('0 0 1 7 7 7'))
  })

  test('works in each pass of a loop', () => {
    expect(count('fn f(x, i) { if (x < i) return 1; return 0; } fn g(x) { let sum = 0; for (let i = 0; i < 4; i++) sum += f(x, i); return sum; }', 'g(n)')).toEqual(
      samples('3 2 1 0 0 0'),
    )
  })

  test('gives the same bits as "?"', () => {
    const tail = 'out[0] = f(in[0]); out[1] = f(in[1] * 3);'
    expect(play(`fn f(x) { if (x > 0.2) return tanh(x); return x / 3; } ${tail}`)).toEqual(play(`fn f(x) => x > 0.2 ? tanh(x) : x / 3; ${tail}`))
  })
})

describe('with a condition that is known', () => {
  test('a return can give anything', () => {
    const functions = "fn f(type) { if (type == 'pair') return { a: 1, b: 2 }; if (type == 'list') return [3]; return fn(x) => x * 4; }"
    expect(play(`${functions} out[0] = f('pair').b; out[1] = f('list')[0] + f('none')(2);`).map((output) => output[0])).toEqual([2, 11])
  })

  test('only what is reached gets into the patch', () => {
    const body = (x: string) => `fn f(x) { if (x < 1) return 5; const d = createDelay(1000000); d.write(x); return d.read(1); } out[0] = f(${x});`
    expect(compile(body('0')).patch!.bytes.length).toBeLessThan(compile(body('1')).patch!.bytes.length)
  })

  test('the value stays constant', () => {
    expect(check('fn size(x) { if (x > 3) return 10; return 20; } const d = createDelay(size(1)); d.write(in[0]); out[0] = d.read(1);')).toEqual([])
    expect(check('fn size(x) { if (x > 3) return 2; return 3; } fn f(x) { let y = 0; for (let i = 0; i < size(x); i++) y += i; return y; } out[0] = f(1);')).toEqual([])
  })
})

describe('errors', () => {
  const number = 'Which "return" is reached can change while the patch plays, so it can only give a number'
  const symbolHint = `Choose between symbols in a single "return" instead, as in "return x > 0 ? 'a' : 'b';"`
  const hint = 'Choose its values before, in variables declared with "let", and return it at the end'
  test.each([
    ['fn f(x) { if (x) return 1; } out[0] = f(1);', ['error 1:28 [}] Not every way through "f" ends with "return". Add one for the rest at the end, as in "return 1;"']],
    ['const f = fn(x) { if (x) return 1; else if (x > 1) return 2; }; out[0] = f(1);', [
      'error 1:62 [}] Not every way through "f" ends with "return". Add one for the rest at the end, as in "return 1;"',
    ]],
    ['fn f(x) { if (x) return 1; else return 2; return 3; } out[0] = f(1);', [
      'error 1:43 [return 3;] Nothing can follow this "if", because the function ends in each of its branches',
    ]],
    ['fn f(x) { if (x) { return 1; let y = foo; } return 3; } out[0] = f(1);', [
      'error 1:30 [let y = foo;] Nothing can follow "return", because the function ends there',
      'error 1:38 [foo] Unknown name "foo"',
    ]],
    ['if (in[0]) return 1;', ['error 1:12 [return 1;] "return" can only stand in a function']],
    ['fn f(x) { for (let i = 0; i < 2; i++) { if (x) return i; } return 2; } out[0] = f(in[0]);', [
      'error 1:48 [return i;] A loop cannot contain "return". Keep the value in a variable, and return that after the loop',
    ]],
    ['fn f(x) { if (x) return { a: 1 }; return { a: 2 }; } out[0] = f(1).a + f(in[0]).a;', [
      `error 1:72 [f(in[0])] This call does not fit "f". ${number}, not an object. ${hint}`,
    ]],
    ["fn f() { if (samplerate > 1) return 'a'; return 'b'; } out[0] = f() == 'a';", [`error 1:37 ['a'] ${number}, not a symbol. ${symbolHint}`, `error 1:49 ['b'] ${number}, not a symbol. ${symbolHint}`]],
    ['fn f(x) { const z = createZbuf(); if (x) { z.write(1); if (x > 1) return 1; } z.write(2); return z.read(); } out[0] = f(in[0]);', [
      'error 1:79 [z.write(2)] "z" is already written, and a zbuf can only be written once. More than one can only be in different branches of the same "if"',
    ]],
    // Names and kinds are checked in what is never reached as well.
    ['fn f(x) { if (1) return x; return foo; } out[0] = f(1);', ['error 1:35 [foo] Unknown name "foo"']],
    ['fn f(x) { if (x) { const a = 2; return 1; } const b = 2; return 1; } out[0] = f(1);', [
      'warning 1:26 [a] "a" is never read',
      'warning 1:51 [b] "b" is never read',
    ]],
  ])('%j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })
})
