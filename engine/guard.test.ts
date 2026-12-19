import { expect, test } from 'bun:test'
import { muteLevel, OutputGuard, type OutputStatus } from './guard'

const blockSize = 128
const fadeLength = 960 // 7.5 blocks.
const fadeBlocks = Math.ceil(fadeLength / blockSize)
const clipHoldBlocks = 100

type Stereo = [left: Float32Array, right: Float32Array]

function create() {
  const reports: OutputStatus[] = []
  const guard = new OutputGuard(2, fadeLength, clipHoldBlocks * blockSize, (status) => reports.push(status))
  /** Guards the same block several times and returns everything played. */
  const play = (left: Float32Array, right = left, blocks = 1): Stereo => {
    const played: Stereo = [new Float32Array(blocks * blockSize), new Float32Array(blocks * blockSize)]
    for (let start = 0; start < blocks * blockSize; start += blockSize) {
      const block = [left.slice(), right.slice()]
      guard.process(block)
      block.forEach((samples, channel) => played[channel]!.set(samples, start))
    }
    return played
  }
  return { guard, reports, play }
}

const constant = (value: number) => new Float32Array(blockSize).fill(value)
const silence = constant(0)

/** A quiet block with one sample replaced. */
function withSample(value: number, index: number): Float32Array {
  const block = constant(0.1)
  block[index] = value
  return block
}

const bytes = (samples: Float32Array) => new Uint8Array(samples.buffer)
const nextFloat = (value: number) => {
  const float = Float32Array.of(value)
  new Uint32Array(float.buffer)[0]!++
  return float[0]!
}
const fadeOut = (i: number) => Math.cos((Math.PI / 2) * Math.min(i / fadeLength, 1)) ** 2
const fadeIn = (i: number) => 1 - fadeOut(i)

function expectClose(actual: Float32Array, expected: (i: number) => number): void {
  const error = actual.reduce((e, sample, i) => Math.max(e, Math.abs(sample - expected(i))), 0)
  expect(error).toBeLessThan(1e-6)
}

test('passes samples up to full scale through bit for bit', () => {
  const { reports, play } = create()
  const samples = Float32Array.from({ length: blockSize }, () => 2 * Math.random() - 1)
  samples.set([1, -1, 0, -0, 2 ** -149, -(2 ** -149), 1e-30, 1 - 2 ** -24])
  const other = samples.toReversed()
  const [left, right] = play(samples, other)
  expect(bytes(left)).toEqual(bytes(samples))
  expect(bytes(right)).toEqual(bytes(other))
  expect(reports).toEqual([])
})

test.each([nextFloat(1), 2, muteLevel])('clamps %p to full scale and leaves the other samples', (level) => {
  const { guard, reports, play } = create()
  const block = withSample(level, 5)
  block[6] = -level
  const [left, right] = play(block, constant(0.3))
  const expected = withSample(1, 5)
  expected[6] = -1
  expect(left).toEqual(expected)
  expect(right).toEqual(constant(0.3))
  expect(guard.muted).toBe(false)
  expect(reports).toEqual([{ state: 'clipping' }])
})

test('reports the end of clipping only after a while', () => {
  const { reports, play } = create()
  for (let i = 0; i < 10; i++) {
    play(constant(2))
    play(silence, silence, clipHoldBlocks - 1)
  }
  expect(reports).toEqual([{ state: 'clipping' }])
  play(silence)
  expect(reports).toEqual([{ state: 'clipping' }, { state: 'clear' }])
  play(silence, silence, 2 * clipHoldBlocks)
  expect(reports).toHaveLength(2)
})

const tooLoud = [nextFloat(muteLevel), -nextFloat(muteLevel), 100, 3e38, 1e39, Infinity, -Infinity, NaN]
const positions = [0, 64, blockSize - 1]

