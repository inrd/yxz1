import { describe, expect, test } from 'bun:test'
import { maxDelaySamples, maxFileSamples, maxScopes, maxTableItems } from '../runtime/abi'
import { findFullest, formatShare, getShareLevel, listLimits, type PatchUse } from './patch-limits'

const small: PatchUse = { patch: { code: 0.264, scopes: 6, machines: [] }, audioSamples: 130 * 2 * 48000, memory: { delays: 48000 * 10, tables: 12000 }, sampleRate: 48000 }

describe('limits of a patch', () => {
  test('tell how much is used, in units of their own', () => {
    expect(listLimits(small).map(({ name, detail }) => [name, detail])).toEqual([
      ['Code', ''],
      ['Scopes', '6 of 32'],
      ['Audio files', '2:10 of 10:25 min'],
      ['Delays', '0:10 of 3:28 min'],
      ['Tables', '12,000 of 10,000,000 items'],
    ])
    expect(findFullest(listLimits(small)).name).toBe('Code')
  })

  test('are unknown for what depends on the start of the patch', () => {
    const [, , , delays, tables] = listLimits({ ...small, memory: null })
    expect(delays).toEqual({ name: 'Delays', share: null, detail: 'known once DSP is on' })
    expect(tables!.share).toBeNull()
  })

  test('are full at most', () => {
    const full = { patch: { code: 1, scopes: maxScopes, machines: [] }, audioSamples: maxFileSamples, memory: { delays: maxDelaySamples, tables: maxTableItems }, sampleRate: 48000 }
    expect(listLimits(full).map(({ share }) => share)).toEqual([1, 1, 1, 1, 1])
  })

  test('say so if there is too much', () => {
    const over = { patch: { code: 1.0001, scopes: maxScopes + 1, machines: [] }, audioSamples: maxFileSamples + 2, memory: { delays: Infinity, tables: Infinity }, sampleRate: 48000 }
    const limits = listLimits(over)
    expect(limits.every(({ share }) => share! > 1)).toBe(true)
    expect(limits.map(({ detail }) => detail)).toEqual(['too much', 'more than 32', 'more than 10:25 min', 'more than 3:28 min', 'more than 10,000,000 items'])
    expect(findFullest(limits).name).toBe('Delays')
  })

  test('have shares that are never rounded to nothing or all', () => {
    expect([0, 0.001, 0.264, 0.998, 1, 1.0001, Infinity].map(formatShare)).toEqual(['0%', '<1%', '26%', '99%', '100%', '>100%', '>100%'])
    expect([0.5, 0.75, 0.9, 2].map(getShareLevel)).toEqual(['', 'raised', 'high', 'high'])
  })
})
