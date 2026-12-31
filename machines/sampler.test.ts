import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { createFileMemory, type AudioFileData } from '../engine/file-memory'
import { WasmPatch } from '../engine/patch'
import { Transport } from '../engine/transport'
import { standardLibs } from '../libs'
import { countFiles } from '../runtime/abi'
import { standardMachines } from '.'
import { pickParams } from './pick-params'

const blockSize = 128
const sampleRate = 48000
const code = standardMachines.get('Sampler')!.code
const { patch, diagnostics } = compile(code, standardLibs)
const module = patch && { module: new WebAssembly.Module(patch.bytes), channels: patch.channels, fileCount: countFiles(patch.params) }

/** A file whose left side is the function of the sample, and whose right side is the opposite. */
function createFile(length: number, getSample: (i: number) => number): AudioFileData {
  const left = Float32Array.from({ length }, (_, i) => getSample(i))
  return { left, right: left.map((sample) => -sample) }
}

const sine = (length: number, hz: number, level = 0.5) => createFile(length, (i) => level * Math.sin((2 * Math.PI * hz * i) / sampleRate))
/** Rises from 0 to 1, so that each sample tells the position. */
const ramp = createFile(9600, (i) => i / 9600)

/** Plays with a gate, which is open from a sample to another one, in turns. The level is 1, and the fade at the end is off. */
function play(files: readonly AudioFileData[], settings: Record<string, number>, count: number, gates: readonly number[] = [0, 100], change?: [sample: number, settings: Record<string, number>]) {
  const listValues = (settings: Record<string, number>) => Object.entries(settings).map(([name, value]): [number, number] => {
    const param = patch!.params.find((param) => param.name === name)!
    return [(param as { id: number }).id, value]
  })
  const transport = new Transport(sampleRate)
  transport.set({ tempo: 120, isPlaying: true }, 0)
  const all = { level: 1, releaseMs: 0, ...settings }
  const slots = Array.from({ length: module!.fileCount }, (_, i) => files[i] ?? null)
  const instance = new WasmPatch({ ...module!, files: createFileMemory(slots, new Map([[0, files.length]])) }, sampleRate, blockSize, listValues(all), transport)
  const channels: number[][] = [[], []]
  for (let i = 0; i < count; i += blockSize) {
    if (change && change[0] >= i && change[0] < i + blockSize) for (const [id, value] of listValues(change[1])) instance.setParam(id, value)
    transport.moveTo(i)
    const gate = Float32Array.from({ length: blockSize }, (_, j) => (gates.filter((time) => time <= i + j).length % 2 ? 1 : 0))
    const block = instance.process([gate])
    channels.forEach((channel, c) => channel.push(...block[c]!))
  }
  return { left: channels[0]!.slice(0, count), right: channels[1]!.slice(0, count) }
}

/** The end of the sound: the number of the last sample that can be heard. */
const findEnd = (samples: readonly number[]) => samples.findLastIndex((sample) => Math.abs(sample) > 1e-3)
const findLargestStep = (samples: readonly number[]) => samples.reduce((largest, sample, i) => (i === 0 ? 0 : Math.max(largest, Math.abs(sample - samples[i - 1]!))), 0)
const countRises = (samples: readonly number[]) => samples.filter((sample, i) => i > 0 && samples[i - 1]! <= 0 && sample > 0).length

test('compiles without warnings', () => {
  expect(describeDiagnostics(code, diagnostics)).toEqual([])
})

