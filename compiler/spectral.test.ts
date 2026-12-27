import { describe, expect, test } from 'bun:test'
import { standardLibs } from '../libs'
import { compile, type CompileOptions } from './compile'
import { blockSize, check, describeDiagnostics, startPatch } from './test-utils'

const sizes = [256, 512, 1024, 2048, 4096]

type Signal = (i: number) => number

/** Plays a patch that compiles without any warning, and gives its first output for the next samples of the inputs. */
function startSource(source: string, libs?: Map<string, string>, options?: CompileOptions) {
  const { patch, diagnostics } = compile(source, libs, options)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { instance } = startPatch(patch!)
  let position = 0
  const run = (length: number, ...inputs: Signal[]) => {
    const output: number[] = []
    while (output.length < length) {
      output.push(...instance.process(inputs.map((input) => Float32Array.from({ length: blockSize }, (_, i) => input(position + i))))[0]!)
      position += blockSize
    }
    return output
  }
  return { instance, run }
}

const run = (source: string, length: number, ...inputs: Signal[]) => startSource(source).run(length, ...inputs)

/** Inputs are f32, so what is expected has to be as well. */
const mixture: Signal = (i) => (i < 0 ? 0 : Math.fround(Math.sin(i * i * 0.01) * 0.5 + Math.sin(i * 0.05) * 0.3))

/** A sine that lies on a bin, whose periods repeat with every frame. */
const sineAt = (bin: number, size: number, gain = 1): Signal => (i) => Math.sin((2 * Math.PI * ((bin * i) % size)) / size) * gain

function getLargestDifference(output: readonly number[], expected: Signal, from = 0): number {
  return Math.max(...output.slice(from).map((value, i) => Math.abs(value - expected(from + i))))
}

const spectral = (change: string, size = 1024) => `out[0] = spectral(in[0], ${change}, { size: ${size} });`

describe('without a change', () => {
  for (const size of sizes) {
    test(`gives back the signal after ${size} samples`, () => {
      for (const change of ['fn(bin) => 1', 'fn(bin) => ({ re: bin.re, im: bin.im })']) {
        expect(getLargestDifference(run(spectral(change, size), size * 4, mixture), (i) => mixture(i - size))).toBeLessThan(1e-14)
      }
    })
  }

  test('has a size of 1024 without the option', () => {
    expect(run('out[0] = spectral(in[0], fn(bin) => 1);', 4096, mixture)).toEqual(run(spectral('fn(bin) => 1'), 4096, mixture))
  })

  test('lines up with a delay of the same length', () => {
    const source = 'const dry = createDelay(1024); dry.write(in[0]); out[0] = spectral(in[0], fn(bin) => 1) - dry.read(1024);'
    expect(getLargestDifference(run(source, 4096, mixture), () => 0)).toBeLessThan(1e-14)
  })
})

