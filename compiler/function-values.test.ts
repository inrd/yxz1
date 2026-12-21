import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play } from './test-utils'

const lowpass = `fn lowpass(x, cutoff) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(y);
  return y;
}
`
const drive = 'fn drive(x) { return tanh(x * 4); }\n'
const wetDry = 'fn wetDry(x, effect, mix) { return lerp(x, effect(x), mix); }\n'
const count = 'fn count(step) { const z = createZbuf(); z.write(z.read() + step); return z.read(); }\n'

/** The first sample of every output. */
const compute = (source: string) => play(source).map(([value]) => value)

/** Checks that two patches give the same bits, and are not silent. */
function expectSame(a: string, b: string): void {
  const outputs = play(a)
  expect(outputs).toEqual(play(b))
  for (const output of outputs) expect(output.some((value) => value !== 0)).toBe(true)
}

describe('a function as a value', () => {
  test('can be passed to a function, and gives the same bits as the code written out', () => {
    const outputs = play(`${drive}${wetDry} out[0] = wetDry(in[0], drive, 0.5); out[1] = wetDry(in[1], tanh, 0.25);`)
    expect(outputs).toEqual(play('out[0] = lerp(in[0], tanh(in[0] * 4), 0.5); out[1] = lerp(in[1], tanh(in[1]), 0.25);'))
    expect(outputs[0]!.some((value) => value !== 0)).toBe(true)
  })

  test('is not part of the patch', () => {
    const { patch } = compile(`${drive}${wetDry} const o = { shape: drive }; const { shape } = o; out[0] = wetDry(in[0], shape, 0.5) + tanh(in[1]);`)
    const named = `${drive} fn wetDry(x, mix) { return lerp(x, drive(x), mix); } out[0] = wetDry(in[0], 0.5) + tanh(in[1]);`
    expect(patch!.bytes).toEqual(compile(named).patch!.bytes)
  })

  test('can have another name', () => {
    expectSame(`${drive} const shape = drive; const same = shape; out[0] = same(in[0]);`, `${drive} out[0] = drive(in[0]);`)
    expectSame('const shape = tanh; out[0] = shape(in[0]);', 'out[0] = tanh(in[0]);')
  })

  test('can be a member of an object, also one in another object', () => {
    const effects = `${drive} const effects = { soft: tanh, drive, more: { wave: sin } };`
    expectSame(
      `${effects} out[0] = effects.drive(in[0]); out[1] = effects.soft(in[0]) + effects.more.wave(in[1]);`,
      `${drive} out[0] = drive(in[0]); out[1] = tanh(in[0]) + sin(in[1]);`,
    )
    expectSame(`${effects} const { soft, more } = effects; out[0] = soft(more.wave(in[0]));`, 'out[0] = tanh(sin(in[0]));')
    expectSame(`${effects}${wetDry} out[0] = wetDry(in[0], effects.more.wave, 0.5);`, `${wetDry} out[0] = wetDry(in[0], sin, 0.5);`)
    // Names of methods are free.
    expect(compute('const o = { read: abs, write: floor, restart: 5 }; out[0] = o.read(-3); out[1] = o.write(2.5); out[2] = o.restart;')).toEqual([3, 2, 5])
  })

  test('can be an option, also as a default', () => {
    const shaper = `${drive} fn shaper(x, { gain = 2, shape = drive }) { return shape(x * gain); }`
    expectSame(
      `${shaper} out[0] = shaper(in[0]); out[1] = shaper(in[1], { shape: sin });`,
      `${drive} out[0] = drive(in[0] * 2); out[1] = sin(in[1] * 2);`,
    )
  })

  test('can be passed on through others, and take objects and options itself', () => {
    expect(
      compute(`fn twice(f, x) { return f(f(x)); }
        fn both(fs, x) { return { a: fs.a(x), b: twice(fs.b, x) }; }
        fn add(x) { return x + 1; }
        fn sum(o, { scale = 1 }) { return (o.a + o.b) * scale; }
        fn use(f, o) { return f(o) + f(o, { scale: 100 }); }
        out[0] = use(sum, both({ a: add, b: add }, 1));`),
    ).toEqual([505])
  })

  test('can be returned and called right away', () => {
    expectSame(
      `fn pick(name) { return name == 'soft' ? tanh : name == 'hard' ? floor : abs; }
        const soft = pick('soft');
        out[0] = soft(in[0]) + pick('none')(in[0]);`,
      'out[0] = tanh(in[0]) + abs(in[0]);',
    )
    expect(compute('fn pick() { return { f: abs }; } fn pass() { return pick; } out[0] = pass()().f(-2);')).toEqual([2])
  })

  test('can be chosen by a condition that is known while compiling', () => {
    expect(compute('const LOUD = 1; const f = LOUD ? floor : abs; out[0] = f(-1.5); fn g(a) { const f = a ? floor : abs; return f(-1.5); } out[1] = g(0);')).toEqual([-2, 1.5])
  })

  test('has memory of its own for each call in the code', () => {
    const twice = 'fn twice(f, x) { return f(f(x)); }\n'
    const outputs = play(`${lowpass}${twice} fn low(x) { return lowpass(x, 300); } out[0] = twice(low, in[0]); out[1] = twice(low, in[1]);`)
    expect(outputs).toEqual(play(`${lowpass} out[0] = lowpass(lowpass(in[0], 300), 300); out[1] = lowpass(lowpass(in[1], 300), 300);`))
    // Two counters that each make one step, not one that makes two.
    expect(play(`${count} fn both(f) { return f(1) + f(1) * 10; } out[0] = both(count);`)[0]!.slice(0, 4)).toEqual([0, 11, 22, 33])
    // A call within a call, with another name for the same function.
    expect(play(`${count} const a = count; const b = count; out[0] = a(b(1));`)[0]!.slice(0, 5)).toEqual([0, 0, 1, 3, 6])
  })

  test('keeps its curves and any number of values under another name', () => {
    const timer = 'const t = createTimer(); t.restart(1); const x = min(t.read(), 1000);\n'
    expectSame(`${timer} const shape = segments; out[0] = shape(x, 0, 10, 1, 90, curve(0, 5));`, `${timer} out[0] = segments(x, 0, 10, 1, 90, curve(0, 5));`)
    expect(compute('fn at(shape, t) { return shape(t, 0, 10, 1) + shape(t, 0, 10, 1, 10, 3); } out[0] = at(segments, 15);')).toEqual([3])
  })

  test('gives constant and fixed values', () => {
    expect(
      compute(`fn apply(f, x) { return f(x); } const z = createZbuf(apply(abs, -3)); z.write(1); const d = createDelay(apply(msToSamples, 1)); d.write(1);
        out[apply(floor, 1.5)] = z.read(); out[0] = d.read(1);`),
    ).toEqual([0, 3])
  })

  test('can have the name of the argument that it is passed to', () => {
    expect(compute('fn f(x) { return x + 1; } fn g(f) { return f(1) * 10; } out[0] = g(f); fn h(h) { return h(-1); } out[1] = h(abs);')).toEqual([20, 1])
  })
})

