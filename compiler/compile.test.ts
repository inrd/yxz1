import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import type { PatchExports } from '../runtime/abi'
import { compile, isSamePatch } from './compile'
import { computeCalls, describeDiagnostics } from './test-utils'

const blockSize = 128
const constant = (value: number) => Array.from({ length: blockSize }, () => value)
const left = Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i))
const right = Float32Array.from({ length: blockSize }, (_, i) => Math.cos(i))
const silence = constant(0)

/** Compiles the source and runs it for one block. Plain arrays, unlike typed ones, compare NaN and -0 exactly. */
function run(source: string, sampleRate = 48000): number[][] {
  const { patch, diagnostics } = compile(source)
  expect(diagnostics).toEqual([])
  expect(WebAssembly.validate(patch!.bytes)).toBe(true)
  const module = new WebAssembly.Module(patch!.bytes)
  const instance = new WasmPatch({ module, channels: patch!.channels }, sampleRate, blockSize)
  return instance.process([left, right]).map((samples) => Array.from(samples))
}

describe('a compiled patch', () => {
  test('multiplies in f64', () => {
    expect(run('out[0] = in[0] * 0.1;')).toEqual([Array.from(left, (sample) => sample * 0.1)])
    expect(run('out[0] = in[0] * in[1] * 3;')).toEqual([
      Array.from(left, (sample, i) => sample * right[i]! * 3),
    ])
  })

  test('adds, subtracts and divides with the usual precedence', () => {
    expect(run('out[0] = in[0] - in[1] / 3 + 0.1 * in[0] - 1;')).toEqual([
      Array.from(left, (sample, i) => sample - right[i]! / 3 + 0.1 * sample - 1),
    ])
    expect(run('out[0] = 1/2; out[1] = 1 -1; out[2] = 8 / 4 / 2;')).toEqual([constant(0.5), constant(0), constant(1)])
  })

  test('divides by zero without trapping', () => {
    expect(run('out[0] = 1 / 0; out[1] = 0 / 0; out[2] = in[0] - 1 / 0; out[3] = in[0] / 0;')).toEqual([
      constant(Infinity),
      constant(NaN),
      constant(-Infinity),
      Array.from(left, (sample) => sample / 0),
    ])
  })

  test('follows parentheses', () => {
    expect(run('out[0] = (in[0] + in[1]) * 0.5; out[1] = 1 - (2 - 3);')).toEqual([
      Array.from(left, (sample, i) => (sample + right[i]!) * 0.5),
      constant(2),
    ])
  })

  test('negates, zero included', () => {
    expect(run('out[0] = -in[0]; out[1] = -1 * in[0]; out[2] = 1 - -in[0];')).toEqual([
      Array.from(left, (sample) => -sample),
      Array.from(left, (sample) => -1 * sample),
      Array.from(left, (sample) => 1 + sample),
    ])
    expect(run('out[0] = -0; out[1] = 1 / -0; out[2] = 0 - 0; out[3] = -1 * 0;')).toEqual([
      constant(-0),
      constant(-Infinity),
      constant(0),
      constant(-0),
    ])
  })

  test('computes abs, sqrt and floor', () => {
    expect(run('out[0] = abs(in[0]); out[1] = sqrt(in[0]); out[2] = floor(in[0] * 3); out[3] = -sqrt(abs(in[1])) * 2;')).toEqual([
      Array.from(left, (sample) => Math.abs(sample)),
      Array.from(left, (sample) => Math.sqrt(sample)),
      Array.from(left, (sample) => Math.floor(sample * 3)),
      Array.from(right, (sample) => -Math.sqrt(Math.abs(sample)) * 2),
    ])
    expect(run('out[0] = abs(-0); out[1] = sqrt(-0); out[2] = floor(-0.0); out[3] = sqrt(-1); out[4] = floor(-1 / 0);')).toEqual([
      constant(0),
      constant(-0),
      constant(-0),
      constant(NaN),
      constant(-Infinity),
    ])
  })

  test('computes min and max, passing NaN on', () => {
    expect(run('out[0] = min(in[0], in[1]); out[1] = max(-0.5, min(0.5, in[0])) * 0.3;')).toEqual([
      Array.from(left, (sample, i) => Math.min(sample, right[i]!)),
      Array.from(left, (sample) => Math.max(-0.5, Math.min(0.5, sample)) * 0.3),
    ])
    expect(run('out[0] = min(0 / 0, in[0]); out[1] = max(in[0], 0 / 0); out[2] = max(-1, min(1, sqrt(-1)));')).toEqual([
      constant(NaN),
      constant(NaN),
      constant(NaN),
    ])
    expect(run('out[0] = min(0, -0); out[1] = max(-0, 0); out[2] = min(1 / 0, 2); out[3] = max(1 / 0, 2);')).toEqual([
      constant(-0),
      constant(0),
      constant(2),
      constant(Infinity),
    ])
  })

  test('computes clamp, with limits that can change, passing NaN on', () => {
    expect(run('out[0] = clamp(in[0], -0.5, 0.25); out[1] = clamp(0, in[0], in[1]); out[2] = clamp(in[0], 1, -1);')).toEqual([
      Array.from(left, (sample) => Math.min(Math.max(sample, -0.5), 0.25)),
      Array.from(left, (sample, i) => Math.min(Math.max(0, sample), right[i]!)),
      constant(-1),
    ])
    expect(run('out[0] = clamp(0 / 0, 0, 1); out[1] = clamp(in[0], 0 / 0, 1); out[2] = clamp(in[0], 0, 0 / 0);')).toEqual([
      constant(NaN),
      constant(NaN),
      constant(NaN),
    ])
    expect(run('out[0] = clamp(1 / 0, 0, 1); out[1] = clamp(-1 / 0, 0, 1); out[2] = clamp(-0, 0, 1);')).toEqual([
      constant(1),
      constant(0),
      constant(0),
    ])
  })

  test('computes fract, upwards from the next lower whole number', () => {
    const fract = (x: number) => x - Math.floor(x)
    expect(run('out[0] = fract(in[0] * 3); out[1] = fract(fract(in[0]) + in[1]);')).toEqual([
      Array.from(left, (sample) => fract(sample * 3)),
      Array.from(left, (sample, i) => fract(fract(sample) + right[i]!)),
    ])
    expect(run('out[0] = fract(2.75); out[1] = fract(-0.25); out[2] = fract(-3); out[3] = fract(1 / 0);')).toEqual([
      constant(0.75),
      constant(0.75),
      constant(0),
      constant(NaN),
    ])
  })

  test('computes wrap, with limits that can change, leaving values within the range as they are', () => {
    const wrap = (x: number, min: number, max: number) => x - (max - min) * Math.floor((x - min) / (max - min))
    expect(run('out[0] = wrap(in[0] * 3, -0.5, 0.25); out[1] = wrap(in[0] * 3, in[1] - 1, in[1] + 2); out[2] = wrap(in[0], -1.1, 1.3);')).toEqual([
      Array.from(left, (sample) => wrap(sample * 3, -0.5, 0.25)),
      Array.from(left, (sample, i) => wrap(sample * 3, right[i]! - 1, right[i]! + 2)),
      Array.from(left),
    ])
    expect(run('out[0] = wrap(5, 1, 4); out[1] = wrap(4, 1, 4); out[2] = wrap(-0.5, 1, 4); out[3] = wrap(5, 4, 1); out[4] = wrap(1, 2, 2);')).toEqual([
      constant(2),
      constant(1),
      constant(2.5),
      constant(2),
      constant(NaN),
    ])
  })

  test('computes lerp, exactly at both ends and on beyond them', () => {
    expect(run('out[0] = lerp(in[0], in[1], 0); out[1] = lerp(in[0], in[1], 1); out[2] = lerp(in[0], 2, in[1] * 0.3);')).toEqual([
      Array.from(left),
      Array.from(right),
      Array.from(left, (sample, i) => sample * (1 - right[i]! * 0.3) + 2 * (right[i]! * 0.3)),
    ])
    expect(run('out[0] = lerp(2, 4, 0.25); out[1] = lerp(2, 4, 1.5); out[2] = lerp(2, 4, -1); out[3] = lerp(0 / 0, 4, 1);')).toEqual([
      constant(2.5),
      constant(5),
      constant(0),
      constant(NaN),
    ])
  })

  test('computes mapRange, exactly at both ends and on beyond them', () => {
    const map = (x: number, fromStart: number, fromEnd: number, toStart: number, toEnd: number) => {
      const position = (x - fromStart) / (fromEnd - fromStart)
      return toStart * (1 - position) + toEnd * position
    }
    expect(run('out[0] = mapRange(in[0], -1, 1, 5, 20); out[1] = mapRange(in[0], in[1] - 1, in[1] + 2, in[1], 0.3);')).toEqual([
      Array.from(left, (sample) => map(sample, -1, 1, 5, 20)),
      Array.from(left, (sample, i) => map(sample, right[i]! - 1, right[i]! + 2, right[i]!, 0.3)),
    ])
    expect(computeCalls('mapRange', [0.1, 0.7, 0.4, 1, -0.2], ...[0.1, 0.7, 0.3, 1.1].map((value) => Array(5).fill(value)))).toEqual([
      0.3,
      1.1,
      expect.closeTo(0.7, 12),
      expect.closeTo(1.5, 12),
      expect.closeTo(-0.1, 12),
    ])
    // Either range can go down.
    expect(run('out[0] = mapRange(0.25, 0, 1, 8, 4); out[1] = mapRange(3, 4, 0, 0, 8); out[2] = mapRange(1, 2, 2, 0, 1); out[3] = mapRange(2, 2, 2, 0, 1);')).toEqual([
      constant(7),
      constant(2),
      constant(NaN),
      constant(NaN),
    ])
  })

  describe('computes sin and cos', () => {
    const compute = (name: 'sin' | 'cos', values: number[]) => computeCalls(name, values)

    /** Values of both signs, spread evenly up to a limit. */
    const spread = (limit: number) => Array.from({ length: 100001 }, (_, i) => ((i - 50000) / 50000) * limit)

    const findGreatest = (values: number[]) => values.reduce((greatest, value) => Math.max(greatest, value), -Infinity)

    test.each([1e-3, Math.PI, 1000, 1e6, 1e8])('with a tiny error for values up to %d', (limit) => {
      const values = spread(limit)
      // The reference has an error of its own, of up to about 1e-16.
      for (const name of ['sin', 'cos'] as const) {
        const errors = compute(name, values).map((result, i) => Math.abs(result - Math[name](values[i]!)))
        expect(findGreatest(errors)).toBeLessThan(4e-16)
      }
    })

    test('with an error below the distance between neighboring numbers beyond that', () => {
      for (const limit of [2 ** 30, 2 ** 40, 2 ** 50]) {
        const values = spread(limit).filter((value) => Math.abs(value) >= limit / 2)
        for (const name of ['sin', 'cos'] as const) {
          const errors = compute(name, values).map((result, i) => Math.abs(result - Math[name](values[i]!)))
          expect(findGreatest(errors)).toBeLessThan(limit * 2 ** -53)
        }
      }
    })

    test('to these exact bits, which every backend has to give', () => {
      const values = [0.1, 1, Math.PI / 6, 2, -3, Math.PI, 100, 12345.678, 1e8, 1e15]
      expect(compute('sin', values)).toEqual([0.09983341664682815, 0.8414709848078965, 0.49999999999999994, 0.9092974268256817, -0.1411200080598672, 1.2246467991473532e-16, -0.5063656411097588, -0.7040813137533816, 0.931639027109726, 0.8488803977197118])
      expect(compute('cos', values)).toEqual([0.9950041652780257, 0.5403023058681397, 0.8660254037844387, -0.4161468365471424, -0.9899924966004454, -1.0, 0.8623188722876838, 0.7101193587160627, -0.3633850893556905, -0.46721343447572405])
    })

    test('exactly at 0 and at the peaks, and with a small relative error around 0', () => {
      const { PI } = Math
      expect(compute('sin', [0, PI / 2, -PI / 2, 2.5 * PI, 1e-300, -5e-324])).toEqual([0, 1, -1, 1, 1e-300, -5e-324])
      expect(compute('cos', [0, -0, 1e-10, PI, -PI, 2 * PI])).toEqual([1, 1, 1, -1, -1, 1])
    })

    test('with their symmetries', () => {
      const values = [...spread(10), ...spread(1e6)]
      const opposite = values.map((value) => -value)
      expect(compute('cos', opposite)).toEqual(compute('cos', values))
      // Adding 0 turns -0 into 0, because sin gives 0 for both.
      expect(compute('sin', opposite)).toEqual(compute('sin', values).map((result) => -result + 0))
    })

    test('never beyond -1 to 1', () => {
      const peaks = Array.from({ length: 1000 }, (_, i) => (i / 2) * Math.PI)
      const step = 2 ** -52
      const values = [
        ...peaks.flatMap((peak) => [-2, -1, 0, 1, 2].map((steps) => peak * (1 + steps * step))),
        ...Array.from({ length: 50000 }, (_, i) => Math.PI / 2 - i * step),
        ...Array.from({ length: 309 }, (_, exponent) => 1.7 * 10 ** exponent),
        Number.MAX_VALUE,
      ]
      for (const name of ['sin', 'cos'] as const) {
        const results = [...compute(name, values), ...compute(name, values.map((value) => -value))]
        expect(findGreatest(results.map(Math.abs))).toBe(1)
        expect(results).not.toContain(NaN)
      }
    })

    test('as NaN for NaN and infinities', () => {
      expect(compute('sin', [NaN, Infinity, -Infinity])).toEqual([NaN, NaN, NaN])
      expect(compute('cos', [NaN, Infinity, -Infinity])).toEqual([NaN, NaN, NaN])
    })

    test('for constants, to the same bits as on every sample', () => {
      const values = ['0', '-0', '1e-300', '0.1', '-1', 'pi / 2', 'pi', '-100.25', '12345.678', '1e8', '1e15', '1e308', '1 / 0', '0 / 0']
      for (const name of ['sin', 'cos']) {
        for (const value of values) {
          // What depends on a variable declared with let is not a constant expression.
          const [computed, constant] = run(`let x = ${value}; const a = ${name}(${value}); out[0] = ${name}(x); out[1] = a;`)
          expect(constant).toEqual(computed!)
        }
      }
    })

    test('in expressions and inside each other', () => {
      const [nested, sum] = run('out[0] = sin(in[0] * 3 + cos(in[1])); const s = sin(in[0]); const c = cos(in[0]); out[1] = s * s + c * c;')
      nested!.forEach((sample, i) => expect(sample).toBeCloseTo(Math.sin(left[i]! * 3 + Math.cos(right[i]!)), 14))
      sum!.forEach((sample) => expect(sample).toBeCloseTo(1, 14))
    })
  })

  test('compares, giving 1 or 0 as a number', () => {
    expect(run('out[0] = in[0] > in[1]; out[1] = in[0] * (abs(in[0]) >= 0.5); out[2] = 2 + (in[0] < 0) * 3;')).toEqual([
      Array.from(left, (sample, i) => (sample > right[i]! ? 1 : 0)),
      // Multiplied, so that a negative sample gives -0.
      Array.from(left, (sample) => sample * (Math.abs(sample) >= 0.5 ? 1 : 0)),
      Array.from(left, (sample) => (sample < 0 ? 5 : 2)),
    ])
    expect(run('out[0] = in[0] == in[0]; out[1] = in[0] != in[0]; out[2] = in[0] <= in[1] == in[1] >= in[0];')).toEqual([
      constant(1),
      constant(0),
      constant(1),
    ])
  })

  test('compares NaN and -0 as IEEE does, constant or not', () => {
    const operators = ['<', '<=', '>', '>=', '==', '!=']
    const compare = (a: string, b: string) =>
      operators.map((operator) => {
        const [computed, constant] = run(`let a = ${a}; let b = ${b}; out[0] = a ${operator} b; const c = ${a} ${operator} ${b}; out[1] = c;`)
        expect(constant).toEqual(computed!)
        return computed![0]
      })
    for (const [a, b] of [['0 / 0', '1'], ['1', '0 / 0'], ['0 / 0', '0 / 0'], ['1 / 0', '0 / 0']] as const) {
      expect(compare(a, b)).toEqual([0, 0, 0, 0, 0, 1])
    }
    for (const [a, b] of [['-0', '0'], ['0', '-0'], ['1 / 0', '1 / 0']] as const) {
      expect(compare(a, b)).toEqual([0, 1, 0, 1, 1, 0])
    }
    expect(compare('1', '2')).toEqual([1, 1, 0, 0, 0, 1])
    expect(compare('2', '-1 / 0')).toEqual([0, 0, 1, 1, 0, 1])
  })

  test('combines conditions, giving 1 or 0', () => {
    expect(run('out[0] = -0.5 < in[0] && in[0] < 0.5; out[1] = in[0] > 0.5 || in[1] > 0.5 && in[0] < 0; out[2] = (in[0] > 0 || in[1] > 0 ? 1 : 2) * 3;')).toEqual([
      Array.from(left, (sample) => (-0.5 < sample && sample < 0.5 ? 1 : 0)),
      Array.from(left, (sample, i) => (sample > 0.5 || (right[i]! > 0.5 && sample < 0) ? 1 : 0)),
      Array.from(left, (sample, i) => (sample > 0 || right[i]! > 0 ? 3 : 6)),
    ])
    const values = [['0', false], ['-0', false], ['2', true], ['4', true], ['0 / 0', true]] as const
    for (const [a, isATrue] of values) {
      for (const [b, isBTrue] of values) {
        const [and, or, constantAnd, constantOr] = run(`let a = ${a}; let b = ${b}; out[0] = a && b; out[1] = a || b; const c = ${a} && ${b}; const d = ${a} || ${b}; out[2] = c; out[3] = d;`)
        expect(and).toEqual(constant(isATrue && isBTrue ? 1 : 0))
        expect(or).toEqual(constant(isATrue || isBTrue ? 1 : 0))
        expect([constantAnd, constantOr]).toEqual([and, or])
      }
    }
  })

  test('inverts a condition, constant or not', () => {
    const invert = (value: string) => {
      const [computed, constant] = run(`let x = ${value}; out[0] = !x; const c = !(${value}); out[1] = c;`)
      expect(constant).toEqual(computed!)
      return computed![0]
    }
    expect(['0', '-0', '1 < 0'].map(invert)).toEqual([1, 1, 1])
    expect(['1', '-0.5', '5e-324', '1 / 0', '0 / 0'].map(invert)).toEqual([0, 0, 0, 0, 0])
    expect(run('out[0] = !(in[0] > 0 && in[1] > 0); out[1] = !!in[0]; out[2] = !(in[0] > 0) ? in[0] : 2;')).toEqual([
      Array.from(left, (sample, i) => (sample > 0 && right[i]! > 0 ? 0 : 1)),
      Array.from(left, (sample) => (sample === 0 ? 0 : 1)),
      Array.from(left, (sample) => (sample > 0 ? 2 : sample)),
    ])
  })

  test('chooses between two values', () => {
    expect(run('out[0] = in[0] < in[1] ? in[0] : in[1] * 2; out[1] = in[0] > 0.5 ? 1 : in[0] < -0.5 ? -1 : 0; out[2] = (in[0] > 0 ? 1 : 2) * 3;')).toEqual([
      Array.from(left, (sample, i) => (sample < right[i]! ? sample : right[i]! * 2)),
      Array.from(left, (sample) => (sample > 0.5 ? 1 : sample < -0.5 ? -1 : 0)),
      Array.from(left, (sample) => (sample > 0 ? 3 : 6)),
    ])
  })

  test('takes every number but 0 and -0 as true, constant or not', () => {
    const choose = (condition: string) => {
      const [computed, constant] = run(`let x = ${condition}; out[0] = x ? 1 : 2; const c = ${condition} ? 1 : 2; out[1] = c;`)
      expect(constant).toEqual(computed!)
      return computed![0]
    }
    expect(['1', '-0.5', '5e-324', '1 / 0', '0 / 0'].map(choose)).toEqual([1, 1, 1, 1, 1])
    expect(['0', '-0', '1 < 0', '0 * -1'].map(choose)).toEqual([2, 2, 2, 2])
  })

  test('keeps the value that is not chosen out of the result', () => {
    const [safe, rest] = run('let x = floor(in[0]) + 1; out[0] = x == 0 ? 0.5 : 1 / x; out[1] = x != 0 ? -0 : 0 / 0 * x;')
    expect(safe).toEqual(Array.from(left, (sample) => (sample < 0 ? 0.5 : 1)))
    expect(rest!.filter((_, i) => left[i]! >= 0).every((sample) => Object.is(sample, -0))).toBe(true)
    expect(run('out[0] = in[0] < 2 ? in[0] : 0 / 0; out[1] = in[0] < 2 ? in[0] : 1 / 0;')).toEqual([Array.from(left), Array.from(left)])
  })

  test('computes a call from the variables as they are at that point', () => {
    expect(run('let a = in[0]; a = fract(a + 1.5); out[0] = a; a = wrap(a, 0, a + 1); a = lerp(a, 0, a); out[1] = a;')).toEqual([
      Array.from(left, (sample) => sample + 1.5 - Math.floor(sample + 1.5)),
      Array.from(left, (sample) => {
        const a = sample + 1.5 - Math.floor(sample + 1.5)
        return a * (1 - a) + 0 * a
      }),
    ])
  })

  test('recomputes variables on every sample', () => {
    expect(run('let a = in[0] * 2;\nlet b = a + 1;\na = a * b;\nout[0] = a;\na = 0;\nout[1] = b - a;')).toEqual([
      Array.from(left, (sample) => sample * 2 * (sample * 2 + 1)),
      Array.from(left, (sample) => sample * 2 + 1),
    ])
    expect(run('let a = 0; a = a + 1; out[0] = a;')).toEqual([constant(1)])
  })

  test('changes variables in place, with the whole value after the operator', () => {
    expect(run('let a = in[0]; a += 2; a *= in[1] + 1; a -= 0.5; a /= a + 3; out[0] = a;')).toEqual([
      Array.from(left, (sample, i) => {
        const a = (sample + 2) * (right[i]! + 1) - 0.5
        return a / (a + 3)
      }),
    ])
  })

  test('recomputes a const on every sample too', () => {
    expect(run('const a = in[0] * 0.5;\nlet b = a;\nb = b + a;\nconst c = b - 1;\nout[0] = c;')).toEqual([
      Array.from(left, (sample) => sample * 0.5 + sample * 0.5 - 1),
    ])
  })

  test('gives constants the value they would have when computed on every sample', () => {
    const expressions = ['-0', '1 / -0', '0 / 0', '0.1 + 0.2', '1 / 3 * 3 - 1', '-1 * 0', '1e308 * 10', '5e-324 / 2']
    for (const name of ['abs', 'sqrt', 'floor']) {
      for (const value of ['2.5', '-2.5', '-0', '1 / 0', '-1 / 0', '0 / 0']) expressions.push(`${name}(${value})`)
    }
    for (const name of ['min', 'max']) {
      for (const values of ['1, 2', '0, -0', '-0, 0', '0 / 0, 1', '1, 0 / 0', '1 / 0, -1 / 0']) expressions.push(`${name}(${values})`)
    }
    for (const values of ['3, 1, 2', '0, 1, 2', '0, 2, 1', '-0, 0, 1', '0 / 0, 1, 2', '1, 0, 0 / 0']) expressions.push(`clamp(${values})`)
    for (const value of ['2.75', '-0.25', '-0', '1 / 0', '0 / 0']) expressions.push(`fract(${value})`)
    for (const values of ['5, 1, 4', '-0, 0, 1', '5, 4, 1', '1, 2, 2', '0.1, -pi, pi']) expressions.push(`wrap(${values})`)
    for (const values of ['2, 4, 0.1', '2, 4, 1', '-0, -0, 0', '1 / 0, 1, 1']) expressions.push(`lerp(${values})`)
    for (const values of ['0.3, -1, 1, 5, 20', '0.7, 0.1, 0.7, 0.3, 1.1', '1, 2, 2, 0, 1', '1 / 0, 0, 1, 0, 1']) expressions.push(`mapRange(${values})`)
    for (const operator of ['<', '<=', '>', '>=', '==', '!=']) {
      for (const [a, b] of [['1', '2'], ['2', '1'], ['-0', '0'], ['0 / 0', '0 / 0'], ['0.1 + 0.2', '0.3']]) expressions.push(`${a} ${operator} ${b}`)
    }
    for (const condition of ['1', '0', '-0', '0 / 0', '1 < 2']) expressions.push(`${condition} ? -0 : 0 / 0`, `${condition} ? 1 / 0 : 0.1 * 3`)
    for (const expression of expressions) {
      const computed = run(`out[0] = ${expression};`)
      expect(run(`const a = ${expression}; out[0] = a;`)).toEqual(computed)
      expect(run(`const a = ${expression}; const b = -a; out[0] = -b;`)).toEqual(computed)
    }
    expect(run('const a = -0; out[0] = a; out[1] = 1 / a;')).toEqual([constant(-0), constant(-Infinity)])
    expect(run('const a = 0.5; const b = a / 2; out[0] = in[0] * b;')).toEqual([
      Array.from(left, (sample) => sample * 0.25),
    ])
  })

  test('knows pi and the sample rate it runs at', () => {
    const source = 'const w = 2 * pi * 1000 / samplerate; out[0] = pi; out[1] = samplerate; out[2] = in[0] * w;'
    for (const sampleRate of [44100, 48000]) {
      const w = (2 * Math.PI * 1000) / sampleRate
      expect(run(source, sampleRate)).toEqual([
        constant(Math.PI),
        constant(sampleRate),
        Array.from(left, (sample) => sample * w),
      ])
    }
  })

  test.each([44100, 48000])('converts times from and to samples at %d Hz, without rounding', (rate) => {
    expect(run('out[0] = msToSamples(1); out[1] = secToSamples(0.25); out[2] = samplesToMs(441); out[3] = samplesToSec(12000);', rate)).toEqual([
      constant(rate === 44100 ? 44.1 : 48),
      constant(rate === 44100 ? 11025 : 12000),
      constant(rate === 44100 ? 10 : 9.1875),
      constant(rate === 44100 ? 12000 / 44100 : 0.25),
    ])
  })

  test.each([44100, 48000])('converts frequencies at %d Hz', (rate) => {
    expect(run('out[0] = hzToSamples(100); out[1] = hzToPhase(12000); out[2] = hzToRadians(1000); out[3] = hzToSamples(0);', rate)).toEqual([
      constant(rate === 44100 ? 441 : 480),
      constant(rate === 44100 ? 12000 / 44100 : 0.25),
      constant((2 * Math.PI * 1000) / rate),
      constant(Infinity),
    ])
  })

  test.each([
    ['msToSamples', (x: string) => `${x} * samplerate / 1000`],
    ['secToSamples', (x: string) => `${x} * samplerate`],
    ['samplesToMs', (x: string) => `${x} * 1000 / samplerate`],
    ['samplesToSec', (x: string) => `${x} / samplerate`],
    ['beatsToSamples', (x: string) => `${x} * 60 * samplerate / tempo`],
    ['hzToSamples', (x: string) => `samplerate / ${x}`],
    ['hzToPhase', (x: string) => `${x} / samplerate`],
    ['hzToRadians', (x: string) => `2 * pi * ${x} / samplerate`],
  ])('computes %s exactly as its formula', (name, formula) => {
    for (const rate of [44100, 48000]) {
      for (const value of ['in[0]', '(in[0] * 1234.5)', '0.1', '0', '(-1 / 0)', '(0 / 0)']) {
        expect(run(`out[0] = ${name}(${value});`, rate)).toEqual(run(`out[0] = ${formula(value)};`, rate))
      }
    }
  })

  test('can have many variables', () => {
    const declarations = Array.from({ length: 9999 }, (_, i) => `let a${i + 1} = a${i} + 1;\n`)
    expect(run(`let a0 = 1;\n${declarations.join('')}out[0] = a9999;`)).toEqual([constant(10000)])
  })

  test('routes channels', () => {
    expect(run('out[0] = in[1];\nout[1] = in[0];')).toEqual([Array.from(right), Array.from(left)])
  })

  test('routes channels given by constants', () => {
    expect(run('const LEFT = 0;\nconst RIGHT = LEFT + 1;\nout[LEFT] = in[RIGHT];\nout[RIGHT] = in[RIGHT - 1];')).toEqual([
      Array.from(right),
      Array.from(left),
    ])
    expect(run('out[-0] = in[4 / 2 - 1];')).toEqual([Array.from(right)])
  })

  test('plays the last value assigned to an output', () => {
    expect(run('out[0] = in[0]; out[0] = 0.25;')).toEqual([constant(0.25)])
  })

  test('changes an output from what it was assigned so far, starting from 0 on every sample', () => {
    expect(run('out[0] = in[0]; out[0] += in[1]; out[0] *= 0.5; out[1] += in[0]; out[1] += 1; out[2] -= in[1]; out[4] /= 2;')).toEqual([
      Array.from(left, (sample, i) => (sample + right[i]!) * 0.5),
      Array.from(left, (sample) => sample + 1),
      Array.from(right, (sample) => 0 - sample),
      silence,
      silence,
    ])
    expect(run('out[0] += 5; out[0] = in[0]; out[0] /= 2; const LEFT = 0; out[LEFT] -= in[1];')).toEqual([
      Array.from(left, (sample, i) => sample / 2 - right[i]!),
    ])
  })

  test('counts variables and outputs up and down', () => {
    expect(run('let i = in[0]; i++; i++; out[0] = i; i--; out[1] = i; out[0]--; out[2]++; out[3]--;')).toEqual([
      Array.from(left, (sample) => sample + 1 + 1 - 1),
      Array.from(left, (sample) => sample + 1 + 1 - 1),
      constant(1),
      constant(-1),
    ])
  })

  test('subtracts a negative value, with a space between the signs', () => {
    expect(run('let a = in[0]; let b = in[1]; out[0] = a - -b; out[1] = - -a;')).toEqual([
      Array.from(left, (sample, i) => sample + right[i]!),
      Array.from(left),
    ])
  })

  test('changes an output like a variable that is assigned to it at the end', () => {
    const source = (target: string) => `
      let gain = 0.5;
      ${target} += sin(in[0]) * gain;
      gain /= 2;
      ${target} += fract(in[1]) * gain;
      ${target} *= 0.3;`
    expect(run(source('out[0]'))).toEqual(run(`let sum = 0; ${source('sum')} out[0] = sum;`))
  })

  test('is silent where nothing is assigned', () => {
    expect(run('out[2] = 1;')).toEqual([silence, silence, constant(1)])
    expect(run('')).toEqual([])
    expect(run('// nothing')).toEqual([])
  })

  test('can be deeply nested', () => {
    expect(run(`out[0] = ${'('.repeat(999)}1${')'.repeat(999)};`)).toEqual([constant(1)])
    expect(run(`out[0] = ${'- '.repeat(999)}1;`)).toEqual([constant(-1)])
    expect(run(`const a = ${'-('.repeat(500)}1${')'.repeat(500)}; out[a] = a;`)).toEqual([silence, constant(1)])
    expect(run(`out[${'('.repeat(998)}0${')'.repeat(998)}] = 1;`)).toEqual([constant(1)])
    expect(run(`out[0] = ${'0?1:'.repeat(999)}2;`)).toEqual([constant(2)])
    expect(run(`out[0] = ${'1?'.repeat(999)}2${':1'.repeat(999)};`)).toEqual([constant(2)])
    expect(run(`out[0] = ${'1+('.repeat(499)}1${')'.repeat(499)};`)).toEqual([constant(500)])
  })

  test('can be long', () => {
    const product = `1${' * 1'.repeat(999)}`
    expect(run(`out[0] = ${product};\n`.repeat(200))).toEqual([constant(1)])
  })
})

