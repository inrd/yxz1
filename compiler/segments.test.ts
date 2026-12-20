import { describe, expect, test } from 'bun:test'
import type { PatchExports } from '../runtime/abi'
import { compile } from './compile'

/** Computes an expression from f64 inputs, one array per channel, which go through no conversion. */
function compute(expression: string, ...inputs: number[][]): number[] {
  const { patch, diagnostics } = compile(`out[0] = ${expression};`)
  expect(diagnostics).toEqual([])
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(patch!.bytes))
  const { memory, init, process } = exports as unknown as PatchExports
  init(48000)
  const count = inputs[0]!.length
  const outPtr = inputs.length * count * 8
  memory.grow(Math.ceil((outPtr + count * 8) / 65536))
  new Float64Array(memory.buffer).set(inputs.flat())
  process(0, outPtr, count)
  return Array.from(new Float64Array(memory.buffer, outPtr, count))
}

/** The same, computed directly: walks along the segments until the time is reached. */
function follow(t: number, first: number, ...rest: number[]): number {
  if (Number.isNaN(t)) return NaN
  if (t < 0) return first
  let [start, level] = [0, first]
  for (let i = 0; i < rest.length; i += 2) {
    const end = start + Math.max(rest[i]!, 0)
    const next = rest[i + 1]!
    if (t < end) return level + (next - level) * ((t - start) / (end - start))
    ;[start, level] = [end, next]
  }
  return level
}

/** From before the start to after the end of every shape here, in steps of a quarter. */
const times = [...Array.from({ length: 400 }, (_, i) => (i - 40) / 4), -0, -1e300, 1e300, Infinity, -Infinity, NaN]

