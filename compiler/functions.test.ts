import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { compile } from './compile'
import { describeDiagnostics } from './test-utils'

const blockSize = 128

/** Samples that are different on every input, so that a mix-up shows. */
const signal = (seed: number) => Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i * i * 0.01 + seed) * 0.7)

/** Starts a patch that compiles without any warning. */
function start(source: string) {
  const { patch, diagnostics } = compile(source)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { bytes, channels, delayNames } = patch!
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, delayNames }, 48000, blockSize)
  /** The outputs of several blocks, one array per channel. */
  const play = (blocks = 4) => {
    const outputs = Array.from({ length: channels.outputs }, () => [] as number[])
    for (let i = 0; i < blocks; i++) {
      const block = instance.process(Array.from({ length: channels.inputs }, (_, channel) => signal(channel + i * 10)))
      outputs.forEach((output, channel) => output.push(...block[channel]!))
    }
    return outputs
  }
  return { instance, play, channels }
}

const play = (source: string) => start(source).play()

const check = (source: string) => describeDiagnostics(source, compile(source).diagnostics)

const lowpass = `fn lowpass(x, cutoff) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(y);
  return y;
}
`

describe('a function', () => {
  test('has memory of its own in each call, and gives the same bits as the code written out', () => {
    const outputs = play(`const cutoff = createParam(50, 5000, 800);
      ${lowpass}
      out[0] = lowpass(in[0], cutoff);
      out[1] = lowpass(in[1], cutoff * 2);`)
    expect(outputs).toEqual(play(`const cutoff = createParam(50, 5000, 800);
      const a = createZbuf();
      const b = createZbuf();
      const left = lerp(a.read(), in[0], 1 - exp(-hzToRadians(cutoff)));
      a.write(left);
      const right = lerp(b.read(), in[1], 1 - exp(-hzToRadians(cutoff * 2)));
      b.write(right);
      out[0] = left;
      out[1] = right;`))
    expect(outputs[0]!.some((value) => value !== 0)).toBe(true)
  })

  test('has memory of its own in each call within another function too', () => {
    expect(
      play(`${lowpass}
        fn steep(x, cutoff) { return lowpass(lowpass(x, cutoff), cutoff); }
        out[0] = steep(in[0], 300);
        out[1] = steep(in[1], 900) + steep(in[0], 50);`),
    ).toEqual(
      play(`${lowpass}
        const a = lowpass(in[0], 300);
        out[0] = lowpass(a, 300);
        const b = lowpass(in[1], 900);
        const c = lowpass(in[0], 50);
        out[1] = lowpass(b, 900) + lowpass(c, 50);`),
    )
  })

  test('can be called within its own arguments', () => {
    expect(play('fn count(x) { const z = createZbuf(); z.write(z.read() + x); return z.read(); } out[0] = count(count(1));')[0]!.slice(0, 6)).toEqual([
      0, 0, 1, 3, 6, 10,
    ])
  })

  test('can have delays, timers and segments', () => {
    expect(
      play(`fn pluck(x, rate, maxMs) {
          const clock = createZbuf();
          clock.write(fract(clock.read() + hzToPhase(rate)));
          const timer = createTimer();
          timer.restart(clock.read() < 0.5);
          const late = createDelay(msToSamples(maxMs));
          late.write(x * segments(timer.read(), 0, 10, 1, 50, curve(0, 5)));
          return late.read(msToSamples(maxMs) / 2);
        }
        out[0] = pluck(in[0], 500, 1);
        out[1] = pluck(in[0], 700, 2);`),
    ).toEqual(
      play(
        [[500, 1], [700, 2]]
          .map(
            ([rate, ms], i) => `
              const clock${i} = createZbuf();
              clock${i}.write(fract(clock${i}.read() + hzToPhase(${rate})));
              const timer${i} = createTimer();
              timer${i}.restart(clock${i}.read() < 0.5);
              const late${i} = createDelay(msToSamples(${ms}));
              late${i}.write(in[0] * segments(timer${i}.read(), 0, 10, 1, 50, curve(0, 5)));
              out[${i}] = late${i}.read(msToSamples(${ms}) / 2);`,
          )
          .join('\n'),
      ),
    )
  })

  test('starts over with a reset', () => {
    const { instance, play } = start(`${lowpass}
      fn late(x) { const d = createDelay(50); d.write(x); return d.read(50); }
      fn since(x) { const t = createTimer(); t.restart(x); return min(t.read(), 1000); }
      out[0] = lowpass(in[0], 100) + late(in[1]) + since(in[0] > 0);`)
    const first = play()
    expect(play()).not.toEqual(first)
    instance.reset()
    expect(play()).toEqual(first)
  })

  test('runs on both sides of a conditional on every sample', () => {
    const count = 'fn count() { const z = createZbuf(); z.write(z.read() + 1); return z.read(); }'
    const [output] = play(`${count} const i = count(); out[0] = i < 5 || i > 8 ? count() : -count();`)
    expect(output!.slice(0, 11)).toEqual([0, 1, 2, 3, 4, -5, -6, -7, -8, 9, 10])
    const [both] = play(`${count} const i = count(); out[0] = i == 3 && count() == 3;`)
    expect(both!.slice(0, 6)).toEqual([0, 0, 0, 1, 0, 0])
  })

  test('computes an argument once, before the body', () => {
    // Each call of `next` has a zbuf, so a second computation of the argument would add one.
    const source = 'fn next(x) { const z = createZbuf(); z.write(z.read() + x); return z.read(); } fn cube(x) { return x * x * x; } out[0] = cube(next(1));'
    const [output] = play(source)
    expect(output!.slice(0, 4)).toEqual([0, 1, 8, 27])
    const plain = 'fn next(x) { const z = createZbuf(); z.write(z.read() + x); return z.read(); } out[0] = next(1);'
    // Only the two multiplications come on top, and the locals for the argument and the result.
    expect(compile(source).patch!.bytes.length - compile(plain).patch!.bytes.length).toBeLessThan(20)
  })

  test('sees a let variable as it is at the call', () => {
    expect(play('fn twice(x) { return x * 2; } let a = 1; out[0] = twice(a); a = 5; out[1] = twice(a); a = 7;').map(([value]) => value)).toEqual([2, 10])
  })

  test('can change its own variables in steps', () => {
    expect(play('fn f(x) { let y = x; y += 1; y *= y; y--; return y; } out[0] = f(2) + f(3);')[0]![0]).toBe(23)
  })

  test('has names of its own', () => {
    const outputs = play(`const a = 100;
      fn f(x) { const b = x * a; return b; }
      fn g(a, f) { const b = a - f; let x = b; x *= 2; return x; }
      const x = 3;
      const b = 4;
      out[0] = f(x);
      out[1] = g(b, a) + x;`)
    expect(outputs.map(([value]) => value)).toEqual([300, -189])
  })

  test('reads the constants and params above it, also those that are different for every sample', () => {
    expect(play('const gain = createParam(0, 4, 2); const half = in[1] * 0.5; fn f(x) { return x * gain + half; } out[0] = f(in[0]);')).toEqual(
      play('const gain = createParam(0, 4, 2); const half = in[1] * 0.5; out[0] = in[0] * gain + half;'),
    )
  })

  test('can have no arguments, and a param declared with let', () => {
    expect(play('let gain = createParam(0, 1, 0.5); fn level() { return gain / 2; } out[0] = level();')[0]![0]).toBe(0.25)
  })

  test('gives a constant expression for constant arguments if it has no memory', () => {
    const { channels } = start(`fn half(x) { const factor = 0.5; return x * factor; }
      fn quarter(x) { return half(half(x)); }
      const z = createZbuf(quarter(2));
      z.write(half(1));
      const p = createParam(half(-2), quarter(8), sin(half(0)));
      out[quarter(4)] = in[half(4)] + p + z.read();`)
    expect(channels).toEqual({ inputs: 3, outputs: 2 })
  })

  test('gives a fixed value for fixed arguments', () => {
    expect(play('fn twice(x) { return x * 2; } const d = createDelay(twice(msToSamples(1))); d.write(in[0]); out[0] = d.read(96);')).toEqual(
      play('const d = createDelay(96); d.write(in[0]); out[0] = d.read(96);'),
    )
  })

  test('names itself if a delay turns out too long at the start', () => {
    const { patch } = compile('fn echo(x, ms) { const line = createDelay(msToSamples(ms)); line.write(x); return line.read(1); } out[0] = echo(in[0], 1e9);')
    const { bytes, channels, delayNames } = patch!
    expect(() => new WasmPatch({ module: new WebAssembly.Module(bytes), channels, delayNames }, 48000, blockSize)).toThrow(
      'the maximum of the delay "line in echo" is not from 1 to',
    )
  })
})

