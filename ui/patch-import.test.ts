import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { emptyGraph } from '../graph/graph'
import { createGraph } from '../graph/test-utils'
import { standardLibs } from '../libs'
import { exportAll, importFile, type Import } from './patch-files'
import { addImport, describeImport, describeIncomplete, describeMissingMachines, describeSkipped } from './patch-import'
import { GraphLibrary } from './graph-library'
import { libKind, machineKind, PatchLibrary, patchKind, type KeyValueStorage } from './patch-library'
import { listStandardMachines } from './standard-patches'

type Contents = Record<string, string>

const standard = Array.from(standardLibs, ([name, code]) => ({ id: `standard.${name}`, name, code, params: new Map() }))

/** A storage with libs, as they were saved. */
function createStorage(contents: Contents): KeyValueStorage {
  const items = new Map(Object.entries(contents).map(([name, code], i) => [`yxz1.lib.${i}`, JSON.stringify({ name, code })]))
  return {
    get length() {
      return items.size
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: (key) => items.delete(key),
  }
}

const createLibraries = (libs: Contents = {}) => ({
  patches: new PatchLibrary(null, patchKind),
  machines: new PatchLibrary(null, machineKind, listStandardMachines()),
  libs: new PatchLibrary(createStorage(libs), libKind, standard),
  graphs: new GraphLibrary(null),
})

const createFile = (libs: Array<[name: string, code: string]>, patches: Contents = {}): Import => ({
  patches: Object.entries(patches).map(([name, code]) => ({ name, code, params: new Map() })),
  machines: [],
  libs: libs.map(([name, code]) => ({ name, code })),
  skippedPatches: 0,
  skippedMachines: 0,
  skippedLibs: 0,
  graphs: [],
  skippedGraphs: 0,
  incompleteGraphs: 0,
})

const getContents = (library: PatchLibrary) => Object.fromEntries(library.list().map(({ name, code }) => [name, code]))

/** A lib with a constant that tells which one it is. */
const lib = (value: number) => `export const VALUE = ${value};`
const use = (name: string) => `const { VALUE } = useLib('${name}'); out[0] = VALUE;`

describe('the libs of a file', () => {
  test.each<[string, { existing: Contents; file: Array<[string, string]>; added: Contents; uses: Contents }]>([
    ['are added', { existing: {}, file: [['A', lib(1)]], added: { A: lib(1) }, uses: { A: 'A' } }],
    ['are used if they are there', { existing: { A: lib(1) }, file: [['A', lib(1)]], added: {}, uses: { A: 'A' } }],
    ['get another name if theirs is taken', { existing: { A: lib(0) }, file: [['A', lib(1)]], added: { 'A 2': lib(1) }, uses: { A: 'A 2' } }],
    [
      'are the same with another case',
      { existing: { a: lib(1), b: lib(0) }, file: [['A', lib(1)], ['B', lib(2)]], added: { 'B 2': lib(2) }, uses: { A: 'a', B: 'B 2' } },
    ],
    [
      'do not take the names of standard ones',
      { existing: {}, file: [['std_osc', lib(1)]], added: { 'std_osc 2': lib(1) }, uses: { std_osc: 'std_osc 2' } },
    ],
    [
      'are not needed if they are standard ones',
      { existing: {}, file: [['std_osc', standardLibs.get('std_osc')!]], added: {}, uses: { std_osc: 'std_osc' } },
    ],
    [
      'can differ from an own one with the name of a standard one',
      {
        existing: { std_osc: lib(0) },
        file: [['std_osc', standardLibs.get('std_osc')!]],
        added: { 'std_osc 2': standardLibs.get('std_osc')! },
        uses: { std_osc: 'std_osc 2' },
      },
    ],
    [
      'can clash with each other',
      { existing: {}, file: [['a', lib(1)], ['A', lib(2)]], added: { a: lib(1), 'A 2': lib(2) }, uses: { a: 'a', A: 'A 2' } },
    ],
    [
      'leave names to each other',
      {
        existing: { A: lib(0) },
        file: [['A', lib(1)], ['A 2', lib(2)]],
        added: { 'A 2': lib(2), 'A 3': lib(1) },
        uses: { A: 'A 3', 'A 2': 'A 2' },
      },
    ],
    [
      'can swap names with others',
      {
        existing: { A: lib(0), 'A 2': lib(1) },
        file: [['A', lib(1)], ['A 2', lib(2)]],
        added: { 'A 3': lib(2) },
        uses: { A: 'A 2', 'A 2': 'A 3' },
      },
    ],
    ['get names that patches can use', { existing: {}, file: [[' it\'s "', lib(1)]], added: { its: lib(1) }, uses: {} }],
  ])('%s', (_, { existing, file, added, uses }) => {
    const libraries = createLibraries(existing)
    const { libs } = libraries
    const content = createFile(file, Object.fromEntries(Object.keys(uses).map((name) => [name, use(name)])))
    const result = addImport(content, libraries)
    expect(getContents(libs)).toEqual({ ...existing, ...added })
    expect(new Set(result.libs.map(({ name }) => name))).toEqual(new Set(Object.keys(added)))
    // Exact, though names of patches that only differ in case get a number.
    expect(result.patches.map(({ code }) => code)).toEqual(Object.values(uses).map(use))

    // What a patch gets from its lib is what it got from the one in the file.
    const codes = new Map(file)
    const used = result.patches.map(({ code }) => compile(code, libs.getCode()).patch?.bytes)
    expect(used).toEqual(content.patches.map(({ code }) => compile(code, codes).patch?.bytes))

    const before = libs.list()
    expect(addImport(content, libraries).libs).toEqual([])
    expect(libs.list()).toEqual(before)
  })

  test('are not found with another case, as before', () => {
    const libraries = createLibraries({ A: lib(0) })
    const result = addImport(createFile([['A', lib(1)]], { p: use('a') }), libraries)
    expect(result.patches[0]!.code).toBe(use('a'))
  })

  test('do not change the patches that are there', () => {
    const libraries = createLibraries({ A: lib(0) })
    const { patches } = libraries
    const existing = patches.create('p', { code: use('A'), params: new Map() })
    const [imported] = addImport(createFile([['A', lib(1)]], { p: use('A') }), libraries).patches
    expect(patches.get(existing.id)).toBe(existing)
    expect(imported).toMatchObject({ name: 'p 2', code: use('A 2') })
  })
})

describe('the libs of a file that use each other', () => {
  /** A lib that adds something to what it gets from another one. */
  const nested = (name: string, value = 10) => `const lib = useLib('${name}'); export const VALUE = lib.VALUE + ${value};`

  test.each<[string, { existing: Contents; file: Array<[string, string]>; added: Contents; uses: string }]>([
    ['keep their names if these are free', { existing: {}, file: [['A', nested('B')], ['B', lib(1)]], added: { A: nested('B'), B: lib(1) }, uses: 'A' }],
    ['use the new names', { existing: { B: lib(0) }, file: [['A', nested('B')], ['B', lib(1)]], added: { A: nested('B 2'), 'B 2': lib(1) }, uses: 'A' }],
    [
      'use the new names through others',
      {
        existing: { C: lib(0) },
        file: [['A', nested('B')], ['B', nested('C')], ['C', lib(1)]],
        added: { A: nested('B'), B: nested('C 2'), 'C 2': lib(1) },
        uses: 'A',
      },
    ],
    [
      'are used if they are there',
      { existing: { A: nested('B'), B: lib(1) }, file: [['A', nested('B')], ['B', lib(1)]], added: {}, uses: 'A' },
    ],
    [
      'are others if the same code uses another lib',
      {
        existing: { A: nested('B'), B: lib(0) },
        file: [['A', nested('B')], ['B', lib(1)]],
        added: { 'A 2': nested('B 2'), 'B 2': lib(1) },
        uses: 'A 2',
      },
    ],
    [
      'can swap names with others',
      {
        existing: { B: lib(0), 'B 2': lib(1) },
        file: [['A', `${nested('B')} const other = useLib('B 2'); export const SUM = VALUE + other.VALUE;`], ['B', lib(1)], ['B 2', lib(2)]],
        added: { A: `${nested('B 2')} const other = useLib('B 3'); export const SUM = VALUE + other.VALUE;`, 'B 3': lib(2) },
        uses: 'A',
      },
    ],
    [
      'can use one with the name of a standard one',
      { existing: {}, file: [['A', nested('std_osc')], ['std_osc', lib(1)]], added: { A: nested('std_osc 2'), 'std_osc 2': lib(1) }, uses: 'A' },
    ],
  ])('%s', (_, { existing, file, added, uses }) => {
    // In whatever order they are in the file.
    for (const fileLibs of [file, file.toReversed()]) {
      const libraries = createLibraries(existing)
      const { libs } = libraries
      const content = createFile(fileLibs, { p: use('A') })
      const [imported] = addImport(content, libraries).patches
      expect(getContents(libs)).toEqual({ ...existing, ...added })
      expect(imported!.code).toBe(use(uses))

      const { patch } = compile(imported!.code, libs.getCode(), { standardLibs })
      expect(patch).not.toBeNull()
      expect(patch!.bytes).toEqual(compile(use('A'), new Map(file), { standardLibs }).patch!.bytes)

      const before = libs.list()
      expect(addImport(content, libraries).libs).toEqual([])
      expect(libs.list()).toEqual(before)
    }
  })

  test('can be in a circle, which is an error as before', () => {
    const libraries = createLibraries()
    const { libs } = libraries
    const content = createFile([['A', nested('B')], ['B', nested('A')], ['C', nested('C')]])
    addImport(content, libraries)
    expect(getContents(libs)).toEqual({ A: nested('B'), B: nested('A'), C: nested('C') })
    expect(addImport(content, libraries).libs).toEqual([])
  })

  test('add no copies from a circle whose names are taken', () => {
    const libraries = createLibraries({ A: lib(0), B: lib(0), C: lib(0) })
    const content = createFile([['A', nested('B')], ['B', nested('A')], ['C', nested('C')]])
    expect(addImport(content, libraries).libs.map(({ name }) => name).sort()).toEqual(['A 2', 'B 2', 'C 2'])
    expect(addImport(content, libraries).libs).toEqual([])
  })
})

test('everything comes back in an empty library', () => {
  const { patches, libs } = createLibraries({
    Mine: lib(1),
    'mine too': 'export fn double(x) => 2 * x;',
    Nested: `const osc = useLib('std_osc'); const { lpf1 } = useLib('std_filters'); export fn low(x) => lpf1(x, 100 * osc.VALUE);`,
    std_osc: lib(3),
  })
  const codes = [
    use('Mine'),
    `const a = useLib("mine too"); const osc = useLib('std_osc'); // useLib('std_osc')\nout[0] = a.double(osc.VALUE);`,
    `const { lpf1 } = useLib('std_filters'); const hz = createParam(20, 2000, 500); out[0] = lpf1(in[0], hz);`,
    `const { low } = useLib('Nested'); out[0] = low(in[0]);`,
  ]
  for (const code of codes) patches.create('Test', { code, params: new Map([['hz', 700]]) })

  const target = createLibraries()
  addImport(importFile(exportAll({ patches: patches.list(), machines: [], libs: libs.list(), graphs: [] }, new Date())), target)
  expect(target.libs.list().map(({ name }) => name)).toEqual(['Mine', 'mine too', 'Nested', 'std_osc 2'])
  expect(target.patches.list().map(({ name, params }) => ({ name, params }))).toEqual(patches.list().map(({ name, params }) => ({ name, params })))
  target.patches.list().forEach(({ code }, i) => {
    const { patch, diagnostics } = compile(code, target.libs.getCode())
    expect(diagnostics).toEqual([])
    expect(patch).toEqual(compile(patches.list()[i]!.code, libs.getCode()).patch)
  })
})

test('a graph of a file uses its machines by their new names', () => {
  const libraries = createLibraries()
  libraries.machines.create('Own', { code: 'out.signal = 0;', params: new Map() })
  libraries.graphs.create('Song', { graph: emptyGraph })
  const machine = { name: 'Own', code: 'out.signal = 1;', params: new Map() }
  const graph = createGraph({ own: 'Own', clock: 'Clock' }, ['own > out'])
  const { graphs, machines } = addImport({ ...createFile([]), machines: [machine], graphs: [{ name: 'Song', graph }] }, libraries)
  expect(machines).toEqual([{ name: 'Own 2', originalName: 'Own' }])
  expect(graphs.map(({ name }) => name)).toEqual(['Song 2'])
  expect(graphs[0]!.graph).toEqual({ ...graph, instances: graph.instances.map((instance) => (instance.name === 'own' ? { ...instance, machine: 'Own 2' } : instance)) })
})

describe('the message', () => {
  type Names = Array<[originalName: string, name: string]>
  const create = (patchCount: number, libs: Names, machines: Names = [], graphCount = 0) => {
    const { patches, graphs } = createLibraries()
    const code = { code: '', params: new Map() }
    return {
      patches: Array.from({ length: patchCount }, () => patches.create('Bass', code)),
      machines: machines.map(([originalName, name]) => ({ originalName, name })),
      libs: libs.map(([originalName, name]) => ({ originalName, name })),
      graphs: Array.from({ length: graphCount }, () => graphs.create('Song', { graph: emptyGraph })),
    }
  }

  test.each([
    [create(1, []), 'Imported "Bass"'],
    [create(12, []), 'Imported 12 patches'],
    [create(1, [['A', 'A']]), 'Imported "Bass" and 1 lib'],
    [create(0, [['A', 'A'], ['B', 'B']]), 'Imported 2 libs'],
    [create(0, []), 'Nothing new to import'],
    [create(1, [], [['M', 'M']]), 'Imported "Bass" and 1 machine'],
    [create(0, [], [['M', 'M']], 2), 'Imported 1 machine and 2 graphs'],
    [create(0, [], [['M', 'M']], 1), 'Imported 1 machine and "Song"'],
    [create(1, [], [], 1), 'Imported "Bass" and 1 graph'],
    [
      create(1, [['A', 'A 2']], [['M', 'M 2'], ['N', 'N']]),
      'Imported "Bass", 2 machines and 1 lib. Machines with a new name: "M" as "M 2". Libs with a new name: "A" as "A 2"',
    ],
    [create(2, [['A', 'A 2'], ['B', 'B'], ['C', 'C 2']]), 'Imported 2 patches and 3 libs. Libs with a new name: "A" as "A 2", "C" as "C 2"'],
    [
      create(2, ['A', 'B', 'C', 'D', 'E'].map((name) => [name, `${name} 2`])),
      'Imported 2 patches and 5 libs. Libs with a new name: "A" as "A 2", "B" as "B 2", "C" as "C 2" and 2 more',
    ],
  ])('says what came in', (added, text) => {
    expect(describeImport(added, [])).toBe(text)
  })

  test('counts the audio files', () => {
    expect(describeImport(create(1, []), [], 2)).toBe('Imported "Bass" and 2 audio files')
    expect(describeImport(create(0, []), [], 1)).toBe('Imported 1 audio file')
  })

  test('says what went wrong', () => {
    const file = { ...createFile([]), skippedPatches: 1, skippedLibs: 2 }
    expect(describeSkipped(file, 'a.json')).toBe('1 patch and 2 libs in "a.json" could not be read')
    expect(describeSkipped({ ...file, skippedMachines: 3 }, 'a.json')).toBe('1 patch, 3 machines and 2 libs in "a.json" could not be read')
    expect(describeSkipped({ ...file, skippedLibs: 0 }, 'a.json')).toBe('1 patch in "a.json" could not be read')
    expect(describeSkipped({ ...createFile([]), skippedGraphs: 1 }, 'a.json')).toBe('1 graph in "a.json" could not be read')
    expect(describeSkipped(createFile([]), 'a.json')).toBeNull()
    expect(describeImport(create(0, []), ['This is wrong'])).toBe('This is wrong')
    expect(describeImport(create(1, []), ['This is wrong', 'That too'])).toBe('Imported "Bass". This is wrong. That too')
  })
})

test('the message says what graphs lack', () => {
  const { machines } = createLibraries()
  machines.create('Own', { code: '', params: new Map() })
  const describe = (...names: string[]) => describeMissingMachines(names.map((name) => createGraph({ a: name, b: 'Clock', c: 'Own' })), machines)
  expect(describe('Own')).toBeNull()
  expect(describe('New', 'New')).toBe('The machine "New" is missing. It may be from a later version')
  expect(describe('A', 'B')).toBe('The machines "A" and "B" are missing. They may be from a later version')
  expect(describe('A', 'B', 'C', 'D')).toBe('The machines "A", "B", "C" and 1 more are missing. They may be from a later version')
  expect(describeIncomplete(createFile([]), 'a.json')).toBeNull()
  expect(describeIncomplete({ ...createFile([]), incompleteGraphs: 1 }, 'a.json')).toBe('Parts of 1 graph in "a.json" could not be read. They may be from a later version')
})
