import { describe, expect, test } from 'bun:test'
import type { ParamValue } from './param-values'
import { noSources } from './patch-files'
import { checkLinkLength, formatPatchLink, isSameContent, parsePatchLink } from './patch-link'

const page = 'https://example.com/app/'
const content = {
  code: "// 100% & more: ü + 'a' = #1?\nout[0] = in[0] * 0.5;\n",
  params: new Map<string, ParamValue>([['gain', 0.25], ['mode', 'hard'], ['steps', [1, 2]], ['shape', [[0, 0], [0.5, 1], [1, 0, 4]]], ['amounts', { 'dry left': 0.5 }]]),
}
const getHash = (link: string) => new URL(link).hash

describe('a link', () => {
  test('brings back the patch, its source and the tempo', () => {
    const link = formatPatchLink(page, 'Bass & <b>drum</b> #2', content, { name: 'sine', frequency: 440, level: -18 }, 96)
    expect(link).toStartWith(`${page}#`)
    expect(parsePatchLink(getHash(link))).toEqual({
      name: 'Bass & <b>drum</b> #2',
      content,
      sources: noSources,
      source: { name: 'sine', frequency: 440, level: -18, seed: undefined },
      tempo: 96,
    })
  })

  test('brings back the machines and libs that go along', () => {
    const sources = { machines: [{ name: 'Drum & bass', code: 'out[0] = 1;', params: new Map([['x', 1]]) }], libs: [{ name: 'L', code: 'export const A = 1;' }] }
    const link = formatPatchLink(page, 'a', content, { name: 'off' }, 120, sources)
    expect(parsePatchLink(getHash(link))).toMatchObject({ content, sources })
  })

  test('brings back the number of a machine', () => {
    const link = formatPatchLink(page, 'a', content, { name: 'arpeggio', level: 0, seed: 4294967295 }, 120)
    expect(parsePatchLink(getHash(link))!.source).toEqual({ name: 'arpeggio', frequency: undefined, level: 0, seed: 4294967295 })
  })

  test('takes the place of the hash that the page has', () => {
    expect(formatPatchLink(`${page}?a=1#reference-sin`, 'a', content, { name: 'off' }, 120)).toStartWith(`${page}?a=1#name=a&`)
  })

  // The form in the docs. Links like these are out there, so this must not change.
  test('can be made by hand, with only the code', () => {
    expect(parsePatchLink(`#code=${encodeURIComponent('out[0] = 1 + 1;')}`)).toEqual({
      name: '',
      content: { code: 'out[0] = 1 + 1;', params: new Map() },
      sources: noSources,
      source: null,
    })
    expect(parsePatchLink('#name=A+b&source=noise&level=x&seed=-1&code=')).toEqual({
      name: 'A b',
      content: { code: '', params: new Map() },
      sources: noSources,
      source: { name: 'noise', frequency: undefined, level: undefined, seed: undefined },
    })
  })

  // What "Copy link" made before there was a tempo.
  test('leaves the tempo open if it has none', () => {
    const link = parsePatchLink('#name=Half&source=sine&frequency=440&level=-18&length=7&code=out%5B0%5D%3B')!
    expect(link.content.code).toBe('out[0];')
    expect(link.source).toMatchObject({ name: 'sine', frequency: 440, level: -18 })
    expect(link.tempo).toBeUndefined()
  })

  test('can have a tempo without a source, and ignores one that is not a number', () => {
    const parseTempo = (tempo: string) => parsePatchLink(`#tempo=${tempo}&code=`)!.tempo
    expect(parsePatchLink('#tempo=90&code=')).toMatchObject({ source: null, tempo: 90 })
    for (const tempo of ['', '+', 'fast', '120bpm', 'NaN', 'Infinity']) expect(parseTempo(tempo)).toBeUndefined()
  })
})

test('leaves other hashes alone', () => {
  for (const hash of ['', '#', '#app-test-source', '#code']) expect(parsePatchLink(hash)).toBeNull()
})

test('finds out when any part of the end is missing', () => {
  const hash = getHash(formatPatchLink(page, 'Bass', content, { name: 'sine', frequency: 440, level: -18 }, 120))
  for (let end = '#name='.length; end < hash.length; end++) expect(() => parsePatchLink(hash.slice(0, end))).toThrow('incomplete')
})

test('rejects what is not text', () => {
  expect(() => parsePatchLink('#code=%ff')).toThrow('damaged')
})

test('warns about long links, and refuses those that browsers do not open', () => {
  const check = (length: number) => checkLinkLength('x'.repeat(length))
  expect(check(2000)).toBeNull()
  expect(check(2001)).toMatchObject({ canOpen: true })
  expect(check(1_000_001)).toMatchObject({ canOpen: false })
})

test('compares the code and the values', () => {
  expect(isSameContent(content, { ...content, params: new Map(content.params) })).toBe(true)
  expect(isSameContent(content, { ...content, code: '' })).toBe(false)
  expect(isSameContent(content, { ...content, params: new Map([['gain', 0.5]]) })).toBe(false)
})