describe('the params of a compiled patch', () => {
  const source = `
    const gain = createParam(0, 2, 0.5);
    const offset = createParam(-3, -1, -2);
    out[0] = in[0] * gain;
    out[1] = offset;
    out[2] = samplerate;`

  /** Sets params before the first block or between blocks. Returns what a block plays. */
  function start(initial: Array<[number, number]> = []) {
    const { patch, diagnostics } = compile(source)
    expect(diagnostics).toEqual([])
    const module = new WebAssembly.Module(patch!.bytes)
    const instance = new WasmPatch({ module, channels: patch!.channels }, 44100, blockSize, initial)
    const play = () => instance.process([left]).map((samples) => Array.from(samples))
    return { instance, play }
  }
  const expected = (gain: number, offset: number) => [
    Array.from(left, (sample) => sample * gain),
    constant(offset),
    constant(44100),
  ]

  test('are described next to the module', () => {
    expect(compile(source).patch!.params).toEqual([
      { id: 0, name: 'gain', min: 0, max: 2, default: 0.5 },
      { id: 1, name: 'offset', min: -3, max: -1, default: -2 },
    ])
    expect(compile('out[0] = 1;').patch!.params).toEqual([])
  })

  test('start at their defaults, or at the values given', () => {
    expect(start().play()).toEqual(expected(0.5, -2))
    expect(start([[1, -1.5]]).play()).toEqual(expected(0.5, -1.5))
    expect(start([[0, 100], [1, NaN]]).play()).toEqual(expected(2, -2))
  })

  test('change between blocks', () => {
    const { instance, play } = start()
    play()
    instance.setParam(0, 0.1)
    expect(play()).toEqual(expected(0.1, -2))
    instance.setParam(1, -1.25)
    expect(play()).toEqual(expected(0.1, -1.25))
  })

  test.each([
    [0, 2, 2],
    [0, 0, 0],
    [0, 2.1, 2],
    [0, -0.1, 0],
    [0, Infinity, 2],
    [0, -Infinity, 0],
    [1, 0, -1],
    [1, -4, -3],
  ])('are limited to their range: param %d set to %d becomes %d', (id, value, limited) => {
    const { instance, play } = start()
    instance.setParam(id, value)
    expect(play()).toEqual(id === 0 ? expected(limited, -2) : expected(0.5, limited))
  })

  test('ignore NaN and unknown ids', () => {
    const { instance, play } = start([[0, 1.5]])
    instance.setParam(0, NaN)
    instance.setParam(1, NaN)
    for (const id of [-1, 2, 1000, -2147483648]) instance.setParam(id, 1)
    expect(play()).toEqual(expected(1.5, -2))
  })

  test('keep their values over a reset, like the sample rate, and go back to the defaults with init', () => {
    const module = new WebAssembly.Module(compile(source).patch!.bytes)
    const patch = new WebAssembly.Instance(module).exports as unknown as PatchExports
    patch.memory.grow(1)
    const outputs = () => {
      patch.process(0, 8, 1)
      return Array.from(new Float64Array(patch.memory.buffer, 8, 3))
    }
    patch.init(44100)
    patch.setParam(0, 2)
    patch.setParam(1, -3)
    new Float64Array(patch.memory.buffer)[0] = 1
    expect(outputs()).toEqual([2, -3, 44100])
    patch.reset()
    expect(outputs()).toEqual([2, -3, 44100])
    patch.init(48000)
    expect(outputs()).toEqual([0.5, -2, 48000])
  })
})

