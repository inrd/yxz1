import { describe, expect, test } from 'bun:test'
import { emptyGraph, renameMachines, type Graph } from '../graph/graph'
import { createGraph } from '../graph/test-utils'
import { screenshotGraph } from '../scripts/screenshot-graph'
import { formatGraphLink, isSameGraph, parseGraphLink } from './graph-link'
import { GraphLibrary } from './graph-library'
import { formatGraphText, parseGraphText } from './graph-text'
import { bundleGraph } from './patch-bundle'
import { exportGraph, importFile, noSources } from './patch-files'
import { addImport, addSources, type Libraries } from './patch-import'
import { libKind, machineKind, PatchLibrary } from './patch-library'
import { parsePatchLink } from './patch-link'
import { listStandardLibs, listStandardMachines } from './standard-patches'

const page = 'https://example.com/app/'
const source = { name: 'sine', frequency: 440, level: -18 }
const getHash = (link: string) => new URL(link).hash

/** Has each kind of value, and names that need quotes. */
const oddGraph: Graph = {
  instances: [
    {
      name: 'kit',
      machine: 'My "Kit" \\ > ü\u2028\n// ===== Lib: A =====',
      x: 3,
      y: 12,
      values: { 'kick.decay': 1e-7, mode: '1/8 dotted', steps: [1, -2.5], shape: [[0, 0], [0.5, 1], [1, 0, 4]], amounts: { 'dry left': 0.5 }, view: { show: 'spectrum', seconds: 1, range: 'auto' }, text: 'a=b "c" <b>&amp;</b>%20+' },
      randomize: { 'kick.decay': false, mode: true, '-odd = "name"': false, '+': true },
      perform: { mode: true, '~odd = "name"': false, '*': true },
    },
    { name: 'b_2', machine: '1', x: 0, y: 0, values: Object.fromEntries([['__proto__', 1], ['odd name=', 2]]) },
  ],
  cables: [
    { from: { instance: 'kit', port: 'signal' }, to: { instance: 'b_2', port: 'kick.decay' }, amount: -0.25 },
    { from: { instance: 'in', port: 'signal' }, to: { instance: 'b_2', port: 'odd "port" > x' }, amount: 0 },
    { from: { instance: 'b_2', port: 'x' }, to: { instance: 'out', port: 'signal' } },
  ],
  input: { x: 0, y: 7 },
  output: { x: 68, y: 0 },
  snapshots: [{ kit: { mode: '1/8 dotted', steps: [0, 1], 'odd name': 2 }, b_2: {} }, { b_2: { level: -0.5 } }],
}

const graphs: Array<[string, Graph]> = [
  ['an empty graph', emptyGraph],
  ['the graph of the readme', screenshotGraph],
  ['a graph with odd names and all kinds of values', oddGraph],
]

const createLibraries = (): Libraries => ({
  patches: new PatchLibrary(null),
  machines: new PatchLibrary(null, machineKind, listStandardMachines()),
  libs: new PatchLibrary(null, libKind, listStandardLibs()),
  graphs: new GraphLibrary(null),
})

describe.each(graphs)('%s', (_, graph) => {
  test('comes out of a link as it went in', () => {
    const link = formatGraphLink(page, 'Bass & <b>drum</b> #2', graph, source, 96)
    expect(link).toStartWith(`${page}#`)
    const parsed = parseGraphLink(getHash(link))!
    expect(parsed).toEqual({ name: 'Bass & <b>drum</b> #2', graph, isWhole: true, sources: noSources, source: { ...source, seed: undefined }, tempo: 96 })
    expect(JSON.stringify(parsed.graph)).toBe(JSON.stringify(graph))
    expect(isSameGraph(parsed.graph, graph)).toBe(true)
    expect(parsePatchLink(getHash(link))).toBeNull()
  })

  test('comes out of a file as it went in', () => {
    const { graphs, incompleteGraphs } = importFile(exportGraph({ name: 'a', graph }, noSources))
    expect(graphs).toEqual([{ name: 'a', graph }])
    expect(JSON.stringify(graphs[0]!.graph)).toBe(JSON.stringify(graph))
    expect(incompleteGraphs).toBe(0)
  })

  test('is never opened if the end of the link is missing', () => {
    const hash = getHash(formatGraphLink(page, 'a', graph, source, 96))
    for (let end = '#name='.length; end < hash.length; end++) expect(() => parseGraphLink(hash.slice(0, end))).toThrow('incomplete')
  })
})

