import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { assembleWat } from '../scripts/wat'
import { Crossfader } from './crossfader'
import { WasmPatch, type Patch } from './patch'
import { render } from './test-utils'

const sampleRate = 48000
const blockSize = 128
const fadeLength = 960 // 20 ms, which is 7.5 blocks.
const fadeBlocks = Math.ceil(fadeLength / blockSize)

class ConstantPatch implements Patch {
  readonly params: Array<[number, number]> = []
  private readonly output: Float64Array

  constructor(value: number) {
    this.output = new Float64Array(blockSize).fill(value)
  }

  process(): Float64Array {
    return this.output
  }

  setParam(id: number, value: number): void {
    this.params.push([id, value])
  }
}

function run(crossfader: Crossfader, blocks: number): Float32Array {
  const output = new Float32Array(blocks * blockSize)
  for (let block = 0; block < blocks; block++) {
    const start = block * blockSize
    crossfader.process(undefined, output.subarray(start, start + blockSize))
  }
  return output
}

/** A crossfader that has finished fading in a patch. */
function playing(patch: Patch): Crossfader {
  const crossfader = new Crossfader(blockSize, fadeLength)
  crossfader.swap(patch)
  run(crossfader, fadeBlocks)
  return crossfader
}

const fadeIn = (i: number) => Math.sin((Math.PI / 2) * Math.min(i / fadeLength, 1))
const fadeOut = (i: number) => Math.cos((Math.PI / 2) * Math.min(i / fadeLength, 1))

function expectClose(actual: Float32Array, expected: (i: number) => number): void {
  const error = actual.reduce((e, sample, i) => Math.max(e, Math.abs(sample - expected(i))), 0)
  expect(error).toBeLessThan(1e-6)
}

function largestStep(signal: Float32Array): number {
  let largest = 0
  for (let i = 1; i < signal.length; i++) {
    largest = Math.max(largest, Math.abs(signal[i]! - signal[i - 1]!))
  }
  return largest
}

test('is silent before the first patch, then fades it in', () => {
  const crossfader = new Crossfader(blockSize, fadeLength)
  expectClose(run(crossfader, 2), () => 0)
  crossfader.swap(new ConstantPatch(1))
  expectClose(run(crossfader, 10), fadeIn)
})

test('fades with equal power over exactly the fade length', () => {
  const outgoing = playing(new ConstantPatch(1))
  outgoing.swap(new ConstantPatch(0))
  const out = run(outgoing, 10)
  expectClose(out, fadeOut)
  expect(out[0]).toBe(1)
  expect(out[fadeLength - 1]).toBeGreaterThan(0)
  expect(out[fadeLength]).toBe(0)

  const incoming = playing(new ConstantPatch(0))
  incoming.swap(new ConstantPatch(1))
  const power = run(incoming, 10).map((sample, i) => sample ** 2 + out[i]! ** 2)
  expectClose(power, () => 1)
})

test('queues swaps during a fade and keeps only the latest', () => {
  const crossfader = playing(new ConstantPatch(0))
  crossfader.swap(new ConstantPatch(1))
  run(crossfader, 2)
  crossfader.swap(new ConstantPatch(100))
  crossfader.swap(new ConstantPatch(2))

  // The fade in progress is not disturbed.
  expectClose(run(crossfader, fadeBlocks - 2), (i) => fadeIn(i + 2 * blockSize))
  // The second one starts at the next block and skips the replaced patch.
  expectClose(run(crossfader, 10), (i) => fadeOut(i) + 2 * fadeIn(i))
  expectClose(run(crossfader, 10), () => 2)
})

test('sends parameters to the latest patch', () => {
  const [a, b, c] = [new ConstantPatch(0), new ConstantPatch(0), new ConstantPatch(0)]
  const crossfader = playing(a)
  crossfader.setParam(0, 1)
  crossfader.swap(b)
  crossfader.setParam(0, 2)
  crossfader.swap(c)
  crossfader.setParam(0, 3)
  run(crossfader, 2 * fadeBlocks)
  crossfader.setParam(0, 4)
  expect([a.params, b.params, c.params]).toEqual([[[0, 1]], [[0, 2]], [[0, 3], [0, 4]]])
})

describe('with WebAssembly patches', () => {
  let sine: WebAssembly.Module
  let saw: WebAssembly.Module

  beforeAll(async () => {
    const compile = async (name: string) =>
      WebAssembly.compile(await assembleWat(join(import.meta.dir, `patches/${name}.wat`)))
    ;[sine, saw] = await Promise.all([compile('sine'), compile('saw')])
  })

  const create = (module: WebAssembly.Module, frequency: number) =>
    new WasmPatch(module, sampleRate, blockSize, [[0, frequency]])

  test('runs both patches through the fade without interrupting either', () => {
    const from = render(create(sine, 220), fadeBlocks + 20, blockSize).subarray(fadeBlocks * blockSize)
    const to = render(create(saw, 330), 20, blockSize)
    const crossfader = playing(create(sine, 220))
    crossfader.swap(create(saw, 330))
    expectClose(run(crossfader, 20), (i) => from[i]! * fadeOut(i) + to[i]! * fadeIn(i))
  })

  test('adds no discontinuity, whenever the swap happens', () => {
    const ownStep = (frequency: number) => largestStep(render(create(sine, frequency), 100, blockSize))
    // Each gain moves by at most this much per sample, on signals of amplitude 0.25.
    const gainStep = Math.PI / 2 / fadeLength
    const limit = ownStep(220) + ownStep(330) + 2 * 0.25 * gainStep

    for (let blocksBefore = 1; blocksBefore <= 20; blocksBefore++) {
      const crossfader = playing(create(sine, 220))
      const before = run(crossfader, blocksBefore)
      crossfader.swap(create(sine, 330))
      const after = run(crossfader, 20)
      expect(largestStep(Float32Array.of(...before, ...after))).toBeLessThan(limit)
    }
  })
})
