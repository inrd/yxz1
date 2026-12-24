import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play, start } from './test-utils'

const split = `fn split(x, cutoff) {
  const last = createZbuf();
  const low = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(low);
  return { low, high: x - low };
}
`

/** The first sample of every output. */
const compute = (source: string) => play(source).map(([value]) => value)

describe('an object', () => {
  test('gives the same bits as separate variables', () => {
    const cutoff = 'const cutoff = createParam(50, 5000, 800);\n'
    const outputs = play(`${cutoff}${split}
      const bands = split(in[0], cutoff);
      out[0] = bands.low + bands.high * 0.5;
      out[1] = bands.high;`)
    expect(outputs).toEqual(play(`${cutoff}
      const last = createZbuf();
      const low = lerp(last.read(), in[0], 1 - exp(-hzToRadians(cutoff)));
      last.write(low);
      const high = in[0] - low;
      out[0] = low + high * 0.5;
      out[1] = high;`))
    expect(outputs[1]!.some((value) => value !== 0)).toBe(true)
  })

  test('compiles to the same as separate variables', () => {
    const { patch } = compile('const a = { x: in[0] * 2, y: 3 }; const b = { a, z: in[1] + 1 }; const c = b; out[0] = c.a.x * c.a.y + c.z;')
    expect(patch!.bytes).toEqual(compile('const x = in[0] * 2; const z = in[1] + 1; out[0] = x * 3 + z;').patch!.bytes)
  })

  test('has memory of its own for each call that returns one', () => {
    expect(play(`${split} const a = split(in[0], 300); const b = split(in[1], 900); out[0] = a.low; out[1] = b.low; out[2] = split(a.high, 300).low;`)).toEqual(
      play(`fn lowpass(x, cutoff) { ${split.slice(split.indexOf('{') + 1, split.indexOf('return'))} return low; }
        const a = lowpass(in[0], 300); out[0] = a; out[1] = lowpass(in[1], 900); out[2] = lowpass(in[0] - a, 300);`),
    )
  })

  test('can contain others, and be read without a variable', () => {
    expect(compute('const b = 2; const o = { a: { b, c: { d: 3 } }, }; const c = o.a.c; out[0] = o.a.b; out[1] = c.d; out[2] = { x: 4 }.x; out[3] = -o.a.c.d * 2;')).toEqual([2, 3, 4, -6])
  })

  test('keeps the values that its members had when it was created', () => {
    expect(
      compute(`fn box(x) { return { x }; }
        let a = 1;
        const o = { a, twice: a * 2 };
        const p = box(a);
        const q = { o, b: box(a).x };
        a = 5;
        out[0] = o.a; out[1] = o.twice; out[2] = p.x; out[3] = q.o.a; out[4] = q.b; out[5] = a;`),
    ).toEqual([1, 2, 1, 1, 1, 5])
  })

  test('can have members with the names of the language or of methods', () => {
    const source = `const z = createZbuf(1);
      z.write(1);
      const o = { min: 1, max: 2, in: 3, pi: 4, read: z.read() + 4, write: 6, constructor: 7 };
      out[0] = o.min; out[1] = o.max; out[2] = o.in; out[3] = o.pi; out[4] = o.read; out[5] = o.write; out[6] = o.constructor;`
    expect(compute(source)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  test('can be passed to a function, through others too', () => {
    expect(
      compute(`const LEVELS = { low: 2, high: 3 };
        fn mix(bands, levels) { return bands.low * levels.low + bands.high * levels.high; }
        fn pass(bands) { const same = bands; return same; }
        fn both(all) { return mix(pass(all.bands), LEVELS) + all.gain; }
        out[0] = mix({ low: 10, high: 100, other: 5 }, LEVELS);
        out[1] = both({ gain: 1, bands: { low: 1, high: 1 } });`),
    ).toEqual([320, 6])
  })

  test('can be taken apart into variables', () => {
    const rest = 'const z = createZbuf(left); z.write(size); out[right] = z.read(); out[left] = live;'
    expect(compile(`const { left, right, size, live } = { left: 0, right: 1, size: samplerate, live: in[0] * 2, other: 1 }; ${rest}`).patch!.bytes).toEqual(
      compile(`const left = 0; const right = 1; const size = samplerate; const live = in[0] * 2; ${rest}`).patch!.bytes,
    )
    expect(compute('let a = 1; const { o, x } = { o: { a }, x: 2 }; let { y } = { y: a }; a = 3; y += 4; out[0] = o.a; out[1] = x; out[2] = y;')).toEqual([1, 2, 5])
    // The function is only called once.
    const count = 'fn count() { const z = createZbuf(); z.write(z.read() + 1); return { a: z.read(), b: z.read() * 2 }; }'
    expect(compile(`${count} const { a, b } = count(); out[0] = a + b;`).patch!.bytes).toEqual(
      compile(`${count} const o = count(); out[0] = o.a + o.b;`).patch!.bytes,
    )
    expect(compute('fn f(o) { const { a, b } = o; let { c } = b; c *= 2; return a + c; } out[0] = f({ a: 1, b: { c: 3 } });')).toEqual([7])
  })

  test('can hold constant, fixed and changing members side by side', () => {
    const { channels, play } = start(`fn size(s) { const d = createDelay(s.max); d.write(s.x); return { max: s.max, late: d.read(s.max) }; }
      const o = { left: 0, right: 1, time: msToSamples(1), live: in[0] };
      const z = createZbuf(o.right);
      z.write(o.live);
      const p = createParam(o.left, o.right * 4, o.right);
      out[o.right] = size({ x: in[o.right], max: o.time }).late;
      out[o.left] = z.read() * p;`)
    expect(channels).toEqual({ inputs: 2, outputs: 2 })
    expect(play()).toEqual(
      start('const z = createZbuf(1); z.write(in[0]); const p = createParam(0, 4, 1); const d = createDelay(48); d.write(in[1]); out[0] = z.read() * p; out[1] = d.read(48);').play(),
    )
  })

  test('does not get slow to compile when objects contain the same one again and again', () => {
    const levels = Array.from({ length: 2000 }, (_, i) => `const o${i + 1} = { a: o${i}, b: o${i}, c: { } };`)
    const before = performance.now()
    expect(check(`fn f(o) { return o.x; } const o0 = { x: 1 }; ${levels.join(' ')} out[0] = f({ o: o2000, x: o2000.a.b.a.x });`)).toHaveLength(1)
    expect(performance.now() - before).toBeLessThan(1000)
  })
})

describe('errors', () => {
  test.each([
    // Instead of a number.
    ['const o = { a: 1 }; out[0] = o;', ['error 1:30 [o] "o" is an object, not a number. Use one of its members, as in "o.a"']],
    ['const o = { a: 1 }; out[0] = o + 1;', ['error 1:30 [o] "o" is an object, not a number. Use one of its members, as in "o.a"']],
    ['const o = { a: 1 }; out[0] = -o;', ['error 1:31 [o] "o" is an object, not a number. Use one of its members, as in "o.a"']],
    ['const o = { a: 1 }; out[0] = in[0] > 0 ? o : 0;', ['error 1:42 [o] "o" is an object, not a number. Use one of its members, as in "o.a"']],
    ['const o = { a: 1 }; out[0] = sin(o);', ['error 1:34 [o] "o" is an object, not a number. Use one of its members, as in "o.a"']],
    ['const o = { a: 1 }; const z = createZbuf(o); z.write(o); out[0] = z.read();', [
      'error 1:42 [o] "o" is an object, not a number. Use one of its members, as in "o.a"',
      'error 1:54 [o] "o" is an object, not a number. Use one of its members, as in "o.a"',
    ]],
    ['const o = { a: 1 }; out[o] = 1;', ['error 1:25 [o] "o" is an object, not a number. Use one of its members, as in "o.a"']],
    ['const o = { a: 1 }; let b = 1; b = o; out[0] = b;', ['error 1:36 [o] "o" is an object, not a number. Use one of its members, as in "o.a"']],
    ['const o = { a: { b: 1 }, c: { d: 1 } }; out[0] = o; out[0] = o.c;', [
      'error 1:50 [o] "o" is an object, not a number. Use one of its members, as in "o.a.b"',
      'error 1:62 [o.c] "o.c" is an object, not a number. Use one of its members, as in "o.c.d"',
    ]],
    ['fn f(x) { return { x }; } out[0] = f(1);', ['error 1:36 [f(1)] "f(...)" is an object, not a number. Use one of its members, as in "f(...).x"']],
    ['out[0] = { a: 1 };', ['error 1:10 [{ a: 1 }] This is an object, not a number']],
    ['const o = {}; out[0] = o;', ['error 1:24 [o] "o" is an object, not a number']],
    // Reading members.
    ['const o = { a: 1, b: 2, c: 3 }; out[0] = o.d;', ['error 1:44 [d] "o" has no member "d". It has "a", "b" and "c"']],
    // Not a list of all, if there are many.
    [`const o = { ${Array.from({ length: 31 }, (_, i) => `a${i}: ${i}`).join(', ')} }; out[0] = o.b;`, [
      expect.stringMatching(/"o" has no member "b"\. It has 31 others, such as "a0", "a1" and "a2"$/),
    ]],
    ['const o = {}; out[0] = o.a;', ['error 1:26 [a] "o" has no member "a". It has none']],
    ['const a = 1; out[0] = a.b;', ['error 1:25 [b] "a" is a number, so it has no member "b"']],
    ['out[0] = (1 + 2).b;', ['error 1:18 [b] This is a number, so it has no member "b"']],
    ['const o = { a: 1 }; out[0] = o.a.b;', ['error 1:34 [b] "o.a" is a number, so it has no member "b"']],
    ['const o = { a: 1 }; out[0] = o.a();', ['error 1:30 [o.a()] "o.a" is a number, so it cannot be called. Without the parentheses, "o.a" is its value']],
    ['const o = { a: 1 }; out[0] = o[0];', ['error 1:32 [0] "o" is an object, so its index has to be a symbol or a param with choices, not a number']],
    ['const z = createZbuf(); z.write(1); out[0] = z.read;', ['error 1:46 [z] "z" is a zbuf, not a number. Its value is "z.read()"']],
    ['const p = { a: foo, b: 1 }; out[0] = p.a + p.b;', ['error 1:16 [foo] Unknown name "foo"']],
    // Creating.
    ['const o = { a: 1, b: 2, a: 3 }; out[0] = o.a;', ['error 1:25 [a] The object already has a member "a"']],
    ['const z = createZbuf(); const o = { z };', ['error 1:37 [z] An object cannot hold a zbuf, only a value that is read from it, as in "{ z: z.read() }". Pass a zbuf to a function as an argument of its own']],
    ['const o = { z: createDelay(1) };', ['error 1:16 [createDelay(1)] "createDelay" has to be the whole value of a declaration, as in "const echo = createDelay(secToSamples(1));"']],
    ['const o = { a };', ['error 1:13 [a] Unknown name "a"']],
    ['const o = { a: o };', ['error 1:16 [o] "o" is used before its declaration']],
    ['let o = { a: 1 }; out[0] = o.a;', ['error 1:9 [{ a: 1 }] "o" is declared with let, so it cannot be an object, which never changes. Use const instead']],
    ['const o = { a: 1 }; o = 2;', ['error 1:21 [o] "o" is declared with const, so it cannot be assigned again']],
    // Taking it apart.
    ['const { a, b } = { a: 1 }; out[0] = a + b;', ['error 1:12 [b] This has no member "b". It has "a"']],
    ['const o = { a: 1 }; const { b } = o; out[0] = b;', ['error 1:29 [b] "o" has no member "b". It has "a"']],
    ['const { a } = in[0]; out[0] = a;', ['error 1:9 [a] This is a number, so it has no member "a"']],
    ['const { a, b } = foo; out[0] = a + b;', ['error 1:18 [foo] Unknown name "foo"']],
    ['const { a, a } = { a: 1 }; out[0] = a;', ['error 1:12 [a] "a" is already declared']],
    ['const { min } = { min: 1 }; out[0] = 1;', ['error 1:9 [min] "min" is part of the language, so it cannot be declared']],
    ['const { a } = { a: 1 }; a = 2;', ['error 1:25 [a] "a" is declared with const, so it cannot be assigned again']],
    ['let { a } = { a: { b: 1 } }; out[0] = a.b;', ['error 1:7 [a] "a" is declared with let, so it cannot be an object, which never changes. Use const instead']],
    ['out[0] = a; const { a } = { a: 1 };', ['error 1:10 [a] "a" is used before its declaration']],
    ['fn f(o) { const { a } = o; return o + a; } out[0] = f(1);', ['error 1:35 [o] "o" is also used as an object, so it cannot be a number']],
    // Within a function, where an argument can be anything.
    ['fn f(o) { return o.a + o; } out[0] = f(1);', ['error 1:24 [o] "o" is also used as an object, so it cannot be a number']],
    ['fn f(o) { return o * o.a; } out[0] = f(1);', ['error 1:24 [a] "o" is also used as a number, so it has no member "a"']],
    ['fn f(o) { const p = o; return p.a.b + o.a; } out[0] = f(1);', ['error 1:39 [o.a] "o.a" is also used as an object, so it cannot be a number']],
    ['fn f(x) { return x * 2; } fn g(o) { return f(o) + o.a; } out[0] = g(1);', ['error 1:53 [a] "o" is also used as a number, so it has no member "a"']],
    ['fn f(o) { o = { a: 1 }; return o.a; } out[0] = f(1);', ['error 1:11 [o] "o" is an argument, so it cannot be assigned. Declare a variable for the new value, as in "let next = o;"']],
    // An error in an object is not reported again where that goes.
    ['fn f(o) { return o.a; } const o = { a: 1, b: foo }; out[0] = f(o) + f({ o });', ['error 1:46 [foo] Unknown name "foo"']],
    ['foo({ a: 1 }); out[0] = bar({ a: 1 });', ['error 1:1 [foo({ a: 1 })] Unknown function "foo"', 'error 1:25 [bar({ a: 1 })] Unknown function "bar"']],
  ])('%j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })

  const mix = 'fn mix(bands) {\n  return bands.low + bands.high;\n}\n'

  test.each([
    ['out[0] = mix({ low: 1, high: 2 }) + mix(in[0]);', ['error 4:37 [mix(in[0])] This call does not fit "mix". "bands" is a number, so it has no member "low"']],
    ['out[0] = mix({ low: 1, hi: 2 });', ['error 4:10 [mix({ low: 1, hi: 2 })] This call does not fit "mix". "bands" has no member "high". It has "low" and "hi"']],
    ['out[0] = mix({ low: 1, high: {} });', ['error 4:10 [mix({ low: 1, high: {} })] This call does not fit "mix". "bands.high" is an object, not a number']],
    ['fn pair(a, b) { return mix(a) + mix(b); }\nout[0] = pair(1, 2) + pair({ low: 1, high: 2 }, 3);', [
      'error 5:10 [pair(1, 2)] This call does not fit "mix". "bands" is a number, so it has no member "low"',
      'error 5:23 [pair({ low: 1, high: 2 }, 3)] This call does not fit "mix". "bands" is a number, so it has no member "low"',
    ]],
    // Nothing that it is called with could change that.
    ['fn one(x) { return mix(1) + x; }\nout[0] = one(1);', ['error 4:20 [mix(1)] This call does not fit "mix". "bands" is a number, so it has no member "low"']],
    ['fn twice(x) { return x * 2; }\nout[0] = twice({ low: 1 });', ['error 5:10 [twice({ low: 1 })] This call does not fit "twice". "x" is an object, not a number. Use one of its members, as in "x.low"']],
    ['fn step(x) { let y = x; y += 1; return y; }\nout[0] = step({ low: 1 });', ['error 5:10 [step({ low: 1 })] This call does not fit "step". "y" is declared with let, so it cannot be an object, which never changes. Use const instead']],
    ['fn late(o) { const d = createDelay(o.max); d.write(o.x); return d.read(1); }\nout[0] = late({ x: 1, max: 9 }) + late({ x: 1, max: in[0] });', [
      'error 5:35 [late({ x: 1, max: in[0] })] This call cannot create "d" in "late". The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables',
    ]],
  ])('that depend on the call are reported there: %j', (source, errors) => {
    // Every function is used, so that the errors are all there is.
    expect(check(mix + source)).toEqual(errors)
  })
})

describe('warnings', () => {
  test.each([
    [`${split}out[0] = split(in[0], 100).low;`, []],
    ['const o = { a: 1, b: 2 }; out[0] = o.b;', []],
    ['const o = { a: 1 }; out[0] = 1;', ['warning 1:7 [o] "o" is never read']],
    ['const a = 1; const o = { a }; out[0] = o.a;', []],
    ['const { a, b } = { a: 1, b: 2, c: 3 }; out[0] = a;', ['warning 1:12 [b] "b" is never read']],
    ['fn f(o) { return 1; } out[0] = f({ a: 1 });', ['warning 1:6 [o] "o" is never read']],
  ])('%j', (source, warnings) => {
    expect(check(source)).toEqual(warnings)
  })
})
