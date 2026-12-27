import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { fadeInGains } from './fade'
import type { OutputStatus } from './guard'
import { silentPatch, WasmPatch } from './patch'
import { PatchPlayer } from './player'
import { createSignalBuffer, SignalReader, SignalWriter } from './signal-ring'
import { ConstantPatch } from './test-utils'

const sampleRate = 48000
const blockSize = 128
/** 20 ms, as in the player. */
const fadeLength = 960
/** More than any fade takes. */
const settled = 20

const constant = (...values: number[]) => new ConstantPatch(blockSize, ...values)

function create() {
  const reports: OutputStatus[] = []
  const buffer = createSignalBuffer(2)
  const signal = new SignalReader(buffer)
  const player = new PatchPlayer(
    2,
    sampleRate,
    blockSize,
    (status) => reports.push(status),
    new SignalWriter(buffer),
  )
  /** Returns the left channel. */
  const run = (blocks = settled): Float32Array => {
    const left = new Float32Array(blocks * blockSize)
    for (let start = 0; start < left.length; start += blockSize) {
      player.process([], [left.subarray(start, start + blockSize), new Float32Array(blockSize)])
    }
    return left
  }
  return { player, reports, run, signal }
}

/** Steps larger than any fade of a signal up to full scale makes would click. */
function expectSmooth(signal: Float32Array): void {
  for (let i = 1; i < signal.length; i++) {
    const step = Math.abs(signal[i]! - signal[i - 1]!)
    if (!(step < 0.01)) throw new Error(`Step of ${step} at ${i}`)
  }
}

const tooLoud = [100, 1e300, Infinity, NaN]

test.each(tooLoud)('mutes a patch that plays %p, until the next patch', (level) => {
  const { player, reports, run } = create()
  player.swap(constant(0.5))
  const before = run()
  player.swap(constant(level))
  const muted = run()
  expect(muted.at(-1)).toBe(0)
  expect(reports).toEqual([{ state: 'muted', peak: level === 100 ? 100 : Infinity }])

  player.swap(constant(0.25))
  const after = run()
  expect(after.at(-1)).toBe(0.25)
  expect(reports.slice(1)).toEqual([{ state: 'clear' }])
  expectSmooth(Float32Array.of(...before, ...muted, ...after))
})

test.each([0.5, 2, 100, Infinity, NaN])('shows the output before the guard when a patch plays %p', (level) => {
  const { player, run, signal } = create()
  player.swap(constant(level, -level))
  run()
  const latest = new Float32Array(blockSize)
  signal.read(0, signal.position, latest)
  expect(latest.every((sample) => Object.is(sample, level))).toBe(true)
  signal.read(1, signal.position, latest)
  expect(latest.every((sample) => Object.is(sample, -level))).toBe(true)
})

test('mutes both sides when one is too loud', () => {
  const { player, run } = create()
  player.swap(constant(0.5, NaN))
  expect(run().at(-1)).toBe(0)
})

test.each(tooLoud)('gets to the latest patch from %p, whenever the swaps happen', (level) => {
  for (let first = 0; first < 12; first++) {
    for (let second = 0; second < 12; second++) {
      const { player, reports, run } = create()
      player.swap(constant(0.5))
      const played = [...run()]
      player.swap(constant(level))
      played.push(...run(first))
      player.swap(constant(level))
      played.push(...run(second))
      player.swap(constant(0.25))
      played.push(...run(2 * settled))
      expect(played.at(-1)).toBe(0.25)
      expect(reports.at(-1)?.state).not.toBe('muted')
      expectSmooth(Float32Array.from(played))
    }
  }
})

test('unmutes the patch that caused the mute, and mutes it again if it is still too loud', () => {
  const { player, reports, run } = create()
  let level = 100
  const output = [new Float64Array(blockSize)]
  player.swap({ process: () => (output[0]!.fill(level), output), setParam: () => {}, setButton: () => {}, reset: () => {} })
  run()
  player.unmute()
  expect(run().every((sample) => sample === 0)).toBe(true)
  level = 0.5
  expect(run().every((sample) => sample === 0)).toBe(true)
  player.unmute()
  expect(run().at(-1)).toBe(0.5)
  level = 50
  expect(run().at(-1)).toBe(0)
  expect(reports).toEqual([
    { state: 'muted', peak: 100 },
    { state: 'muted', peak: 100 },
    { state: 'clear' },
    { state: 'muted', peak: 50 },
  ])
})

test('neither plays nor mutes for outputs of cv, and a single one of out plays on both sides', () => {
  const playCode = (code: string) => {
    const { patch } = compile(code)
    const { player, reports, run } = create()
    player.swap(new WasmPatch({ module: new WebAssembly.Module(patch!.bytes), channels: patch!.channels }, sampleRate, blockSize))
    return { last: run().at(-1), reports }
  }
  expect(playCode('cv.note = 60; cv.bad = 0 / 0;')).toEqual({ last: 0, reports: [] })
  expect(playCode('cv.note = 60; out.mix = 0.5;')).toEqual({ last: 0.5, reports: [] })
})