test('a graph with eleven machines fits into a link that no program cuts off', () => {
  const graph: Graph = {
    ...screenshotGraph,
    instances: screenshotGraph.instances.filter(({ name }) => name !== 'sampler'),
    cables: screenshotGraph.cables.filter(({ from, to }) => from.instance !== 'sampler' && to.instance !== 'sampler'),
  }
  expect(graph.instances).toHaveLength(11)
  expect(formatGraphLink(page, 'Slow melody', graph, source, 120).length).toBeLessThan(2000)
})

// Links like this are out there, so this must not change.
test('the form of a graph in a link stays readable, and what is written now has the same', () => {
  const text = 'clock Clock 0 5 noteLength="1/8" swing=0.15\npluck "Lowpass Gate" 34 0\nin 0 66\nout 68 0\nclock.gate > pluck.decayMs 0.5\npluck.signal > out.signal'
  const graph: Graph = {
    instances: [
      { name: 'clock', machine: 'Clock', x: 0, y: 5, values: { noteLength: '1/8', swing: 0.15 } },
      { name: 'pluck', machine: 'Lowpass Gate', x: 34, y: 0, values: {} },
    ],
    cables: [
      { from: { instance: 'clock', port: 'gate' }, to: { instance: 'pluck', port: 'decayMs' }, amount: 0.5 },
      { from: { instance: 'pluck', port: 'signal' }, to: { instance: 'out', port: 'signal' } },
    ],
    input: { x: 0, y: 66 },
    output: { x: 68, y: 0 },
  }
  expect(formatGraphText(graph)).toBe(text)
  expect(parseGraphLink(`#graph=${encodeURIComponent(text)}`)).toEqual({ name: '', graph, isWhole: true, sources: noSources, source: null })
  expect(parseGraphText(`\r\n${text.replaceAll('\n', '  \r\n')}\r\n`)).toEqual({ graph, isWhole: true })
})

test.each([
  'glow a.b c',
  'a Clock 0',
  'a Clock x 0',
  'a Clock 0 0 swing',
  'a Clock 0 0 swing=',
  'a Clock 0 0 swing=fast',
  'a Clock 0 0 swing=null',
  'a Clock 0 0 color:red',
  'a Clock 0 0 +',
  'a Clock 0 0 -"swing',
  'a Clock 0 0 -a:b',
  'a "Clock 0 0',
  'if Clock 0 0',
  'in 0',
  'in 0 x',
  'a.b > c.d',
  'in.signal > out.signal 2',
  'in.signal > out.signal 0.5 red',
  'in.signal > out',
  'in.signal >',
  '{"instances":[]}',
])('says so if something cannot be read: %s', (line) => {
  const { graph, isWhole } = parseGraphText(`clock Clock 1 2\n${line}`)
  expect(isWhole).toBe(false)
  expect(graph.instances[0]).toEqual({ name: 'clock', machine: 'Clock', x: 1, y: 2, values: {} })
})

test('never throws, whatever the text is', () => {
  const text = formatGraphText(oddGraph)
  for (let i = 0; i < text.length; i++) {
    for (const char of ['', '"', ' ', '\n', '=', '>', '.', '\\', '{']) parseGraphText(text.slice(0, i) + char + text.slice(i + 1))
  }
})

test('leaves links to patches and other hashes alone', () => {
  for (const hash of ['', '#', '#app-links', '#graph', '#code=x', '#graph=x&code=y']) expect(parseGraphLink(hash)).toBeNull()
  expect(parsePatchLink('#graph=x&code=y')!.content.code).toBe('y')
})

