import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { createFileMemory, type AudioFileData } from '../engine/file-memory'
import { WasmPatch } from '../engine/patch'
import { standardLibs } from '.'

const blockSize = 128
const sampleRate = 48000

/** Both sides of the grains of some files, in a patch where "n" is the number of samples so far. */
function play(options: string, files: readonly AudioFileData[], seconds = 1): number[][] {
  const code = `const { fileGrains } = useLib('std_granular'); const files = createAudioFiles(4); const counter = createZbuf(); const n = counter.read(); counter.write(n + 1); const y = fileGrains(files, { ${options} }); out[0] = y[0] + 0 * n; out[1] = y[1];`
  const { patch, diagnostics } = compile(code, standardLibs)
  expect(describeDiagnostics(code, diagnostics)).toEqual([])
  const slots = Array.from({ length: 4 }, (_, i) => files[i] ?? null)
  const instance = new WasmPatch({ module: new WebAssembly.Module(patch!.bytes), channels: patch!.channels, fileCount: 4, files: createFileMemory(slots, new Map([[0, files.length]])) }, sampleRate, blockSize)
  const output: number[][] = [[], []]
  for (let i = 0; i < seconds * sampleRate; i += blockSize) instance.process([]).forEach((side, k) => output[k]!.push(...side))
  return output
}

function createFile(length: number, getSample: (i: number) => number): AudioFileData {
  const left = Float32Array.from({ length }, (_, i) => getSample(i))
  return { left, right: left.map((sample) => -sample) }
}

let seed = 1
const noise = createFile(48000, () => ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5))
const sine = (hz: number, length = 48000) => createFile(length, (i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate))

const getPeak = (samples: readonly number[]) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)
const getLevel = (samples: readonly number[]) => Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)
const countRises = (samples: readonly number[]) => samples.filter((sample, i) => i > 0 && samples[i - 1]! <= 0 && sample > 0).length
const natural = 'position: n / 48000'

test('even grains that go through the file at its speed give it back', () => {
  const [left, right] = play(`${natural}, scatter: 0, hz: 20, jitter: 0, length: 4800, width: 0`, [noise], 0.8)
  // Two overlap at any time, once both are there, and their windows add up to 1.
  for (let i = 5000; i < 38000; i++) {
    expect(left![i]).toBeCloseTo(noise.left[i]!, 5)
    expect(right![i]).toBeCloseTo(noise.right[i]!, 5)
  }
})

test.each([['0.5', 440], ['n / 480000', 440], ['0.5, semitones: 12', 880], ['0.5, semitones: -12, reverse: 1', 220]])('the pitch does not depend on the position: %s', (position, hz) => {
  const [left] = play(`position: ${position}, scatter: 0, hz: 10, jitter: 0, length: 9600, width: 0`, [sine(440)], 2)
  expect(Math.abs(countRises(left!.slice(48000)) - hz)).toBeLessThan(hz * 0.05)
})

describe('a grain', () => {
  const steps = [0.1, 0.2, 0.3].map((level) => createFile(9600, () => level))

  test('keeps the file that it starts with, and goes round within the list', () => {
    const at = (file: string) => play(`file: ${file}, hz: 0, trig: n == 100, length: 9600, width: 0`, steps, 0.2)[0]![4900]
    expect(at('1')).toBeCloseTo(0.2, 3)
    expect(at('n < 1000 ? 2 : 0')).toBeCloseTo(0.3, 3)
    expect(at('3')).toBeCloseTo(0.1, 3)
    expect(at('-1')).toBeCloseTo(0.3, 3)
  })

  test('stays within the file at both ends, also backwards', () => {
    const ramp = createFile(48000, (i) => 1 + i / 48000)
    // A jump from the end to the beginning would be one of 1.
    for (const reverse of [0, 1]) {
      for (const position of [0, 1]) {
        const [left] = play(`position: ${position}, scatter: 3000, hz: 60, reverse: ${reverse}, semitones: 5, width: 0`, [ramp])
        expect(left!.slice(1).every((sample, i) => Math.abs(sample - left![i]!) < 0.05), `${position} ${reverse}`).toBe(true)
      }
    }
  })

  test('repeats a file that is shorter', () => {
    expect(getLevel(play('hz: 40, width: 0', [sine(480, 100)])[0]!.slice(9600))).toBeGreaterThan(0.2)
  })
})

test.each([
  ['at one place', 'position: 0.5, scatter: 0, hz: 100'],
  ['at random places', 'position: 0.5, scatter: 20000, hz: 100'],
  ['at the natural speed', `${natural}, scatter: 0, hz: 100`],
  ['with all of them', 'position: 0.5, scatter: 20000, hz: 3000, length: 9600'],
  ['in both directions', 'position: 0.5, scatter: 9000, hz: 80, reverse: noise() > 0, detune: 5'],
])('the level stays about that of the file, %s', (_, options) => {
  const [left] = play(`${options}, width: 0`, [noise], 0.95)
  const ratio = getLevel(left!.slice(9600)) / getLevel(Array.from(noise.left))
  expect(ratio).toBeGreaterThan(0.65)
  expect(ratio).toBeLessThan(1.3)
})

test('nothing clicks while everything changes', () => {
  const [left, right] = play("file: noise() * 2 + 2, position: noise() * 0.5 + 0.5, hz: 60, window: n < 24000 ? 'hann' : 'sine', reverse: noise() > 0", [sine(100), sine(130), sine(90)], 1)
  for (const side of [left!, right!]) expect(side.slice(1).every((sample, i) => Math.abs(sample - side[i]!) < 0.06)).toBe(true)
})

test('is silent without a file', () => {
  expect(getPeak(play('hz: 100', [])[0]!)).toBe(0)
})

test('"grainTrig" gives as many triggers as it says, evenly or at random', () => {
  const find = (jitter: number) => {
    const code = `const { grainTrig } = useLib('std_granular'); out[0] = grainTrig(20, { jitter: ${jitter} });`
    const { bytes, channels } = compile(code, standardLibs).patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels }, sampleRate, 2 * sampleRate)
    return Array.from(instance.process([])[0]!).flatMap((sample, i) => (sample ? [i] : []))
  }
  const gaps = (times: readonly number[]) => times.slice(1).map((time, i) => time - times[i]!)
  expect(gaps(find(0)).every((gap) => Math.abs(gap - 2400) <= 1)).toBe(true)
  expect(Math.abs(find(1).length - 40)).toBeLessThanOrEqual(1)
  expect(new Set(gaps(find(1))).size).toBeGreaterThan(20)
})
