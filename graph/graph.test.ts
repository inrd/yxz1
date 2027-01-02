import { expect, test } from 'bun:test'
import { maxSnapshots, addInstance, connect, disconnect, duplicateInstance, emptyGraph, findNameProblem, parseGraph, patchInput, patchOutput, placeInstances, removeInstance, renameInstance, replaceMachine, type Graph } from './graph'
import { createGraph, describeCable, parseSocket } from './test-utils'

const place = { x: 1, y: 2 }

/** The names that instances of these machines get, one after the other. */
function addAll(...machines: string[]): string[] {
  let graph = emptyGraph
  for (const machine of machines) ({ graph } = addInstance(graph, machine, place))
  return graph.instances.map(({ name }) => name)
}

const listCables = ({ cables }: Graph) => cables.map(describeCable)

test('an instance gets a name from its machine, which works as a variable', () => {
  expect(addAll('Clock', 'Shift Register', 'Ping-Pong Delay', 'FM', 'My LFO')).toEqual(['clock', 'shiftRegister', 'pingPongDelay', 'fm', 'myLFO'])
  expect(addAll('Clock', 'Clock', 'Clock')).toEqual(['clock', 'clock2', 'clock3'])
  expect(addAll('Osc 2', 'Osc 2')).toEqual(['osc2', 'osc3'])
  expect(addAll('808 Kick', 'Höhle', '低音', '!')).toEqual(['_808Kick', 'hohle', 'machine', 'machine2'])
})

test('no name is one of the language or of the code around it', () => {
  expect(addAll('Noise', 'Noise', 'Out', 'If', 'To Mono')).toEqual(['noise1', 'noise2', 'out1', 'if1', 'toMono1'])
})

test('tells why a name cannot be used', () => {
  const graph = createGraph({ clock: 'Clock' })
  expect(findNameProblem(graph, 'low_clock2')).toBeNull()
  expect(findNameProblem(graph, 'clock', 'clock')).toBeNull()
  expect(findNameProblem(graph, 'clock')).toBe('There already is a machine called "clock"')
  for (const name of ['', '2nd', 'low clock', 'höhle', "a'b"]) expect(findNameProblem(graph, name)).toStartWith('A name has only letters')
  for (const name of ['in', 'out', 'cv', 'sin', 'const', 'modulate']) expect(findNameProblem(graph, name)).toBe(`"${name}" is a part of the language or of the generated code`)
})

test('adding and removing an instance changes no other name', () => {
  const graph = createGraph({ clock: 'Clock', clock2: 'Clock', clock3: 'Clock' }, ['clock.gate > clock3.width', 'clock2.gate > clock3.rateHz'])
  const removed = removeInstance(graph, 'clock')
  expect(removed.instances.map(({ name }) => name)).toEqual(['clock2', 'clock3'])
  expect(listCables(removed)).toEqual(['clock2.gate > clock3.rateHz'])
  const added = addInstance(removed, 'Clock', place, { width: 0.2 })
  expect(added.name).toBe('clock')
  expect(added.graph.instances.map(({ name }) => name)).toEqual(['clock2', 'clock3', 'clock'])
  expect(added.graph.instances.at(-1)).toEqual({ name: 'clock', machine: 'Clock', ...place, values: { width: 0.2 } })
})

test('instances and nodes go to other places, and nothing else changes', () => {
  const graph = createGraph({ clock: 'Clock', fm: 'FM' }, ['clock.gate > fm.play', 'fm > out'])
  const moved = placeInstances(graph, new Map([['fm', { x: 3, y: 40 }], ['out', { x: 5, y: 6 }], ['gone', { x: 1, y: 1 }]]))
  expect(moved).toEqual({ ...graph, instances: [graph.instances[0]!, { ...graph.instances[1]!, x: 3, y: 40 }], output: { x: 5, y: 6 } })
})

test('a renamed instance keeps its cables', () => {
  const graph = createGraph({ clock: 'Clock', envelope: 'Envelope' }, ['clock.gate > envelope.gate', 'envelope.end > clock.width'])
  const renamed = renameInstance(graph, 'clock', 'pulse')
  expect(renamed.instances.map(({ name }) => name)).toEqual(['pulse', 'envelope'])
  expect(listCables(renamed)).toEqual(['pulse.gate > envelope.gate', 'envelope.end > pulse.width'])
})

