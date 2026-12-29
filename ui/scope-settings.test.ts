import { expect, test } from 'bun:test'
import type { ScopeParam } from '../runtime/abi'
import { formatSeconds, isScopeValue, listRanges, listTimes } from './scope-settings'

const scope = (seconds: number, range: ScopeParam['range']): ScopeParam => ({ isScope: true, name: 's', channel: 0, signals: 1, show: 'wave', seconds, range })

test.each([
  [{ seconds: 2 }, true],
  [{ range: 'auto' }, true],
  [{ seconds: 0.02, range: 'bipolar' }, true],
  [{ show: 'spectrum' }, true],
  [{ show: 'wave', seconds: 2 }, true],
  [{ show: 'fft' }, false],
  [{ constructor: 'spectrum' }, false],
  [{}, false],
  [{ seconds: 11 }, false],
  [{ seconds: '2' }, false],
  [{ range: 'x' }, false],
  [{ seconds: 2, 'a b': 1 }, false],
  [[2], false],
  [null, false],
  ['auto', false],
])('knows whether %j can be saved for a scope', (value, isValue) => {
  expect(isScopeValue(value)).toBe(isValue)
})

test('offers what the code says, and what is set', () => {
  expect(listTimes(scope(0.05, null), 0.05, 'wave')).toEqual([0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10])
  expect(listTimes(scope(0.03, null), 7, 'wave')).toEqual([0.02, 0.03, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 7, 10])
  expect(listTimes(scope(0.03, null), 7, 'spectrogram')).toEqual([1, 2, 5, 7, 10])
  const describe = (range: ScopeParam['range']) => listRanges(scope(1, range)).map(({ label, isDefault }) => (isDefault ? `[${label}]` : label))
  expect(describe(null)).toEqual(['[auto]', '0 to 1', '−1 to 1'])
  expect(describe({ min: 0, max: 1 })).toEqual(['auto', '[0 to 1]', '−1 to 1'])
  expect(describe({ min: -5, max: 5 })).toEqual(['auto', '0 to 1', '−1 to 1', '[−5 to 5]'])
})

test('writes a time in short', () => {
  expect([0.02, 0.5, 1, 2.5, 1 / 3].map(formatSeconds)).toEqual(['20 ms', '500 ms', '1 s', '2.5 s', '333 ms'])
})
