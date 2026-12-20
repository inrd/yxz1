import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import type { IrExpression, IrPatch } from './ir'
import { compile, isSamePatch } from './compile'
import { generateWasm } from './wasm-backend'

const blockSize = 128

/** Starts a patch. `play` takes one array per input channel and returns one per output channel, all in one piece. */
function start(source: string, sampleRate = 48000) {
  const { patch, diagnostics } = compile(source)
  expect(diagnostics).toEqual([])
  return startModule(patch!, sampleRate)
}

function startModule({ bytes, channels }: Pick<IrPatch, 'channels'> & { bytes: Uint8Array<ArrayBuffer> }, sampleRate = 48000) {
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels }, sampleRate, blockSize)
  const play = (...inputs: Float32Array[]) => {
    const outputs = Array.from({ length: channels.outputs }, () => [] as number[])
    for (let i = 0; i < inputs[0]!.length; i += blockSize) {
      const block = instance.process(inputs.map((input) => input.subarray(i, i + blockSize)))
      outputs.forEach((output, channel) => {
        for (const sample of block[channel]!) output.push(sample)
      })
    }
    return outputs
  }
  return { instance, play }
}

/** Different on every sample, and never 0. */
const createSignal = (blocks: number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => Math.sin(i * i) + 2)
const signal = createSignal(8)

/** What was written a whole number of samples before each one. */
const shift = (written: ArrayLike<number>, time: number) =>
  Array.from(written, (_, i) => (i >= time ? written[i - time]! : 0))

/** The same for any time, with a straight line between two samples. */
function readAt(written: ArrayLike<number>, position: number, time: number): number {
  const whole = Math.floor(time)
  const [value, next] = [written[position - whole] ?? 0, written[position - whole - 1] ?? 0]
  return time === whole ? value : value * (1 - (time - whole)) + next * (time - whole)
}