describe('a zbuf', () => {
  /** Returns the outputs of a number of blocks in a row, each channel in one piece. */
  function start(source: string, sampleRate = 48000) {
    const { patch, diagnostics } = compile(source)
    expect(diagnostics).toEqual([])
    const module = new WebAssembly.Module(patch!.bytes)
    const instance = new WasmPatch({ module, channels: patch!.channels }, sampleRate, blockSize)
    const play = (input: Float32Array) => {
      const outputs = Array.from({ length: patch!.channels.outputs }, () => [] as number[])
      for (let i = 0; i < input.length; i += blockSize) {
        const block = instance.process([input.subarray(i, i + blockSize)])
        outputs.forEach((output, channel) => output.push(...block[channel]!))
      }
      return outputs
    }
    return { instance, play }
  }

  /** The exports themselves, with one input and one output of one sample. */
  function startExports(source: string) {
    const patch = new WebAssembly.Instance(new WebAssembly.Module(compile(source).patch!.bytes)).exports as unknown as PatchExports
    // What the patch keeps comes before.
    const start = patch.memory.grow(1) * 65536
    patch.init(48000)
    const step = (input: number) => {
      const signals = new Float64Array(patch.memory.buffer, start, 2)
      signals[0] = input
      patch.process(start, start + 8, 1)
      return signals[1]!
    }
    return { patch, step }
  }

  const signal = Float32Array.from({ length: 4 * blockSize }, (_, i) => Math.sin(i * i) + 2)
  const delayed = [0, ...signal.slice(0, -1)]

  test.each([
    ['before', 'const z = createZbuf(); out[0] = z.read(); z.write(in[0]);'],
    ['after', 'const z = createZbuf(); z.write(in[0]); out[0] = z.read();'],
  ])('delays by one sample, also across blocks, with the read %s the write', (_, source) => {
    expect(start(source).play(signal)).toEqual([delayed])
  })

  test('reads the same everywhere in a sample', () => {
    const source = 'let z = createZbuf(); const a = z.read(); z.write(in[0]); out[0] = z.read() - a; out[1] = a; out[2] = z.read();'
    expect(start(source).play(signal)).toEqual([delayed.map(() => 0), delayed, delayed])
  })

  test('takes the value at the place of the write', () => {
    const source = 'const z = createZbuf(); let a = in[0]; z.write(a); a = 5; out[0] = z.read();'
    expect(start(source).play(signal)).toEqual([delayed])
  })

  test('keeps its value through a block of one sample and an empty one', () => {
    const { patch, step } = startExports('const z = createZbuf(); z.write(in[0]); out[0] = z.read();')
    expect([step(1), step(2)]).toEqual([0, 1])
    patch.process(0, 8, 0)
    expect(step(3)).toBe(2)
  })

  test('can be chained, whatever the order of the writes', () => {
    const twice = [0, 0, ...signal.slice(0, -2)]
    const declare = 'const a = createZbuf(); const b = createZbuf(); out[0] = b.read();'
    expect(start(`${declare} a.write(in[0]); b.write(a.read());`).play(signal)).toEqual([twice])
    expect(start(`${declare} b.write(a.read()); a.write(in[0]);`).play(signal)).toEqual([twice])
  })

  test('can feed another one that feeds it back', () => {
    const source = `
      const a = createZbuf();
      const b = createZbuf();
      a.write(b.read() * 0.5 + in[0]);
      b.write(a.read() - 0.25);
      out[0] = a.read();
      out[1] = b.read();`
    let [a, b] = [0, 0]
    const expected: number[][] = [[], []]
    for (const sample of signal) {
      expected[0]!.push(a)
      expected[1]!.push(b)
      ;[a, b] = [b * 0.5 + sample, a - 0.25]
    }
    expect(start(source).play(signal)).toEqual(expected)
  })

  test.each([
    [1e-30, 1e-30],
    [-1e-30, -1e-30],
    [9.999999e-31, 0],
    [-9.999999e-31, 0],
    [5e-324, 0],
    [-0, 0],
    [0.5, 0.5],
    [Infinity, Infinity],
    [-Infinity, -Infinity],
    [NaN, NaN],
  ])('stores %p as %p', (written, stored) => {
    const { step } = startExports('const z = createZbuf(); z.write(in[0]); out[0] = z.read();')
    step(written)
    expect(step(0)).toBe(stored)
  })

  test('lets feedback decay to exactly 0', () => {
    const { step } = startExports('const z = createZbuf(); const y = in[0] + z.read() * 0.5; z.write(y); out[0] = y;')
    step(1)
    let last = 1
    let steps = 0
    for (let y = step(0); y !== 0; y = step(0)) {
      last = y
      steps++
    }
    // 2^-99 is the last power above the threshold, and is halved once more on its way out.
    expect([last, steps]).toEqual([2 ** -100, 100])
  })

  test('is cleared by init and by reset, which keeps the params', () => {
    const { patch, step } = startExports(`
      const p = createParam(0, 10, 1);
      const z = createZbuf();
      z.write(z.read() + p);
      out[0] = z.read();`)
    patch.setParam(0, 2)
    expect([step(0), step(0), step(0)]).toEqual([0, 2, 4])
    patch.reset()
    expect([step(0), step(0), step(0)]).toEqual([0, 2, 4])
    patch.init(48000)
    expect([step(0), step(0), step(0)]).toEqual([0, 1, 2])
  })

  test('gives its initial value until the first written one arrives, again after init and reset', () => {
    const { patch, step } = startExports('const z = createZbuf(0.5 * 3); z.write(in[0]); out[0] = z.read();')
    expect([step(7), step(8)]).toEqual([1.5, 7])
    patch.reset()
    expect([step(7), step(8)]).toEqual([1.5, 7])
    patch.init(48000)
    expect([step(7), step(8)]).toEqual([1.5, 7])
  })

  test('takes its initial value, flushed if it is tiny, into feedback', () => {
    const grow = (initial: string) => {
      const { step } = startExports(`const z = createZbuf(${initial}); out[0] = z.read(); z.write(z.read() * 2);`)
      return [step(0), step(0), step(0)]
    }
    expect(grow('-1')).toEqual([-1, -2, -4])
    expect(grow('1e-30')).toEqual([1e-30, 2e-30, 4e-30])
    expect(grow('9e-31')).toEqual([0, 0, 0])
  })

  test('keeps NaN until a reset', () => {
    const { patch, step } = startExports('const z = createZbuf(); z.write(z.read() * 0.5 + in[0]); out[0] = z.read();')
    step(NaN)
    for (let i = 0; i < 1000; i++) expect(step(1)).toBeNaN()
    patch.reset()
    expect([step(1), step(1), step(1)]).toEqual([0, 1, 1.5])
  })

  describe('in a one-pole lowpass', () => {
    const source = `
      const cutoff = createParam(20, 20000, 1000);
      const z = createZbuf();

      const w = 2 * pi * cutoff / samplerate;
      const g = w / (1 + w);

      const y = z.read() + g * (in[0] - z.read());
      z.write(y);
      out[0] = y;`

    test.each([44100, 48000])('gives what a direct computation does at %d Hz', (sampleRate) => {
      const { instance, play } = start(source, sampleRate)
      let y = 0
      const compute = (cutoff: number) => {
        const w = (2 * Math.PI * cutoff) / sampleRate
        const g = w / (1 + w)
        return Array.from(signal, (sample) => (y = y + g * (sample - y)))
      }
      expect(play(signal)).toEqual([compute(1000)])
      instance.setParam(0, 50)
      expect(play(signal)).toEqual([compute(50)])
    })

    /** The level of a sine after the filter, relative to the one before it. */
    function measureGain(cutoff: number, frequency: number): number {
      const { instance, play } = start(source)
      instance.setParam(0, cutoff)
      // One second holds whole periods, so the sums below pick out the frequency alone.
      const length = 48000
      const phase = (i: number) => (2 * Math.PI * frequency * i) / length
      const sine = Float32Array.from({ length }, (_, i) => Math.sin(phase(i)))
      play(sine)
      const [output] = play(sine)
      const real = output!.reduce((sum, sample, i) => sum + sample * Math.cos(phase(i)), 0)
      const imaginary = output!.reduce((sum, sample, i) => sum + sample * Math.sin(phase(i)), 0)
      return Math.hypot(real, imaginary) / (length / 2)
    }

    /** From the transfer function g / (1 - (1 - g) / z) on the unit circle. */
    function expectedGain(cutoff: number, frequency: number): number {
      const w = (2 * Math.PI * cutoff) / 48000
      const angle = (2 * Math.PI * frequency) / 48000
      return w / Math.hypot(1 + w - Math.cos(angle), Math.sin(angle))
    }

    const decibels = (gain: number) => 20 * Math.log10(gain)

    test.each([
      [100, 100],
      [1000, 20],
      [1000, 1000],
      [1000, 10000],
      [20000, 20000],
    ])('has the expected gain with the cutoff at %d Hz for %d Hz', (cutoff, frequency) => {
      expect(measureGain(cutoff, frequency)).toBeCloseTo(expectedGain(cutoff, frequency), 6)
    })

    test('passes low frequencies, is about 3 dB down at the cutoff and falls from there', () => {
      expect(decibels(measureGain(1000, 20))).toBeCloseTo(0, 2)
      expect(decibels(measureGain(100, 100))).toBeCloseTo(-3.04, 1)
      expect(decibels(measureGain(1000, 1000))).toBeCloseTo(-3.28, 1)
      expect(decibels(measureGain(1000, 10000))).toBeLessThan(-17)
    })
  })
})

