import { expect, test } from 'bun:test'
import { FilePlayer } from './file-player'

/** Stands for the audio of a file. The player only passes it on. */
const createAudio = () => ({}) as AudioBuffer

function setUp() {
  const played: Array<AudioBuffer | null> = []
  const decodings = new Map<string, PromiseWithResolvers<AudioBuffer>>()
  const player = new FilePlayer({
    decode({ name }) {
      const decoding = Promise.withResolvers<AudioBuffer>()
      decodings.set(name, decoding)
      return decoding.promise
    },
  })
  return {
    player,
    played,
    decodings,
    engine: { setFile: (audio: AudioBuffer | null) => void played.push(audio) },
    load: (name: string) => player.load(new File([], name)),
  }
}

test('plays a file that was loaded before the engine started', async () => {
  const { player, played, decodings, engine, load } = setUp()
  const audio = createAudio()
  player.select(true)
  const loaded = load('a.wav')
  decodings.get('a.wav')!.resolve(audio)
  expect(await loaded).toBe(audio)
  player.start(engine)
  expect(played).toEqual([audio])
})

test('plays only while it is selected, and does not start again if it already is', async () => {
  const { player, played, decodings, engine, load } = setUp()
  const audio = createAudio()
  player.start(engine)
  const loaded = load('a.wav')
  decodings.get('a.wav')!.resolve(audio)
  await loaded
  expect(played).toEqual([null, null])
  player.select(true)
  player.select(true)
  player.select(false)
  expect(played.slice(2)).toEqual([audio, null])
})

test('plays the last of several files, whichever is decoded first', async () => {
  const { player, played, decodings, engine, load } = setUp()
  const last = createAudio()
  player.start(engine)
  player.select(true)
  played.length = 0
  const loads = [load('a.wav'), load('broken.wav'), load('b.wav')]
  decodings.get('b.wav')!.resolve(last)
  decodings.get('broken.wav')!.reject(new Error())
  decodings.get('a.wav')!.resolve(createAudio())
  expect(await Promise.all(loads)).toEqual([null, null, last])
  expect(played).toHaveLength(1)
  expect(played[0]).toBe(last)
})

test('keeps the previous file if the next one cannot be read', async () => {
  const { player, played, decodings, engine, load } = setUp()
  const audio = createAudio()
  player.start(engine)
  player.select(true)
  const loaded = load('a.wav')
  decodings.get('a.wav')!.resolve(audio)
  await loaded
  played.length = 0
  const failed = load('notes.txt')
  decodings.get('notes.txt')!.reject(new Error())
  expect(failed).rejects.toThrow('notes.txt cannot be read as audio')
  await failed.catch(() => {})
  expect(played).toEqual([])
  player.select(false)
  player.select(true)
  expect(played.at(-1)).toBe(audio)
})
