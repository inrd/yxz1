import { expect, test } from 'bun:test'
import { getFrequency, getFrequencyPosition } from './frequency-scale'

test('goes from 20 Hz to 20 kHz', () => {
  expect(getFrequency(0)).toBe(20)
  expect(getFrequency(1)).toBe(20000)
})

test('brings each frequency of the knob back, at its steps', () => {
  for (let step = 0; step <= 1000; step++) {
    const frequency = getFrequency(step / 1000)
    const position = Math.round(getFrequencyPosition(frequency) * 1000) / 1000
    expect(getFrequency(position)).toBe(frequency)
  }
})