describe('a graph with own machines', () => {
  const lib = 'export const LEVEL = 0.5;'
  const inner = "const { LEVEL } = useLib('Levels'); const gain = createParam(0, 1, 0.5); out.signal = in.signal * gain * LEVEL;"
  const outer = "const inner = useMachine('Inner'); out.signal = inner({ signal: in.signal }).signal;"

  function createSong() {
    const libraries = createLibraries()
    const { machines, libs, graphs } = libraries
    libs.create('Levels', { code: lib, params: new Map() })
    libs.create('Unused', { code: lib, params: new Map() })
    machines.create('Inner', { code: inner, params: new Map([['gain', 0.2]]) })
    machines.create('Outer', { code: outer, params: new Map() })
    machines.create('Unused', { code: 'out[0] = 0;', params: new Map() })
    const song = graphs.create('Song', { graph: createGraph({ clock: 'Clock', a: 'Outer' }, ['in > a.signal', 'a > out']) })
    return { ...libraries, song }
  }

  const { song, machines, libs } = createSong()
  const { sources, problem } = bundleGraph(song.graph, machines, libs)

  test('takes along what it needs, and not more', () => {
    expect(problem).toBeNull()
    expect(sources.machines.map(({ name }) => name)).toEqual(['Inner', 'Outer'])
    expect(sources.libs.map(({ name }) => name)).toEqual(['Levels'])
  })

  test('says what is missing', () => {
    expect(bundleGraph(createGraph({ a: 'Gone' }), machines, libs).problem).toBe('The machine "Gone" is not in it, because there is none')
  })

  test('has them in a link and in a file, exactly', () => {
    const link = parseGraphLink(getHash(formatGraphLink(page, 'Song', song.graph, source, 96, sources)))!
    const file = importFile(exportGraph(song, sources))
    for (const read of [link.sources, file]) {
      expect(read.machines).toEqual([
        { name: 'Inner', code: inner, params: new Map([['gain', 0.2]]) },
        { name: 'Outer', code: outer, params: new Map() },
      ])
      expect(read.libs).toEqual([{ name: 'Levels', code: lib }])
    }
    expect([link.graph, file.graphs[0]!.graph]).toEqual([song.graph, song.graph])
  })

  test('uses new names where others are taken, and is the same when the link is followed again', () => {
    const target = createLibraries()
    target.machines.create('Inner', { code: 'out.signal = 0;', params: new Map() })
    const hash = getHash(formatGraphLink(page, 'Song', song.graph, source, 96, sources))
    const follow = () => {
      const link = parseGraphLink(hash)!
      const added = addSources(link.sources, target)
      return { added, graph: renameMachines(link.graph, added.machineNames) }
    }
    const first = follow()
    expect(first.added.machines.map(({ name }) => name)).toEqual(['Inner 2', 'Outer'])
    expect(target.machines.find('Outer', false)!.code).toBe(outer.replace('Inner', 'Inner 2'))
    const second = follow()
    expect(second.added).toMatchObject({ machines: [], libs: [] })
    expect(isSameGraph(second.graph, first.graph)).toBe(true)
  })

  test('is added next to one with the same name from a file', () => {
    const target = createLibraries()
    const file = importFile(exportGraph(song, sources))
    addImport(file, target)
    const added = addImport(file, target)
    expect(added).toMatchObject({ machines: [], libs: [], graphs: [{ name: 'Song 2', graph: song.graph }] })
  })
})

test('graphs differ by their values, places and cables', () => {
  const graph = createGraph({ a: 'Clock', b: 'FM' }, ['a.gate > b.gate'])
  const [a, b] = graph.instances
  expect(isSameGraph(graph, { ...graph, instances: [{ ...a!, values: { swing: 0.1 } }, b!] })).toBe(false)
  expect(isSameGraph(graph, { ...graph, instances: [{ ...a!, x: 1 }, b!] })).toBe(false)
  expect(isSameGraph(graph, { ...graph, cables: [] })).toBe(false)
})
