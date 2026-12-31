import { beforeAll, describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import type { PatchExports } from '../runtime/abi'
import { warmUp, WasmPatch, type PatchModule } from './patch'
import { compilePatch, createCopyPatch, render } from './test-utils'

const sampleRate = 48000
const blockSize = 128

const expected = {
  sine: (phase: number) => 0.25 * Math.sin(2 * Math.PI * phase),
  saw: (phase: number) => 0.3 * (phase - 0.5),
}

function largestError(actual: Float32Array, frequency: number, shape: (phase: number) => number) {
  // Skips samples next to a wrap, where rounding decides which side they are on.
  return actual.reduce((largest, sample, i) => {
    const phase = ((i * frequency) / sampleRate) % 1
    if (phase < 1e-6 || phase > 1 - 1e-6) return largest
    return Math.max(largest, Math.abs(sample - shape(phase)))
  }, 0)
}

test.each(['passthrough', 'balance', 'sine', 'saw'] as const)('%s exports the patch interface', async (name) => {
  const { module } = await compilePatch(name)
  const exports = WebAssembly.Module.exports(module).map((e) => `${e.kind} ${e.name}`)
  expect(exports.sort()).toEqual([
    'function init',
    'function process',
    'function reset',
    'function setParam',
    'function setTransport',
    'memory memory',
  ])
  expect(WebAssembly.Module.imports(module)).toEqual([])
})

describe('passthrough', () => {
  const input = Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i))

  test('copies each input block to the output', async () => {
    const patch = new WasmPatch(await compilePatch('passthrough'), sampleRate, blockSize)
    expect(patch.process([input])).toEqual([Float64Array.from(input)])
    const next = input.map((sample) => -sample)
    expect(patch.process([next])).toEqual([Float64Array.from(next)])
  })

  test('is silent once the input is disconnected', async () => {
    const patch = new WasmPatch(await compilePatch('passthrough'), sampleRate, blockSize)
    patch.process([input])
    expect(patch.process([])).toEqual([new Float64Array(blockSize)])
  })
})

describe('the first input with a name', () => {
  const left = Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i))
  const right = Float32Array.from({ length: blockSize }, (_, i) => Math.cos(i))
  const play = async (firstInputSize: 0 | 1 | 2 | undefined, input: Float32Array[]) => {
    const patch = new WasmPatch({ ...(await createCopyPatch(3, [0, 1, 2])), firstInputSize }, sampleRate, blockSize)
    return patch.process(input).map((samples) => Float32Array.from(samples))
  }
  const silence = new Float32Array(blockSize)

  test('gets the left channel, or both if it is a pair, and the others are silent', async () => {
    expect(await play(1, [left, right, left])).toEqual([left, silence, silence])
    expect(await play(2, [left, right, left])).toEqual([left, right, silence])
    expect(await play(undefined, [left, right, left])).toEqual([left, right, left])
  })

  test('gets nothing if it is a gate', async () => {
    expect(await play(0, [left, right])).toEqual([silence, silence, silence])
  })

  test('gets a mono source on both sides if it is a pair', async () => {
    expect(await play(2, [left])).toEqual([left, left, silence])
    expect(await play(2, [])).toEqual([silence, silence, silence])
    expect(await play(undefined, [left])).toEqual([left, silence, silence])
  })
})

test('balance copies the left channel and turns the right one down', async () => {
  const left = Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i))
  const right = Float32Array.from({ length: blockSize }, (_, i) => Math.cos(i))
  const patch = new WasmPatch(await compilePatch('balance'), sampleRate, blockSize)
  expect(patch.process([left, right])).toEqual([
    Float64Array.from(left),
    Float64Array.from(right, (sample) => sample / 4),
  ])
})

describe.each(['sine', 'saw'] as const)('%s', (name) => {
  let module: PatchModule

  beforeAll(async () => {
    module = await compilePatch(name)
  })

  const create = (frequency?: number) =>
    new WasmPatch(module, sampleRate, blockSize, frequency === undefined ? [] : [[0, frequency]])

  test('plays at the default and at a given frequency', () => {
    expect(largestError(render(create(), 100, blockSize), 220, expected[name])).toBeLessThan(1e-6)
    expect(largestError(render(create(441), 100, blockSize), 441, expected[name])).toBeLessThan(1e-6)
  })

  test('follows the sample rate given to init', () => {
    const halfRate = new WasmPatch(module, sampleRate / 2, blockSize, [[0, 100]])
    expect(render(halfRate, 20, blockSize)).toEqual(render(create(200), 20, blockSize))
  })

  test('setParam changes the frequency without resetting the phase', () => {
    const patch = create(375)
    render(patch, 1, blockSize) // Exactly one period.
    patch.setParam(0, 750)
    expect(render(patch, 4, blockSize)).toEqual(render(create(750), 4, blockSize))
    patch.setParam(0, 500)
    render(patch, 1, blockSize)
    patch.setParam(0, 375)
    // One block at 500 Hz is 4/3 of a period.
    expect(render(patch, 1, blockSize)[0]).toBeCloseTo(expected[name](1 / 3), 6)
  })

  test('starts over at the same frequency after a reset', () => {
    const patch = create(441)
    const first = render(patch, 4, blockSize)
    patch.reset()
    expect(render(patch, 4, blockSize)).toEqual(first)
  })

  test('ignores unknown parameters', () => {
    const patch = create(300)
    patch.setParam(1, 999)
    expect(render(patch, 4, blockSize)).toEqual(render(create(300), 4, blockSize))
  })

  test('reset clears the phase and keeps the frequency', async () => {
    const { exports } = new WebAssembly.Instance(module.module)
    const patch = exports as unknown as PatchExports
    const read = () => new Float64Array(patch.memory.buffer, 0, 100).slice()
    patch.init(sampleRate)
    patch.setParam(0, 441)
    patch.process(0, 0, 100)
    const first = read()
    patch.process(0, 0, 100)
    expect(read()).not.toEqual(first)
    patch.reset()
    patch.process(0, 0, 100)
    expect(read()).toEqual(first)
  })
})

