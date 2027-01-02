import { expect, test } from 'bun:test'
import { createFinder, createGraph } from '../graph/test-utils'
import { listPerformChoices, listPerformedModules, setPerformed } from './performed-modules'

const own = {
  Leading: `
    const first = createParam(0, 1, 0);
    const main = createParam(0, 1, 0.5);
    out[0] = in[0] * first * main;
    panel({ big: [main], rows: [[first, main]] });
  `,
  Arranged: `
    const first = createParam(0, 1, 0);
    const second = createParam(0, 1, 0);
    out[0] = first + second;
    panel({ rows: [[second, first]] });
  `,
  Plain: `
    const level = createParam(0, 1, 0, { randomize: 0 });
    const isOn = createParam(0, 1, 0, { step: 1 });
    const play = createButton();
    const color = createParam(0, 1, 0);
    out[0] = level * isOn * color + play;
  `,
  Push: `
    const hit = createButton();
    out.signal = hit;
    panel({ big: [hit], rows: [[hit]] });
  `,
  Steps: `
    const steps = createParamTable(4, 0, 1, 0);
    out[0] = steps.read(0);
  `,
  Fixed: `
    const level = createParam(0, 1, 0, { randomize: 0 });
    out[0] = level;
  `,
  Menu: `
    const wave = createParam({ choices: ['sine', 'saw'] });
    const level = createParam(0, 1, 0);
    out[0] = level * (wave == 'saw');
  `,
  Broken: 'out[0] = ',
}
const find = createFinder(own)
const list = (instances: Record<string, string>, cables: string[] = []) => listPerformedModules(createGraph(instances, cables), find)
const names = (machine: string, cables: string[] = []) => list({ one: machine, two: 'Plain' }, cables).find(({ name }) => name === 'one')?.params.map(({ name }) => name)

test('takes what the panel shows larger', () => {
  expect(names('Leading')).toEqual(['main'])
  expect(names('Push')).toEqual(['hit'])
})

test('takes the first knob that Randomize can change otherwise, in the order of the panel', () => {
  expect(names('Arranged')).toEqual(['second'])
  expect(names('Plain')).toEqual(['color'])
})

test('leaves out what a cable sets, but not what it only moves', () => {
  expect(names('Push', ['two.signal > one.hit'])).toBeUndefined()
  expect(names('Leading', ['two.signal > one.main'])).toEqual(['main'])
})

test('keeps a module that only has something to randomize', () => {
  expect(list({ one: 'Steps' })).toMatchObject([{ name: 'one', params: [], canRandomize: true }])
})

test('leaves out modules with nothing to play, or with errors', () => {
  expect(list({ one: 'Fixed', two: 'Broken', three: 'Missing' })).toEqual([])
})

test('goes from left to right, and has the values of the graph', () => {
  const graph = createGraph({ one: 'Leading', two: 'Leading' })
  const [one, two] = graph.instances
  const instances = [{ ...one!, x: 34, values: { main: 0.25 } }, { ...two!, x: 0 }]
  const modules = listPerformedModules({ ...graph, instances }, find)
  expect(modules.map(({ name, values }) => [name, values.get('main')])).toEqual([['two', 0.5], ['one', 0.25]])
})

test('has what somebody chose, and keeps only what differs', () => {
  const start = createGraph({ one: 'Leading', two: 'Menu' })
  const show = (graph = start) => listPerformedModules(graph, find).map(({ name, params }) => [name, ...params.map(({ name }) => name)].join(' '))
  expect(show()).toEqual(['one main', 'two level'])
  const added = setPerformed(setPerformed(start, find, 'one', 'first', true), find, 'two', 'wave', true)
  expect(show(added)).toEqual(['one first main', 'two wave level'])
  expect(added.instances.map(({ perform }) => perform)).toEqual([{ first: true }, { wave: true }])
  const back = setPerformed(setPerformed(added, find, 'one', 'first', false), find, 'two', 'wave', false)
  expect(back).toEqual(start)
  // Also if Randomize still has something to change.
  expect(show(setPerformed(start, find, 'one', 'main', false))).toEqual(['two level'])
})

test('tells what can be chosen, and what a cable sets', () => {
  const graph = createGraph({ one: 'Plain', two: 'Steps', three: 'Broken' }, ['two.signal > one.play'])
  expect(listPerformChoices(graph, find).map(({ name, params }) => [name, params.map(({ param, isOn, isSet }) => [param.name, isOn, isSet])])).toEqual([
    ['one', [['level', false, false], ['isOn', false, false], ['play', false, true], ['color', true, false]]],
  ])
  const chosen = setPerformed(graph, find, 'one', 'play', true)
  expect(listPerformedModules(chosen, find).find(({ name }) => name === 'one')!.params.map(({ name }) => name)).toEqual(['color'])
})