describe('a one-shot', () => {
  test('plays the file as it is, whatever the settings for the stretch are', () => {
    const file = sine(4800, 440)
    for (const settings of [{}, { cycleMs: 5, crude: 1 }, { cycleMs: 20, crude: 0 }] as Array<Record<string, number>>) {
      const { left, right } = play([file], settings, 4700)
      left.forEach((sample, i) => expect(sample).toBeCloseTo(file.left[i]!, 6))
      right.forEach((sample, i) => expect(sample).toBeCloseTo(file.right[i]!, 6))
    }
  })

  test('is over at the end, sooner at a higher pitch', () => {
    const files = [sine(9600, 1000)]
    expect(Math.abs(findEnd(play(files, {}, 20000).left) - 9600)).toBeLessThan(300)
    expect(Math.abs(findEnd(play(files, { note: 72 }, 20000).left) - 4800)).toBeLessThan(300)
    expect(Math.abs(findEnd(play(files, { tune: -12 }, 24000).left) - 19200)).toBeLessThan(300)
  })

  test('waits for a gate, and stops with it if "hold" is on', () => {
    const files = [sine(24000, 1000)]
    expect(findEnd(play(files, {}, 4000, []).left)).toBe(-1)
    expect(Math.abs(findEnd(play(files, { hold: 1 }, 9000, [1000, 3000]).left) - 3000)).toBeLessThan(300)
    expect(Math.abs(findEnd(play(files, { hold: 1, releaseMs: 50 }, 9000, [1000, 3000]).left) - 5400)).toBeLessThan(100)
  })

  test('is silent without a file', () => {
    expect(Math.max(...play([], {}, 1000).left.map(Math.abs))).toBe(0)
  })
})

describe('the place', () => {
  const at = (settings: Record<string, number>, sample = 1000) => play([ramp], settings, sample + 1).left[sample]!

  test('follows the start, the slices and the direction', () => {
    expect(at({ start: 0.5 })).toBeCloseTo((4800 + 1000) / 9600, 3)
    expect(at({ slices: 4, slice: 1 })).toBeCloseTo((7200 + 1000) / 9600, 3)
    expect(at({ slices: 4, slice: 0.3 })).toBeCloseTo((2400 + 1000) / 9600, 3)
    expect(at({ start: 0.5, slices: 2, slice: 1 })).toBeCloseTo((7200 + 1000) / 9600, 3)
    expect(at({ reverse: 1 })).toBeCloseTo((9599 - 1000) / 9600, 3)
  })

  test('picks one of the files, however many there are', () => {
    const files = [0.1, 0.2, 0.3].map((level) => createFile(9600, () => level))
    for (const [pick, level] of [[0, 0.1], [0.34, 0.2], [0.99, 0.3], [1, 0.3]] as const) expect(play(files, { pick }, 1001).left[1000]).toBeCloseTo(level, 5)
  })

  test('only changes while it plays if "live" is on, and goes on at the same point', () => {
    const files = [createFile(9600, (i) => i / 9600), createFile(9600, (i) => 1 + i / 9600)]
    const change: [number, Record<string, number>] = [2048, { pick: 1 }]
    expect(play(files, {}, 4001, undefined, change).left[4000]).toBeCloseTo(4000 / 9600, 3)
    expect(play(files, { live: 1 }, 4001, undefined, change).left[4000]).toBeCloseTo(1 + 4000 / 9600, 3)
  })
})

describe('a loop', () => {
  test('starts over after its length', () => {
    const { left } = play([ramp], { loop: 1, loopMs: 100 }, 30000)
    for (const i of [3000, 4000]) for (const round of [1, 2, 5]) expect(left[i + round * 4800]).toBeCloseTo(i / 9600, 3)
    expect(play([ramp], { loop: 1 }, 30000).left[9600 * 2 + 5000]).toBeCloseTo(5000 / 9600, 3)
  })

  test('goes back and forth', () => {
    const { left } = play([ramp], { loop: 2, loopMs: 100 }, 30000)
    expect(left[4800 + 1000]).toBeCloseTo((4800 - 1000) / 9600, 2)
    expect(left[9600 + 1000]).toBeCloseTo(1000 / 9600, 2)
  })

  test('is a tone if it is short', () => {
    const { left } = play([sine(48000, 100)], { loop: 1, loopMs: 2 }, 48000)
    expect(Math.abs(countRises(left.map((sample, i) => sample - (left[i + 48] ?? 0))) - 500)).toBeLessThan(10)
  })
})