describe('channels', () => {
  // Every channel holds different samples.
  const input = [0, 1, 2].map((channel) =>
    Float32Array.from({ length: blockSize }, (_, i) => 1000 * (channel + 1) + i),
  )
  const asOutput = (channel: number) => Float64Array.from(input[channel]!)
  const silence = new Float64Array(blockSize)

  test.each([
    { inputs: 2, sources: [1, 0] },
    { inputs: 2, sources: [1, 0, 1] },
    { inputs: 3, sources: [2] },
  ])('are planar: $inputs inputs, outputs copied from $sources', async ({ inputs, sources }) => {
    const patch = new WasmPatch(await createCopyPatch(inputs, sources), sampleRate, blockSize)
    expect(patch.process(input)).toEqual(sources.map(asOutput))
  })

  test('are silent when the host has no such input, even if it had one before', async () => {
    const patch = new WasmPatch(await createCopyPatch(3, [0, 1, 2]), sampleRate, blockSize)
    expect(patch.process(input)).toEqual([0, 1, 2].map(asOutput))
    expect(patch.process(input.slice(0, 1))).toEqual([asOutput(0), silence, silence])
    expect(patch.process([])).toEqual([silence, silence, silence])
  })

  test('can be absent on either side', async () => {
    const sink = new WasmPatch(await createCopyPatch(2, []), sampleRate, blockSize)
    expect(sink.process(input)).toEqual([])
    const empty = new WasmPatch(await createCopyPatch(0, []), sampleRate, blockSize)
    expect(empty.process(input)).toEqual([])
  })

  test('leave out those of cv, which stand behind the others', async () => {
    const { module } = await createCopyPatch(2, [1, 0])
    const patch = new WasmPatch({ module, channels: { inputs: 2, outputs: 1, cv: 1 } }, sampleRate, blockSize)
    expect(patch.process(input)).toEqual([asOutput(1)])
    const silent = new WasmPatch({ module, channels: { inputs: 2, outputs: 0, cv: 2 } }, sampleRate, blockSize)
    expect(silent.process(input)).toEqual([])
  })

  test('can take more than one page of memory', async () => {
    const sources = Array.from({ length: 100 }, (_, i) => i % 3)
    const patch = new WasmPatch(await createCopyPatch(3, sources), sampleRate, blockSize)
    expect(patch.process(input)).toEqual(sources.map(asOutput))
  })
})

test('rejects a module without the patch interface', () => {
  const empty = new WebAssembly.Module(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]))
  const patch = { module: empty, channels: { inputs: 0, outputs: 0 } }
  expect(() => new WasmPatch(patch, sampleRate, blockSize)).toThrow('does not export')
})

describe('a warm-up', () => {
  test('changes nothing in what the patch plays', async () => {
    const patch = await compilePatch('sine')
    const play = () => render(new WasmPatch(patch, sampleRate, blockSize, [[0, 441]]), 4, blockSize)
    const cold = play()
    warmUp(patch, sampleRate, blockSize, [[0, 300]])
    expect(play()).toEqual(cold)
  })

  test('tells how much of the memory for delays and tables a patch uses', () => {
    const measure = (code: string, rate = sampleRate) => {
      const { patch } = compile(code)
      return warmUp({ ...patch!, module: new WebAssembly.Module(patch!.bytes) }, rate, blockSize, [])
    }
    const delay = 'const d = createDelay(1000); d.write(in[0]);'
    const table = 'const t = createTable(300); t.write(0, in[0]);'
    expect(measure('out[0] = in[0];')).toEqual({ delays: 0, tables: 0 })
    // As they count towards the limit, and not rounded up to a power of two.
    expect(measure(`${delay} out[0] = d.read(1);`)).toEqual({ delays: 1000, tables: 0 })
    expect(measure(`${table} out[0] = t.read(1);`)).toEqual({ delays: 0, tables: 300 })
    expect(measure(`${delay} ${table} const z = createZbuf(); z.write(in[0]); out[0] = d.read(1) + t.read(1) + z.read();`)).toEqual({ delays: 1000, tables: 300 })
    const long = (name: string) => `const ${name} = createDelay(6 * samplerate); ${name}.write(in[0]);`
    expect(measure(`${long('a')} ${long('b')} out[0] = a.read(1) + b.read(1);`, 1_000_000)).toEqual({ delays: Infinity, tables: 0 })
    expect(measure(`${long('a')} out[0] = a.read(1);`, 2_000_000)).toEqual({ delays: Infinity, tables: 0 })
  })

  test('leaves the error of a patch that cannot start to whoever plays it', () => {
    const { patch } = compile('const d = createDelay(20 * samplerate); d.write(in[0]); out[0] = d.read(1);')
    const module = { ...patch!, module: new WebAssembly.Module(patch!.bytes) }
    const tooFast = 1_000_000
    expect(() => warmUp(module, tooFast, blockSize, [])).not.toThrow()
    expect(() => new WasmPatch(module, tooFast, blockSize)).toThrow('delay "d"')
  })
})
