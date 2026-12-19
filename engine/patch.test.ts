import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { assembleWat } from '../scripts/wat'
import { WasmPatch } from './patch'
import { render } from './test-utils'

const sampleRate = 48000
const blockSize = 128

async function compile(name: string): Promise<WebAssembly.Module> {
  return WebAssembly.compile(await assembleWat(join(import.meta.dir, `patches/${name}.wat`)))
}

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

test.each(['passthrough', 'sine', 'saw'])('%s exports the patch interface', async (name) => {
  const module = await compile(name)
  const exports = WebAssembly.Module.exports(module).map((e) => `${e.kind} ${e.name}`)
  expect(exports.sort()).toEqual([
    'function init',
    'function process',
    'function reset',
    'function setParam',
    'memory memory',
  ])
  expect(WebAssembly.Module.imports(module)).toEqual([])
})

describe('passthrough', () => {
  const input = Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i))

  test('copies each input block to the output', async () => {
    const patch = new WasmPatch(await compile('passthrough'), sampleRate, blockSize)
    expect(patch.process(input)).toEqual(Float64Array.from(input))
    const next = input.map((sample) => -sample)
    expect(patch.process(next)).toEqual(Float64Array.from(next))
  })

  test('is silent once the input is disconnected', async () => {
    const patch = new WasmPatch(await compile('passthrough'), sampleRate, blockSize)
    patch.process(input)
    expect(patch.process(undefined)).toEqual(new Float64Array(blockSize))
  })
})

describe.each(['sine', 'saw'] as const)('%s', (name) => {
  let module: WebAssembly.Module

  beforeAll(async () => {
    module = await compile(name)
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

  test('ignores unknown parameters', () => {
    const patch = create(300)
    patch.setParam(1, 999)
    expect(render(patch, 4, blockSize)).toEqual(render(create(300), 4, blockSize))
  })

  test('reset clears the phase and keeps the frequency', async () => {
    const { exports } = new WebAssembly.Instance(module)
    const patch = exports as unknown as import('../runtime/abi').PatchExports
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

test('rejects a module without the patch interface', () => {
  const empty = new WebAssembly.Module(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]))
  expect(() => new WasmPatch(empty, sampleRate, blockSize)).toThrow('does not export')
})
