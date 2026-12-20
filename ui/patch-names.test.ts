import { describe, expect, test } from 'bun:test'
import { compareNames, findCopyName, findFreeName, tidyName } from './patch-names'

test('sorts names as people do', () => {
  const names = ['patch 10', 'Patch 2', 'drums/snare', 'Bass', 'drums/kick', 'acid']
  expect(names.sort(compareNames)).toEqual(['acid', 'Bass', 'drums/kick', 'drums/snare', 'Patch 2', 'patch 10'])
})

describe('tidyName', () => {
  test('keeps slashes and other characters', () => {
    expect(tidyName('drums/kick <b>ü</b>')).toBe('drums/kick <b>ü</b>')
  })

  test('puts a name on one line', () => {
    expect(tidyName('  a \n\t b\0 ')).toBe('a b')
    expect(tidyName(' \n ')).toBe('')
  })

  test('limits the length without splitting a character', () => {
    expect(tidyName('🎹'.repeat(200))).toBe('🎹'.repeat(100))
  })
})

describe('findFreeName', () => {
  test('keeps a free name', () => {
    expect(findFreeName('Bass', ['Lead'])).toBe('Bass')
    expect(findFreeName('Bass 7', ['Bass'])).toBe('Bass 7')
  })

  test('counts on from a taken one', () => {
    expect(findFreeName('Patch', ['Patch'])).toBe('Patch 2')
    expect(findFreeName('Patch', ['Patch', 'Patch 2', 'Patch 4'])).toBe('Patch 3')
    expect(findFreeName('Patch 2', ['Patch 2', 'Patch 3'])).toBe('Patch 4')
  })

  test('takes names that only differ in case as the same', () => {
    expect(findFreeName('bass', ['BASS'])).toBe('bass 2')
  })
})

test('names copies', () => {
  expect(findCopyName('Bass', ['Bass'])).toBe('Bass copy')
  expect(findCopyName('Bass', ['Bass', 'Bass copy'])).toBe('Bass copy 2')
  expect(findCopyName('Bass copy', ['Bass', 'Bass copy'])).toBe('Bass copy 2')
  expect(findCopyName('Bass copy 2', ['Bass copy 2'])).toBe('Bass copy 3')
})
