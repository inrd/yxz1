import { expect, test } from 'bun:test'
import { createOverview, findPeak } from './file-overview'

test('finds the lowest and the highest sample of each part', () => {
  const { low, high } = createOverview(new Float32Array([0, 0.5, -0.25, 1, -1, 0.25, 0.5, 0.75]), 4)
  expect([...low]).toEqual([0, -0.25, -1, 0.5])
  expect([...high]).toEqual([0.5, 1, 0.25, 0.75])
})

test('covers every sample if the length cannot be divided evenly', () => {
  const samples = Float32Array.from({ length: 1000 }, (_, i) => i)
  const { low, high } = createOverview(samples, 7)
  expect(low[0]).toBe(0)
  expect(high.at(-1)).toBe(999)
  for (let part = 1; part < 7; part++) expect(low[part]).toBe(high[part - 1]! + 1)
})

test('has a part for each sample of a very short file', () => {
  const { low, high } = createOverview(new Float32Array([0.5, -0.5]), 100)
  expect([...low]).toEqual([0.5, -0.5])
  expect([...high]).toEqual([0.5, -0.5])
})

test('shows NaN as silence', () => {
  const { low, high } = createOverview(new Float32Array([NaN, NaN, NaN, 0.5]), 2)
  expect([...low]).toEqual([0, 0.5])
  expect([...high]).toEqual([0, 0.5])
})

test('finds the peak of all channels, also below 0', () => {
  const channels = [[0.25, 0.5], [-0.75, 0]].map((samples) => createOverview(new Float32Array(samples), 2))
  expect(findPeak(channels)).toBe(0.75)
})
