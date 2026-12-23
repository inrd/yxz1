import { expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { WasmPatch } from './patch'
import { Transport } from './transport'

const sampleRate = 48000
const blockSize = 128

test('counts the beats while it plays, from the beginning each time', () => {
  const transport = new Transport(sampleRate)
  transport.moveTo(sampleRate)
  expect(transport.beats).toBe(0)
  transport.set({ tempo: 120, isPlaying: true }, sampleRate)
  transport.moveTo(2 * sampleRate)
  expect(transport.beats).toBe(2)
  transport.set({ tempo: 120, isPlaying: false }, 2 * sampleRate)
  transport.moveTo(5 * sampleRate)
  expect(transport.beats).toBe(2)
  transport.set({ tempo: 120, isPlaying: true }, 5 * sampleRate)
  expect(transport.beats).toBe(0)
})

test('goes on from the same position at another tempo', () => {
  const transport = new Transport(sampleRate)
  transport.set({ tempo: 60, isPlaying: true }, 0)
  transport.set({ tempo: 180, isPlaying: true }, 3 * sampleRate)
  expect(transport.beats).toBe(3)
  transport.moveTo(4 * sampleRate)
  expect(transport.beats).toBe(6)
})

test('scheduled settings apply from their sample on, in their order, and count from there if they are late', () => {
  const transport = new Transport(sampleRate)
  const ahead = new Transport(sampleRate)
  const changes = [
    [{ tempo: 90, isPlaying: true }, 1280],
    [{ tempo: 60, isPlaying: false }, 5120],
    [{ tempo: 60, isPlaying: true }, 5120],
    [{ tempo: 200, isPlaying: true }, 6400],
  ] as const
  for (const [settings, frame] of changes) {
    transport.schedule(settings, frame)
    ahead.set(settings, frame)
  }
  transport.moveTo(1152)
  expect(transport.isPlaying).toBe(false)
  transport.moveTo(1280)
  expect(transport.isPlaying).toBe(true)
  expect(transport.beats).toBe(0)
  transport.moveTo(5120 + 128)
  expect(transport.beats).toBe(128 / sampleRate)
  transport.moveTo(48000)
  ahead.moveTo(48000)
  expect(transport.beats).toBe(ahead.beats)
  expect(transport.tempo).toBe(200)
})

test('a patch reads the tempo and the position, and a new one continues at the same place', () => {
  const { patch } = compile('out[0] = beats; out[1] = tempo;')
  const transport = new Transport(sampleRate)
  const start = () => new WasmPatch({ module: new WebAssembly.Module(patch!.bytes), channels: patch!.channels }, sampleRate, blockSize, [], transport)
  const expected = (frame: number, tempo: number) => (frame * tempo) / 60 / sampleRate
  let instance = start()
  transport.set({ tempo: 90, isPlaying: true }, 0)
  for (let block = 0; block < 6; block++) {
    if (block === 3) instance = start()
    transport.moveTo(block * blockSize)
    const [beats, tempo] = instance.process([])
    expect(tempo![0]).toBe(90)
    for (const i of [0, 1, blockSize - 1]) expect(beats![i]).toBeCloseTo(expected(block * blockSize + i, 90), 12)
  }
  transport.set({ tempo: 90, isPlaying: false }, 6 * blockSize)
  const [beats] = instance.process([])
  expect(new Set(beats)).toEqual(new Set([transport.beats]))
})