test.each(tooLoud)('plays nothing of a block with %p, on either channel', (value) => {
  for (const index of positions) {
    for (const bad of [0, 1]) {
      const { guard, reports, play } = create()
      play(constant(0.5), constant(-0.25))
      const loud = withSample(value, index)
      const [left, right] = bad === 0 ? play(loud, constant(0.1)) : play(constant(0.1), loud)
      expect(guard.muted).toBe(true)
      // A fade from the last samples played, whatever the block contains.
      expectClose(left, (i) => 0.5 * fadeOut(i))
      expectClose(right, (i) => -0.25 * fadeOut(i))
      play(silence, silence, fadeBlocks)
      const peak = Number.isFinite(Math.fround(value)) ? Math.abs(Math.fround(value)) : Infinity
      expect(reports).toEqual([{ state: 'muted', peak }])
    }
  }
})

test('fades to silence and stays muted', () => {
  const { guard, reports, play } = create()
  play(constant(1), constant(-1))
  const [left, right] = play(constant(100), constant(100), 20)
  expectClose(left, (i) => fadeOut(i))
  expectClose(right, (i) => -fadeOut(i))
  expect(left.subarray(fadeLength)).toEqual(new Float32Array(left.length - fadeLength))

  for (const samples of [NaN, 0.5, 2, 100]) {
    expect(play(constant(samples), undefined, 1000)[0].every((sample) => sample === 0)).toBe(true)
  }
  expect(guard.muted).toBe(true)
  expect(reports).toEqual([{ state: 'muted', peak: 100 }])
})

test('fades from the clamped sample after clipping', () => {
  const { play } = create()
  play(constant(3))
  expectClose(play(constant(5))[0], fadeOut)
})

test('reports the highest peak during the fade', () => {
  const { reports, play } = create()
  play(constant(5))
  play(constant(-20))
  play(constant(10), undefined, fadeBlocks - 3)
  expect(reports).toEqual([])
  play(silence, undefined, 2)
  expect(reports).toEqual([{ state: 'muted', peak: 20 }])
})

test('fades back in when released, then leaves the samples alone', () => {
  const { guard, reports, play } = create()
  play(constant(100), undefined, 20)
  guard.release()
  expectClose(play(constant(0.5), undefined, 10)[0], (i) => 0.5 * fadeIn(i))
  expect(play(constant(0.3))[0]).toEqual(constant(0.3))
  expect(reports).toEqual([{ state: 'muted', peak: 100 }, { state: 'clear' }])
})

test('finishes the fade to silence before a release', () => {
  const { guard, reports, play } = create()
  play(constant(1))
  play(constant(100))
  guard.release()
  expectClose(play(constant(0.5), undefined, fadeBlocks - 1)[0], (i) => fadeOut(i + blockSize))
  expectClose(play(constant(0.5), undefined, 10)[0], (i) => 0.5 * fadeIn(i))
  expect(reports).toEqual([{ state: 'clear' }])
})

test('stays silent when released while still too loud, and reports it again', () => {
  const { guard, reports, play } = create()
  play(constant(100), undefined, 20)
  guard.release()
  expect(play(constant(50), undefined, 20)[0]).toEqual(new Float32Array(20 * blockSize))
  expect(guard.muted).toBe(true)
  expect(reports).toEqual([{ state: 'muted', peak: 100 }, { state: 'muted', peak: 50 }])
})

test('mutes again during the fade-in, from the level it has reached', () => {
  const { guard, play } = create()
  play(constant(100), undefined, 20)
  guard.release()
  const reached = play(constant(1), undefined, 4)[0].at(-1)!
  expect(reached).toBeLessThan(0.7)
  expectClose(play(constant(NaN), undefined, 10)[0], (i) => reached * fadeOut(i))
})

test('reports clipping when released above full scale', () => {
  const { guard, reports, play } = create()
  play(constant(100), undefined, 20)
  guard.release()
  expectClose(play(constant(2), undefined, 10)[0], fadeIn)
  expect(reports.at(-1)).toEqual({ state: 'clipping' })
})

test('ignores a release when not muted', () => {
  const { guard, play } = create()
  guard.release()
  play(constant(100), undefined, 20)
  expect(play(constant(0.5))[0]).toEqual(silence)
  expect(guard.muted).toBe(true)
})