describe('the function', () => {
  test('gives a gain for each bin', () => {
    const size = 1024
    const both: Signal = (i) => sineAt(20, size, 0.4)(i) + sineAt(200, size, 0.4)(i)
    const output = run(spectral('fn(bin) => bin.index < 100 ? 0.5 : 0', size), size * 4, both)
    expect(getLargestDifference(output, sineAt(20, size, 0.2), size * 2)).toBeLessThan(1e-6)
  })

  test('gets the frequency in the middle of the bin', () => {
    // 3000 Hz is the bin 64 of 1024 at 48 kHz.
    const output = run(spectral('fn(bin) => bin.frequency == 3000 && bin.index == 64 ? 1 : 0'), 4096, sineAt(64, 1024, 0.5))
    // The window spreads a sine over three bins. The middle one alone gives two thirds of its level.
    expect(getLargestDifference(output, sineAt(64, 1024, 1 / 3), 2048)).toBeLessThan(1e-6)
  })

  for (const size of sizes) {
    test(`gets a level of 1 for a sine at full scale, with a size of ${size}`, () => {
      const isClose = 'fn(bin) => bin.index == 32 ? abs(bin.level - 1) < 0.00001 : bin.index == 31 || bin.index == 33 ? abs(bin.level - 0.5) < 0.00001 : bin.level < 0.00001'
      const output = run(spectral(isClose, size), size * 4, sineAt(32, size))
      expect(getLargestDifference(output, sineAt(32, size), size * 2)).toBeLessThan(1e-4)
    })
  }

  test('can turn the phase', () => {
    // Multiplying by -i turns a sine into a negative cosine.
    const output = run(spectral('fn(bin) => ({ re: bin.im, im: -bin.re })'), 4096, sineAt(32, 1024, 0.5))
    expect(getLargestDifference(output, (i) => -Math.cos((2 * Math.PI * 32 * i) / 1024) * 0.5, 2048)).toBeLessThan(1e-6)
  })

  test('cannot give the first and the last bin an imaginary part', () => {
    const source = (im: string) => spectral(`fn(bin) => ({ re: bin.re, im: ${im} })`)
    expect(run(source('bin.index == 0 || bin.index == 512 ? 5 : bin.im'), 4096, mixture)).toEqual(run(source('bin.im'), 4096, mixture))
  })

  test('reads params, variables and arguments from around it', () => {
    const plain = run(spectral('fn(bin) => bin.index < 40 ? 0.25 : 0'), 4096, mixture)
    expect(run('const top = createParam(0, 100, 40); const gain = 0.25; out[0] = spectral(in[0], fn(bin) => bin.index < top ? gain : 0);', 4096, mixture)).toEqual(plain)
    expect(run('fn cut(x, top, change) => spectral(x, fn(bin) => bin.index < top ? change(bin) : 0); out[0] = cut(in[0], 40, fn(bin) => 0.25);', 4096, mixture)).toEqual(plain)
  })

  test('can have branches, loops and constant tables', () => {
    const plain = run(spectral('fn(bin) => bin.index < 40 ? 0.75 : 0'), 4096, mixture)
    const change = `fn(bin) {
      const gains = createTable([0.5, 0.25]);
      if (bin.index >= 40) return 0;
      let sum = 0;
      for (let i = 0; i < 2; i++) sum += gains.read(i);
      return sum;
    }`
    expect(run(spectral(change), 4096, mixture)).toEqual(plain)
  })

  test('counts frames as samples', () => {
    // 48000 Hz in steps of 256 samples.
    expect(run(spectral('fn(bin) => samplerate == 187.5 && msToSamples(1000) == 187.5'), 4096, mixture)).toEqual(run(spectral('fn(bin) => 1'), 4096, mixture))
  })
})

test('starts from silence after a reset, and forgets NaN', () => {
  const source = spectral('fn(bin) => 1')
  const { instance, run: go } = startSource(source)
  const first = go(4096, (i) => mixture(i % 4096))
  instance.reset()
  expect(go(4096, (i) => mixture(i % 4096))).toEqual(first)
  go(128, () => NaN)
  go(4096, () => 0)
  expect(go(1024, () => 0).every((value) => value === 0)).toBe(true)
})

test('stands still while a branch does not run', () => {
  const source = 'let y = 0; if (in[1] > 0) y = spectral(in[0], fn(bin) => 1, { size: 256 }); out[0] = y;'
  // Every second sample, so that the signal is spread over twice the time.
  const output = run(source, 4096, (i) => mixture(i / 2), (i) => Number(i % 2 === 0))
  const played = output.filter((_, i) => i % 2 === 0)
  expect(getLargestDifference(played, (i) => mixture(i - 256))).toBeLessThan(1e-14)
})

test('runs in the steps of an "oversample"', () => {
  const source = 'let y = 0; oversample (2) y = spectral(in[0], fn(bin) => bin.frequency <= 48000 ? 1 : 0, { size: 256 }); out[0] = y;'
  const plain = 'const d = createDelay(128); d.write(in[0]); const x = d.read(128); let y = 0; oversample (2) y = x; out[0] = y;'
  const [output, expected] = [source, plain].map((source) => run(source, 4096, mixture))
  expect(getLargestDifference(output!, (i) => expected![i]!)).toBeLessThan(1e-12)
})

