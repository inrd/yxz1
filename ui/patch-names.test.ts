import { describe, expect, test } from 'bun:test'
import { compareNames, findCopyName, findFreeName, matchesName, tidyName } from './patch-names'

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

describe('matchesName', () => {
  test('finds a part of a name, whatever its case', () => {
    expect(matchesName('Acid Bass', 'bas')).toBe(true)
    expect(matchesName('acid bass', 'ACID')).toBe(true)
    expect(matchesName('Acid Bass', 'kick')).toBe(false)
  })

  test('needs every word, in any order', () => {
    expect(matchesName('Acid Bass 2', ' 2  acid ')).toBe(true)
    expect(matchesName('Acid Bass 2', 'acid 3')).toBe(false)
  })

  test('finds everything without a word', () => {
    expect(matchesName('Bass', '')).toBe(true)
    expect(matchesName('Bass', '  ')).toBe(true)
  })

  test('finds letters that were typed as several characters', () => {
    expect(matchesName('Fl\u00fcte', 'u\u0308')).toBe(true)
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
