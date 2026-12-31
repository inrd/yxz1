import { describe, expect, test } from 'bun:test'
import { standardMachines } from '../machines'
import { machineGroups } from '../machines/groups'
import { findMachines, noGroup } from './machine-groups'

const standard = Array.from(standardMachines, ([name, { code }]) => ({ name, code }))
const create = (name: string, code = '') => ({ name, code })
const list = (machines: Array<{ name: string; code: string }>, text = '') => findMachines(machines, text).map(({ name, machines }) => [name, machines.map(({ name }) => name)])
const findNames = (text: string) => findMachines(standard, text).flatMap(({ machines }) => machines.map(({ name }) => name))

test('an empty text finds every standard machine, by group and by the alphabet', () => {
  const groups = findMachines(standard, ' ')
  expect(groups.map(({ name }) => name)).toEqual([...machineGroups])
  expect(groups.flatMap(({ machines }) => machines)).toHaveLength(standard.length)
  expect(list(standard)[5]).toEqual(['Delays', ['Bucket Brigade', 'Ping-Pong Delay', 'Tape Delay']])
})

test('machines of the user stand among the standard ones, before them without a group, and behind them with one of their own', () => {
  const own = [create('Zap', '// Group: lasers'), create('Untitled'), create('Dust', '// Group: delays'), create('Beam', '// Group: Lasers'), create('Bow', '// Group: Bowed')]
  const groups = list([...own, ...standard])
  expect(groups[0]).toEqual([noGroup, ['Untitled']])
  expect(groups).toContainEqual(['Delays', ['Bucket Brigade', 'Dust', 'Ping-Pong Delay', 'Tape Delay']])
  expect(groups.slice(-2)).toEqual([['Bowed', ['Bow']], ['Lasers', ['Beam', 'Zap']]])
})

describe('a text', () => {
  test('finds names first by how they start, then by their words, then by any part', () => {
    const names = ['Tape Delay', 'Lowpass Gate', 'Noise Gate', 'Granular', 'Ping-Pong Delay', 'Plate Reverb', 'Pad'].map((name) => create(name))
    expect(list(names, 'p')).toEqual([[noGroup, ['Pad', 'Ping-Pong Delay', 'Plate Reverb', 'Lowpass Gate', 'Tape Delay']]])
    expect(list(names, 'GATE')).toEqual([[noGroup, ['Lowpass Gate', 'Noise Gate']]])
    expect(list(names, ' pong ')).toEqual([[noGroup, ['Ping-Pong Delay']]])
    expect(list(names, 'ping pong')).toEqual([[noGroup, ['Ping-Pong Delay']]])
    expect(list(names, 'delay ta')).toEqual([[noGroup, ['Tape Delay']]])
    expect(list(names, 'x')).toEqual([])
  })

  test.each([
    ['fm', 'FM'],
    ['filter', 'Filter'],
    ['s&h', 'Sample and Smooth'],
    ['sample and hold', 'Sample and Smooth'],
    ['VCA', 'VCA'],
    ['crossfade', 'Crossfader'],
    ['merge', 'Merger'],
    ['mid side', 'Stereo'],
    ['echo', 'Bucket Brigade'],
    ['dub echo', 'Tape Delay'],
    ['stutter', 'Beat Repeat'],
    ['ring mod', 'Math'],
  ])('%j finds %j first', (text, name) => {
    expect(findNames(text)[0]).toBe(name)
  })

  test('finds all of a group by its name', () => {
    expect(list(standard, 'reverbs')).toEqual([['Reverbs', ['Plate Reverb', 'Room Reverb', 'Shimmer Reverb', 'Spring Reverb']]])
  })

  test('finds search words only from their start, and puts them behind the names', () => {
    const machines = [create('Alpha', '// Search: delegate, gate'), create('Beta', '// Search: delegate'), create('Noise Gate')]
    expect(list(machines, 'gate')).toEqual([[noGroup, ['Noise Gate', 'Alpha']]])
  })

  test('puts the group with the best match first', () => {
    expect(list([create('Echo', '// Group: Tools'), create('Tape', '// Group: Delays\n// Search: echo')], 'echo')).toEqual([['Tools', ['Echo']], ['Delays', ['Tape']]])
  })
})
