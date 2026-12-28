import { expect, test } from 'bun:test'
import type { Graph } from '../graph/graph'
import { GraphLibrary, initialGraph, parseGraphData } from './graph-library'
import { PatchLibrary, type KeyValueStorage } from './patch-library'

function createStorage(contents: Record<string, string> = {}): KeyValueStorage & { items: Map<string, string> } {
  const items = new Map(Object.entries(contents))
  return {
    items,
    get length() {
      return items.size
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: (key) => items.delete(key),
  }
}

/** A graph as it stands in the storage of somebody. This has to stay readable, so do not change it. */
const savedText =
  '{"name":"Song","graph":{"instances":[' +
  '{"name":"clock","machine":"Clock","x":3,"y":12,"values":{"width":0.3,"noteLength":"1/8","view":{"seconds":1}}},' +
  '{"name":"fm","machine":"FM","x":40,"y":12,"values":{}}],' +
  '"cables":[{"from":{"instance":"clock","port":"gate"},"to":{"instance":"fm","port":"depth"},"amount":-0.25},{"from":{"instance":"fm","port":"signal"},"to":{"instance":"out","port":"signal"}}],' +
  '"input":{"x":0,"y":0},"output":{"x":68,"y":0}}}'

const savedGraph: Graph = {
  instances: [
    { name: 'clock', machine: 'Clock', x: 3, y: 12, values: { width: 0.3, noteLength: '1/8', view: { seconds: 1 } } },
    { name: 'fm', machine: 'FM', x: 40, y: 12, values: {} },
  ],
  cables: [
    { from: { instance: 'clock', port: 'gate' }, to: { instance: 'fm', port: 'depth' }, amount: -0.25 },
    { from: { instance: 'fm', port: 'signal' }, to: { instance: 'out', port: 'signal' } },
  ],
  input: { x: 0, y: 0 },
  output: { x: 68, y: 0 },
}

test('the saved form of a graph stays readable, and what is saved now has the same', () => {
  const library = new GraphLibrary(createStorage({ 'yxz1.graph.a': savedText }))
  expect(library.list()).toEqual([{ id: 'a', name: 'Song', graph: savedGraph }])
  const storage = createStorage()
  new GraphLibrary(storage).create('Song', { graph: savedGraph })
  expect([...storage.items.values()]).toEqual([savedText])
})

test('graphs and patches with the same name leave each other alone', () => {
  const storage = createStorage()
  const graphs = new GraphLibrary(storage)
  const patches = new PatchLibrary(storage)
  const graph = graphs.create('Song', { graph: initialGraph })
  const patch = patches.create('Song', { code: 'out = 0;', params: new Map() })
  graphs.update(graph.id, { graph: savedGraph })
  expect(new GraphLibrary(storage).list()).toEqual([{ ...graph, graph: savedGraph }])
  expect(new PatchLibrary(storage).list()).toEqual([patch])
  graphs.remove(graph.id)
  expect([...storage.items.keys()]).toEqual([`yxz1.patch.${patch.id}`])
})

test('what cannot be read is left as it is', () => {
  const storage = createStorage({ 'yxz1.graph.a': '{"name":"A","graph":', 'yxz1.graph.b': '{"name":"B","graph":[]}', 'yxz1.graph.c': 'null' })
  const library = new GraphLibrary(storage)
  expect(library.list()).toEqual([])
  expect(library.problem).toBe('Some saved graphs cannot be read. They are left as they are in the storage, as yxz1.graph.a, yxz1.graph.b, yxz1.graph.c.')
  expect(storage.items.size).toBe(3)
})

test('values that no param can have are left out, and places are on the canvas', () => {
  const values = { a: 0.5, b: 'x', c: null, d: [1, 'x'], e: [1, 2], f: true, g: {}, h: { 'dry left': 0.5 } }
  const { graph } = parseGraphData({ name: 'A', graph: { instances: [{ name: 'm', machine: 'M', x: -4, y: 2.6, values }], output: { x: 1e12, y: 1 } } })!
  expect(graph.instances).toEqual([{ name: 'm', machine: 'M', x: 0, y: 3, values: { a: 0.5, b: 'x', e: [1, 2], h: { 'dry left': 0.5 } } }])
  expect(graph.output).toEqual({ x: 10_000, y: 1 })
})