const compileTimeHint = 'Which function is meant has to be known while compiling, but this condition is not. Choose between the results instead, as in'
const compareHint = `Functions cannot be compared. To tell them apart, pass a symbol along and compare that, as in "mode == 'soft'"`
const endless = (chain: string) => `This call would go on without end, because ${chain}. A function cannot call itself, not even through one that it is given`
const tooLarge = 'The patch gets too large with this call. Each call inserts the whole body of the function, and of all functions that it calls in turn'

describe('errors with a function as a value', () => {
  test.each([
    // Instead of a number.
    ['const f = tanh; out[0] = f;', ['error 1:26 [f] "f" is a function, so it has to be called, as in "f(in[0])"']],
    ['const o = { f: lerp }; out[0] = o.f * 2;', ['error 1:33 [o.f] "o.f" is a function, so it has to be called, as in "o.f(in[0], in[1], 0.5)"']],
    ['fn pick() { return tanh; } out[0] = pick();', ['error 1:37 [pick()] "pick(...)" is a function, so it has to be called, as in "pick(...)(in[0])"']],
    ['const z = createZbuf(abs); z.write(sin); out[0] = z.read();', [
      'error 1:22 [abs] "abs" is a function, so it has to be called, as in "abs(in[0])"',
      'error 1:36 [sin] "sin" is a function, so it has to be called, as in "sin(in[0])"',
    ]],
    ['const o = { f: tanh, n: 1 }; out[0] = o;', ['error 1:39 [o] "o" is an object, not a number. Use one of its members, as in "o.n"']],
    ['let f = tanh; out[0] = f(1);', ['error 1:9 [tanh] "f" is declared with let, so it cannot be a function, which never changes. Use const instead']],
    ['let { f } = { f: tanh }; out[0] = f(1);', ['error 1:7 [f] "f" is declared with let, so it cannot be a function, which never changes. Use const instead']],
    ['const f = tanh; f = sin; out[0] = f(1);', ['error 1:17 [f] "f" is declared with const, so it cannot be assigned again']],
    // Not a function.
    ['const a = 1; out[0] = a(in[0] + 1);', ['error 1:23 [a(in[0] + 1)] "a" is a number, so it cannot be called. To multiply, write "a * (...)"']],
    ['const a = 1; out[0] = a();', ['error 1:23 [a()] "a" is a number, so it cannot be called. Without the parentheses, "a" is its value']],
    ['const a = 1; out[0] = a(1, 2);', ['error 1:23 [a(1, 2)] "a" is a number, so it cannot be called']],
    [`const a = 'x'; out[0] = a(1);`, ['error 1:25 [a(1)] "a" is a symbol, so it cannot be called']],
    ['const o = { a: 1 }; out[0] = o(1);', ['error 1:30 [o(1)] "o" is an object, so it cannot be called']],
    ['out[0] = tanh(1)(2);', ['error 1:10 [tanh(1)(2)] "tanh(...)" is a number, so it cannot be called. To multiply, write "tanh(...) * (...)"']],
    ['const o = { a: 1 }; out[0] = o.f(1);', ['error 1:32 [f] "o" has no member "f". It has "a"']],
    ['const a = foo; out[0] = a(bar);', ['error 1:11 [foo] Unknown name "foo"', 'error 1:27 [bar] Unknown name "bar"']],
    ['out[0] = a(1); const a = tanh;', ['error 1:10 [a(1)] "a" is called before its declaration. Declare it further up']],
    ['out[0] = tanh.x;', ['error 1:15 [x] "tanh" is a function, so it has no member "x"']],
    // Wrong values.
    ['const f = lerp; out[0] = f(1);', ['error 1:26 [f(1)] "f" takes three values, as in "f(in[0], in[1], 0.5)"']],
    ['fn g(a, b) { return a * b; } const o = { g }; out[0] = o.g(1);', ['error 1:56 [o.g(1)] "o.g" takes two values, as in "o.g(a, b)"']],
    ['const f = segments; out[0] = f(1, 2);', ['error 1:30 [f(1, 2)] "f" takes a time, the first level, and a length and a level for each segment, as in "f(timer.read(), 0, 100, 1, 2000, 0)". Here, the first segment is missing']],
    ['fn g(x, { a }) { return x * a; } const f = g; out[0] = f(1, { b: 2 });', ['error 1:63 [b] "f" has no option "b". It has "a"']],
    ['const f = tanh; out[0] = f(1, curve(1, 2));', [
      'error 1:26 [f(1, curve(1, 2))] "f" takes one value, as in "f(in[0])"',
      'error 1:31 [curve(1, 2)] "curve" bends a segment, so it can only be a level of "segments", as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"',
    ]],
    // What creates something or belongs to something else is no value.
    ['const f = createZbuf;', ['error 1:11 [createZbuf] "createZbuf" has to be called, as in "const z = createZbuf();"']],
    ['const o = { curve };', ['error 1:13 [curve] "curve" has to be called, as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"']],
    [`const p = createParam({ choices: ['a', tanh] });`, ['error 1:40 [tanh] A choice has to be a symbol, which is a name in quotes, not a function']],
    // Choosing and comparing.
    ['const f = in[0] > 0 ? tanh : sin; out[0] = f(in[0]);', [`error 1:11 [in[0] > 0] ${compileTimeHint} "... ? tanh(x) : sin(x)"`]],
    ['const p = createParam(0, 1, 0); const o = { f: abs }; const f = p ? o.f : sin; out[0] = f(1);', [`error 1:65 [p] ${compileTimeHint} "... ? o.f(x) : sin(x)"`]],
    ['out[0] = in[0] > 0 ? tanh : 1;', ['error 1:22 [tanh] "tanh" is a function, so it has to be called, as in "tanh(in[0])"']],
    ['const f = tanh; out[0] = f == tanh;', [`error 1:26 [f == tanh] ${compareHint}`]],
    [`out[0] = tanh != 'a';`, [`error 1:10 [tanh != 'a'] ${compareHint}`]],
    // Without using the result.
    ['const f = tanh; f(1);', ['error 1:17 [f(1)] "f" has no effect as a statement, only as a value, as in "out[0] = f(in[0]);"']],
    ['const o = { f: tanh, a: 1 }; o.f(1); o.a(1);', [
      'error 1:30 [o.f(1)] "o.f" has no effect as a statement, only as a value, as in "out[0] = o.f(in[0]);"',
      'error 1:38 [o.a(1)] "o.a" is a number, so it cannot be called. To multiply, write "o.a * (...)"',
    ]],
    ['fn pick() { return abs; } pick()(1);', ['error 1:27 [pick()(1)] "pick(...)" has no effect as a statement, only as a value, as in "out[0] = pick(...)(in[0]);"']],
    // Within a function, where an argument can be anything.
    ['fn f(g) { return g(1) + g; } out[0] = f(abs);', ['error 1:25 [g] "g" is also used as a function, so it cannot be a number']],
    ['fn f(g) { return g * g(1); } out[0] = f(abs);', ['error 1:22 [g(1)] "g" is also used as a number, so it cannot be called. To multiply, write "g * (...)"']],
    ['fn f(g) { return g.a + g(1); } out[0] = f(abs);', ['error 1:24 [g(1)] "g" is also used as an object, so it cannot be called']],
    [`fn f(g) { return g(1) + (g == 'a'); } out[0] = f(abs);`, [`error 1:26 [g == 'a'] ${compareHint}`]],
    ['fn f({ g = abs }) { return g * 2; } out[0] = f();', ['error 1:28 [g] "g" is also used as a function, so it cannot be a number']],
    ['fn f({ g = 1 }) { return g(2); } out[0] = f();', ['error 1:26 [g(2)] "g" is also used as a number, so it cannot be called. To multiply, write "g * (...)"']],
    ['fn f(g) { g(1); return g(2); } out[0] = f(abs);', ['error 1:41 [f(abs)] This call does not fit "f". "g" has no effect as a statement, only as a value, as in "out[0] = g(in[0]);"']],
    ['fn f(g) { return g(foo); } out[0] = f(abs);', ['error 1:20 [foo] Unknown name "foo"']],
    ['fn f(g) { const z = createZbuf(); z.write(g(1)); const h = z.read() ? abs : g; return h(1); } out[0] = f(abs);', [`error 1:60 [z.read()] ${compileTimeHint} "... ? abs(x) : g(x)"`]],
    // Calling itself.
    ['fn run(f, x) { return f(x); } fn f(x) { return run(f, x); } out[0] = f(1);', ['error 1:52 [f] "f" cannot use itself']],
  ])('%j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })

  const run = 'fn run(x, f) {\n  return f(x);\n}\n'
  const fit = (call: string, message: string, name = 'run') => `error 4:10 [${call}] This call does not fit "${name}". ${message}`

  test.each([
    ['out[0] = run(1, 2);', [fit('run(1, 2)', '"f" is a number, so it cannot be called')]],
    ['out[0] = run(1, { g: abs });', [fit('run(1, { g: abs })', '"f" is an object, so it cannot be called')]],
    ['out[0] = run(1, lerp);', [fit('run(1, lerp)', '"f" is called with one value, but "lerp" takes three values, as in "lerp(in[0], in[1], 0.5)"')]],
    ['out[0] = run(1, segments);', [
      fit('run(1, segments)', '"f" is called with one value, but "segments" takes a time, the first level, and a length and a level for each segment, as in "segments(timer.read(), 0, 100, 1, 2000, 0)". Here, the first level is missing'),
    ]],
    ['out[0] = run({ a: 1 }, abs);', [fit('run({ a: 1 }, abs)', '"x" is an object, not a number. Use one of its members, as in "x.a"')]],
    ['out[0] = run(1, run);', [fit('run(1, run)', '"f" is called with one value, but "run" takes two values, as in "run(x, f)"')]],
    ['out[0] = run(2, 1) + run(abs, abs);', [
      fit('run(2, 1)', '"f" is a number, so it cannot be called'),
      'error 4:22 [run(abs, abs)] This call does not fit "run". "x" is a function, so it has to be called, as in "x(in[0])"',
    ]],
    // At the outermost call that could be the reason.
    ['fn all(f) { return run(1, f) + run(2, f); }\nout[0] = all(abs) + all(min);', [
      'error 5:21 [all(min)] This call does not fit "run". "f" is called with one value, but "min" takes two values, as in "min(in[0], 0.5)"',
    ]],
    ['fn all(x) { return run(x, 5); }\nout[0] = all(1);', ['error 4:20 [run(x, 5)] This call does not fit "run". "f" is a number, so it cannot be called']],
    ['fn need(x, { a }) { return x * a; }\nout[0] = run(1, need);', [
      'error 5:10 [run(1, need)] This call does not fit "run". "f" is called with one value, but "need" takes two values, as in "need(x, { a })"',
    ]],
    ['fn member(o) { return o.f(1); }\nout[0] = member({ f: abs }) + member({ g: abs }) + member(3) + member({ f: 3 });', [
      'error 5:31 [member({ g: abs })] This call does not fit "member". "o" has no member "f". It has "g"',
      'error 5:52 [member(3)] This call does not fit "member". "o" is a number, so it has no member "f"',
      'error 5:64 [member({ f: 3 })] This call does not fit "member". "o.f" is a number, so it cannot be called',
    ]],
    ['fn pick(c) { const f = c ? abs : floor; return f(1); }\nout[0] = pick(1) + pick(in[0]);', [
      `error 5:20 [pick(in[0])] This call does not fit "pick". ${compileTimeHint} "... ? abs(x) : floor(x)"`,
    ]],
    ['fn late(x, f) { const d = createDelay(f(5)); d.write(x); return d.read(1); }\nout[0] = late(1, abs) + late(1, log) + late(1, floor);', []],
    ['fn late(x, f) { const d = createDelay(f(0)); d.write(x); return d.read(1); }\nout[0] = late(1, cos) + late(1, sin);', [
      'error 5:25 [late(1, sin)] This call cannot create "d" in "late". The maximum of a delay has to be from 1 to 10000000 samples, not 0',
    ]],
  ])('that depend on the call are reported there: %j', (source, errors) => {
    expect(check(run + source).filter((message) => message.startsWith('error'))).toEqual(errors)
  })

  test.each([
    ['fn a(f) { return f(f); } out[0] = a(a);', [`error 1:35 [a(a)] ${endless('"a" calls itself')}`]],
    ['fn a(f) { return f(f) + f(f) * 2; } out[0] = a(a) + a(a);', [`error 1:46 [a(a)] ${endless('"a" calls itself')}`]],
    ['fn a(f, g) { return g(g, f); } fn b(f, g) { return 1 + g(g, f); } out[0] = a(a, b);', [`error 1:76 [a(a, b)] ${endless('"b" calls "a", and "a" calls "b"')}`]],
    ['fn a(f) { return f(f); } fn b() { return a(a); } out[0] = b();', [`error 1:42 [a(a)] ${endless('"a" calls itself')}`]],
    ['fn a(o) { return o.f(o); } out[0] = a({ f: a });', [`error 1:37 [a({ f: a })] ${endless('"a" calls itself')}`]],
  ])('explain a recursion without end: %j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })

  test('limit how much is inserted, however it got there', () => {
    const levels = Array.from({ length: 30 }, (_, i) => `fn f${i + 1}(f, x) { return f${i}(f, x) + f${i}(f, x * 0.5); }`)
    const before = performance.now()
    const errors = check(`fn f0(f, x) { return f(x); } fn g(x) { const z = createZbuf(); z.write(x); return z.read(); } ${levels.join(' ')} out[0] = f30(g, in[0]);`)
    expect(performance.now() - before).toBeLessThan(2000)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toEndWith(`] ${tooLarge}`)
  })
})

describe('warnings about a function as a value', () => {
  test.each([
    [`${drive}${wetDry} out[0] = wetDry(1, drive, 1);`, []],
    ['fn f(x) { return x; } const o = { f }; out[0] = o.f(1);', []],
    // It has to take what it is called with, whether it needs it or not.
    ['fn mute(x, i) { const a = 1; return 0; } fn run(f) { return f(1, 2); } out[0] = run(mute);', ['warning 1:23 [a] "a" is never read']],
    ['const f = tanh; out[0] = 1;', ['warning 1:7 [f] "f" is never called']],
    ['fn f(g) { return 1; } out[0] = f(tanh);', ['warning 1:6 [g] "g" is never read']],
  ])('%j', (source, warnings) => {
    expect(check(source)).toEqual(warnings)
  })
})

describe('a function without a name', () => {
  test('can be passed, named, a member and an option, with the same bits as one with a name', () => {
    const square = 'fn square(x) { return x * abs(x); }'
    expectSame(`${wetDry} out[0] = wetDry(in[0], fn(x) { return x * abs(x); }, 0.5);`, `${square}${wetDry} out[0] = wetDry(in[0], square, 0.5);`)
    expectSame('const square = fn(x) { return x * abs(x); }; out[0] = square(in[0]);', `${square} out[0] = square(in[0]);`)
    expectSame('const o = { square: fn(x) { return x * abs(x); }, a: 1 }; out[0] = o.square(in[0]);', `${square} out[0] = square(in[0]);`)
    expectSame(
      `fn shaper(x, { gain, shape = fn(x) { return x * gain; } }) { return shape(x); }
        out[0] = shaper(in[0], { gain: 3 }); out[1] = shaper(in[1], { gain: 3, shape: fn(x) { return x * abs(x); } });`,
      `${square} out[0] = in[0] * 3; out[1] = square(in[1]);`,
    )
  })

  test('can have statements, options and memory of its own for each call', () => {
    const step = `const step = fn(x, { by = 1 }) {
        const z = createZbuf();
        const next = z.read() + by;
        z.write(next);
        return next * x;
      };`
    expect(play(`${step} out[0] = step(1) + step(1, { by: 10 }); out[1] = step(2);`).map((output) => output.slice(0, 3))).toEqual([
      [11, 22, 33],
      [2, 4, 6],
    ])
    expect(play(`fn both(f) { return f() + f() * 10; } out[0] = both(fn() { const z = createZbuf(); z.write(z.read() + 1); return z.read(); });`)[0]!.slice(0, 3)).toEqual([0, 11, 22])
  })

  test('can read the constants, params and arguments around it', () => {
    expectSame(
      `const gain = createParam(0, 4, 2); const HALF = 0.5; const side = in[1] * 3;
        fn run(f, x) { return f(x); }
        out[0] = run(fn(x) { return x * gain + HALF * side; }, in[0]);`,
      'const gain = createParam(0, 4, 2); const side = in[1] * 3; out[0] = in[0] * gain + 0.5 * side;',
    )
    // Also those of the functions around the one that it is in, and not those of where it is called.
    expect(
      compute(`const a = 1;
        fn run(f) { const a = 1000; const b = 2000; return f(a + b); }
        fn outer(b) {
          const c = 100 + 0 * b;
          return run(fn(x) { const d = b * 10; return run(fn(y) { return a + b + c + d + (x == y); }); });
        }
        out[0] = outer(2);`),
    ).toEqual([124])
  })

  test('can be returned, and then keeps what it reads', () => {
    expectSame('fn makeDrive(amount) { return fn(x) { return tanh(x * amount); }; } const soft = makeDrive(2); out[0] = soft(in[0]) + makeDrive(8)(in[1]);', 'out[0] = tanh(in[0] * 2) + tanh(in[1] * 8);')
    // The value of a variable at the time of the call that returned it.
    expect(
      compute(`fn hold(x, { y = 0 }) { return { get: fn() { return x * 10 + y; } }; }
        let a = 1; let b = 2;
        const held = hold(a, { y: b });
        const inner = hold(a + 1);
        fn outer(x) { let c = x; const h = hold(c); c = 9; return h.get() + c; }
        a = 5; b = 6;
        out[0] = held.get(); out[1] = inner.get(); out[2] = outer(a); out[3] = a;`),
    ).toEqual([12, 20, 59, 5])
  })

  test('can be put together from others', () => {
    expectSame(
      `fn compose(f, g) { return fn(x) { return f(g(x)); }; } out[0] = compose(compose(tanh, sin), fn(x) { return x * 3; })(in[0]);`,
      'out[0] = tanh(sin(in[0] * 3));',
    )
    // Reentrant, but not without end.
    expect(compute('fn twice(f, x) { return f(f(x)); } out[0] = twice(fn(x) { return twice(fn(y) { return y * 2; }, x) + 1; }, 1);')).toEqual([21])
  })

  test('can be chosen by a symbol, which leaves out the others', () => {
    const { patch } = compile(
      `fn filter(x, type) { const f = type == 'echo' ? fn(x) { const d = createDelay(99); d.write(x); return d.read(9); } : fn(x) { return x * 2; }; return f(x); }
        out[0] = filter(in[0], 'none');`,
    )
    expect(patch!.delayNames).toEqual([])
  })

  test('names itself by what holds it if a delay is too long', () => {
    const { patch } = compile(`const echo = fn(x) { const line = createDelay(samplerate); line.write(x); return line.read(1); };
      fn run(f) { return f(1); }
      out[0] = echo(1) + run(fn(x) { const late = createDelay(samplerate); late.write(x); return late.read(1); });`)
    expect(patch!.delayNames).toEqual(['line in echo', 'late in f'])
  })
})

describe('errors in a function without a name', () => {
  const run = 'fn run(f) { return f(1); }\n'

  test.each([
    // Once, at their place, whether it is called or not.
    ['out[0] = run(fn(x) { return foo; }) + run(fn(x) { return x; });', ['error 2:29 [foo] Unknown name "foo"']],
    ['const f = fn(x) { return foo; }; out[0] = f(1) + f(2) + run(f);', ['error 2:26 [foo] Unknown name "foo"']],
    ['const o = { f: fn(x) { return x * foo; } };', ['error 2:35 [foo] Unknown name "foo"']],
    ['fn a(x) { return run(fn(y) { return foo; }) * x; } out[0] = a(1) + a(2);', ['error 2:37 [foo] Unknown name "foo"']],
    // What it cannot use.
    ['let a = 1; out[0] = run(fn(x) { return x * a; });', ['error 2:44 [a] "a" is declared with let outside of the function, which cannot read it. Pass it in as an argument instead']],
    ['fn a(x) { let b = x; return run(fn(y) { b += y; return y; }) + b; } out[0] = a(1);', ['error 2:41 [b] "b" is declared with let outside of the function, which cannot change it. Return the new value instead']],
    ['fn a(x) { return run(fn(y) { x = y; return y; }); } out[0] = a(1);', ['error 2:30 [x] "x" is an argument, so it cannot be assigned. Declare a variable for the new value, as in "let next = x;"']],
    ['const z = createZbuf(); z.write(1); out[0] = run(fn(x) { return x * z.read(); });', ['error 2:69 [z] "z" is a zbuf outside of the function, which cannot use it. Pass it in as an argument instead']],
    ['fn a(x) { const d = createDelay(9); d.write(x); return run(fn(y) { return d.read(y); }); } out[0] = a(1);', ['error 2:75 [d] "d" is a delay outside of the function, which cannot use it. Pass it in as an argument instead']],
    ['out[0] = run(fn(x) { return x * in[0]; });', ['error 2:33 [in[0]] A function cannot use "in". Give it an argument for the input, and pass "in[0]" in where the function is called']],
    ['const f = fn(x) { return x * in[0]; }; out[0] = f(1);', ['error 2:30 [in[0]] A function cannot use "in". Give it an argument for the input, and pass "in[0]" in where "f" is called']],
    ['out[0] = run(fn(x) { out[1] = x; return x; });', ['error 2:22 [out[1]] A function cannot use "out". Return the value instead, and assign it where the function is called']],
    ['out[0] = run(fn(x) { const p = createParam(0, 1, 0); return p; });', ['error 2:32 [createParam(0, 1, 0)] A function cannot create a param. Create it above the function, which can then read it, or pass it in as an argument']],
    // Its own names.
    ['out[0] = run(fn(x) { const x = 1; return x; });', ['error 2:28 [x] "x" is already declared']],
    ['out[0] = run(fn(pi) { return 1; });', ['error 2:17 [pi] "pi" is part of the language, so it cannot be declared']],
    // Returning.
    ['out[0] = run(fn(x) { const y = x; });', ['error 2:10 [run(fn(x) { const y = x; })] This call does not fit "run". "f" gives no value. To give one, it has to end with "return", as in "return 1;". Otherwise, call it as a statement of its own, as in "f(x);"']],
    ['const o = { f: fn(x) {} }; out[0] = o.f(1);', ['error 2:37 [o.f(1)] "o.f" gives no value. To give one, it has to end with "return", as in "return 1;". Otherwise, call it as a statement of its own, as in "o.f(x);"']],
    // Instead of a number.
    ['out[0] = fn(x) { return x; };', ['error 2:10 [fn(x) { return x; }] This is a function, so it has to be called. Give it a name first, as in "const double = fn(x) { return x * 2; };"']],
    ['const f = in[0] ? fn(x) { return x; } : fn(x) { return 1; };', [`error 2:11 [in[0]] ${compileTimeHint} "... ? a(x) : b(x)"`]],
    ['let f = fn(x) { return x; };', ['error 2:9 [fn(x) { return x; }] "f" is declared with let, so it cannot be a function, which never changes. Use const instead']],
    // Calling itself.
    ['const f = fn(x) { return f(x); }; out[0] = f(1);', ['error 2:26 [f(x)] "f" cannot call itself']],
    ['const f = fn(x) { return run(f) * x; }; out[0] = f(1);', ['error 2:30 [f] "f" cannot use itself']],
    ['fn a(x) { return run(fn(y) { return a(y); }) * x; } out[0] = a(1);', ['error 2:37 [a(y)] "a" cannot call itself']],
    ['fn a(x) { return run(fn(y) { return b(y); }) * x; } fn b(x) { return a(x); } out[0] = a(1);', [
      'error 2:37 [b(y)] "a" cannot call "b", because "b" calls "a", and a function cannot call itself, not even through others',
    ]],
    ['out[0] = run(fn(x) { return run(fn(x) { return x; }, 1); });', ['error 2:29 [run(fn(x) { return x; }, 1)] "run" takes one value, as in "run(f)"']],
    ['const o = { f: fn(f) { return f(f); } }; out[0] = o.f(o.f);', [`error 2:51 [o.f(o.f)] ${endless('"f" calls itself')}`]],
    // In a call that does not fit, with the name of the argument.
    ['out[0] = run(fn() { return 1; });', ['error 2:10 [run(fn() { return 1; })] This call does not fit "run". "f" is called with one value, but the function takes no values, as in "f()"']],
    ['out[0] = run(fn(x) { return x.a; });', ['error 2:10 [run(fn(x) { return x.a; })] This call does not fit "f". "x" is a number, so it has no member "a"']],
    ['const g = fn(x) { return x.a; }; out[0] = run(g);', ['error 2:43 [run(g)] This call does not fit "g". "x" is a number, so it has no member "a"']],
  ])('%j', (source, errors) => {
    expect(check(run + source).filter((message) => message.startsWith('error'))).toEqual(errors)
  })

  test('never overflow the stack, however deeply the functions are nested', () => {
    const nested = (depth: number) => `const a = ${'fn() { const a = '.repeat(depth)}1${'; return a; }'.repeat(depth)}; const b = a();`
    expect(check(nested(100))).toEqual([expect.stringContaining('"b" is never called')])
    for (const depth of [500, 20000]) expect(check(nested(depth))[0]).toEndWith('Statement has more than 1000 operators, parentheses and brackets')
  })
})

describe('warnings in a function without a name', () => {
  test.each([
    ['fn run(f) { return f(1, 2); } out[0] = run(fn(x, y) { const a = 1; return x; });', ['warning 1:61 [a] "a" is never read']],
    ['const f = fn(x, y) { const g = fn() { return 1; }; return x; }; out[0] = f(1, 2) + f(3, 4);', [
      'warning 1:17 [y] "y" is never read',
      'warning 1:28 [g] "g" is never called',
    ]],
    ['const o = { f: fn(x) { const z = createZbuf(); return z.read(); } }; out[0] = o.f(1);', ['warning 1:30 [z] "z" is never written, so reading it always gives 0']],
    ['const a = 1; fn run(f) { return f(1); } out[0] = run(fn(x) { return a; });', []],
    ['fn make(a) { return fn(x) { return x * a; }; } out[0] = make(1)(2);', []],
  ])('%j', (source, warnings) => {
    expect(check(source)).toEqual(warnings)
  })
})

describe('the short form', () => {
  test('gives the same as a body that only returns the value', () => {
    expectSame('const f = fn(x) => x * 2 + 1; out[0] = f(in[0]);', 'const f = fn(x) { return x * 2 + 1; }; out[0] = f(in[0]);')
    expectSame('fn drive(x) => tanh(x * 4);\nout[0] = drive(in[0]);', `${drive} out[0] = drive(in[0]);`)
    expectSame('const mul = fn(a) => fn(b) => a * b; out[0] = mul(2)(in[0]);', 'out[0] = 2 * in[0];')
    expect(compute('fn split(x) => { low: x, high: x * 2 }; const s = split(3); out[0] = s.low + s.high; const pick = fn(x) => x > 0 ? 1 : 2; out[1] = pick(0);')).toEqual([9, 2])
  })

  test('works for everything together', () => {
    const outputs = play(`fn drive(x) {
        return tanh(x * 4);
      }

      fn wetDry(x, effect, mix) {
        return lerp(x, effect(x), mix);
      }

      const shape = drive;
      const effects = { soft: tanh, hard: fn(x) => clamp(x * 4, -1, 1) };

      out[0] = wetDry(in[0], shape, 0.5);
      out[1] = wetDry(in[1], effects.hard, 0.5) + wetDry(in[1], fn(x) { return x * abs(x); }, 0.5) + effects.soft(in[0]);`)
    expect(outputs).toEqual(
      play(`out[0] = lerp(in[0], tanh(in[0] * 4), 0.5);
        out[1] = lerp(in[1], clamp(in[1] * 4, -1, 1), 0.5) + lerp(in[1], in[1] * abs(in[1]), 0.5) + tanh(in[0]);`),
    )
  })

  test('reports errors and warnings like the long one', () => {
    expect(check('const f = fn(x) => foo; out[0] = f(1);')).toEqual(['error 1:20 [foo] Unknown name "foo"'])
    expect(check('fn f(x) => f(x);')).toEqual(['error 1:12 [f(x)] "f" cannot call itself'])
    expect(check('fn f(x) => 1; out[0] = f(1);')).toEqual(['warning 1:6 [x] "x" is never read'])
  })
})
