import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { compile } from './compile'
import { computeCalls } from './test-utils'

const count = 20001

/** Values spread evenly over a range. */
const spread = (start: number, end: number) => Array.from({ length: count }, (_, i) => start + ((end - start) * i) / (count - 1))

/** Positive values of all sizes from 10^start to 10^end. */
const spreadSizes = (start: number, end: number) => spread(start, end).map((exponent) => 10 ** exponent)

const findGreatest = (values: number[]) => values.reduce((greatest, value) => Math.max(greatest, value), -Infinity)

/**
 * The greatest relative error, compared with `Math`. That has an error of its own, of up to about 2e-16.
 */
function findError(name: 'exp' | 'log' | 'pow' | 'tanh', ...args: number[][]): number {
  const reference: (...values: number[]) => number = Math[name]
  const results = computeCalls(name, ...args)
  const errors = results.map((result, i) => {
    const expected = reference(...args.map((values) => values[i]!))
    return result === expected ? 0 : Math.abs(result / expected - 1)
  })
  expect(errors).not.toContain(NaN)
  return findGreatest(errors)
}

/** What the outputs of a patch are on its first samples. */
function play(source: string, length: number): number[][] {
  const { patch, diagnostics } = compile(source)
  expect(diagnostics).toEqual([])
  const module = new WebAssembly.Module(patch!.bytes)
  return new WasmPatch({ module, channels: patch!.channels }, 48000, length).process([]).map((samples) => Array.from(samples))
}

/** Checks that a call with constants gives the same bits as one whose values are only known while the patch runs. */
function expectSameForConstant(name: string, values: string[]): void {
  const variables = values.map((value, i) => `let x${i} = ${value};`).join(' ')
  const names = values.map((_, i) => `x${i}`)
  const [computed, constant] = play(`${variables} const a = ${name}(${values.join(', ')}); out[0] = ${name}(${names.join(', ')}); out[1] = a;`, 1)
  expect([...values, constant]).toEqual([...values, computed])
}

const specialValues = ['0', '-0', '1', '-1', '2', '-2', '0.5', '-0.5', '3', '-3', '0.1', '-2.5', '10', '700', '1e-300', '1e-310', '-1e-310', '1e300', '-1e300', '1 / 0', '-1 / 0', '0 / 0']

describe('exp', () => {
  test.each([
    [-1e-5, 1e-5],
    [-1, 1],
    [-30, 30],
    [-708, 709.7],
  ])('has a tiny relative error from %d to %d', (start, end) => {
    expect(findError('exp', spread(start, end))).toBeLessThan(4e-16)
  })

  test('gives these exact bits, as every backend has to', () => {
    expect(computeCalls('exp', [1, -1, 0.1, -7.3, 100, -700])).toEqual([2.7182818284590455, 0.36787944117144233, 1.1051709180756477, 0.0006755387751938444, 2.6881171418161356e+43, 9.85967654375977e-305])
  })

  test('is exact at 0, and follows C beyond the range of numbers', () => {
    expect(computeCalls('exp', [0, -0, 5e-324, -5e-324])).toEqual([1, 1, 1, 1])
    expect(computeCalls('exp', [709.8, 1e300, Infinity, -745.2, -1e300, -Infinity, NaN])).toEqual([Infinity, Infinity, Infinity, 0, 0, 0, NaN])
    // Denormals have fewer digits, but are rounded only once.
    expect(computeCalls('exp', [-745.13, -740, -720])).toEqual([5e-324, Math.exp(-740), Math.exp(-720)])
  })

  test('gives constants the same bits as on every sample', () => {
    for (const value of specialValues) expectSameForConstant('exp', [value])
  })
})

describe('tanh', () => {
  test.each([
    [-1e-5, 1e-5],
    [-0.2, 0.2],
    [-1, 1],
    [-25, 25],
  ])('has a tiny relative error from %d to %d', (start, end) => {
    expect(findError('tanh', spread(start, end))).toBeLessThan(6e-16)
  })

  test('keeps its precision for the quietest signals', () => {
    expect(findError('tanh', spreadSizes(-300, -1))).toBeLessThan(6e-16)
    const tiny = [1e-12, 1e-20, 1e-300, 1e-310, 5e-324]
    expect(computeCalls('tanh', tiny)).toEqual(tiny)
  })

  test('gives these exact bits, as every backend has to', () => {
    expect(computeCalls('tanh', [0.001, 0.1, 0.5, 1, -2, 7.5])).toEqual([0.0009999996666668002, 0.09966799462495583, 0.46211715726000974, 0.7615941559557649, -0.9640275800758169, 0.9999993881955461])
  })

  test('stays from -1 to 1, with the same shape on both sides', () => {
    const values = [...spread(0, 40), ...spreadSizes(-300, 300)]
    const results = computeCalls('tanh', values)
    expect(findGreatest(results)).toBe(1)
    // Adding 0 turns -0 into 0, because tanh gives 0 for both.
    expect(computeCalls('tanh', values.map((value) => -value))).toEqual(results.map((result) => -result + 0))
  })

  test('follows C for 0, infinities and NaN', () => {
    expect(computeCalls('tanh', [0, Infinity, -Infinity, 1e300, NaN])).toEqual([0, 1, -1, 1, NaN])
  })

  test('gives constants the same bits as on every sample', () => {
    for (const value of specialValues) expectSameForConstant('tanh', [value])
  })
})