test('a triangle oscillator with clipped peaks gives what a direct computation does', () => {
  const source = `
    const frequency = createParam(20, 2000, 220);
    const phase = createZbuf();

    const next = phase.read() + frequency / samplerate;
    phase.write(fract(next));

    const triangle = 1 - 4 * abs(phase.read() - 0.5);
    out[0] = clamp(triangle, -0.5, 0.5) * 0.3;`
  let phase = 0
  const expected = Array.from({ length: blockSize }, () => {
    const triangle = 1 - 4 * Math.abs(phase - 0.5)
    phase = (phase + 220 / 8000) % 1
    return Math.max(-0.5, Math.min(0.5, triangle)) * 0.3
  })
  expect(run(source, 8000)).toEqual([expected])
  expect([Math.min(...expected), Math.max(...expected)]).toEqual([-0.15, 0.15])
})

test('a square wave has the width it is given', () => {
  const source = `
    const frequency = createParam(20, 2000, 220);
    const width = createParam(0.05, 0.95, 0.5);
    const phase = createZbuf();
    phase.write(fract(phase.read() + frequency / samplerate));
    out[0] = (phase.read() < width ? 1 : -1) * 0.2;`
  let phase = 0
  const expected = Array.from({ length: blockSize }, () => {
    const sample = (phase < 0.5 ? 1 : -1) * 0.2
    phase = (phase + 220 / 8000) % 1
    return sample
  })
  expect(run(source, 8000)).toEqual([expected])
  expect(new Set(expected)).toEqual(new Set([0.2, -0.2]))
})

