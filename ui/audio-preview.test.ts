import { expect, test } from 'bun:test'
import { AudioPreview } from './audio-preview'

/** With files that load when told to. */
function setUp() {
  const loads = new Map<string, (audio: AudioBuffer | null) => void>()
  const log: string[] = []
  const ends: Array<() => void> = []
  const preview: AudioPreview = new AudioPreview({
    load: (id) => new Promise((resolve) => loads.set(id, resolve)),
    play(audio, onEnd) {
      const name = audio as unknown as string
      log.push(`play ${name}`)
      ends.push(onEnd)
      return { stop: () => log.push(`stop ${name}`), getProgress: () => 0.5 }
    },
    onChange: () => log.push(`show ${preview.id}`),
  })
  const finish = (id: string) => loads.get(id)!(id as unknown as AudioBuffer)
  return { preview, loads, log, ends, finish }
}

test('a file plays until it is toggled again', async () => {
  const { preview, log, finish } = setUp()
  const started = preview.toggle('a')
  expect(preview.id).toBe('a')
  finish('a')
  expect(preview.progress).toBe(0)
  expect(await started).toBe(true)
  expect(preview.progress).toBe(0.5)
  await preview.toggle('a')
  expect(preview.progress).toBe(0)
  expect(log).toEqual(['show a', 'play a', 'stop a', 'show '])
})

test('another file takes the place of the one that plays, whose end then changes nothing', async () => {
  const { preview, log, ends, finish } = setUp()
  const first = preview.toggle('a')
  finish('a')
  await first
  const second = preview.toggle('b')
  finish('b')
  await second
  ends[0]!()
  expect(preview.id).toBe('b')
  ends[1]!()
  expect(preview.id).toBe('')
  expect(log).toEqual(['show a', 'play a', 'stop a', 'show b', 'play b', 'stop b', 'show '])
})

test('a file that is stopped while it loads never plays', async () => {
  const { preview, log, finish } = setUp()
  const started = preview.toggle('a')
  preview.stop()
  finish('a')
  expect(await started).toBe(true)
  expect(log).toEqual(['show a', 'show '])
})

test('a file that is not here is reported', async () => {
  const { preview, loads } = setUp()
  const started = preview.toggle('a')
  loads.get('a')!(null)
  expect(await started).toBe(false)
  expect(preview.id).toBe('')
})
