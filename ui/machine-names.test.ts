import { expect, test } from 'bun:test'
import { findMachineNames } from './machine-names'

const names = ['Tape Delay', 'Lowpass Gate', 'Noise Gate', 'Granular', 'Ping-Pong Delay', 'Plate Reverb', 'Pad']

test.each([
  ['p', ['Pad', 'Ping-Pong Delay', 'Plate Reverb', 'Lowpass Gate', 'Tape Delay']],
  ['GATE', ['Lowpass Gate', 'Noise Gate']],
  [' pong ', ['Ping-Pong Delay']],
  ['ate', ['Lowpass Gate', 'Noise Gate', 'Plate Reverb']],
  ['x', []],
])('%j finds %j', (text, found) => {
  expect(findMachineNames(names, text)).toEqual(found)
})

test('an empty text finds all, in alphabetical order', () => {
  expect(findMachineNames(names, '')).toEqual(names.toSorted())
})