describe('log', () => {
  test.each([
    [0.5, 2],
    [0.999, 1.001],
    [1 - 1e-10, 1 + 1e-10],
    [1e-5, 1000],
  ])('has a tiny relative error from %d to %d', (start, end) => {
    expect(findError('log', spread(start, end))).toBeLessThan(4e-16)
  })

  test('has a tiny relative error for values of all sizes, denormals included', () => {
    expect(findError('log', spreadSizes(-323, 308))).toBeLessThan(4e-16)
    expect(findError('log', [5e-324, 2 ** -1022, 2 ** -1022 - 5e-324, Number.MAX_VALUE])).toBeLessThan(4e-16)
  })

  test('gives these exact bits, as every backend has to', () => {
    expect(computeCalls('log', [0.001, 0.7, 0.71, 1.5, 10, 1e100])).toEqual([-6.907755278982137, -0.35667494393873245, -0.342490308946776, 0.4054651081081644, 2.302585092994046, 230.25850929940458])
  })

  test('is exact at 1, and follows C where there is no finite result', () => {
    const { EPSILON } = Number
    expect(computeCalls('log', [1, 1 + EPSILON, 1 - EPSILON / 2])).toEqual([0, EPSILON - EPSILON ** 2 / 2, -EPSILON / 2])
    expect(computeCalls('log', [0, -0, Infinity, -5e-324, -1, -Infinity, NaN])).toEqual([-Infinity, -Infinity, Infinity, NaN, NaN, NaN, NaN])
  })

  test('gives constants the same bits as on every sample', () => {
    for (const value of specialValues) expectSameForConstant('log', [value])
  })
})

describe('pow', () => {
  const repeat = (value: number) => Array.from({ length: count }, () => value)

  test('has a tiny relative error for decibels, notes and curves', () => {
    expect(findError('pow', repeat(10), spread(-6, 6))).toBeLessThan(3e-15)
    expect(findError('pow', repeat(2), spread(-69 / 12, 70 / 12))).toBeLessThan(4e-16)
    for (const exponent of [0.1, 0.5, 2, 3, 10]) {
      expect(findError('pow', spread(1e-4, 1), repeat(exponent))).toBeLessThan(1e-14)
    }
  })

  test('has an error that grows with the size of the result, up to 2e-13', () => {
    const bases = spreadSizes(-10, 10).filter((base) => base !== 1)
    for (const [size, error] of [[30, 2e-14], [100, 6e-14], [307, 2e-13]] as const) {
      const exponents = bases.map((base, i) => (((i * 7919) % 2001) / 1000 - 1) * (size / Math.log10(base)))
      expect(findError('pow', bases, exponents)).toBeLessThan(error)
    }
  })

  test('gives these exact bits, as every backend has to', () => {
    expect(computeCalls('pow', [10, 2, 0.3, 3, -1.1, 1e5], [-0.3, 7 / 12, 2.2, 5, 7, -60])).toEqual([0.5011872336272724, 1.4983070768766815, 0.07074027770369604, 243.00000000000006, -1.948717100000001, 9.999999999999989e-301])
  })

  test('is exact for whole octaves and for exponents of 0 and 1', () => {
    const octaves = Array.from({ length: 2098 }, (_, i) => i - 1074)
    expect(computeCalls('pow', octaves.map(() => 2), octaves)).toEqual(octaves.map((octave) => 2 ** octave))
    expect(computeCalls('pow', octaves.map(() => 0.25), octaves.map((octave) => octave / 2))).toEqual(octaves.map((octave) => 2 ** -octave))
    const bases = [10, 0.1, -3, 1e300, 5e-324, 0, -0, Infinity, -Infinity, NaN]
    expect(computeCalls('pow', bases, bases.map(() => 1))).toEqual(bases)
    expect(computeCalls('pow', bases, bases.map(() => 0))).toEqual(bases.map(() => 1))
    expect(computeCalls('pow', bases, bases.map(() => -0))).toEqual(bases.map(() => 1))
  })

  test('takes whole exponents for negative bases, also large ones', () => {
    const exponents = [2, 3, -3, 0.5, -2.5, 2 ** 53, 2 ** 53 - 1, 1e300]
    expect(computeCalls('pow', exponents.map(() => -2), exponents)).toEqual([4, -8, -0.125, NaN, NaN, Infinity, -Infinity, Infinity])
    expect(computeCalls('pow', exponents.map(() => -1), exponents)).toEqual([1, -1, -1, NaN, NaN, 1, -1, 1])
  })

  test('follows C for zeros, infinities and NaN, except that NaN is passed on', () => {
    const values = [0, -0, 0.5, 1, 2, -0.5, -1, -2, 3, -3, 2.5, -2.5, 1e300, -1e300, 5e-324, Infinity, -Infinity, NaN]
    const pairs = values.flatMap((base) => values.map((exponent) => [base, exponent] as const))
    const results = computeCalls('pow', pairs.map(([base]) => base), pairs.map(([, exponent]) => exponent))
    for (const [i, [base, exponent]] of pairs.entries()) {
      // JS gives NaN here, but C gives 1.
      const isOne = Math.abs(base) === 1 && Math.abs(exponent) === Infinity
      const isUndefined = base < 0 && !Number.isInteger(exponent) && Math.abs(exponent) < Infinity
      const expected = isOne ? 1 : isUndefined ? NaN : base ** exponent
      const result = results[i]!
      const isClose = Number.isFinite(expected) && expected !== 0 && Math.abs(result / expected - 1) < 2e-13
      expect([base, exponent, isClose ? expected : result]).toEqual([base, exponent, expected])
    }
  })

  test('gives constants the same bits as on every sample', () => {
    for (const base of specialValues) {
      for (const exponent of specialValues) expectSameForConstant('pow', [base, exponent])
    }
  })
})