test('a gate passes what is above its threshold', () => {
  const source = `
    const threshold = createParam(0, 1, 0.1);
    out[0] = in[0] * (abs(in[0]) > threshold);`
  expect(run(source)).toEqual([Array.from(left, (sample) => sample * (Math.abs(sample) > 0.1 ? 1 : 0))])
})

test('a sine oscillator gives a sine', () => {
  const source = `
    const frequency = createParam(20, 2000, 220);
    const phase = createZbuf();
    phase.write(fract(phase.read() + frequency / samplerate));
    out[0] = sin(2 * pi * phase.read()) * 0.3;`
  const [output] = run(source)
  output!.forEach((sample, i) => expect(sample).toBeCloseTo(Math.sin((2 * Math.PI * 220 * i) / 48000) * 0.3, 13))
})

test.each([
  ['a += b;', 'a = a + b;'],
  ['a++;', 'a = a + 1;'],
  ['a--;', 'a -= 1;'],
  ['a -= b - 1;', 'a = a - (b - 1);'],
  ['a *= b + 1;', 'a = a * (b + 1);'],
  ['a /= fract(b) * sin(a);', 'a = a / (fract(b) * sin(a));'],
])('%j compiles to the same bytes as %j', (short, long) => {
  const [a, b] = [short, long].map((statement) => compile(`let a = in[0]; let b = in[1]; ${statement} out[0] = a;`).patch!)
  expect(a!.bytes).toEqual(b!.bytes)
})