test('gives each call and each pass its own frames', () => {
  const source = 'let sum = 0; for (let i = 0; i < 2; i++) sum += spectral(in[i], fn(bin) => i + 1, { size: 256 }); out[0] = sum;'
  const output = run(source, 2048, mixture, (i) => mixture(i + 50))
  expect(getLargestDifference(output, (i) => (i < 256 ? 0 : mixture(i - 256) + 2 * mixture(i - 206)))).toBeLessThan(1e-14)
})

test('does not repeat the tables of the same size', () => {
  const count = (source: string) => compile(source).patch!.bytes.length
  const [one, two] = [count(spectral('fn(bin) => 1')), count(`${spectral('fn(bin) => 1')} out[1] = spectral(in[1], fn(bin) => 1);`)]
  expect(two - one).toBeLessThan(one / 4)
})

describe('memory in the function', () => {
  const size = 1024
  const hop = size / 4
  /** Starts at a sample, and lies on a bin. */
  const lateSine = (bin: number, from: number): Signal => (i) => (i < from ? 0 : sineAt(bin, size, 0.4)(i))
  const getPeak = (output: readonly number[], from: number, to: number) => Math.max(...output.slice(from, to).map(Math.abs))

  // The spectrum of the frame before is that of the signal one hop earlier, but only if each bin gets back its own.
  test('keeps a zbuf for each bin from one frame to the next', () => {
    const change = 'fn(bin) { const re = createZbuf(); const im = createZbuf(); re.write(bin.re); im.write(bin.im); return { re: re.read(), im: im.read() }; }'
    expect(getLargestDifference(run(spectral(change), 6144, mixture), (i) => mixture(i - size - hop))).toBeLessThan(1e-14)
  })

  test('works with lists of zbufs, and in functions that are called more than once', () => {
    const list = `fn(bin) {
      const re = createZbufs(3);
      const im = createZbufs(3);
      re[0].write(bin.re);
      im[0].write(bin.im);
      for (let i = 1; i < 3; i++) { re[i].write(re[i - 1].read()); im[i].write(im[i - 1].read()); }
      return { re: re[2].read(), im: im[2].read() };
    }`
    const calls = 'fn last(x) { const z = createZbuf(); z.write(x); return z.read(); } fn third(x) => last(last(last(x)));'
    const expected: Signal = (i) => mixture(i - size - 3 * hop)
    expect(getLargestDifference(run(spectral(list), 6144, mixture), expected)).toBeLessThan(1e-14)
    expect(getLargestDifference(run(`${calls} ${spectral('fn(bin) => ({ re: third(bin.re), im: third(bin.im) })')}`, 6144, mixture), expected)).toBeLessThan(1e-14)
  })

  test('starts with the initial value, also after a reset', () => {
    // Only the first frame gets through, which has the samples from 0 to 255 at its end.
    const { instance, run: go } = startSource(spectral('fn(bin) { const isFirst = createZbuf(1); isFirst.write(0); return isFirst.read(); }'))
    const first = go(4096, (i) => mixture(i % 4096))
    expect(getPeak(first, size, size + hop)).toBeGreaterThan(0.01)
    // Nothing of any other frame, apart from rounding.
    expect(getPeak(first, size + hop, 4096)).toBeLessThan(1e-14)
    instance.reset()
    expect(go(4096, (i) => mixture(i % 4096))).toEqual(first)
  })

  test('leaves a zbuf of the bins as it is that a branch does not write', () => {
    const change = 'fn(bin) { const gain = createZbuf(1); if (bin.index > 100) gain.write(0); return gain.read(); }'
    const output = run(spectral(change), 8192, (i) => sineAt(20, size, 0.4)(i) + sineAt(200, size, 0.4)(i))
    expect(getLargestDifference(output, sineAt(20, size, 0.4), size * 2)).toBeLessThan(1e-6)
  })

  test('counts the frames of each bin with a timer', () => {
    const change = 'fn(bin) { const timer = createTimer(); timer.restart(bin.level > 0.1); return timer.read() < 12 ? 1 : 0; }'
    const output = run(spectral(change), 16384, (i) => lateSine(20, 0)(i) + lateSine(200, 8192)(i))
    // Each of the sines is cut 12 frames after it has started, whatever the other one does.
    expect(getPeak(output, 2048, 3072)).toBeGreaterThan(0.35)
    expect(getPeak(output, 6144, 8192)).toBeLessThan(0.001)
    expect(getPeak(output, 8192 + 2048, 8192 + 3072)).toBeGreaterThan(0.35)
    expect(getPeak(output, 8192 + 6144, 16384)).toBeLessThan(0.001)
  })

  test('smooths and crossfades for each bin, with times in frames', () => {
    // The same by hand, for a time of 20 frames.
    const byHand = 'const isStarted = createZbuf(); const last = createZbuf(); const y = isStarted.read() ? target - (target - last.read()) * exp(log(0.01) / 20) : target; isStarted.write(1); last.write(y); return y;'
    const input: Signal = (i) => lateSine(20, 0)(i) + lateSine(200, 4096)(i)
    const expected = run(spectral(`fn(bin) { const target = bin.level > 0.1 ? 1 : 0; ${byHand} }`), 16384, input)
    // 20 frames are 20 * 256 samples, which at 48 kHz are 106.66 ms.
    for (const change of ['fn(bin) => smooth(bin.level > 0.1 ? 1 : 0, 20)', 'fn(bin) => smooth(bin.level > 0.1 ? 1 : 0, msToSamples(5120 / 48))', 'fn(bin) => crossfade([0, 1], bin.level > 0.1 ? 1 : 0, 20)']) {
      expect(getLargestDifference(run(spectral(change), 16384, input), (i) => expected[i]!)).toBeLessThan(1e-9)
    }
  })

  test('counts frames in the functions of libs too', () => {
    const lib = 'export fn hold(x, ms) { const timer = createTimer(); timer.restart(x); return timer.read() < msToSamples(ms); }'
    const patch = (change: string) => `const lib = useLib('Lib'); ${spectral(change)}`
    const libs = new Map([['Lib', lib]])
    const input = lateSine(20, 0)
    const output = startSource(patch('fn(bin) => lib.hold(bin.level > 0.1, 64)'), libs).run(16384, input)
    expect(output).toEqual(run(spectral('fn(bin) { const timer = createTimer(); timer.restart(bin.level > 0.1); return timer.read() < 12; }'), 16384, input))
  })

  test('works with the standard libs', () => {
    const source = `const env = useLib('std_env'); ${spectral("fn(bin) => env.adsr(bin.level > 0.1, { attack: 1, decay: 1, sustain: 1, release: 4 })")}`
    expect(startSource(source, new Map(standardLibs), { standardLibs }).run(4096, mixture)).toHaveLength(4096)
  })
})