describe('a delay', () => {
  test.each([1, 2, 3, 127, 128, 129, 500])('gives what was written %d samples ago', (time) => {
    expect(start(`const d = createDelay(500); d.write(in[0]); out[0] = d.read(${time});`).play(signal)).toEqual([
      shift(signal, time),
    ])
  })

  test.each([1, 2, 3, 4, 5, 7, 8, 9, 1000, 1024, 1025])('reaches back to its maximum of %d, over many turns of the buffer', (maximum) => {
    const long = createSignal(40)
    expect(start(`const d = createDelay(${maximum}); d.write(in[0]); out[0] = d.read(${maximum}); out[1] = d.read(1);`).play(long)).toEqual([
      shift(long, maximum),
      shift(long, 1),
    ])
  })

  test('does the same as a zbuf at a time of 1', () => {
    const declare = (create: string, read: string) =>
      start(`const a = ${create}; const y = in[0] - ${read} * 0.9; a.write(y); out[0] = y; out[1] = ${read};`).play(signal)
    expect(declare('createDelay(1)', 'a.read(1)')).toEqual(declare('createZbuf()', 'a.read()'))
  })

  test('reads the same before and after the write, which takes the value at its place', () => {
    const read = (channel: number) => `out[${channel}] = d.read(7); out[${channel + 1}] = d.read(8);`
    const source = `const d = createDelay(8); let a = in[0]; ${read(0)} d.write(a); a = 5; ${read(2)}`
    const expected = [shift(signal, 7), shift(signal, 8)]
    expect(start(source).play(signal)).toEqual([...expected, ...expected])
  })

  test('can be read at a time that changes on every sample', () => {
    const times = Float32Array.from(signal, (_, i) => 1 + ((i * 37) % 300))
    const expected = Array.from(signal, (_, i) => signal[i - times[i]!] ?? 0)
    expect(start('const d = createDelay(300); d.write(in[0]); out[0] = d.read(in[1]);').play(signal, times)).toEqual([expected])
  })

  test('limits the time to the range from 1 to the maximum', () => {
    const read = (time: string) => start(`const d = createDelay(50); d.write(in[0]); out[0] = d.read(${time});`).play(signal)[0]
    for (const time of ['0.999', '0', '-0', '-1', '-1e300', '-1 / 0']) expect(read(time)).toEqual(shift(signal, 1))
    for (const time of ['50', '50.0001', '51', '64', '65', '4294967297', '1e300', '1 / 0']) expect(read(time)).toEqual(shift(signal, 50))
  })

  test('limits times that change too, and gives NaN for NaN without any trace', () => {
    const times = [NaN, Infinity, -Infinity, 2 ** 31, 2 ** 32 + 3, -(2 ** 31), 1e30, 0, 5]
    const changing = Float32Array.from(signal, (_, i) => times[i % times.length]!)
    const [read, other] = start('const d = createDelay(20); d.write(in[0]); out[0] = d.read(in[1]); out[1] = d.read(3);').play(signal, changing)
    expect(read).toEqual(
      Array.from(changing, (time, i) => (Number.isNaN(time) ? NaN : (signal[i - Math.min(Math.max(time, 1), 20)] ?? 0))),
    )
    expect(other).toEqual(shift(signal, 3))
  })

  test('gives NaN for a constant NaN as the time', () => {
    const [output] = start('const d = createDelay(9); d.write(in[0]); out[0] = d.read(0 / 0);').play(signal)
    expect(output!.every(Number.isNaN)).toBe(true)
  })

  test.each([1.5, 1.001, 2.75, 63.5, 99.9, 127.5, 128.25])('interpolates at %d samples', (time) => {
    const expected = Array.from(signal, (_, i) => readAt(signal, i, time))
    const source = `const d = createDelay(200); d.write(in[0]); out[0] = d.read(${time}); out[1] = d.read(in[1]);`
    // Rounded to f32, like every input.
    const changing = signal.map(() => time)
    expect(start(source).play(signal, changing)).toEqual([expected, Array.from(signal, (_, i) => readAt(signal, i, changing[i]!))])
  })

  test('interpolates at a time that changes on every sample', () => {
    const times = Float32Array.from(signal, (_, i) => 150 + 149 * Math.sin(i / 50))
    const expected = Array.from(signal, (_, i) => readAt(signal, i, times[i]!))
    expect(start('const d = createDelay(300); d.write(in[0]); out[0] = d.read(in[1]);').play(signal, times)).toEqual([expected])
  })

  test.each([1.5, 3.25, 4.001, 8.5, 44.1, 128.5])('reaches back to its maximum of %d, a fraction', (maximum) => {
    const expected = Array.from(signal, (_, i) => readAt(signal, i, maximum))
    const source = `const d = createDelay(${maximum}); d.write(in[0]); out[0] = d.read(${maximum}); out[1] = d.read(1e9);`
    expect(start(source).play(signal)).toEqual([expected, expected])
  })

  test('gives exactly what was written at whole times, constant or not, whatever comes next', () => {
    const values = Float32Array.from(signal, (_, i) => [Infinity, 1, NaN, -2, -Infinity, 3][i % 6]!)
    const twos = signal.map(() => 2)
    const source = 'const d = createDelay(9); d.write(in[0]); out[0] = d.read(2); out[1] = d.read(in[1]);'
    expect(start(source).play(values, twos)).toEqual([shift(values, 2), shift(values, 2)])
  })

  test('feeds itself', () => {
    const y: number[] = []
    for (const [i, sample] of signal.entries()) y.push(sample + (y[i - 100] ?? 0) * 0.5)
    const source = 'const d = createDelay(100); const y = in[0] + d.read(100) * 0.5; d.write(y); out[0] = y;'
    expect(start(source).play(signal)).toEqual([y])
  })

  test('stays apart from the other delays, zbufs and params of a patch', () => {
    const source = `
      const a = createDelay(3);
      const z = createZbuf();
      const b = createDelay(200);
      const gain = createParam(0, 1, 0.5);
      const c = createDelay(8192);
      a.write(in[0]); b.write(-in[0]); c.write(a.read(3)); z.write(b.read(200));
      out[0] = a.read(3); out[1] = b.read(200); out[2] = c.read(600); out[3] = z.read() * gain;`
    const negative = signal.map((sample) => -sample)
    expect(start(source).play(signal)).toEqual([
      shift(signal, 3),
      shift(negative, 200),
      shift(signal, 603),
      shift(negative, 201).map((sample) => sample * 0.5),
    ])
  })

  test('can stand in the time and in the value of another read', () => {
    const times = Float32Array.from(signal, (_, i) => 1 + (i % 9))
    const source = 'const t = createDelay(9); const d = createDelay(9); t.write(in[1]); d.write(in[0]); out[0] = d.read(t.read(2));'
    const expected = Array.from(signal, (_, i) => signal[i - Math.max(times[i - 2] ?? 0, 1)] ?? 0)
    expect(start(source).play(signal, times)).toEqual([expected])
  })

  test('is emptied by a reset, which keeps the params', () => {
    const source = `
      const gain = createParam(0, 4, 1);
      const a = createDelay(10); const b = createDelay(1000);
      a.write(in[0]); b.write(in[0]);
      out[0] = a.read(10) * gain; out[1] = b.read(1000);`
    const { instance, play } = start(source)
    instance.setParam(0, 2)
    const first = play(signal)
    expect(first).toEqual([shift(signal, 10).map((sample) => sample * 2), shift(signal, 1000)])
    expect(play(signal)).not.toEqual(first)
    instance.reset()
    expect(play(signal)).toEqual(first)
  })

  test('stores tiny values as 0, and infinities and NaN as they are', () => {
    const values = Float32Array.from(signal, (_, i) => [1e-31, -1e-31, 2e-30, Infinity, -Infinity, NaN][i % 6]!)
    const [output] = start('const d = createDelay(1); d.write(in[0]); out[0] = d.read(1);').play(values)
    expect(output!.slice(1, 7)).toEqual([0, 0, values[2]!, Infinity, -Infinity, NaN])
  })

  test('can be as long as all delays may be together', () => {
    const { play } = start('const d = createDelay(1e7); d.write(in[0]); out[0] = d.read(1e7); out[1] = d.read(1000);')
    expect(play(signal)).toEqual([shift(signal, 1e7), shift(signal, 1000)])
  })

  test('makes a patch a different one if its maximum changes', () => {
    const create = (maximum: number) => compile(`const d = createDelay(${maximum}); d.write(in[0]); out[0] = d.read(5);`).patch!
    expect(isSamePatch(create(100), create(100))).toBe(true)
    expect(isSamePatch(create(100), create(200))).toBe(false)
  })
})

test('no time that the IR can contain leads outside of the buffer', () => {
  const constant = (value: number): IrExpression => ({ kind: 'constant', type: 'sample', value })
  const times = [NaN, Infinity, -Infinity, 0, -1, 17, 2 ** 31, -(2 ** 31), 2 ** 32, 1e300]
  const ir: IrPatch = {
    channels: { inputs: 0, outputs: times.length },
    params: [],
    fixedValues: [],
    locals: [],
    states: [],
    // The ones around it are full of other values.
    delays: [16, 16, 16].map((maximum) => ({ type: 'sample', maximum })),
    body: [
      ...times.map((time, channel) => {
        const value: IrExpression = { kind: 'readDelay', type: 'sample', delay: 1, time: constant(time) }
        return { kind: 'setOutput', channel, value } as const
      }),
      ...[7, 1, 7].map((value, delay) => ({ kind: 'writeDelay', delay, value: constant(value) }) as const),
    ],
  }
  const { play } = startModule({ bytes: generateWasm(ir), channels: ir.channels })
  for (const output of play(signal)) expect(output.slice(16).every((sample) => sample === 1)).toBe(true)
})
