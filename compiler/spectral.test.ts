import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { blockSize, check, start } from './test-utils'

const sizes = [256, 512, 1024, 2048, 4096]

type Signal = (i: number) => number

/** Plays a patch that compiles without any warning, and gives its first output for the next samples of the inputs. */
function startSource(source: string) {
  const { instance } = start(source)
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

describe('errors', () => {
  const memory = 'The function of "spectral" cannot keep anything for the next bin or frame'
  const cases: [change: string, message: string][] = [
    ['fn(bin) => noise()', memory],
    ['fn(bin) => smooth(bin.level, 5)', memory],
    ['fn(bin) { const z = createZbuf(); z.write(bin.level); return z.read(); }', memory],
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
