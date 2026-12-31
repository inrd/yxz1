import { expect, test } from 'bun:test'
import { exportArchive, readArchive } from './patch-archive'
import { createZip, readZip } from './zip'

const date = new Date(2026, 11, 31, 14, 30)
const toFile = (content: Blob, name = 'a.zip') => new File([content], name)
const text = (content: string) => new Blob([content])

/** Has a folder "song" with "Bass.txt", and in its folder "audio" a file "k.wav" with 300 times the letter a. Made by another program, which compressed it. */
const otherZip = 'UEsDBAoAAAAAAIF4n10AAAAAAAAAAAAAAAAFAAAAc29uZy9QSwMECgAAAAAAgXifXQAAAAAAAAAAAAAAAAsAAABzb25nL2F1ZGlvL1BLAwQUAAAACACBeJ9dCRmXiQcAAAAsAQAAEAAAAHNvbmcvYXVkaW8vay53YXZLTBwFxAIAUEsDBAoAAAAAAIF4n12zyDuQCwAAAAsAAAANAAAAc29uZy9CYXNzLnR4dG91dFswXSA9IDA7UEsBAh4DCgAAAAAAgXifXQAAAAAAAAAAAAAAAAUAAAAAAAAAAAAQAO1BAAAAAHNvbmcvUEsBAh4DCgAAAAAAgXifXQAAAAAAAAAAAAAAAAsAAAAAAAAAAAAQAO1BIwAAAHNvbmcvYXVkaW8vUEsBAh4DFAAAAAgAgXifXQkZl4kHAAAALAEAABAAAAAAAAAAAQAAAKSBTAAAAHNvbmcvYXVkaW8vay53YXZQSwECHgMKAAAAAACBeJ9ds8g7kAsAAAALAAAADQAAAAAAAAABAAAApIGBAAAAc29uZy9CYXNzLnR4dFBLBQYAAAAABAAEAOUAAAC3AAAAAAA='

test('an archive gives back the file and the audio, with the names that they had', async () => {
  const audio = [new File([new Uint8Array([0, 255, 7])], 'Kick 1/2 é.wav'), new File(['x'], '低音')]
  const { name, content } = await exportArchive({ name: 'Bass v1.2.txt', text: 'out[0] = 0;' }, audio, date)
  expect(name).toBe('Bass v1.2.zip')
  const archive = await readArchive(toFile(content))
  expect(archive.files).toEqual([{ name: 'Bass v1.2.txt', text: 'out[0] = 0;' }])
  const files = await Promise.all(archive.audio.map(({ read }) => read()))
  expect(files.map((file) => file.name)).toEqual(['Kick 1/2 é.wav', '低音'])
  expect(Array.from(new Uint8Array(await files[0]!.arrayBuffer()))).toEqual([0, 255, 7])
})

test('takes a zip of another program, with compressed files in a folder', async () => {
  const archive = await readArchive(toFile(new Blob([Uint8Array.fromBase64(otherZip)])))
  expect(archive.files).toEqual([{ name: 'Bass.txt', text: 'out[0] = 0;' }])
  expect(await (await archive.audio[0]!.read()).text()).toBe('a'.repeat(300))
})

test('leaves out what macOS adds, and what is no patch', async () => {
  const zip = await createZip([{ name: '__MACOSX/audio/._k.wav', content: text('x') }, { name: 'audio/.DS_Store', content: text('x') }, { name: 'cover.png', content: text('x') }, { name: 'audio/k.wav', content: text('x') }], date)
  const { files, audio } = await readArchive(toFile(zip))
  expect([files.length, ...audio.map(({ name }) => name)]).toEqual([0, 'k.wav'])
})

test('tells what cannot be read', async () => {
  expect(readArchive(toFile(text('no zip')))).rejects.toThrow('"a.zip" is not a zip file that can be read, or it is damaged')
  expect(readArchive(toFile(await createZip([], date)))).rejects.toThrow('"a.zip" has no patches or audio files')
  const bytes = new Uint8Array(await (await createZip([{ name: 'audio/k.wav', content: text('abcdef') }], date)).arrayBuffer())
  // The content of the first file.
  bytes[30 + 'audio/k.wav'.length]! ^= 1
  const { audio } = await readArchive(toFile(new Blob([bytes])))
  expect(audio[0]!.read()).rejects.toThrow('"k.wav" in "a.zip" is damaged')
})

test('finds the files of a zip with a comment behind it', async () => {
  const bytes = new Uint8Array(await (await createZip([{ name: 'a', content: text('b') }], date)).arrayBuffer())
  bytes[bytes.length - 2] = 5
  const [entry] = await readZip(new Blob([bytes, 'hello']))
  expect(await (await entry!.read()).text()).toBe('b')
})
