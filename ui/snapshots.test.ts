import { expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { maxSnapshots, type Graph } from '../graph/graph'
import { createFinder, createGraph } from '../graph/test-utils'
import type { ParamValue } from './param-values'
import { listMorphedValues, mixValues, removeSnapshot, storeSnapshot } from './snapshots'

const code = `
  const level = createParam(0, 1, 0.5);
  const cutoff = createParam(20, 20000, 632, { mid: 632.4555 });
  const count = createParam(1, 9, 1, { step: 1 });
  const wave = createParam({ choices: ['sine', 'saw'] });
  const steps = createParamTable(3, 0, 1, 0);
  const amounts = createParamMatrix(['a'], ['b', 'c'], 0, 1, 0);
  const shape = createParamCurve(0, 1, [[0, 0], [1, 1]]);
  const view = createScope();
  view.write(level);
  out[0] = level + cutoff + count + (wave == 'saw') + steps.read(0) + amounts.read('a', 'b') + shape.read(0);
`
const { params } = compile(code).patch!
const find = createFinder({ All: code })
const mix = (name: string, a: ParamValue, b: ParamValue, fraction: number) => mixValues(params.find((param) => param.name === name) as Parameters<typeof mixValues>[0], a, b, fraction)

const setValues = (graph: Graph, values: Record<string, unknown>): Graph => ({ ...graph, instances: graph.instances.map((instance) => ({ ...instance, values })) })
const listValues = (graph: Graph, position: number) => Object.fromEntries(Array.from(listMorphedValues(graph, find, position), ([name, values]) => [name, Object.fromEntries(values)]))

test('reaches both ends exactly, and moves along the travel of the knob between them', () => {
  const [low, high] = [0.123456789, 0.987654321]
  expect([mix('level', low, high, 0), mix('level', low, high, 1)]).toEqual([low, high])
  expect(mix('level', 0, 1, 0.25)).toBe(0.25)
  expect(mix('cutoff', 20, 20000, 0.5)).toBeCloseTo(632, -1)
  expect(mix('level', low, low, 0.3)).toBe(low)
})

test('goes by steps, and changes a choice halfway', () => {
  expect([0.1, 0.5, 0.95].map((fraction) => mix('count', 1, 9, fraction))).toEqual([2, 5, 9])
  expect([0.49, 0.5].map((fraction) => mix('wave', 'sine', 'saw', fraction))).toEqual(['sine', 'saw'])
})

test('moves each item of a table and a matrix, and each point of a curve', () => {
  expect(mix('steps', [0, 1, 0.5], [1, 1, 0], 0.5)).toEqual([0.5, 1, 0.25])
  expect(mix('amounts', { 'a b': 0, 'a c': 1 }, { 'a b': 1, 'a c': 1 }, 0.5)).toEqual({ 'a b': 0.5, 'a c': 1 })
  expect(mix('shape', [[0, 0], [0.5, 1], [1, 0]], [[0, 1], [0.7, 0], [1, 0, 4]], 0.5)).toEqual([[0, 0.5], [0.6, 0.5], [1, 0, 2]])
  // Without a point for each point, there is nothing in between.
  const curves: ParamValue[] = [[[0, 0], [1, 1]], [[0, 0], [0.5, 1], [1, 0]]]
  expect([0.4, 0.6].map((fraction) => mix('shape', curves[0]!, curves[1]!, fraction))).toEqual(curves)
})

test('a snapshot brings all values back, also those that had their default', () => {
  const start = createGraph({ one: 'All', two: 'All' })
  const stored = storeSnapshot(start)
  const changed = setValues(stored, { level: 0.25, wave: 'saw', view: { seconds: 1 } })
  expect(listValues(changed, 0)).toEqual({ one: { level: 0.5, wave: 'sine' }, two: { level: 0.5, wave: 'sine' } })
  const both = storeSnapshot(changed)
  expect(both.snapshots![1]).toEqual({ one: { level: 0.25, wave: 'saw' }, two: { level: 0.25, wave: 'saw' } })
  expect(listValues(both, 1)).toEqual({})
  expect(listValues(both, 0.4)).toEqual({ one: { level: 0.4, wave: 'sine' }, two: { level: 0.4, wave: 'sine' } })
  expect(listValues(both, 2)).toEqual({})
})

test('leaves alone what came after a snapshot, and what is missing', () => {
  const stored = storeSnapshot(createGraph({ one: 'All' }))
  const later = createGraph({ one: 'All', two: 'All', gone: 'Gone' })
  const graph = setValues({ ...later, snapshots: stored.snapshots! }, { level: 1 })
  expect(listValues(graph, 0)).toEqual({ one: { level: 0.5 } })
})

test('snapshots are added, replaced and removed', () => {
  const start = createGraph({ one: 'All' })
  let graph = storeSnapshot(storeSnapshot(start))
  graph = storeSnapshot(setValues(graph, { level: 1 }), 0)
  expect(graph.snapshots).toEqual([{ one: { level: 1 } }, { one: {} }])
  expect(removeSnapshot(graph, 0).snapshots).toEqual([{ one: {} }])
  expect(removeSnapshot(removeSnapshot(storeSnapshot(storeSnapshot(start)), 0), 0)).toEqual(start)
  for (let i = 0; i < 20; i++) graph = storeSnapshot(graph)
  expect(graph.snapshots).toHaveLength(maxSnapshots)
  expect(storeSnapshot(createGraph({}))).toEqual(createGraph({}))
})