test('a saturated oscillator in decibels and note numbers gives what a direct computation does', () => {
  const [output] = play(`
    const driveDb = createParam(0, 40, 12);
    const note = createParam(24, 96, 45);
    const phase = createZbuf();
    phase.write(fract(phase.read() + hzToPhase(440 * pow(2, (note - 69) / 12))));
    out[0] = tanh(sin(2 * pi * phase.read()) * pow(10, driveDb / 20)) * 0.2;`, 1000)
  output!.forEach((sample, i) => {
    // Note 45 is two octaves below 440 Hz.
    const sine = Math.sin((2 * Math.PI * 110 * i) / 48000)
    expect(sample).toBeCloseTo(Math.tanh(sine * 10 ** (12 / 20)) * 0.2, 12)
  })
})

describe('dbToGain, gainToDb and noteToHz', () => {
  test('are exact where it matters', () => {
    expect(computeCalls('dbToGain', [0, -0])).toEqual([1, 1])
    expect(computeCalls('gainToDb', [1, -1])).toEqual([0, 0])
    expect(computeCalls('noteToHz', [69, 57, 81, 45, 117, 69 - 120])).toEqual([440, 220, 880, 110, 7040, 440 / 1024])
  })

  test('have a tiny relative error', () => {
    const db = spread(-300, 300)
    const gains = computeCalls('dbToGain', db)
    gains.forEach((gain, i) => expect(Math.abs(gain / 10 ** (db[i]! / 20) - 1)).toBeLessThan(1e-14))
    const levels = spreadSizes(-12, 12)
    computeCalls('gainToDb', levels).forEach((result, i) => {
      const expected = 20 * Math.log10(levels[i]!)
      expect(Math.abs(result - expected)).toBeLessThan(Math.abs(expected) * 1e-15 + 1e-13)
    })
    const notes = spread(-60, 200)
    computeCalls('noteToHz', notes).forEach((hz, i) => expect(Math.abs(hz / (440 * 2 ** ((notes[i]! - 69) / 12)) - 1)).toBeLessThan(5e-16))
  })

  test('give the dB of the magnitude, and negative infinity for 0', () => {
    expect(computeCalls('gainToDb', [-0.5, 0.5, 0, -0, Infinity, -Infinity, NaN])).toEqual([...computeCalls('gainToDb', [0.5, 0.5]), -Infinity, -Infinity, Infinity, Infinity, NaN])
  })

  test('go to 0 or an infinity far out', () => {
    expect(computeCalls('dbToGain', [-7000, -Infinity, 7000, Infinity, NaN])).toEqual([0, 0, Infinity, Infinity, NaN])
    expect(computeCalls('noteToHz', [-14000, -Infinity, 14000, Infinity, NaN])).toEqual([0, 0, Infinity, Infinity, NaN])
  })

  test('give constants the same bits as on every sample, and are constant for constants', () => {
    for (const name of ['dbToGain', 'gainToDb', 'noteToHz']) {
      for (const value of specialValues) expectSameForConstant(name, [value])
      expect(compile(`const z = createZbuf(${name}(1)); z.write(0); out[0] = z.read();`).diagnostics).toEqual([])
    }
  })
})
