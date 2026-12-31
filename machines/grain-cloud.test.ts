import { expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { createFileMemory, type AudioFileData } from '../engine/file-memory'
import { WasmPatch } from '../engine/patch'
import { standardLibs } from '../libs'
import { countFiles } from '../runtime/abi'
import { standardMachines } from '.'
import { pickParams } from './pick-params'

const blockSize = 128
const sampleRate = 48000
const code = standardMachines.get('Grain Cloud')!.code
const { patch, diagnostics } = compile(code, standardLibs)

const createFile = (length: number, getSample: (i: number) => number): AudioFileData => {
  const left = Float32Array.from({ length }, (_, i) => getSample(i))
  return { left, right: left }
}
const sine = (hz: number, length = 48000) => createFile(length, (i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sampleRate))

const prepareFiles = (files: readonly AudioFileData[]) => createFileMemory(Array.from({ length: 16 }, (_, i) => files[i] ?? null), new Map([[0, files.length]]))

/** What a patch gives that calls the machine as "cloud". "n" is the number of samples so far. */
function play(options: string, outputs: string, files: readonly AudioFileData[], seconds: number): number[][] {
  const source = `const cloud = useMachine('Grain Cloud'); const c = createZbuf(); c.write(c.read() + 1); const n = c.read(); const { signal, gate, end } = cloud({ level: 1, width: 0, ${options} }); out = [${outputs}, 0 * (n + signal[0] + gate + end)];`
  const result = compile(source, standardLibs, { machines: new Map([['Grain Cloud', code]]) })
  expect(describeDiagnostics(source, result.diagnostics)).toEqual([])
  const { bytes, channels, params } = result.patch!
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, fileCount: countFiles(params), files: prepareFiles(files) }, sampleRate, blockSize)
  const channelsPlayed: number[][] = channels.outputs === 0 ? [] : Array.from({ length: channels.outputs }, () => [])
  for (let i = 0; i < seconds * sampleRate; i += blockSize) instance.process([]).forEach((channel, k) => channelsPlayed[k]!.push(...channel))
  return channelsPlayed
}

const getPeak = (samples: readonly number[]) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)
const listRises = (samples: readonly number[]) => samples.flatMap((sample, i) => (sample > 0 && !((samples[i - 1] ?? 0) > 0) ? [i] : []))

test('compiles without warnings', () => {
  expect(describeDiagnostics(code, diagnostics)).toEqual([])
})

test('sounds by itself with a file, and is silent without one', () => {
  expect(getPeak(play('', 'signal[0]', [sine(440)], 0.5)[0]!)).toBeGreaterThan(0.2)
  expect(getPeak(play('', 'signal[0]', [], 0.5)[0]!)).toBe(0)
})

test.each([[0.1, 60, 440], [-1, 60, 440], [0, 72, 880], [2, 48, 220]])('at a speed of %d, the note %d has its pitch', (speed, note, hz) => {
  const [left] = play(`speed: ${speed}, note: ${note}, scatterMs: 0, jitter: 0, rateHz: 10, lengthMs: 200`, 'signal[0]', [sine(440)], 1.5)
  expect(Math.abs(listRises(left!.slice(24000)).length - hz)).toBeLessThan(hz * 0.06)
})

test('moves through the file at its speed, and jumps back with a reset', () => {
  // The height of the file tells the position.
  const ramp = createFile(48000, (i) => 1 + i / 48000)
  const [left] = play('position: 0.25, speed: 0.5, scatterMs: 0, jitter: 0, rateHz: 100, lengthMs: 20, reset: n >= 24000 && n < 24100', 'signal[0]', [ramp], 0.8)
  const at = (sample: number) => left!.slice(sample - 240, sample + 240).reduce((sum, value) => sum + value, 0) / 480
  // Up to a grain earlier.
  expect(Math.abs(at(12000) - 1.375)).toBeLessThan(0.02)
  expect(Math.abs(at(23000) - 1.49)).toBeLessThan(0.02)
  expect(Math.abs(at(26000) - 1.27)).toBeLessThan(0.02)
})

test('opens "end" after each round, in both directions, and never if it stands still', () => {
  const count = (speed: number) => listRises(play(`speed: ${speed}, position: 0.5`, 'end', [sine(440, 9600)], 1)[0]!).length
  expect([1, -1, 2, 0].map(count)).toEqual([5, 5, 10, 0])
})

test('the clock plays every grain with a rate of 0', () => {
  const [gate, signal] = play('rateHz: 0, clock: wrap(n, 0, 12000) < 6000, lengthMs: 50', 'gate, signal[0]', [sine(440)], 1)
  expect(listRises(gate!)).toEqual([0, 12000, 24000, 36000])
  // Between the grains, there is nothing.
  expect(getPeak(signal!.slice(12000, 14400))).toBeGreaterThan(0.2)
  expect(getPeak(signal!.slice(14500, 24000))).toBeLessThan(1e-3)
})

test('opens "gate" with each grain, also with as many as there can be', () => {
  expect(Math.abs(listRises(play('rateHz: 40, jitter: 1', 'gate', [sine(440)], 1)[0]!).length - 40)).toBeLessThanOrEqual(2)
  expect(Math.abs(listRises(play('rateHz: 200, lengthMs: 300, jitter: 0', 'gate', [sine(440)], 1)[0]!).length - 50)).toBeLessThanOrEqual(1)
})

test('picks a file, and mixes them with a spread', () => {
  const files = [0.1, 0.2, 0.3].map((level) => createFile(9600, () => level))
  // One grain at a time, so that the height tells its file.
  const listLevels = (options: string) => {
    const [left] = play(`rateHz: 0, clock: wrap(n, 0, 2400) < 100, lengthMs: 40, ${options}`, 'signal[0]', files, 2)
    return new Set(Array.from({ length: 38 }, (_, i) => left![i * 2400 + 960 + 2400]!.toFixed(1)))
  }
  expect([listLevels('pick: 0'), listLevels('pick: 0.5'), listLevels('pick: 1')]).toEqual([new Set(['0.1']), new Set(['0.2']), new Set(['0.3'])])
  expect(listLevels('pick: 0.5, pickSpread: 1')).toEqual(new Set(['0.1', '0.2', '0.3']))
})

test('stays within bounds for any settings', () => {
  const files = [sine(300), sine(1000, 100), sine(90, 20000)]
  for (let seed = 0; seed < 30; seed++) {
    const instance = new WasmPatch({ module: new WebAssembly.Module(patch!.bytes), channels: patch!.channels, fileCount: 16, files: prepareFiles(files) }, sampleRate, blockSize, pickParams(patch!.params, seed))
    const output = Array.from({ length: 200 }, () => Array.from(instance.process([])[0]!)).flat()
    expect(getPeak(output), `seed ${seed}`).toBeLessThan(2)
  }
})

test('forgets NaN', () => {
  const names = ['pick', 'pickSpread', 'position', 'speed', 'scatterMs', 'rateHz', 'jitter', 'lengthMs', 'reverse', 'note', 'tune', 'detune']
  const [left] = play(`${names.map((name) => `${name}: n < 3000 ? 0 / (n - n) : ${{ note: 60, rateHz: 30, lengthMs: 100 }[name] ?? 0}`).join(', ')}`, 'signal[0]', [sine(440)], 0.8)
  expect(left!.every(Number.isFinite)).toBe(true)
  expect(getPeak(left!.slice(20000))).toBeGreaterThan(0.1)
})