test('a second cable replaces the first, with an amount of its own', () => {
  const graph = createGraph({ a: 'Envelope', b: 'Envelope', tone: 'Complex' }, ['a.level > tone.fold', 'tone > out'])
  const turned = { ...graph, cables: graph.cables.map((cable) => ({ ...cable, amount: 0.5 })) }
  const fold = parseSocket('tone.fold')
  const replaced = connect(turned, parseSocket('b.level'), fold)
  expect(replaced.cables).toEqual([turned.cables[1]!, { from: parseSocket('b.level'), to: fold }])
  // The same cable again changes nothing.
  expect(connect(turned, parseSocket('a.level'), fold)).toBe(turned)
  expect(disconnect(turned, fold).cables).toEqual([turned.cables[1]!])
})

test('a graph stays the same when it is saved as JSON and read again', () => {
  let { graph } = addInstance({ ...emptyGraph, output: { x: 30, y: 4 } }, 'Clock', place, { width: 0.3, noteLength: '1/8', view: { seconds: 1 } })
  ;({ graph } = addInstance(graph, 'Tape Delay', { x: -5, y: 0.5 }))
  graph = connect(connect(graph, patchInput, parseSocket('tapeDelay.signal')), parseSocket('tapeDelay.signal'), patchOutput)
  graph = connect(graph, parseSocket('clock.gate'), parseSocket('tapeDelay.feedback'))
  graph = { ...graph, cables: graph.cables.map((cable, i) => (i === 2 ? { ...cable, amount: -0.25 } : cable)) }
  graph = { ...graph, instances: graph.instances.map((instance, i) => (i === 1 ? { ...instance, randomize: { mix: true, wow: false }, perform: { mix: true, wow: false } } : instance)) }
  graph = { ...graph, snapshots: [{ clock: { width: 0.5 }, tapeDelay: {} }, { clock: {} }] }
  expect(parseGraph(JSON.parse(JSON.stringify(graph)))).toEqual(graph)
})

test('snapshots follow the names of the instances, and forget those that are removed', () => {
  const graph: Graph = { ...createGraph({ a: 'Clock', b: 'Envelope' }), snapshots: [{ a: { width: 0.5 }, b: { hold: 1 } }, { a: {} }] }
  expect(renameInstance(graph, 'a', 'c').snapshots).toEqual([{ c: { width: 0.5 }, b: { hold: 1 } }, { c: {} }])
  expect(removeInstance(graph, 'a').snapshots).toEqual([{ b: { hold: 1 } }, {}])
  expect(removeInstance(createGraph({ a: 'Clock' }), 'a')).not.toHaveProperty('snapshots')
  const data = { instances: [{ name: 'low clock', machine: 'Clock' }], snapshots: [{ 'low clock': { width: 0.1 }, gone: {}, in: {} }, 5, { 'low clock': 3 }] }
  expect(parseGraph(data)!.snapshots).toEqual([{ lowClock: { width: 0.1 } }, {}])
  expect(parseGraph({ ...data, snapshots: Array(20).fill({}) })!.snapshots).toHaveLength(maxSnapshots)
})

test('data that is no graph gives none', () => {
  for (const data of [undefined, null, 5, 'graph', [], {}, { instances: 3 }, { instances: {} }]) expect(parseGraph(data)).toBeNull()
})

test('what is missing in the data gets a default', () => {
  expect(parseGraph({ instances: [] })).toEqual(emptyGraph)
  expect(parseGraph({ instances: [{ machine: 'Tape Delay' }] })).toEqual({ ...emptyGraph, instances: [{ name: 'tapeDelay', machine: 'Tape Delay', x: 0, y: 0, values: {} }] })
})