describe('the moments at which frames are complete', () => {
  /** The samples of the first hop at which the function of the last call runs, whose gain is 1 only during a pulse. */
  const findMoments = (before: string, last: string) =>
    [31, 63, 95, 127, 159, 191, 223, 255].filter((moment) => {
      const output = run(`const pulse = in[1]; ${before} out[0] = ${last};`, 4096, () => 0.5, (i) => Number(i === moment))
      return output.some((value) => Math.abs(value) > 1e-6)
    })
  const pulsed = (gain = 1, size = 1024) => `spectral(in[0], fn(bin) => pulse * ${gain}, { size: ${size} })`

  test('are different for different functions', () => {
    expect(findMoments('', pulsed())).toEqual([255])
    expect(findMoments(`out[1] = ${pulsed(2)};`, pulsed())).toEqual([127])
    expect(findMoments(`out[1] = ${pulsed(2)}; out[2] = ${pulsed(3)};`, pulsed())).toEqual([63])
    expect(findMoments(`out[1] = ${pulsed(2)}; out[2] = ${pulsed(3)}; out[3] = ${pulsed(4)};`, pulsed())).toEqual([191])
  })

  test('are the same for the same code, so that both channels stay alike', () => {
    expect(findMoments(`out[1] = ${pulsed()};`, pulsed())).toEqual([255])
    const gate = (x: string) => `spectral(${x}, fn(bin) => bin.level > 0.02 ? 1 : 0)`
    const other = 'spectral(in[0], fn(bin) => 1)'
    for (const source of [
      `const a = ${other}; const left = ${gate('in[0]')}; const right = ${gate('in[0]')}; out[0] = left - right + a * 0;`,
      `fn effect(x) => spectral(${gate('x')}, fn(bin) => bin.level > 0.03); out[0] = effect(in[0]) - effect(in[0]);`,
    ]) {
      expect(run(source, 4096, mixture).every((value) => value === 0)).toBe(true)
    }
  })

  test('do not change the delay', () => {
    const calls = Array.from({ length: 6 }, (_, i) => `sum += spectral(in[0], fn(bin) => ${i + 1});`)
    expect(getLargestDifference(run(`let sum = 0; ${calls.join(' ')} out[0] = sum;`, 6144, mixture), (i) => 21 * mixture(i - 1024))).toBeLessThan(1e-13)
  })
})

