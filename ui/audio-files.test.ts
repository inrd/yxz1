import { expect, test } from 'bun:test'
import { AudioFiles } from './audio-files'
import { AudioLibrary, findAudioId, isAudioId } from './audio-library'

/** Files are read as audio unless they are empty. Each has as many samples as bytes. */
function setUp({ isFull = false } = {}) {
  const stored = new Map<string, Blob>()
  const library = new AudioLibrary(null)
  let decodings = 0
  const files = new AudioFiles({
    library,
    storage: {
      async write(id, file) {
        if (isFull) throw new DOMException('Full', 'QuotaExceededError')
        stored.set(id, file)
      },
      read: async (id) => stored.get(id) ?? null,
    },
    async decode(bytes) {
      decodings++
      if (bytes.byteLength === 0) throw new Error('No audio')
      return { length: bytes.byteLength, numberOfChannels: 1 } as AudioBuffer
    },
  })
  return { files, library, stored, countDecodings: () => decodings }
}

test('keeps a file under its name without the extension', async () => {
  const { files, stored } = setUp()
  const { saved, isKept } = await files.add(new File(['abc'], 'Kick 1.wav'))
  expect(saved).toMatchObject({ name: 'Kick 1', extension: '.wav' })
  expect(isKept).toBe(true)
  expect([...stored.keys()]).toEqual([saved.id])
  expect((await files.read(saved.id))!.name).toBe('Kick 1.wav')
})

test('keeps the same file only once, with the name that it has by now', async () => {
  const { files, library } = setUp()
  const { saved } = await files.add(new File(['abc'], 'a.wav'))
  library.rename(saved.id, 'Kick')
  expect((await files.add(new File(['abc'], 'b.wav'))).saved).toMatchObject({ id: saved.id, name: 'Kick' })
  expect(library.list()).toHaveLength(1)
})

test('gives another file with the same name a free one', async () => {
  const { files, library } = setUp()
  await files.add(new File(['abc'], 'a.wav'))
  await files.add(new File(['abcd'], 'a.wav'))
  expect(library.list().map(({ name }) => name)).toEqual(['a', 'a 2'])
})

test('does not keep what has no audio', async () => {
  const { files, library, stored } = setUp()
  expect(files.add(new File([], 'notes.txt'))).rejects.toThrow('notes.txt cannot be read as audio')
  await Promise.resolve()
  expect(library.list()).toEqual([])
  expect(stored.size).toBe(0)
})

test('goes on with a file until the page closes if there is no room for it', async () => {
  const { files } = setUp({ isFull: true })
  const { saved, isKept } = await files.add(new File(['abc'], 'a.wav'))
  expect(isKept).toBe(false)
  expect(await files.load(saved.id)).toMatchObject({ length: 3 })
  expect((await files.read(saved.id))!.size).toBe(3)
})

test('decodes a file only once, and has nothing for one that was deleted', async () => {
  const { files, library, countDecodings } = setUp()
  const { saved } = await files.add(new File(['abc'], 'a.wav'))
  expect(await files.load(saved.id)).toMatchObject({ length: 3 })
  expect(countDecodings()).toBe(1)
  library.remove(saved.id)
  expect(await files.load(saved.id)).toBeNull()
  library.restore(saved)
  expect(await files.load(saved.id)).toMatchObject({ length: 3 })
})

test('gives a file an id that only depends on its content', async () => {
  const id = await findAudioId(new TextEncoder().encode('abc').buffer)
  expect(id).toBe('ba7816bf8f01cfea414140de5dae2223')
  expect(isAudioId(id)).toBe(true)
  expect(isAudioId('../patches')).toBe(false)
})
