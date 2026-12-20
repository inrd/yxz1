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
function findError(name: 'exp' | 'log', ...args: number[][]): number {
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
