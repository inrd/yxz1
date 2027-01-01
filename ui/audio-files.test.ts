import { expect, test } from 'bun:test'
import { findAudioId, isAudioId } from './audio-library'
import { createTestAudio } from './test-audio'

test('keeps a file under its name without the extension', async () => {
  const { files, stored } = createTestAudio()
  const { saved, isKept } = await files.add(new File(['abc'], 'Kick 1.wav'))
  expect(saved).toMatchObject({ name: 'Kick 1', extension: '.wav' })
  expect(isKept).toBe(true)
  expect([...stored.keys()]).toEqual([saved.id])
  expect((await files.read(saved.id))!.name).toBe('Kick 1.wav')
})

test('keeps the same file only once, with the name that it has by now', async () => {
  const { files, library } = createTestAudio()
  const { saved } = await files.add(new File(['abc'], 'a.wav'))
  library.rename(saved.id, 'Kick')
  expect((await files.add(new File(['abc'], 'b.wav'))).saved).toMatchObject({ id: saved.id, name: 'Kick' })
  expect(library.list()).toHaveLength(1)
})

test('gives another file with the same name a free one', async () => {
  const { files, library } = createTestAudio()
  await files.add(new File(['abc'], 'a.wav'))
  await files.add(new File(['abcd'], 'a.wav'))
  expect(library.list().map(({ name }) => name)).toEqual(['a', 'a 2'])
})

test('does not keep what has no audio', async () => {
  const { files, library, stored } = createTestAudio()
  expect(files.add(new File([], 'notes.txt'))).rejects.toThrow('notes.txt cannot be read as audio')
  await Promise.resolve()
  expect(library.list()).toEqual([])
  expect(stored.size).toBe(0)
})

test('goes on with a file until the page closes if there is no room for it', async () => {
  const { files } = createTestAudio({ isFull: true })
  const { saved, isKept } = await files.add(new File(['abc'], 'a.wav'))
  expect(isKept).toBe(false)
  expect(await files.load(saved.id)).toMatchObject({ length: 3 })
  expect((await files.read(saved.id))!.size).toBe(3)
})

test('decodes a file only once, and has nothing for one that was deleted', async () => {
  const { files, library, countDecodings } = createTestAudio()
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

test('finds the shapes of files that were added without one', async () => {
  const { files, library, countDecodings } = createTestAudio()
  const { saved } = await files.add(new File(['abc'], 'a.wav'))
  expect(saved.shape).toHaveLength(40)
  library.update(saved.id, { extension: '.wav', shape: '' })
  library.rename(saved.id, 'Kick')
  // One whose file is gone.
  library.add('0'.repeat(32), 'gone.wav')
  let shown = 0
  await files.findShapes(() => shown++)
  expect(library.get(saved.id)).toEqual({ ...saved, name: 'Kick' })
  expect(shown).toBe(1)
  await files.findShapes(() => shown++)
  expect(shown).toBe(1)
  expect(countDecodings()).toBe(1)
})