describe('errors', () => {
  const memory = 'The function of "spectral" cannot write to a delay or a table, or use "noise", "oversample" or another "spectral"'
  const cases: [change: string, message: string][] = [
    ['fn(bin) => noise()', memory],
    ['fn(bin) => smooth(noise(), 5)', memory],
    ['fn(bin) { let y = 0; oversample (2) y = bin.level; return y; }', memory],
    ['fn(bin) { const z = createZbuf(bin.index); return z.read(); }', 'A value for "createZbuf" has to be constant'],
    ['fn(bin) { const d = createDelay(4); d.write(bin.level); return d.read(2); }', memory],
    ['fn(bin) { const t = createTable(4); t.write(0, bin.level); return t.read(1); }', memory],
    ['fn(bin) => spectral(1, fn(other) => 1)', memory],
    ['fn(bin) => bin.phase', '"bin" has no member "phase". It has "index", "frequency", "re", "im" and "level"'],
    ['fn(bin) => bin', 'has to have the members "re" and "im", and no others'],
    ['fn(bin) => ({ re: 1 })', 'has to have the members "re" and "im", and no others'],
    ["fn(bin) => 'a'", 'has to give a number, the gain of the bin, or an object with its new "re" and "im", not a symbol'],
    ['fn(bin) { }', 'has to return a gain for the bin'],
    ['fn(a, b) => 1', 'takes one value, the bin'],
    ['abs', 'takes one value, the bin'],
    ['2', 'takes a function that changes each bin, not a number'],
    ['fn(bin) => 1, { size: 1000 }', 'has to be a power of two from 256 to 4096, not 1000'],
    ['fn(bin) => 1, { size: 128 }', 'has to be a power of two from 256 to 4096, not 128'],
    ['fn(bin) => 1, { size: in[0] }', 'The size of "spectral" has to be constant'],
    ['fn(bin) => 1, { length: 512 }', '"spectral" has no option "length"'],
    ['fn(bin) => 1, 512', 'The options of "spectral" have to be in braces'],
  ]
  for (const [change, message] of cases) {
    test(change, () => {
      const problems = check(`out[0] = spectral(in[0], ${change});`)
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain(message)
    })
  }

  test('are reported at the call of a function that passes something on', () => {
    const [problem, ...others] = check('fn f(x, change) => spectral(x, change); out[0] = f(in[0], fn(bin) => noise());')
    expect(others).toEqual([])
    expect(problem).toContain('error 1:50 [f(in[0], fn(bin) => noise())] This call does not fit "f"')
  })

  test('for a call without a function', () => {
    expect(check('out[0] = spectral(in[0]);')[0]).toContain('"spectral" takes a signal and a function that changes each bin')
  })
})
