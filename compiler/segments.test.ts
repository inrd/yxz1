import { describe, expect, test } from 'bun:test'
import type { PatchExports } from '../runtime/abi'
import { check } from './checker'
import { compile } from './compile'
import { tokenize } from './lexer'
import { parse } from './parser'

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
    // What the patch keeps comes before.
    const start = memory.grow(1) * 65536
    new Float64Array(memory.buffer, start).set([0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0])
    process(start, start + 14 * 8, 14)
    expect(Array.from(new Float64Array(memory.buffer, start + 14 * 8, 14))).toEqual([0, 0, 0, 0.5, 1, 0.75, 0.5, 0, 0.5, 1, 0.75, 0.5, 0.25, 0])
  })

  test('can be very many', () => {
    const count = 5000
    const shape = Array.from({ length: count }, (_, i) => `, 1, ${i + 1}`).join('')
    expect(compute(`segments(in[0], 0${shape})`, [0, 0.5, 1234.5, count - 0.25, count + 1])).toEqual([0, 0.5, 1234.5, count - 0.25, count])
  })
})

/** What a level from 0 to 1 is on the way there, from 0 at the start to 1 at the end. Not for an amount of 0. */
const bend = (x: number, amount: number) => Math.expm1(-amount * x) / Math.expm1(-amount)

const findGreatest = (values: number[]) => values.reduce((greatest, value) => Math.max(greatest, value), -Infinity)

