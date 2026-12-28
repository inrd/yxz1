import { expect, test } from 'bun:test'
import { describeRecording, formatTime, nameRecording } from './recording-messages'

test('shows hours only if there are some', () => {
  expect([0, 9.99, 65, 3599.9, 3605].map(formatTime)).toEqual(['0:00', '0:09', '1:05', '59:59', '1:00:05'])
})

test('names a file after what played and the time, with characters that every system allows', () => {
  expect(nameRecording('Dub: 1/2', new Date(2026, 0, 5, 7, 8, 9))).toBe('Dub： 1／2 2026-01-05 07-08-09.wav')
})

test('only says something if a recording is not as expected', () => {
  expect(describeRecording({ end: 'stopped', samples: 48000, lostSamples: 0 }, 48000)).toBe('')
  expect(describeRecording({ end: 'stopped', samples: 480000, lostSamples: 24000 }, 48000)).toContain('gaps of 0.50 s')
  expect(describeRecording({ end: 'full', samples: 1, lostSamples: 0 }, 48000)).toContain('cannot be larger')
  expect(describeRecording({ end: 'noSpace', samples: 0, lostSamples: 0 }, 48000)).toContain('Nothing was recorded')
})
