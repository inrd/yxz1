import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { compile } from './compile'
import { computeCalls } from './test-utils'

const count = 20001

/** Values spread evenly over a range. */
const spread = (start: number, end: number) => Array.from({ length: count }, (_, i) => start + ((end - start) * i) / (count - 1))

const findGreatest = (values: number[]) => values.reduce((greatest, value) => Math.max(greatest, value), -Infinity)

/**
 * The greatest relative error, compared with `Math`. That has an error of its own, of up to about 2e-16.
 */
function findError(name: 'exp', ...args: number[][]): number {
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