test('what makes no sense in the data is left out', () => {
  const socket = (instance: unknown, port: unknown = 'signal') => ({ instance, port })
  const graph = parseGraph({
    instances: [null, 3, {}, { name: 'a', machine: 7 }, { name: 'a', machine: 'Clock', x: '1', y: null, values: [1], randomize: { width: 0, swing: 'on' }, perform: [true] }, { name: 'b', machine: 'Complex', x: Infinity, y: 3, randomize: { fold: false, level: null } }],
    cables: [
      null,
      'a > b',
      {},
      { from: socket('a', 'gate') },
      { from: socket('a', 5), to: socket('b', 'fold') },
      { from: socket('gone'), to: socket('b', 'fold') },
      { from: socket('out'), to: socket('b', 'fold') },
      { from: socket('b'), to: socket('in') },
      { from: socket('a', 'gate'), to: socket('b', 'fold'), amount: 'much' },
      { from: socket('a', 'gate'), to: socket('b', 'ratio'), amount: 12 },
    ],
    input: 'left',
    output: { x: 1 },
  })!
  expect(graph.instances).toEqual([
    { name: 'a', machine: 'Clock', x: 0, y: 0, values: {} },
    { name: 'b', machine: 'Complex', x: 0, y: 3, values: {}, randomize: { fold: false } },
  ])
  expect(graph.cables).toEqual([
    { from: socket('a', 'gate'), to: socket('b', 'fold') },
    { from: socket('a', 'gate'), to: socket('b', 'ratio'), amount: 1 },
  ] as Graph['cables'])
  expect(graph).toMatchObject({ input: { x: 0, y: 0 }, output: { x: 1, y: 0 } })
})

test('names in the data that cannot be used are replaced, with their cables', () => {
  const graph = parseGraph({
    instances: [{ name: 'low clock', machine: 'Clock' }, { name: 'sin', machine: 'Complex' }, { name: 'a', machine: 'Clock' }, { name: 'a', machine: 'Envelope' }],
    cables: [
      { from: { instance: 'low clock', port: 'gate' }, to: { instance: 'sin', port: 'fold' } },
      { from: { instance: 'a', port: 'gate' }, to: { instance: 'sin', port: 'ratio' } },
    ],
  })!
  expect(graph.instances.map(({ name, machine }) => [name, machine])).toEqual([['lowClock', 'Clock'], ['sin1', 'Complex'], ['a', 'Clock'], ['a2', 'Envelope']])
  expect(listCables(graph)).toEqual(['lowClock.gate > sin1.fold', 'a.gate > sin1.ratio'])
})

test('of several cables to the same place in the data, the last one counts', () => {
  const to = parseSocket('b.fold')
  const graph = parseGraph({
    instances: [{ name: 'a', machine: 'Clock' }, { name: 'b', machine: 'Complex' }],
    cables: [{ from: parseSocket('a.gate'), to }, { from: parseSocket('a.reset'), to }],
  })!
  expect(listCables(graph)).toEqual(['a.reset > b.fold'])
})

test('another machine takes the place of one, with its cables and its values', () => {
  const graph = createGraph({ clock: 'Clock', gone: 'Gone', out1: 'Complex' }, ['clock.gate > gone.gate', 'gone.signal > out1.fold', 'gone.signal > out'])
  const instances = graph.instances.map((instance) => (instance.name === 'gone' ? { ...instance, ...place, values: { decay: 0.5, old: 1 }, randomize: { decay: false }, perform: { decay: true } } : instance))
  const replaced = replaceMachine({ ...graph, instances }, 'gone', 'Strike', { decay: 0.1, damping: 0.2 })
  expect(replaced.instances[1]).toEqual({ name: 'gone', machine: 'Strike', ...place, values: { decay: 0.5, old: 1, damping: 0.2 }, randomize: { decay: false }, perform: { decay: true } })
  expect(replaced.instances[0]).toBe(graph.instances[0]!)
  expect(replaced.cables).toBe(graph.cables)
})

test('a duplicate has the values and the toggles of the original, but no cables', () => {
  const graph = createGraph({ clock: 'Clock', bass: 'FM' }, ['clock.gate > bass.gate', 'bass.signal > out'])
  const original = { ...graph.instances[1]!, values: { ratio: 2 }, randomize: { ratio: false } }
  const { graph: duplicated, name } = duplicateInstance({ ...graph, instances: [graph.instances[0]!, original] }, original, place)
  expect(name).toBe('bass2')
  expect(duplicated.instances).toEqual([graph.instances[0]!, original, { ...original, ...place, name: 'bass2' }])
  expect(duplicated.cables).toBe(graph.cables)
  expect(duplicateInstance(duplicated, duplicated.instances[2]!, place).name).toBe('bass3')
})