describe('segments', () => {
  test.each([
    [[0, 10, 1]],
    [[1, 10, 0]],
    [[0, 5, 1, 20, 0]],
    [[0.3, 7.3, -1.7, 0.1, 2, 12.9, 0.7]],
    [[0, 3, 1, 4, 0.5, 10, 0.5, 8.5, 0]],
    [[0, 0, 1, 10, 0]],
    [[0, 5, 1, 0, 0.5, 10, 0]],
    [[0, 5, 1, 10, 0.25, 0, 0]],
    [[0, 0, 1, 0, 2, 0, 3, 5, 4, 0, 0, 0, 1]],
    [[0, 0, 1]],
    [[0, -5, 1, 10, 0]],
    [[0, 5, 1, -5, 0.5, 10, 0]],
    [[0, 0.1, 1, 0.2, 2, 0.7, 3]],
    [[0, 5, 1, Infinity, 0, 5, 3]],
    [[0, 1e-300, 1, 1e300, 0]],
    [Array.from({ length: 41 }, (_, i) => (i % 2 === 0 ? Math.sin(i) : i / 10))],
  ])('follow the shape %j, constant or not', (shape) => {
    const expected = times.map((t) => follow(t, ...(shape as [number, ...number[]])))
    const write = (value: number) => (Number.isFinite(value) ? String(value) : '1 / 0')
    expect(compute(`segments(in[0], ${shape.map(write).join(', ')})`, times)).toEqual(expected)
    const names = shape.map((_, i) => `in[${i + 1}]`).slice(0, 31)
    if (names.length < shape.length) return
    const inputs = shape.map((value) => times.map(() => value))
    expect(compute(`segments(in[0], ${names.join(', ')})`, times, ...inputs)).toEqual(expected)
  })

  test('are straight lines from level to level', () => {
    expect(compute('segments(in[0], 0, 4, 1, 2, 0)', [-1, 0, 1, 2, 3, 4, 5, 6, 7])).toEqual([0, 0, 0.25, 0.5, 0.75, 1, 0.5, 0, 0])
  })

  test('reach every level exactly at the end of its segment', () => {
    const values = [0.1, 0.7, 1 / 3, 44.1, 1e-3, 220.5, 1e5, 13.37]
    for (const attack of values) {
      for (const decay of values) {
        const at = [0, attack, attack + decay, attack + decay + 0.3]
        expect(compute('segments(in[0], 0.1, in[1], 0.7, in[2], -1.3, 0.3, 1 / 3)', at, at.map(() => attack), at.map(() => decay))).toEqual([
          0.1, 0.7, -1.3, 1 / 3,
        ])
      }
    }
  })

  test('hold a level exactly between two that are the same', () => {
    const at = Array.from({ length: 1000 }, (_, i) => i / 10)
    for (const level of [0.7, 0.1, 1 / 3]) expect(new Set(compute(`segments(in[0], ${level}, 99.7, ${level})`, at))).toEqual(new Set([level]))
  })

  test('jump at once where the length is 0 or negative', () => {
    for (const length of ['0', '-0', '-3', '-1 / 0']) {
      expect(compute(`segments(in[0], 0, ${length}, 1, 4, 0)`, [-1, -0, 0, 1, 2, 3, 4, Infinity])).toEqual([0, 1, 1, 0.75, 0.5, 0.25, 0, 0])
      expect(compute(`segments(in[0], 0, 2, 1, ${length}, 0.5)`, [0, 1, 1.75, 2, 3])).toEqual([0, 0.5, 0.875, 0.5, 0.5])
    }
  })

  test('give the last level for an infinite time and NaN for NaN', () => {
    for (const shape of ['0, 4, 1, 2, 0.5', '0.5, 0, 0.5', '0, 1 / 0, 0.5']) {
      expect(compute(`segments(in[0], ${shape})`, [Infinity, NaN])).toEqual([0.5, NaN])
    }
  })

  test('give NaN where a length or a level is NaN, and not before', () => {
    expect(compute('segments(in[0], 0, 4, 1, 0 / 0, 0, 1, 2)', [0, 2, 4, 5, Infinity])).toEqual([0, 0.5, NaN, NaN, NaN])
    expect(compute('segments(in[0], 0, 4, 1, 4, 0 / 0)', [0, 2, 5, 8])).toEqual([0, 0.5, NaN, NaN])
  })

  test('take lengths and levels that change on every sample', () => {
    const count = 2000
    const signal = (seed: number) => Array.from({ length: count }, (_, i) => Math.sin(i * i + seed) * 10)
    const [t, first, attack, peak, decay, last] = [1, 2, 3, 4, 5, 6].map(signal)
    const doubled = t!.map((value) => value * 2)
    expect(compute('segments(in[0], in[1], in[2], in[3], in[4], in[5])', doubled, first!, attack!, peak!, decay!, last!)).toEqual(
      doubled.map((value, i) => follow(value, first![i]!, attack![i]!, peak![i]!, decay![i]!, last![i]!)),
    )
  })

  test('are a constant expression if all values are constant, with the same bits as on every sample', () => {
    const shapes = ['0, 5, 1, 20, 0', '0.3, 7.3, -1.7, 0.1, 2, 12.9, 0.7', '0, 0, 1, -2, 0.3', '-0, 3, -0', '0, 1 / 0, 1', '0, 0 / 0, 1']
    for (const shape of shapes) {
      for (const t of ['-1', '-0', '0', '0.1', '3', '5', '7.35', '20.3', '1e9', '1 / 0', '-1 / 0', '0 / 0']) {
        const { patch, diagnostics } = compile(
          `let x = ${t}; const a = segments(${t}, ${shape}); out[0] = segments(x, ${shape}); out[1] = a;`,
        )
        expect(diagnostics).toEqual([])
        const { memory, init, process } = new WebAssembly.Instance(new WebAssembly.Module(patch!.bytes)).exports as unknown as PatchExports
        init(48000)
        memory.grow(1)
        process(0, 0, 1)
        const [computed, constant] = Array.from(new Float64Array(memory.buffer, 0, 2))
        expect(constant).toBe(computed!)
      }
    }
    const { patch, diagnostics } = compile('out[segments(2, 0, 4, 2)] = 1;')
    expect(diagnostics).toEqual([])
    expect(patch!.channels.outputs).toBe(2)
  })

  test('follow a timer', () => {
    const source = 'const t = createTimer(); t.restart(in[0]); out[0] = segments(t.read(), 0, 2, 1, 4, 0);'
    const { patch } = compile(source)
    const { memory, init, process } = new WebAssembly.Instance(new WebAssembly.Module(patch!.bytes)).exports as unknown as PatchExports
    init(48000)
    memory.grow(1)
    new Float64Array(memory.buffer).set([0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0])
    process(0, 14 * 8, 14)
    expect(Array.from(new Float64Array(memory.buffer, 14 * 8, 14))).toEqual([0, 0, 0, 0.5, 1, 0.75, 0.5, 0, 0.5, 1, 0.75, 0.5, 0.25, 0])
  })

  test('can be very many', () => {
    const count = 5000
    const shape = Array.from({ length: count }, (_, i) => `, 1, ${i + 1}`).join('')
    expect(compute(`segments(in[0], 0${shape})`, [0, 0.5, 1234.5, count - 0.25, count + 1])).toEqual([0, 0.5, 1234.5, count - 0.25, count])
  })
})
