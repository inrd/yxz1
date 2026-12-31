import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { startStatus, type PatchExports } from '../runtime/abi'
import { compile, isSamePatch } from './compile'
import type { IrExpression, IrPatch } from './ir'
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

  test.each([['50'], ['44.1'], ['msToSamples(1.7)'], ['1']])('has its maximum of %s as its length', (maximum) => {
    const read = (create: string, time: string, sampleRate: number) =>
      start(`const maximum = ${maximum}; const d = ${create}; d.write(in[0]); out[0] = d.read(${time}); out[1] = ${time};`, sampleRate).play(signal)
    for (const sampleRate of [44100, 48000, 96000]) {
      expect(read('createDelay(maximum)', 'd.length', sampleRate)).toEqual(read('createDelay(maximum)', 'maximum', sampleRate))
    }
  })

  test('has a length that is constant if its maximum is, and otherwise fixed', () => {
    const source = `const a = createDelay(3);
      const z = createZbuf(a.length);
      const b = createDelay(secToSamples(a.length));
      const c = createDelay(b.length / 2);
      const { length } = a;
      a.write(in[length - 2]); b.write(z.read()); c.write(b.read(b.length)); z.write(0);
      for (let i = 0; i < a.length; i++) out[0] += 1;
      out[1] = c.read(c.length) + a.read(1);
      out[2] = c.length;`
    const { patch, diagnostics } = compile(source)
    expect(diagnostics).toEqual([])
    expect(patch!.channels).toEqual({ inputs: 2, outputs: 3 })
    const [passes, , length] = start(source).play(signal, signal)
    expect([passes![0], length![0]]).toEqual([3, 72000])
  })

  test('has a length in functions too, whatever the call passes in', () => {
    const late = 'fn late(x, maximum) { const d = createDelay(maximum); d.write(x); return d.length > 100 ? 0 : d.read(d.length); }'
    expect(start(`${late} out[0] = late(in[0], 7.5) + late(in[0], samplerate / 2);`).play(signal)).toEqual(
      start('const d = createDelay(7.5); d.write(in[0]); out[0] = d.read(7.5);').play(signal),
    )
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
    blockBody: [],
    locals: [],
    states: [],
    // The ones around it are full of other values.
    delays: [16, 16, 16].map((maximum) => ({ type: 'sample', maximum: constant(maximum) })),
    tables: [],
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

describe('a maximum that depends on the sample rate', () => {
  test.each([
    ['samplerate / 1000', [[44100, 44.1], [48000, 48], [96000, 96]]],
    ['msToSamples(1)', [[44100, 44.1], [48000, 48], [96000, 96]]],
    ['half', [[44100, 22.05], [48000, 24]]],
    ['sin(half) + 2', [[44100, Math.sin(22.05) + 2]]],
    ['samplerate > 46000 ? 300 : 3.5', [[44100, 3.5], [48000, 300]]],
  ] as Array<[string, Array<[number, number]>]>)('is the limit for the time: %s', (maximum, expected) => {
    const source = `
      const ms = samplerate / 1000;
      const half = ms / 2;
      const other = createDelay(half);
      const d = createDelay(${maximum});
      other.write(1);
      d.write(in[0]);
      out[0] = d.read(1e9) + other.read(1) * 0;`
    for (const [sampleRate, time] of expected) {
      const [output] = start(source, sampleRate).play(signal)
      const direct = Array.from(signal, (_, i) => readAt(signal, i, time))
      expect(Math.max(...output!.map((sample, i) => Math.abs(sample - direct[i]!)))).toBeLessThan(1e-13)
    }
  })

  test('works in an echo, at two sample rates', () => {
    const source = `
      const time = createParam(10, 1000, 300);
      const feedback = createParam(0, 0.95, 0.5);
      const echo = createDelay(secToSamples(1));
      const delayed = echo.read(msToSamples(time));
      echo.write(in[0] + delayed * feedback);
      out[0] = (in[0] + delayed) * 0.5;`
    const long = createSignal(500)
    for (const sampleRate of [44100, 48000]) {
      const { instance, play } = start(source, sampleRate)
      for (const [ms, time] of [[13, (13 * sampleRate) / 1000], [1000, sampleRate]] as const) {
        instance.setParam(0, ms)
        instance.reset()
        const written: number[] = []
        const expected = Array.from(long, (sample, i) => {
          const delayed = readAt(written, i, time)
          written.push(sample + delayed * 0.5)
          return (sample + delayed) * 0.5
        })
        expect(play(long)).toEqual([expected])
      }
    }
  })

  test('makes a patch a different one if it changes, unlike the name of the delay', () => {
    const create = (name: string, maximum: string) => compile(`const ${name} = createDelay(${maximum}); ${name}.write(in[0]); out[0] = ${name}.read(5);`).patch!
    expect(create('late', 'samplerate').delayNames).toEqual(['late'])
    expect(isSamePatch(create('a', 'samplerate'), create('b', 'samplerate'))).toBe(true)
    expect(isSamePatch(create('a', 'samplerate'), create('a', 'samplerate / 2'))).toBe(false)
  })

  const create = (maximum: string) => {
    const source = `const a = createDelay(9); a.write(in[0]); const b = createDelay(${maximum}); b.write(a.read(9)); out[0] = b.read(2);`
    const { bytes, channels, delayNames } = compile(source).patch!
    return (sampleRate: number) => new WasmPatch({ module: new WebAssembly.Module(bytes), channels, delayNames }, sampleRate, blockSize)
  }

  test.each(['samplerate - 48000', 'samplerate / 48001', '1 / (samplerate - 48000)', '(samplerate - 48000) / 0', '-samplerate', 'secToSamples(208.4)'])(
    'keeps the patch from starting if it is not within the limits: %s',
    (maximum) => {
      expect(() => create(maximum)(48000)).toThrow('At 48000 Hz, the maximum of the delay "b" is not from 1 to 10000000 samples')
    },
  )

  test('can be fine at one sample rate and not at another', () => {
    const at = create('secToSamples(200)')
    expect(() => at(48000)).not.toThrow()
    expect(() => at(96000)).toThrow('At 96000 Hz, the maximum of the delay "b" is not')
  })

  test('keeps the patch from starting if the delays are too long together', () => {
    expect(() => create('samplerate / 48000 * (1e7 - 9)')(48000)).not.toThrow()
    expect(() => create('samplerate / 48000 * (1e7 - 8)')(48000)).toThrow(
      'At 48000 Hz, the delays are longer together than the 10000000 samples that a patch can have',
    )
  })

  test('keeps the patch from starting if there is no memory', () => {
    // A module cannot be given less memory, so this one declares that it never gets any.
    const { bytes } = compile('const d = createDelay(samplerate); d.write(in[0]); out[0] = d.read(1);').patch!
    const section = [5, 3, 1, 0, 1]
    const index = bytes.findIndex((_, i) => section.every((byte, offset) => bytes[i + offset] === byte))
    const limited = Uint8Array.from([...bytes.slice(0, index), 5, 4, 1, 1, 1, 5, ...bytes.slice(index + section.length)])
    const module = new WebAssembly.Module(limited)
    const exports = new WebAssembly.Instance(module).exports as unknown as PatchExports
    expect(exports.init(48000)).toBe(startStatus.outOfMemory)
    expect(exports.init(8000)).toBe(startStatus.ok)
    expect(() => new WasmPatch({ module, channels: { inputs: 1, outputs: 1 } }, 48000, blockSize)).toThrow(
      'There is not enough memory for the delays and tables',
    )
  })

  test('leaves the memory to the host otherwise, with the delays after a page of its own', () => {
    const exports = (source: string) =>
      new WebAssembly.Instance(new WebAssembly.Module(compile(source).patch!.bytes)).exports as unknown as PatchExports
    const withDelays = exports('const a = createDelay(samplerate); const b = createDelay(9); a.write(1); b.write(a.read(1)); out[0] = b.read(1);')
    expect(withDelays.init(48000)).toBe(startStatus.ok)
    // A page for where the delays are, then 65536 and 16 samples of 8 bytes.
    expect(withDelays.memory.buffer.byteLength).toBe(10 * 65536)
    const without = exports('out[0] = in[0];')
    expect(without.init(48000)).toBe(startStatus.ok)
    // Only the page that says that there are none.
    expect(without.memory.buffer.byteLength).toBe(65536)
  })
})
