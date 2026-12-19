import { beforeAll, describe, expect, test } from 'bun:test'
import { Crossfader } from './crossfader'
import { WasmPatch, type Patch, type PatchModule } from './patch'
import { compilePatch, ConstantPatch, createCopyPatch, render } from './test-utils'

const sampleRate = 48000
const blockSize = 128
const fadeLength = 960 // 20 ms, which is 7.5 blocks.
const fadeBlocks = Math.ceil(fadeLength / blockSize)

const constant = (...values: number[]) => new ConstantPatch(blockSize, ...values)

/** Runs on a host with two channels. Feeds the same input to every block. */
function runStereo(
  crossfader: Crossfader,
  blocks: number,
  input: Float32Array[] = [],
): [left: Float32Array, right: Float32Array] {
  const left = new Float32Array(blocks * blockSize)
  const right = new Float32Array(blocks * blockSize)
  for (let start = 0; start < left.length; start += blockSize) {
    const end = start + blockSize
    crossfader.process(input, [left.subarray(start, end), right.subarray(start, end)])
  }
  return [left, right]
}

/** For patches with one output channel, which must play the same on both sides. */
function run(crossfader: Crossfader, blocks: number): Float32Array {
  const [left, right] = runStereo(crossfader, blocks)
  expect(right).toEqual(left)
  return left
}

/** A crossfader that has finished fading in a patch. */
function playing(patch: Patch): Crossfader {
  const crossfader = new Crossfader(blockSize, fadeLength)
  crossfader.swap(patch)
  runStereo(crossfader, fadeBlocks)
  return crossfader
}

const fadeIn = (i: number) => Math.sin((Math.PI / 2) * Math.min(i / fadeLength, 1)) ** 2
const fadeOut = (i: number) => Math.cos((Math.PI / 2) * Math.min(i / fadeLength, 1)) ** 2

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
  crossfader.swap(constant(1))
  expectClose(run(crossfader, 10), fadeIn)
})

test('fades with equal gain over exactly the fade length', () => {
  const outgoing = playing(constant(1))
  outgoing.swap(constant(0))
  const out = run(outgoing, 10)
  expectClose(out, fadeOut)
  expect(out[0]).toBe(1)
  expect(out[fadeLength - 1]).toBeGreaterThan(0)
  expect(out[fadeLength]).toBe(0)

  const incoming = playing(constant(0))
  incoming.swap(constant(1))
  const sum = run(incoming, 10).map((sample, i) => sample + out[i]!)
  expectClose(sum, () => 1)
})

test('queues swaps during a fade and keeps only the latest', () => {
  const crossfader = playing(constant(0))
  crossfader.swap(constant(1))
  run(crossfader, 2)
  crossfader.swap(constant(100))
  crossfader.swap(constant(2))

  // The fade in progress is not disturbed.
  expectClose(run(crossfader, fadeBlocks - 2), (i) => fadeIn(i + 2 * blockSize))
  // The second one starts at the next block and skips the replaced patch.
  expectClose(run(crossfader, 10), (i) => fadeOut(i) + 2 * fadeIn(i))
  expectClose(run(crossfader, 10), () => 2)
})

test('jumps to the latest patch', () => {
  const crossfader = playing(constant(1))
  expect(crossfader.finish()).toBe(false)
  expectClose(run(crossfader, 1), () => 1)

  crossfader.swap(constant(2))
  run(crossfader, 1)
  expect(crossfader.finish()).toBe(false)
  expectClose(run(crossfader, 10), () => 2)

  crossfader.swap(constant(100))
  crossfader.swap(constant(3))
  run(crossfader, 1)
  expect(crossfader.finish()).toBe(true)
  expectClose(run(crossfader, 10), () => 3)

  // The next fade starts from the beginning.
  crossfader.swap(constant(0))
  expectClose(run(crossfader, 10), (i) => 3 * fadeOut(i))
})

test('sends parameters to the latest patch', () => {
  const [a, b, c] = [constant(0), constant(0), constant(0)]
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

test.each([
  { outputs: [], left: 0, right: 0 },
  { outputs: [1], left: 1, right: 1 },
  { outputs: [1, 2], left: 1, right: 2 },
  { outputs: [1, 2, 3], left: 1, right: 2 },
])('plays the outputs $outputs as $left and $right', ({ outputs, left, right }) => {
  const result = runStereo(playing(constant(...outputs)), 1)
  expectClose(result[0], () => left)
  expectClose(result[1], () => right)
})

test('leaves host channels without a patch output silent', () => {
  const output = [1, 2, 3].map(() => new Float32Array(blockSize).fill(9))
  playing(constant(1, 2)).process([], output)
  expect(output.map((channel) => channel[0])).toEqual([1, 2, 0])
})

test.each([
  { from: [1], to: [2, 3] },
  { from: [2, 3], to: [1] },
  { from: [1, 2, 3], to: [] },
  { from: [], to: [1, 2] },
])('fades from the outputs $from to $to', ({ from, to }) => {
  const crossfader = playing(constant(...from))
  crossfader.swap(constant(...to))
  const onSide = (outputs: readonly number[], side: number) =>
    (outputs.length === 1 ? outputs[0] : outputs[side]) ?? 0
  runStereo(crossfader, 10).forEach((signal, side) => {
    expectClose(signal, (i) => onSide(from, side) * fadeOut(i) + onSide(to, side) * fadeIn(i))
  })
})

describe('with WebAssembly patches', () => {
  let sine: PatchModule
  let saw: PatchModule

  beforeAll(async () => {
    ;[sine, saw] = await Promise.all([compilePatch('sine'), compilePatch('saw')])
  })

  const create = (module: PatchModule, frequency: number) =>
    new WasmPatch(module, sampleRate, blockSize, [[0, frequency]])

  test('runs both patches through the fade without interrupting either', () => {
    const from = render(create(sine, 220), fadeBlocks + 20, blockSize).subarray(fadeBlocks * blockSize)
    const to = render(create(saw, 330), 20, blockSize)
    const crossfader = playing(create(sine, 220))
    crossfader.swap(create(saw, 330))
    expectClose(run(crossfader, 20), (i) => from[i]! * fadeOut(i) + to[i]! * fadeIn(i))
  })

  test('feeds each input channel to both patches through the fade', async () => {
    const input = [new Float32Array(blockSize).fill(1), new Float32Array(blockSize).fill(2)]
    const swapped = new WasmPatch(await createCopyPatch(2, [1, 0]), sampleRate, blockSize)
    const mono = new WasmPatch(await compilePatch('passthrough'), sampleRate, blockSize)
    const crossfader = playing(swapped)
    crossfader.swap(mono)
    const [left, right] = runStereo(crossfader, 10, input)
    expectClose(left, (i) => 2 * fadeOut(i) + fadeIn(i))
    expectClose(right, (i) => fadeOut(i) + fadeIn(i))
  })

  test('leaves a signal that both patches share unchanged', async () => {
    const tone = Float32Array.from({ length: blockSize }, (_, i) => Math.sin((2 * Math.PI * i) / blockSize))
    const passthrough = new WasmPatch(await compilePatch('passthrough'), sampleRate, blockSize)
    const balance = new WasmPatch(await compilePatch('balance'), sampleRate, blockSize)
    const crossfader = playing(passthrough)
    crossfader.swap(balance)
    // Only the right channel differs between the two.
    const [left, right] = runStereo(crossfader, 10, [tone, tone])
    expectClose(left, (i) => tone[i % blockSize]!)
    expectClose(right, (i) => tone[i % blockSize]! * (fadeOut(i) + 0.25 * fadeIn(i)))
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