test('a warning does not keep a patch from compiling', () => {
  const source = 'let a = 1;\nout[0] = 1;'
  const { patch, diagnostics } = compile(source)
  expect(WebAssembly.validate(patch!.bytes)).toBe(true)
  expect(describeDiagnostics(source, diagnostics)).toEqual(['warning 1:5 [a] "a" is never read'])
})

describe('isSamePatch', () => {
  const source = 'const gain = createParam(0, 1, 0.5);\nconst a = 2;\nout[0] = in[0] * gain * a;'
  const compare = (other: string) => isSamePatch(compile(source).patch!, compile(other).patch!)

  test.each([
    ['nothing', source],
    ['spaces and comments', `// A comment\n${source.replaceAll(' * ', '*')}\n`],
    ['the name of a variable', source.replace('const a', 'const b').replace('* a', '* b')],
    ['how a constant is written', source.replace('= 2', '= 1 + 1')],
  ])('is true if what changes is %s', (_, other) => {
    expect(compare(other)).toBe(true)
  })

  test.each([
    ['a number', source.replace('= 2', '= 3')],
    ['an output', source.replace('out[0]', 'out[1]')],
    ['an input', source.replace('in[0]', 'in[1]')],
    ['whether an output is heard', source.replace('out[0]', 'cv.a')],
    ['the name of a param', source.replaceAll('gain', 'level')],
    ['the range of a param', source.replace('0, 1,', '0, 2,')],
    ['the default of a param', source.replace('0.5', '0.25')],
    ['the middle of a param', source.replace('0.5', '0.5, { mid: 0.1 }')],
    ['the steps of a param', source.replace('0.5', '0.5, { step: 0.1 }')],
    ['the number of params', `const other = createParam(0, 1, 0);\n${source}`],
  ])('is false if what changes is %s', (_, other) => {
    expect(compare(other)).toBe(false)
  })
})

