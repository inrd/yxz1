import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play, start } from './test-utils'

const echo = `fn echo(x, { ms, feedback = 0.5 }) {
  const line = createDelay(secToSamples(1));
  const delayed = line.read(msToSamples(ms));
  line.write(x + delayed * feedback);
  return delayed;
}
`

/** The first sample of every output. */
const compute = (source: string) => play(source).map(([value]) => value)

describe('options', () => {
  test('give the same bits as separate arguments, with memory of their own for each call', () => {
    const outputs = play(`const amount = createParam(0, 1, 0.8);
      ${echo}
      out[0] = echo(in[0], { ms: 0.5 });
      out[1] = echo(in[1], { feedback: amount, ms: 1 / 3 });`)
    expect(outputs).toEqual(play(`const amount = createParam(0, 1, 0.8);
      ${echo.replace('{ ms, feedback = 0.5 }', 'ms, feedback')}
      out[0] = echo(in[0], 0.5, 0.5);
      out[1] = echo(in[1], 1 / 3, amount);`))
    expect(outputs[0]!.some((value) => value !== 0)).toBe(true)
  })

  test('compile to the same as separate arguments', () => {
    const { patch } = compile('fn f(x, { a, b = 2 }) { return x * a + b; } out[0] = f(in[0], { a: in[1] * 3 });')
    expect(patch!.bytes).toEqual(compile('fn f(x, a, b) { return x * a + b; } out[0] = f(in[0], in[1] * 3, 2);').patch!.bytes)
  })

  test('can be given in any order, from variables and in an object that is a variable', () => {
    expect(
      compute(`fn f({ a, b }) { return a * 10 + b; }
        const a = 1;
        const both = { b: 2, a };
        out[0] = f({ b: 2, a: 1 }); out[1] = f({ a, b: 3 }); out[2] = f(both);`),
    ).toEqual([12, 13, 12])
  })

  test('can be left out together at the end if each has a default', () => {
    expect(
      compute(`fn f(x, { a = 1, b = 2, }) { return x * 100 + a * 10 + b; }
        fn g({ a = 4 }, { b = 5 }) { return a * 10 + b; }
        out[0] = f(3); out[1] = f(3, {}); out[2] = f(3, { b: 7 }); out[3] = g(); out[4] = g({ a: 1 }); out[5] = g({}, { b: 1 });`),
    ).toEqual([312, 312, 317, 45, 15, 41])
  })

  test('have defaults that can use what the body could at its start', () => {
    expect(
      compute(`const base = 100;
        const gain = createParam(0, 4, 2);
        fn twice(x) { return x * 2; }
        fn f(x, { a = x + 1, b = twice(a) + base * gain }) { return a * 1000 + b; }
        out[0] = f(1); out[1] = f(1, { a: 5 }); out[2] = f(1, { b: 0 });`),
    ).toEqual([2204, 5210, 2000])
  })

  test('have a default that is only computed in the calls that need it', () => {
    const count = 'fn count() { const z = createZbuf(); z.write(z.read() + 1); return z.read(); } '
    const [a, b] = play(`${count} fn f({ n = count() }) { return n; } out[0] = f(); out[1] = f({ n: 7 });`)
    expect([a!.slice(0, 4), b!.slice(0, 4)]).toEqual([[0, 1, 2, 3], [7, 7, 7, 7]])
    expect(compile(`${count} fn f({ n = count() }) { return n; } out[0] = f({ n: 7 }) + count();`).patch!.bytes).toEqual(
      compile(`${count} fn f({ n }) { return n; } out[0] = f({ n: 7 }) + count();`).patch!.bytes,
    )
  })

  test('can have another name inside of the function', () => {
    expect(
      compute(`fn f(x, { min: low, max: high = low * 2, x: y = min(low, high) }) { return max(x, low) * 100 + high * 10 + y; }
        fn g(x, options) { return f(x, options); }
        const h = fn({ a: b }) => b;
        out[0] = f(0, { min: 1 }); out[1] = f(5, { min: 1, max: 3, x: 4 }); out[2] = g(0, { max: 7, min: 2 }); out[3] = h({ a: 6 });`),
    ).toEqual([121, 534, 272, 6])
  })

  test('compile to the same with another name', () => {
    const call = ' out[0] = f(in[0], { a: in[1] * 3 });'
    expect(compile(`fn f(x, { a: first, b: second = 2 }) { return x * first + second; }${call}`).patch!.bytes).toEqual(
      compile(`fn f(x, { a, b = 2 }) { return x * a + b; }${call}`).patch!.bytes,
    )
  })

  test('can be objects, also as a default', () => {
    expect(
      compute(`fn f({ levels = { low: 1, high: 2 }, filter }) { return levels.low * 100 + levels.high * 10 + filter.cutoff; }
        const filter = { cutoff: 3 };
        out[0] = f({ filter }); out[1] = f({ levels: { low: 5, high: 6 }, filter });`),
    ).toEqual([123, 563])
  })

  test('can be passed on as a whole', () => {
    expect(
      compute('fn f({ a, b = 2 }) { return a * 10 + b; } fn g(x, options) { return x * 100 + f(options); } out[0] = g(3, { a: 1 }); out[1] = g(3, { a: 1, b: 5 });'),
    ).toEqual([312, 315])
  })

  test('can be constant or fixed', () => {
    const source = `fn late(x, { size = msToSamples(1), first = 0 }) {
        const line = createDelay(size); const z = createZbuf(first);
        line.write(z.read()); z.write(x); return line.read(size);
      }
      fn index({ i = 1 }) { return i; }
      out[index()] = late(in[0], { size: 5, first: 0.5 });
      out[index({ i: 0 })] = late(in[1]);`
    expect(start(source).play()).toEqual(
      play(`const a = createDelay(48); const p = createZbuf(); a.write(p.read()); p.write(in[1]); out[0] = a.read(48);
        const b = createDelay(5); const q = createZbuf(0.5); b.write(q.read()); q.write(in[0]); out[1] = b.read(5);`),
    )
  })
})

