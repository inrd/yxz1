import { expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { fileFields } from '../runtime/abi'
import type { SavedAudio } from './audio-library'
import type { ParamValue } from './param-values'
import { PatchAudio } from './patch-audio'

const { params } = compile('const a = createAudioFile(); const f = createAudioFiles(3); let i = beats; out[0] = a[0].read(0) + f[i][0].read(0);').patch!

const [x, y, gone] = ['01', '02', '03'].map((digits) => digits.repeat(16)) as [string, string, string]

/** Files of a single sample, whose names are their ids. Each time one is loaded, it is added to the list. */
function prepareFiles(samples: Record<string, number>) {
  const loaded: string[] = []
  const load = async (id: string) => {
    loaded.push(id)
    return { numberOfChannels: 1, getChannelData: () => Float32Array.of(samples[id]!) } as unknown as AudioBuffer
  }
  const library = { get: (id: string) => (id in samples ? ({ id, name: id } as SavedAudio) : undefined) }
  return { loaded, audio: new PatchAudio({ load, library } as unknown as ConstructorParameters<typeof PatchAudio>[0]) }
}

const pick = (...files: string[]) => new Map<string, ParamValue>([['a', { audio: x, name: 'x' }], ['f', { files: files.map((audio) => ({ audio, name: audio })) }]])

test('loads each file of a list once, and keeps the memory for as long as the files and their order are the same', async () => {
  const { loaded, audio } = prepareFiles({ [x]: 1, [y]: 2 })
  const { memory, problem } = await audio.prepare(params, pick(y, x, y))
  expect(problem).toBeNull()
  expect(loaded.toSorted()).toEqual([x, y])
  // x is in "a" and in the list, and y twice in the list.
  const addresses = [0, 1, 2, 3].map((file) => new Int32Array(memory!.buffer)[file * fileFields])
  expect([addresses[2], addresses[3]]).toEqual([addresses[0], addresses[1]])
  expect((await audio.prepare(params, pick(y, x, y))).memory).toBe(memory!)
  expect((await audio.prepare(params, pick(x, y, y))).memory).not.toBe(memory!)
})

test('leaves the place of a missing file silent, and leaves out what is too much', async () => {
  const { audio } = prepareFiles({ [x]: 1, [y]: 2 })
  const { memory } = await audio.prepare(params, pick(y, gone))
  // The number of files stands in the memory too, so one that is missing is not the same as none.
  expect((await audio.prepare(params, pick(y))).memory).not.toBe(memory!)
  const all = await audio.prepare(params, pick(y, x, y))
  expect((await audio.prepare(params, pick(y, x, y, x))).memory).toBe(all.memory!)
})
