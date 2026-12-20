import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { compile } from './compile'

const blockSize = 128

/** Starts a patch. `play` takes one array per input channel and returns one per output channel, all in one piece. */
function start(source: string) {
  const { patch, diagnostics } = compile(source)
  expect(diagnostics).toEqual([])
  const { bytes, channels } = patch!
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels }, 48000, blockSize)
  const play = (...inputs: number[][]) => {
    const outputs = Array.from({ length: channels.outputs }, () => [] as number[])
    for (let i = 0; i < inputs[0]!.length; i += blockSize) {
      const block = instance.process(inputs.map((input) => Float32Array.from(input.slice(i, i + blockSize))))
      outputs.forEach((output, channel) => output.push(...block[channel]!))
    }
    return outputs
  }
  return { instance, play }
}

/** Fills up to a whole number of blocks with the last value. */
const extend = (values: number[], blocks = 1) =>
  Array.from({ length: blocks * blockSize }, (_, i) => values[Math.min(i, values.length - 1)]!)

/** What a timer reads, computed directly. */
function time(conditions: number[]): number[] {
  let [restarted, previous] = [-Infinity, 0]
  return conditions.map((condition, i) => {
    const read = i - restarted
    if (condition !== 0 && previous === 0) restarted = i + 1
    previous = condition
    return read
  })
}

const source = 'const timer = createTimer(); timer.restart(in[0]); out[0] = timer.read();'

describe('a timer', () => {
  test('counts the samples since the condition started to hold, from the next one on', () => {
    const [output] = start(source).play(extend([0, 0, 1, 1, 1, 0, 0, 1, 0, 1, 0]))
    const never = Infinity
    expect(output!.slice(0, 13)).toEqual([never, never, never, 0, 1, 2, 3, 4, 0, 1, 0, 1, 2])
  })

  test('starts at once if the condition holds from the first sample on', () => {
    const [output] = start(source).play(extend([1], 3))
    expect(output).toEqual([Infinity, ...Array.from({ length: 3 * blockSize - 1 }, (_, i) => i)])
    expect(start('const t = createTimer(); t.restart(1); out[0] = t.read();').play(extend([0], 3))).toEqual([output!])
  })

  test('never starts if the condition never holds', () => {
    for (const value of [0, -0]) expect(start(source).play(extend([value], 2))).toEqual([extend([Infinity], 2)])
  })

  test.each([1, -1, 0.25, 1e-40, Infinity, -Infinity, NaN])('takes %d as a condition that holds', (value) => {
    const [output] = start(source).play(extend([0, value, value, -0, value, 0]))
    expect(output!.slice(0, 7)).toEqual([Infinity, Infinity, 0, 1, 2, 0, 1])
  })

  test('does not start again while the condition changes between values that hold', () => {
    const [output] = start(source).play(extend([0, 1, NaN, -3, 1e-40, 1]))
    expect(output!.slice(0, 6)).toEqual([Infinity, Infinity, 0, 1, 2, 3])
  })

  test('gives what a direct computation does, across blocks', () => {
    const conditions = Array.from({ length: 20 * blockSize }, (_, i) => Number(Math.sin(i * i) + Math.sin(i / 100) > 1))
    expect(new Set(time(conditions)).size).toBeGreaterThan(50)
    expect(start(source).play(conditions)).toEqual([time(conditions)])
  })

  test('reads the same before and after the restart, which takes the condition at its place', () => {
    const conditions = Array.from({ length: 4 * blockSize }, (_, i) => Number(i % 50 === 7))
    const expected = time(conditions)
    expect(
      start('const t = createTimer(); let a = in[0]; out[0] = t.read(); t.restart(a); a = 1; out[1] = t.read();').play(conditions),
    ).toEqual([expected, expected])
  })

  test('gives a pulse of one sample when compared with 0', () => {
    const [output] = start('const t = createTimer(); t.restart(in[0]); out[0] = t.read() == 0;').play(extend([0, 1, 1, 0, 1, 0]))
    expect(output!.slice(0, 8)).toEqual([0, 0, 1, 0, 0, 1, 0, 0])
  })

  test('stays apart from the other timers, zbufs and delays of a patch', () => {
    const a = Array.from({ length: 4 * blockSize }, (_, i) => Number(i % 50 === 7))
    const b = Array.from({ length: 4 * blockSize }, (_, i) => Number(i % 33 < 9))
    const source = `
      const first = createTimer();
      const z = createZbuf(5);
      const second = createTimer();
      const d = createDelay(3);
      second.restart(in[1]); z.write(in[0]); d.write(in[1]); first.restart(in[0]);
      out[0] = first.read(); out[1] = second.read(); out[2] = z.read(); out[3] = d.read(3);`
    expect(start(source).play(a, b)).toEqual([time(a), time(b), [5, ...a.slice(0, -1)], [0, 0, 0, ...b.slice(0, -3)]])
  })

  test('can restart another one, and itself', () => {
    const [first, second] = start(`
      const first = createTimer();
      const second = createTimer();
      first.restart(first.read() >= 4);
      second.restart(first.read() == 2);
      out[0] = first.read();
      out[1] = second.read();`).play(extend([0]))
    expect(first!.slice(0, 12)).toEqual([Infinity, 0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 0])
    expect(second!.slice(0, 12)).toEqual([Infinity, Infinity, Infinity, Infinity, 0, 1, 2, 3, 4, 0, 1, 2])
  })

  test('has never started after a reset, and forgets the condition', () => {
    const { instance, play } = start(source)
    const ones = extend([1], 2)
    const first = play(ones)
    expect(play(ones)).not.toEqual(first)
    instance.reset()
    expect(play(ones)).toEqual(first)
    instance.reset()
    expect(play(extend([0]))).toEqual([extend([Infinity])])
  })
})
