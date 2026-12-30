import { expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { emptyGraph, replaceMachine, type Graph } from '../graph/graph'
import { createGraph } from '../graph/test-utils'
import { canRandomize, isRandomized, randomizeInstance, setRandomized } from './randomize'

const { params } = compile(`
  const note = createParam(24, 96, 45);
  const cutoff = createParam(20, 20000, 800, { mid: 632 });
  const mix = createParam(0, 1, 0.5, { randomize: 0 });
  const isOn = createParam(0, 1, 0, { step: 1 });
  const wave = createParam({ choices: ['sine', 'saw', 'pulse', 'noise'] });
  const steps = createParamTable(4, 0, 1, 0);
  const amounts = createParamMatrix(['a'], ['b', 'c'], 0, 1, 0);
  const shape = createParamCurve(0, 1, [[0, 0], [1, 1]]);
  const play = createButton();
  const view = createScope();
  view.write(play);
  out[0] = note + cutoff + mix + isOn + (wave == 'saw') + steps.read(0) + amounts.read('a', 'b') + shape.read(0);
`).patch!

const randomParams = params.filter(canRandomize)
const find = (name: string) => randomParams.find((param) => param.name === name)!
const all = ['note', 'cutoff', 'isOn', 'wave', 'steps', 'amounts']
const values = { mix: 0.123456789, shape: [[0, 0.3], [1, 1]], gone: 7 }
const start: Graph = { ...emptyGraph, instances: ['one', 'two'].map((name) => ({ name, machine: 'Any', x: 0, y: 0, values })) }
const getChanged = (graph: Graph, seed = 1) => {
  const before = graph.instances[0]!.values
  return Object.entries(randomizeInstance(graph, 'one', params, seed).instances[0]!.values).filter(([name, value]) => before[name] !== value).map(([name]) => name)
}

test('changes what is on, and leaves all else exactly as it is', () => {
  const graph = randomizeInstance(start, 'one', params, 1)
  expect(getChanged(start)).toEqual(all)
  expect(graph.instances[0]!.values).toMatchObject(values)
  expect(graph.instances[1]).toBe(start.instances[1]!)
  expect(randomizeInstance(start, 'one', params, 1)).toEqual(graph)
  expect(randomizeInstance(start, 'one', params, 2)).not.toEqual(graph)
})

test('gives values that the params can have', () => {
  for (let seed = 0; seed < 50; seed++) {
    const { cutoff, isOn, wave, steps, amounts } = randomizeInstance(start, 'one', params, seed).instances[0]!.values as Record<string, any>
    expect(cutoff).toBeWithin(20, 20001)
    expect([0, 1]).toContain(isOn)
    expect(['sine', 'saw', 'pulse', 'noise']).toContain(wave)
    expect(steps).toHaveLength(4)
    expect(Object.keys(amounts)).toEqual(['a b', 'a c'])
  }
})

test('each module has toggles of its own, which are only kept where they differ from the code', () => {
  let graph = setRandomized(start, 'one', [find('mix')], true)
  graph = setRandomized(graph, 'one', [find('cutoff'), find('steps')], false)
  expect(graph.instances[0]!.randomize).toEqual({ mix: true, cutoff: false, steps: false })
  expect(graph.instances[1]).toBe(start.instances[1]!)
  expect(getChanged(graph)).toEqual(['mix', 'note', 'isOn', 'wave', 'amounts'])
  expect(randomParams.filter((param) => isRandomized(graph.instances[1]!, param)).map(({ name }) => name)).toEqual(all)
  graph = setRandomized(graph, 'one', [find('mix')], false)
  graph = setRandomized(graph, 'one', [find('cutoff'), find('steps')], true)
  expect(graph).toStrictEqual(start)
})

test('skips what a cable sets completely, but not a knob that it moves', () => {
  const { cables } = createGraph({ two: 'Any', one: 'Any' }, ['two.x > one.note', 'two.x > one.isOn', 'two.x > one.cutoff', 'one.x > two.note'])
  expect(getChanged({ ...start, cables })).toEqual(['cutoff', 'wave', 'steps', 'amounts'])
})

test('is the same graph if nothing is on', () => {
  const graph = setRandomized(start, 'one', randomParams, false)
  expect(randomizeInstance(graph, 'one', params, 1)).toBe(graph)
  expect(randomizeInstance(graph, 'gone', params, 1)).toBe(graph)
})

test('another machine takes over the toggles by their names', () => {
  const graph = replaceMachine(setRandomized(start, 'one', [find('cutoff')], false), 'one', 'Other')
  const other = compile('const cutoff = createParam(0, 1, 0); const size = createParam(0, 1, 0); out[0] = cutoff + size;').patch!.params
  expect(Object.keys(randomizeInstance(graph, 'one', other, 1).instances[0]!.values)).toEqual([...Object.keys(values), 'size'])
})