describe('errors', () => {
  const longHint = 'has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'

  test.each([
    // Calling.
    ['out[0] = echo(1, { ms: 1, fedback: 2 });', ['error 7:27 [fedback] "echo" has no option "fedback". It has "ms" and "feedback"']],
    ['out[0] = echo(1, { mss: 1 });', ['error 7:20 [mss] "echo" has no option "mss". It has "ms" and "feedback"']],
    ['const o = { ms: 1, size: 2 };\nout[0] = echo(1, o);', ['error 8:18 [o] "echo" has no option "size". It has "ms" and "feedback"']],
    ['out[0] = echo(1, { feedback: 1 });', ['error 7:18 [{ feedback: 1 }] "echo" needs the option "ms"']],
    ['out[0] = echo(1, {});', ['error 7:18 [{}] "echo" needs the option "ms"']],
    ['out[0] = echo(1, 300);', ['error 7:18 [300] The options of "echo" have to be in braces, as in "{ ms: 1 }"']],
    ['out[0] = echo(1);', ['error 7:10 [echo(1)] "echo" takes two values, as in "echo(x, { ms })"']],
    ['out[0] = echo({ ms: 1 }, { ms: 1 });', ['error 7:10 [echo({ ms: 1 }, { ms: 1 })] This call does not fit "echo". "x" is an object, not a number. Use one of its members, as in "x.ms"']],
    ['out[0] = echo(1, { ms: 1, feedback: {} });', ['error 7:10 [echo(1, { ms: 1, feedback: {} })] This call does not fit "echo". "feedback" is an object, not a number']],
    ['out[0] = echo(1, { ms: foo });', ['error 7:24 [foo] Unknown name "foo"']],
    ['out[0] = echo(1, { ms });', ['error 7:20 [ms] Unknown name "ms"']],
    ['echo(1, { ms: 2 });', ['error 7:1 [echo(1, { ms: 2 })] "echo" has no effect as a statement, only as a value, as in "out[0] = echo(x, { ms });"']],
    ['fn f(x, { a = 1 }) { return x + a; }\nout[0] = f() + f(1, {}, 3);', [
      'error 8:10 [f()] "f" takes one value, or two values with options, as in "f(x)"',
      'error 8:16 [f(1, {}, 3)] "f" takes one value, or two values with options, as in "f(x)"',
    ]],
    ['fn f({ a = 1 }, x) { return x + a; }\nout[0] = f(2);', ['error 8:10 [f(2)] "f" takes two values, as in "f({}, x)"']],
    // With other names inside of the function, a call only knows those outside.
    ['fn f(x, { min: low, max: high = 1 }) { return x * low * high; }\nout[0] = f(1, { low: 1 }) + f(1, { max: 1 }) + f(1);', [
      'error 8:17 [low] "f" has no option "low". It has "min" and "max"',
      'error 8:34 [{ max: 1 }] "f" needs the option "min"',
      'error 8:48 [f(1)] "f" takes two values, as in "f(x, { min })"',
    ]],
    ['fn f(x, { min: low }) { return x * low; }\nout[0] = f(1, 2) + f(1, { min: {} });', [
      'error 8:15 [2] The options of "f" have to be in braces, as in "{ min: 1 }"',
      'error 8:20 [f(1, { min: {} })] This call does not fit "f". "low" is an object, not a number',
    ]],
    ['fn f({ gain: a }) { return a * gain; }', ['error 7:32 [gain] Unknown name "gain"']],
    // Passed on from another function.
    ['fn far(x, o) { return echo(x, o); }\nout[0] = far(1, { ms: 1 }) + far(1, { ms: 1, size: 2 }) + far(1, {}) + far(1, 2);', [
      'error 8:30 [far(1, { ms: 1, size: 2 })] This call does not fit "far". "echo" has no option "size". It has "ms" and "feedback"',
      'error 8:59 [far(1, {})] This call does not fit "far". "echo" needs the option "ms"',
      'error 8:72 [far(1, 2)] This call does not fit "far". The options of "echo" have to be in braces, as in "{ ms: 1 }"',
    ]],
    ['fn far(x, o) { return echo(x, o) * o; }\nout[0] = far(1, 2);', ['error 7:36 [o] "o" is also used as an object, so it cannot be a number']],
    ['fn far(x, o) { return o * echo(x, o); }\nout[0] = far(1, 2);', ['error 7:35 [o] The options of "echo" have to be in braces, as in "{ ms: 1 }"']],
    ['fn late({ max = 10 * 2 }) { return 1; }', ['error 7:11 [max] "max" is part of the language, so it cannot be declared. Give it another name inside of the function, as in "{ max: value }"']],
    ['fn f({ a: min }) { return 1; }', ['error 7:11 [min] "min" is part of the language, so it cannot be declared']],
    ['fn late({ size = 10 }) { const d = createDelay(size); d.write(1); return d.read(1); }\nout[0] = late() + late({ size: in[0] });', [
      `error 8:19 [late({ size: in[0] })] This call cannot create "d" in "late". The maximum of a delay ${longHint}`,
    ]],
    // Declaring.
    ['fn f({ a, a }) { return a; }', ['error 7:11 [a] "a" is already declared']],
    ['fn f({ a: x, b: x }) { return x; }', ['error 7:17 [x] "x" is already declared']],
    ['fn f({ a: x, a: y }) { return x + y; }', ['error 7:14 [a] "a" is already an option']],
    ['fn f(a, { a }) { return a; }', ['error 7:11 [a] "a" is already declared']],
    ['fn f({ a }) { const a = 1; return a; }', ['error 7:21 [a] "a" is already declared']],
    ['fn f({ a = 1 }) { a = 2; return a; }', ['error 7:19 [a] "a" is an argument, so it cannot be assigned. Declare a variable for the new value, as in "let next = a;"']],
    ['fn f({ a = foo }) { return a; }\nout[0] = f() + f();', ['error 7:12 [foo] Unknown name "foo"']],
    ['fn f({ a = b, b = 1 }) { return a + b; }', ['error 7:12 [b] "b" is used before its declaration']],
    ['const b = 2;\nfn f({ a = b }, b) { return a + b; }', ['error 8:12 [b] "b" is used before its declaration']],
    ['fn f({ a = b }) { const b = 1; return a + b; }', ['error 7:12 [b] "b" is used before its declaration']],
    ['fn f({ a = a }) { return a; }', ['error 7:12 [a] "a" is used before its declaration']],
    ['fn f({ a = in[0] }) { return a; }', ['error 7:12 [in[0]] A function cannot use "in". Give it an argument for the input, and pass "in[0]" in where "f" is called']],
    ['let b = 1;\nfn f({ a = b }) { return a; }', ['error 8:12 [b] "b" is declared with let outside of the function, which cannot read it. Pass it in as an argument instead']],
    ['fn f({ a = f() }) { return a; }', ['error 7:12 [f()] "f" cannot call itself']],
    ['fn f({ a = g() }) { return a; }\nfn g() { return f(); }', ['error 7:12 [g()] "f" cannot call "g", because "g" calls "f", and a function cannot call itself, not even through others']],
    ['fn f() { return g(); }\nfn g({ a = f() }) { return a; }', ['error 7:17 [g()] "f" cannot call "g", because "g" calls "f", and a function cannot call itself, not even through others']],
    // The function has to work with the default too.
    ['fn f({ a = 1 }) { return a.x; }', ['error 7:28 [x] "a" is also used as a number, so it has no member "x"']],
    ['fn f({ a = { x: 1 } }) { return a; }\nout[0] = f() * 2;', ['error 8:10 [f()] "f(...)" is an object, not a number. Use one of its members, as in "f(...).x"']],
    ['fn f({ a = { x: 1 } }) { return a * 2; }', ['error 7:33 [a] "a" is also used as an object, so it cannot be a number']],
    ['fn f({ a = { x: 1 } }) { return a.y; }\nout[0] = f({ a: { y: 1 } }) + f();', ['error 8:31 [f()] This call does not fit "f". "a" has no member "y". It has "x"']],
  ])('%j', (source, errors) => {
    expect(check(echo + source)).toEqual(errors)
  })
})

test.each([
  ['fn f({ a, b = 2 }) { return a; } out[0] = f({ a: 1 });', ['warning 1:11 [b] "b" is never read']],
  ['fn f({ a, b = a }) { return b; } out[0] = f({ a: 1 });', []],
  ['fn f(x, options) { return x; } out[0] = f(1, { a: 1 });', ['warning 1:9 [options] "options" is never read']],
])('warns about options that are never read: %j', (source, warnings) => {
  expect(check(source)).toEqual(warnings)
})