describe('errors', () => {
  test.each([
    ['out[0] = in[0] # 1', ['error 1:16 [#] Unexpected character "#"']],
    ['out[0] = gain', ['error 1:14 [] Expected ";" at the end of the statement']],
    ['out[0] = 1;\nout[1] = gain;', ['error 2:10 [gain] Unknown name "gain"']],
  ])('%j gives no patch and only the errors of the first stage with any', (source, errors) => {
    const { patch, diagnostics } = compile(source)
    expect(patch).toBeNull()
    expect(describeDiagnostics(source, diagnostics)).toEqual(errors)
  })

  test('never throw, however deep the nesting of brackets', () => {
    const nested = (depth: number) => `out[0] = ${'in['.repeat(depth)}0${']'.repeat(depth)};`
    const tooDeep = 'Statement has more than 1000 operators, parentheses and brackets'
    const notConstant = 'A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'
    expect(compile(nested(499)).diagnostics.map(({ message }) => message)).toEqual([notConstant])
    expect(compile(nested(100000)).diagnostics.map(({ message }) => message)).toEqual([tooDeep])
  })

  test('never throw, whatever the source', () => {
    const pieces = ['out', 'in', '[', ']', '0', '31', '1e999', '=', '*', '+', '-', '/', '<', '<=', '==', '!=', '&&', '||', '!', '?', ':', '(', ')', ',', 'let', 'const', 'a', 'pi', 'samplerate', 'createParam', 'createParam(0, 1, 0)', 'createZbuf', 'createZbuf()', 'createZbuf(1)', 'createDelay', 'createDelay(', 'createDelay(9)', 'abs', 'abs(', 'floor(1.5)', 'min(', 'max(1, 2)', 'clamp(', 'clamp(1, 2, 3)', 'fract(', 'wrap(', 'lerp(', 'mapRange(', 'sin(', 'cos(2)', 'exp(', 'tanh(1)', 'log(0)', 'pow(', 'pow(2, 3)', 'msToSamples(', 'samplesToSec(1)', 'hzToPhase(', 'hzToRadians(1)', '.', 'a.read()', 'a.read(', 'a.write(', '{', '}', '{ a: 1 }', 'a:', '.a', 'fn f(a) {', 'fn f({ a = 1 }) {', 'fn(a) {', 'fn(a) =>', '=>', '[1, a]', 'a[0]', '.length', 'for (let a = 0; a < 2; a++)', 'for (const a of [1, 2]) {', 'for (', 'a < 2;', 'a++', 'of', 'f(1)(', 'a.f(tanh)', 'const a = fn(a) { return a; };', 'f(', 'return', ';', '\n', '//', '\ud800', '🎵', ' ']
    let seed = 1
    for (let i = 0; i < 20000; i++) {
      let source = ''
      for (let length = i % 12; length > 0; length--) {
        seed = (seed * 48271) % 2147483647
        source += pieces[seed % pieces.length]
      }
      const { patch, diagnostics } = compile(source)
      if (patch) expect(WebAssembly.validate(patch.bytes)).toBe(true)
      else expect(diagnostics.length).toBeGreaterThan(0)
    }
  })
})