describe('curves', () => {
  const steps = 1000
  const at = Array.from({ length: steps + 1 }, (_, i) => i)
  const ranges = [[0, 1], [1, 0], [0.3, -1.7], [-0.5, 2]] as const

  test.each([0.001, 0.1, 1, 5, 30, 200])('bend by an amount of %d or the opposite, whether they rise or fall', (size) => {
    for (const amount of [size, -size]) {
      for (const [from, to] of ranges) {
        const values = compute(`segments(in[0], ${from}, ${steps}, curve(${to}, ${amount}))`, at)
        const errors = values.map((value, i) => Math.abs(value - (from + (to - from) * bend(i / steps, amount))))
        expect(findGreatest(errors)).toBeLessThan(1e-15)
      }
    }
  })

  test('are fast at first with a positive amount, and slow with a negative one', () => {
    for (const [from, to] of ranges) {
      const middle = (amount: number) => (compute(`segments(in[0], ${from}, 2, curve(${to}, ${amount}))`, [1])[0]! - from) / (to - from)
      expect(middle(5)).toBeGreaterThan(0.9)
      expect(middle(-5)).toBeLessThan(0.1)
    }
  })

  test('give these exact bits, as every backend has to', () => {
    expect(compute('segments(in[0], 0, 10, curve(1, 5), 10, curve(0, -3))', [1, 5, 9, 11, 15, 19])).toEqual([0.39613850050808724, 0.9241418199787564, 0.9955992987691912, 0.981668904103455, 0.8175744761936437, 0.27276178916350635])
  })

  test('are the straight line, bit for bit, with an amount of 0 or one that makes no difference', () => {
    for (const amount of ['0', '-0', '5e-324', '-1e-300', '1e-18']) {
      for (const [from, to] of ranges) {
        expect(compute(`segments(in[0], ${from}, 99.7, curve(${to}, ${amount}))`, times)).toEqual(
          compute(`segments(in[0], ${from}, 99.7, ${to})`, times),
        )
      }
    }
  })

  test('pass smoothly through an amount of 0', () => {
    const x = 0.3
    const sizes = Array.from({ length: 2001 }, (_, i) => 10 ** (-20 + i / 100))
    for (const sign of [1, -1]) {
      const amounts = sizes.map((size) => size * sign)
      const values = compute('segments(in[0], 0, 1, curve(1, in[1]))', amounts.map(() => x), amounts)
      // The first terms of the series around 0, which are enough up to about 1e-5.
      values.forEach((value, i) => {
        const amount = amounts[i]!
        if (Math.abs(amount) > 1e-5) return
        const expected = x + (x * (1 - x) * amount) / 2 + (x * (1 - x) * (1 - 2 * x) * amount ** 2) / 12
        expect(Math.abs(value - expected)).toBeLessThan(3e-16)
      })
      values.slice(1).forEach((value, i) => expect((value - values[i]!) * sign).toBeGreaterThanOrEqual(-2e-16))
    }
  })

  test('reach every level exactly at the end of their segments, and hold it between two that are the same', () => {
    const lengths = [0.1, 0.7, 1 / 3, 44.1, 1e-3, 1e5]
    for (const amount of [0, 1e-10, 5, -5, 700, -700, Infinity, -Infinity]) {
      for (const attack of lengths) {
        for (const decay of lengths) {
          const at = [0, attack, attack + decay, attack + decay + 0.3]
          const inputs = [attack, decay, amount].map((value) => at.map(() => value))
          const shape = '0.1, in[1], curve(0.7, in[3]), in[2], curve(-1.3, in[3]), 0.3, curve(1 / 3, in[3])'
          expect(compute(`segments(in[0], ${shape})`, at, ...inputs)).toEqual([0.1, 0.7, -1.3, 1 / 3])
        }
      }
      const amounts = at.map(() => amount)
      expect(new Set(compute('segments(in[0], 0.7, 999.7, curve(0.7, in[1]))', at, amounts))).toEqual(new Set([0.7]))
    }
  })

  test('never go backwards or beyond their levels', () => {
    for (const size of [0, 1e-17, 1e-9, 0.5, 5, 50, 700, 1e300, Infinity]) {
      for (const amount of [size, -size]) {
        for (const [from, to] of ranges) {
          const direction = Math.sign(to - from)
          const values = compute(`segments(in[0], ${from}, ${steps}, curve(${to}, in[1]))`, at, at.map(() => amount))
          const progress = values.map((value) => (value - from) * direction)
          expect(progress.every((value, i) => value >= (progress[i - 1] ?? 0) && value <= (to - from) * direction)).toBe(true)
        }
      }
    }
  })

  test('limit the amount to 700, infinities included', () => {
    for (const sign of [1, -1]) {
      const [atLimit, ...beyond] = [700, 701, 1e5, 1e300, Infinity].map((size) =>
        compute('segments(in[0], 0, 1000, curve(1, in[1]))', at, at.map(() => size * sign)),
      )
      for (const values of beyond) expect(values).toEqual(atLimit!)
      expect(sign > 0 ? atLimit![60] : atLimit![940]).toBeCloseTo(sign > 0 ? 1 : 0, 15)
    }
  })

  test('give NaN for an amount of NaN, only in their segment', () => {
    expect(compute('segments(in[0], 0, 4, curve(1, 0 / 0), 4, 0)', [-1, 0, 2, 4, 6, 9])).toEqual([0, NaN, NaN, 1, 0.5, 0])
    const values = compute('segments(in[0], 0, 4, curve(1, 5), 4, curve(0, in[1]), 4, curve(1, -5))', [2, 4, 6, 8, 10, Infinity, NaN], Array(7).fill(NaN))
    expect(values.map(Number.isNaN)).toEqual([false, true, true, false, false, false, true])
  })

  test('keep what segments do before the start, at the end and where a length is 0 or negative', () => {
    const shape = '0.5, 0, curve(1, 5), 4, curve(0, 5), -3, curve(0.25, -5)'
    expect(compute(`segments(in[0], ${shape})`, [-Infinity, -1, 0, 4, 5, Infinity, NaN])).toEqual([0.5, 0.5, 1, 0.25, 0.25, 0.25, NaN])
    expect(compute('segments(in[0], 0.5, 1 / 0, curve(1, 5))', [0, 1e300, Infinity])).toEqual([0.5, 0.5, 1])
  })

  test('mix with straight segments, which stay as they are', () => {
    const at = Array.from({ length: 161 }, (_, i) => i / 4)
    const mixed = compute('segments(in[0], 0, 10, 1, 10, curve(0.2, 4), 10, 0.7, 10, curve(0, -2))', at)
    const straight = compute('segments(in[0], 0, 10, 1, 10, 0.2, 10, 0.7, 10, 0)', at)
    at.forEach((t, i) => {
      if (t <= 10 || (t >= 20 && t <= 30) || t >= 40) expect(mixed[i]).toBe(straight[i]!)
      else if (t < 20) expect(mixed[i]).toBeCloseTo(1 - 0.8 * bend((t - 10) / 10, 4), 14)
      else expect(mixed[i]).toBeCloseTo(0.7 - 0.7 * bend((t - 30) / 10, -2), 14)
    })
  })

  test('take an amount, lengths and levels that change on every sample', () => {
    const count = 2000
    const signal = (seed: number) => Array.from({ length: count }, (_, i) => Math.sin(i * i + seed) * 10)
    const [t, first, attack, peak, decay, last, a, b] = [1, 2, 3, 4, 5, 6, 7, 8].map(signal)
    const doubled = t!.map((value) => value * 2)
    const names = 'in[1], in[2], curve(in[3], in[6]), in[4], curve(in[5], in[7])'
    const values = compute(`segments(in[0], ${names})`, doubled, first!, attack!, peak!, decay!, last!, a!, b!)
    values.forEach((value, i) => {
      const [start, middle, end] = [0, Math.max(attack![i]!, 0), Math.max(attack![i]!, 0) + Math.max(decay![i]!, 0)]
      const time = doubled[i]!
      const follow = (from: number, to: number, x: number, amount: number) => from + (to - from) * bend(x, amount)
      const expected =
        time < start
          ? first![i]!
          : time < middle
            ? follow(first![i]!, peak![i]!, time / middle, a![i]!)
            : time < end
              ? follow(peak![i]!, last![i]!, (time - middle) / (end - middle), b![i]!)
              : last![i]!
      expect(Math.abs(value - expected)).toBeLessThan(1e-13)
    })
  })

  test('are a constant expression if all values are constant, with the same bits as on every sample', () => {
    const amounts = ['0', '1e-18', '1e-9', '0.3', '5', '-5', '700', '-1 / 0', '0 / 0']
    const ts = ['-1', '0', '0.1', '3', '5', '7.35', '24.9', '25', '1 / 0', '0 / 0']
    for (const amount of amounts) {
      const outputs = ts.map(
        (t, i) => `
          let t${i} = ${t};
          const a${i} = segments(${t}, 0.1, 5, curve(0.7, ${amount}), 20, curve(-0.3, 2));
          out[${2 * i}] = segments(t${i}, 0.1, 5, curve(0.7, a), 20, curve(-0.3, b));
          out[${2 * i + 1}] = a${i};`,
      )
      const { patch, diagnostics } = compile(`let a = ${amount}; let b = 2; ${outputs.join('')}`)
      expect(diagnostics).toEqual([])
      const { memory, init, process } = new WebAssembly.Instance(new WebAssembly.Module(patch!.bytes)).exports as unknown as PatchExports
      init(48000)
      memory.grow(1)
      process(0, 0, 1)
      const values = new Float64Array(memory.buffer, 0, 2 * ts.length)
      ts.forEach((t, i) => expect([amount, t, values[2 * i + 1]]).toEqual([amount, t, values[2 * i]]))
    }
    const { patch, diagnostics } = compile('out[segments(4, 0, 4, curve(2, 5))] = 1;')
    expect(diagnostics).toEqual([])
    expect(patch!.channels.outputs).toBe(3)
  })

  test('take an amount that depends on the sample rate, and one from a param', () => {
    const at = [0, 1, 2, 3, 4]
    const expected = compute('segments(in[0], 0, 4, curve(1, 3))', at)
    expect(compute('segments(in[0], 0, 4, curve(1, samplerate / 16000))', at)).toEqual(expected)
    const { patch } = compile('const a = createParam(-5, 5, 3); out[0] = segments(in[0], 0, 4, curve(1, a));')
    const { memory, init, process, setParam } = new WebAssembly.Instance(new WebAssembly.Module(patch!.bytes)).exports as unknown as PatchExports
    init(48000)
    memory.grow(1)
    const signals = new Float64Array(memory.buffer)
    signals.set(at)
    process(0, 40, 5)
    expect(Array.from(signals.subarray(5, 10))).toEqual(expected)
    setParam(0, -3)
    process(0, 40, 5)
    expect(Array.from(signals.subarray(5, 10))).toEqual(compute('segments(in[0], 0, 4, curve(1, -3))', at))
  })

  test('cost nothing where there are none', () => {
    const { ir } = check(parse(tokenize('out[0] = segments(in[0], 0, in[1], 1, 20, 0);', []), []), [])
    // For each segment its end, its level if that is computed, and the value so far.
    expect(ir.locals.length).toBe(4)
    expect(JSON.stringify(ir)).not.toContain('powerOfTwo')
  })

  test('can be very many', () => {
    const count = 900
    const shape = Array.from({ length: count }, (_, i) => `, 1, curve(${i + 1}, ${i % 7})`).join('')
    const values = compute(`segments(in[0], 0${shape})`, [0, 500, 234.5, count - 1, count + 1])
    expect(values[2]).toBeCloseTo(234 + bend(0.5, 234 % 7), 12)
    expect(values.filter((_, i) => i !== 2)).toEqual([0, 500, count - 1, count])
  })
})