describe('a patch with feedback that blew up', () => {
  const source = `
    const feedback = createParam(0, 2, 0.5);
    const offset = createParam(0, 1, 0.25);
    const z = createZbuf(-0.5);
    const y = offset + feedback * z.read();
    z.write(y);
    out[0] = y;`

  /** Mutes the output. Long enough for the state to become infinite. */
  function blowUp() {
    const { patch, diagnostics } = compile(source)
    expect(diagnostics).toEqual([])
    const { player, reports, run } = create()
    const module = new WebAssembly.Module(patch!.bytes)
    player.swap(new WasmPatch({ module, channels: patch!.channels }, sampleRate, blockSize))
    expect(run().at(-1)).toBe(0.5)
    player.setParam(0, 2)
    expect(run().at(-1)).toBe(0)
    expect(reports.map(({ state }) => state)).toEqual(['muted'])
    return { player, reports, run }
  }

  test('recovers with an unmute once its param is turned down, and keeps its params', () => {
    const { player, reports, run } = blowUp()
    player.setParam(1, 0.125)
    player.setParam(0, 0.75)
    expect(run().every((sample) => sample === 0)).toBe(true)
    player.unmute()
    const after = run()
    expectSmooth(after)
    // Found without the gain of the fade, which is 0 on the very first sample.
    expect(after[1]! / fadeInGains(fadeLength)[1]!).toBeCloseTo(0.125 + 0.75 * (0.125 + 0.75 * -0.5), 5)
    // The sum of 0.125 * 0.75^n, so both params are the ones set last.
    expect(after.at(-1)).toBe(0.5)
    expect(reports.slice(1)).toEqual([{ state: 'clear' }])
  })

  test('is muted again by an unmute without a change', () => {
    const { player, reports, run } = blowUp()
    player.unmute()
    expect(run().at(-1)).toBe(0)
    expect(reports.map(({ state }) => state).at(-1)).toBe('muted')
    player.setParam(0, 0.5)
    player.unmute()
    expect(run().at(-1)).toBe(0.5)
  })
})

test('sliders reach the patch while it plays, and stay through an unmute and until the next patch', () => {
  const create3 = (values: string) => {
    const { patch, diagnostics } = compile(`const t = createParamTable(3, 0, 100, ${values}); const g = createParam(0, 1, 1); out[0] = t.read(1) * g;`)
    expect(diagnostics).toEqual([])
    return new WasmPatch({ module: new WebAssembly.Module(patch!.bytes), channels: patch!.channels }, sampleRate, blockSize)
  }
  const { player, run } = create()
  player.swap(create3('[0.1, 0.25, 0.3]'))
  expect(run().at(-1)).toBe(0.25)
  player.setParam(0, 0.75)
  player.setParam(2, 0.75)
  expect(run(1).at(-1)).toBe(0.25)
  player.setParam(1, 0.5)
  expect(run(1).at(-1)).toBe(0.5)
  player.setParam(1, 100)
  expect(run().at(-1)).toBe(0)
  player.setParam(1, 0.125)
  player.unmute()
  expect(run().at(-1)).toBe(0.125)
  // As the page does, before the new patch can be heard.
  player.swap(create3('0.5'))
  player.setParam(1, 0.375)
  expect(run().at(-1)).toBe(0.375)
})

test('an unmute resets the patch only while the output is muted', () => {
  const { player, run } = create()
  const loud = constant(100)
  player.swap(loud)
  run()
  player.unmute()
  expect(loud.resets).toBe(1)
  const quiet = constant(0.5)
  player.swap(quiet)
  run()
  player.unmute()
  expect(quiet.resets).toBe(0)
  expect(run().every((sample) => sample === 0.5)).toBe(true)
})

test('stays muted when the next patch is too loud as well', () => {
  const { player, reports, run } = create()
  player.swap(constant(100))
  run()
  player.swap(constant(50))
  expect(run().every((sample) => sample === 0)).toBe(true)
  expect(reports).toEqual([{ state: 'muted', peak: 100 }, { state: 'muted', peak: 50 }])
})

test('sends parameters to the latest patch while muted', () => {
  const { player, run } = create()
  player.swap(constant(100))
  run()
  const patch = constant(0.5)
  player.swap(patch)
  player.setParam(1, 2)
  expect(patch.params).toEqual([[1, 2]])
})

test('fades to silence and back', () => {
  const { player, run } = create()
  player.swap(constant(0.5))
  run()
  player.swap(silentPatch)
  const out = run()
  expectSmooth(out)
  expect(out.at(-1)).toBe(0)
  player.swap(constant(0.25))
  const back = run()
  expectSmooth(back)
  expect(back.at(-1)).toBe(0.25)
})