describe('the stretch', () => {
  test.each([[2, 2], [4, 4], [0.5, 0.5]])('of %d takes that much longer, at the same pitch', (stretch, factor) => {
    const { left } = play([sine(24000, 1000)], { stretch, crude: 0.3 }, 100000)
    const end = findEnd(left)
    expect(Math.abs(end / (24000 * factor) - 1)).toBeLessThan(0.05)
    expect(Math.abs(countRises(left.slice(0, end)) / ((1000 * end) / sampleRate) - 1)).toBeLessThan(0.05)
  })

  test('fits the beats with "sync", whatever the pitch is', () => {
    // Two beats at 120 bpm take a second.
    for (const note of [48, 60, 67]) expect(Math.abs(findEnd(play([sine(24000, 1000)], { sync: 1, syncBeats: 2, note, stretch: 3 }, 60000).left) - 48000)).toBeLessThan(400)
  })
})

test('opens "end" once at the end, and after each round of a loop', () => {
  const count = (settings: string) => {
    const source = `const s = useMachine('Sampler'); const c = createZbuf(); c.write(c.read() + 1); const { signal, end } = s({ gate: c.read() == 10, ${settings} }); out = [end, signal[0]];`
    const { bytes, channels, params } = compile(source, standardLibs, { machines: new Map([['Sampler', code]]) }).patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, fileCount: countFiles(params), files: createFileMemory(Array.from({ length: 16 }, () => ramp), new Map([[0, 1]])) }, sampleRate, blockSize)
    return Array.from({ length: 235 }, () => Array.from(instance.process([])[0]!)).flat().filter((end) => end > 0).length
  }
  // In 30080 samples, of a file with 9600.
  expect(['loop: 0', 'loop: 1', 'loop: 1, loopMs: 100', 'loop: 2', 'loop: 1, note: 72'].map(count)).toEqual([1, 3, 6, 1, 6])
})

test('does not click at a new start, a cut or an end', () => {
  // Each sample of the sine differs by up to 0.0065 from the last one, at twice the speed by twice as much.
  const files = [sine(24000, 100), sine(20000, 90)]
  const gates = [0, 700, 1500, 1600, 1610, 1650, 5000, 9000, 13000, 17000]
  for (const settings of [{}, { note: 72 }, { hold: 1 }, { loop: 1, loopMs: 90 }, { reverse: 1, start: 0.3 }, { loop: 2, loopMs: 50, live: 1 }, { stretch: 3, crude: 0 }] as Array<Record<string, number>>) {
    expect(findLargestStep(play(files, settings, 24000, gates, [8000, { pick: 1, slices: 3, slice: 0.5 }]).left), JSON.stringify(settings)).toBeLessThan(0.045)
  }
})

test('stays within bounds for any settings, and forgets NaN', () => {
  const files = [sine(24000, 300), sine(100, 1000), ramp]
  for (let seed = 0; seed < 30; seed++) {
    const settings = Object.fromEntries(pickParams(patch!.params, seed).flatMap(([id, value]) => patch!.params.filter((param) => 'id' in param && param.id === id && !param.isButton).map(({ name }) => [name, value])))
    const { left } = play(files, { ...settings, level: 1 }, 24000, [0, 3000, 6000, 12000])
    expect(Math.max(...left.map(Math.abs)), `seed ${seed}`).toBeLessThan(2.1)
  }
  const { bytes, channels, params } = compile("const s = useMachine('Sampler'); const c = createZbuf(); c.write(c.read() + 1); let x = c.read() < 3000 ? 0 / 0 : 0; out = s({ gate: c.read() == 10 || c.read() == 6000, pick: x, start: x, length: 1 + x, slice: x, note: 60 + x, stretch: 1 + x, cycleMs: 40 + x, loopMs: 100 + x, loop: 1 + x, attackMs: x, releaseMs: x, live: 1 }).signal;", standardLibs, { machines: new Map([['Sampler', code]]) }).patch!
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, fileCount: countFiles(params), files: createFileMemory(Array.from({ length: 16 }, (_, i) => files[i] ?? null), new Map([[0, 3]])) }, sampleRate, blockSize)
  const output = Array.from({ length: 100 }, () => Array.from(instance.process([])[0]!)).flat()
  expect(output.every(Number.isFinite)).toBe(true)
  expect(Math.max(...output.slice(7000))).toBeGreaterThan(0.1)
})