const fixedHint = 'has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers or "let" variables'
const constantHint = 'has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, the sample rate or "let" variables'
const tooLarge = 'The patch gets too large with this call. Each call inserts the whole body of the function, and of all functions that it calls in turn'

describe('errors', () => {
  test.each([
    // What a function cannot use.
    ['fn f(x) { return x * in[0]; } out[0] = f(1);', ['error 1:22 [in[0]] A function cannot use "in". Give it an argument for the input, and pass "in[0]" in where "f" is called']],
    ['fn f(x) { out[0] = x; return x; } out[0] = f(1);', ['error 1:11 [out[0]] A function cannot use "out". Return the value instead, and assign it where "f" is called, as in "out[0] = f(...);"']],
    ['let a = 1; fn f(x) { return x * a; } out[0] = f(a);', ['error 1:33 [a] "a" is declared with let outside of the function, which cannot read it. Pass it in as an argument instead']],
    ['let a = 1; fn f(x) { a += x; return x; } out[0] = f(a);', ['error 1:22 [a] "a" is declared with let outside of the function, which cannot change it. Return the new value instead']],
    ['const a = 1; fn f(x) { a = x; return x; } out[0] = f(a);', ['error 1:24 [a] "a" is declared with const, so it cannot be assigned again']],
    ['const p = createParam(0, 1, 0); fn f(x) { p = x; return x; } out[0] = f(p);', ['error 1:43 [p] "p" is a param, so it cannot be assigned']],
    ['const z = createZbuf(); fn f(x) { return x + z.read(); } out[0] = f(1);', ['error 1:46 [z] "z" is a zbuf outside of the function, which cannot use it. Create a zbuf inside, or pass in a value that "z" reads']],
    ['const d = createDelay(9); fn f(x) { d.write(x); return x; } out[0] = f(1);', ['error 1:37 [d] "d" is a delay outside of the function, which cannot use it. Create a delay inside, or pass in a value that "d" reads']],
    ['fn f(x) { const p = createParam(0, 1, 0); return x * p; } out[0] = f(1);', ['error 1:21 [createParam(0, 1, 0)] A function cannot create a param. Create it above "f", which can then read it, or pass it in as an argument']],
    ['fn f(x) { return a; } const a = 1; out[0] = f(a);', ['error 1:18 [a] "a" is used before its declaration']],
    ['fn f(x) { return a; } out[0] = f(1);', ['error 1:18 [a] Unknown name "a"']],
    // Its own names.
    ['fn f(x) { x = 2; return x; } out[0] = f(1);', ['error 1:11 [x] "x" is an argument, so it cannot be assigned. Declare a variable for the new value, as in "let next = x;"']],
    ['fn f(x) { const x = 2; return x; } out[0] = f(1);', ['error 1:17 [x] "x" is already declared']],
    ['fn f(x, x) { return x; } out[0] = f(1, 2);', ['error 1:9 [x] "x" is already declared']],
    ['fn f(pi) { return 1; } out[0] = f(1);', ['error 1:6 [pi] "pi" is part of the language, so it cannot be declared']],
    ['fn sin(x) { return x; }', ['error 1:4 [sin] "sin" is part of the language, so it cannot be declared']],
    ['fn f(x) { return x; } const f = 1; out[0] = f;', ['error 1:29 [f] "f" is already declared']],
    ['const f = 1; fn f(x) { return x; } out[0] = f(1);', ['error 1:17 [f] "f" is already declared']],
    // A name does not change its meaning within a function.
    ['const a = 1; fn f(x) { const b = a; const a = x; return a * b; } out[0] = f(1);', ['error 1:34 [a] "a" is used before its declaration']],
    ['fn f(x) { const y = x; return y; } out[0] = f(1) + y + x;', ['error 1:52 [y] Unknown name "y"', 'error 1:56 [x] Unknown name "x"']],
    // Returning.
    ['fn f(x) { const y = x; } out[0] = f(1);', ['error 1:24 [}] "f" has to end with the value that it returns, as in "return 1;"']],
    ['fn f() {} out[0] = f();', ['error 1:9 [}] "f" has to end with the value that it returns, as in "return 1;"']],
    ['fn f(x) { return x; let y = 1; return y; } out[0] = f(1);', ['error 1:11 [return x;] "return" can only be the last statement of a function, so nothing can follow it']],
    ['return 1;', ['error 1:1 [return 1;] "return" can only be the last statement of a function']],
    ['fn f(x) { const z = createZbuf(); z.write(x); return z; } out[0] = f(1);', ['error 1:54 [z] "z" is a zbuf, not a number. Its value is "z.read()"']],
    ['fn f(x) { return createZbuf(); } out[0] = f(1);', ['error 1:18 [createZbuf()] "createZbuf" has to be the whole value of a declaration, as in "const z = createZbuf();"']],
    // Calling.
    ['fn f(x) { return x; } out[0] = f();', ['error 1:32 [f()] "f" takes one value, as in "f(x)"']],
    ['fn f(x, y) { return x * y; } out[0] = f(1);', ['error 1:39 [f(1)] "f" takes two values, as in "f(x, y)"']],
    ['fn f() { return 1; } out[0] = f(2);', ['error 1:31 [f(2)] "f" takes no values, as in "f()"']],
    ['fn f(a, b, c, d) { return a * b * c * d; } out[0] = f(1, 2, 3, 4, 5);', ['error 1:53 [f(1, 2, 3, 4, 5)] "f" takes 4 values, as in "f(a, b, c, d)"']],
    ['fn f(x) { return x; } const z = createZbuf(); z.write(1); out[0] = f(z);', ['error 1:70 [z] "z" is a zbuf, not a number. Its value is "z.read()"']],
    ['fn f(x) { return x; } f(1);', ['error 1:23 [f(1)] "f" has no effect as a statement, only as a value, as in "out[0] = f(x);"']],
    ['fn f(x) { return x; } out[0] = f;', ['error 1:32 [f] "f" is a function, so it has to be called, as in "f(x)"']],
    ['fn f(x) { return x; } out[0] = f[0];', ['error 1:32 [f[0]] "f" is a function, so it has no channels']],
    ['fn f(x) { return x; } f = 1;', ['error 1:23 [f] "f" is a function, so it cannot be assigned']],
    ['out[0] = f(1); fn f(x) { return x; }', ['error 1:10 [f(1)] "f" is called before its declaration. Declare it further up']],
    ['fn f(x) { return g(x); } fn g(x) { return x; } out[0] = f(1);', ['error 1:18 [g(x)] "g" is called before its declaration. Declare it further up']],
    ['fn f(x) { return f(x - 1); } out[0] = f(1);', ['error 1:18 [f(x - 1)] "f" cannot call itself']],
    ['fn f(x) { return g(x); } fn g(x) { return 1 + f(x); } out[0] = f(1);', ['error 1:18 [g(x)] "f" cannot call "g", because "g" calls "f", and a function cannot call itself, not even through others']],
    ['fn f(x) { return g(x); } fn h(x) { return f(x); } fn g(x) { return h(x); }', ['error 1:18 [g(x)] "f" cannot call "g", because "g" calls "f", and a function cannot call itself, not even through others']],
    ['fn f(f) { return f(1); } out[0] = f(1);', ['error 1:18 [f(1)] "f" is not a function']],
    // Once, however often the function is called, and also if it is not.
    ['fn f(x) { return a; } out[0] = f(1) + f(2); out[1] = f(b);', ['error 1:18 [a] Unknown name "a"', 'error 1:56 [b] Unknown name "b"']],
    ['fn f(x) { return a; }', ['error 1:18 [a] Unknown name "a"']],
    ['fn f(x) { const d = createDelay(0); d.write(x); return d.read(1); }', ['error 1:33 [0] The maximum of a delay has to be from 1 to 10000000 samples, not 0']],
    ['fn f(x) { const z = createZbuf(); z.write(x); const d = createDelay(x + z.read()); return d.read(1); }', [`error 1:69 [x + z.read()] The maximum of a delay ${fixedHint}`]],
    ['fn f(x) { let n = x; const d = createDelay(n); return d.read(1); }', [`error 1:44 [n] The maximum of a delay ${fixedHint}`]],
    ['fn f(x) { const z = createZbuf(samplerate); return x * z.read(); }', [`error 1:32 [samplerate] A value for "createZbuf" ${constantHint}`]],
  ])('%j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })

  const echo = 'fn echo(x, n) {\n  const size = n * 2;\n  const line = createDelay(size);\n  line.write(x);\n  return line.read(n);\n}\n'

  test.each([
    ['const p = createParam(1, 9, 1);\nout[0] = echo(in[0], 3) + echo(in[0], p);', [`error 8:27 [echo(in[0], p)] This call cannot create "line" in "echo". The maximum of a delay ${fixedHint}`]],
    ['out[0] = echo(in[0], 0);', ['error 7:10 [echo(in[0], 0)] This call cannot create "line" in "echo". The maximum of a delay has to be from 1 to 10000000 samples, not 0']],
    // At the call from the patch, and only once, although `echo` is called twice there.
    ['fn pair(x, n) { return echo(x, n) + echo(x, n); }\nout[0] = pair(1, 2) + pair(1, in[0]);', [`error 8:23 [pair(1, in[0])] This call cannot create "line" in "echo". The maximum of a delay ${fixedHint}`]],
    // Within a function if nothing that it is called with could change that.
    ['fn half(x) { return echo(x, 0); }\nout[0] = half(1);', ['error 7:21 [echo(x, 0)] This call cannot create "line" in "echo". The maximum of a delay has to be from 1 to 10000000 samples, not 0']],
    ['out[0] = echo(1, 2e6) + echo(2, 2e6) + echo(3, 2e6);', ['error 7:40 [echo(3, 2e6)] This call cannot create "line" in "echo". The delays of a patch can be up to 10000000 samples long together, and with this one they are longer']],
    ['fn hold(x, i) { const z = createZbuf(i); z.write(x); return z.read(); }\nout[0] = hold(1, samplerate) + hold(1, 1 / 0) + hold(1, 1) + echo(1, 2);', [
      `error 8:10 [hold(1, samplerate)] This call cannot create "z" in "hold". A value for "createZbuf" ${constantHint}`,
      'error 8:32 [hold(1, 1 / 0)] This call cannot create "z" in "hold". A value for "createZbuf" has to be finite, not Infinity',
    ]],
  ])('that depend on the call are reported there: %j', (source, errors) => {
    expect(check(echo + source)).toEqual(errors)
  })
})

describe('warnings', () => {
  test.each([
    ['fn f(x) { return x; }', ['warning 1:4 [f] "f" is never called']],
    ['fn f(x) { return x; } fn g(x) { return f(x); }', ['warning 1:26 [g] "g" is never called']],
    ['fn f(x, y) { const a = 1; let b = x; return x; } out[0] = f(1, 2) + f(3, 4);', [
      'warning 1:9 [y] "y" is never read',
      'warning 1:20 [a] "a" is never read',
      'warning 1:31 [b] "b" is never read',
    ]],
    ['const a = 1; fn f(a) { return a; } out[0] = f(1);', ['warning 1:7 [a] "a" is never read']],
    ['const a = 1; fn f(x) { return x * a; } out[0] = f(1);', []],
    ['fn f(x) { const z = createZbuf(); const t = createTimer(); t.restart(x); return z.read(); } out[0] = f(1) + f(2);', [
      'warning 1:17 [z] "z" is never written, so reading it always gives 0',
      'warning 1:41 [t] "t" is never read',
    ]],
    ['fn f(x) { const z = createZbuf(x); return z.read(); } out[0] = f(1);', ['warning 1:17 [z] "z" is never written, so reading it always gives its initial value']],
  ])('%j', (source, warnings) => {
    expect(check(source)).toEqual(warnings)
  })
})

describe('the growth of calls', () => {
  /** Functions that each call the one before twice, so that the last one contains the first 2^count times. */
  const double = (count: number, body: string) =>
    [`fn f0(x) { ${body} }`, ...Array.from({ length: count }, (_, i) => `fn f${i + 1}(x) { return f${i}(x) + f${i}(x * 0.5); }`), `out[0] = f${count}(in[0]);`].join('\n')

  test('leaves room for more than a processor can play', () => {
    expect(check(double(10, 'const z = createZbuf(); z.write(x); return z.read();'))).toEqual([])
  })

  test.each([
    ['a filter', 'const z = createZbuf(); const y = z.read() + 0.1 * (x - z.read()); z.write(y); return y;'],
    ['a heavy function', 'return segments(pow(abs(x), 1.5), 0, x, curve(1, x), x, curve(0, x));'],
    ['almost nothing', 'return x;'],
  ])('is limited for %s, with a single error', (_, body) => {
    for (const count of [20, 1000]) {
      const before = performance.now()
      const errors = check(double(count, body))
      // It takes a tenth of that, but the computer can be busy.
      expect(performance.now() - before).toBeLessThan(2000)
      expect(errors).toHaveLength(1)
      expect(errors[0]).toEndWith(`] ${tooLarge}`)
    }
  })

  test('is limited in depth too, so that the stack cannot overflow', () => {
    const chain = (count: number, prefix: string) =>
      ['fn f0(x) { return x; }', ...Array.from({ length: count }, (_, i) => `fn f${i + 1}(x) { return ${prefix}f${i}(x); }`), `out[0] = f${count}(in[0]);`].join('\n')
    expect(check(chain(100, '1 + '))).toEqual([])
    for (const source of [chain(3, '- '.repeat(400)), chain(10000, '')]) expect(check(source)[0]).toEndWith(`] ${tooLarge}`)
  })
})
