import { describe, expect, test } from 'bun:test'
import { compileCode } from './code-sources'
import { listStartValues } from './machine-values'
import { carryOver, type ParamValue } from './param-values'
import { bundlePatch } from './patch-bundle'
import { exportAll, exportPatch, importFile } from './patch-files'
import { addImport, type Libraries } from './patch-import'
import { libKind, machineKind, PatchLibrary, type SavedPatch } from './patch-library'
import { formatPatchLink, parsePatchLink } from './patch-link'
import { listStandardLibs, listStandardMachines } from './standard-patches'

type Values = Record<string, ParamValue>

const createLibraries = (): Libraries => ({
  patches: new PatchLibrary(null),
  machines: new PatchLibrary(null, machineKind, listStandardMachines()),
  libs: new PatchLibrary(null, libKind, listStandardLibs()),
})

const add = (library: PatchLibrary, name: string, code: string, params: Values = {}) => library.create(name, { code, params: new Map(Object.entries(params)) })

const getNames = (library: PatchLibrary) => library.list().map(({ name }) => name)
const getValues = (library: PatchLibrary, name: string) => Object.fromEntries(library.find(name, false)!.params)

const shapes = "const { lpf1 } = useLib('std_filters'); export fn soften(x) => lpf1(tanh(x), 900);"
const drum = "const { soften } = useLib('Shapes'); const decay = createParam(0, 1, 0.5); const mode = createParam({ choices: ['a', 'b'] }); out[0] = soften(noise() * decay) * (mode == 'a' ? 1 : 0.5);"
const kit = "const kick = useMachine('Drum'); const beat = useMachine('Beat'); const level = createParam(0, 1, 0.5); out[0] = (kick() + beat()) * level;"
const song = "const kit = useMachine('Kit'); const snare = useMachine('Drum'); out[0] = kit() + snare() * 0.3;"

/** Has a piece with nested machines and a lib, of which only some have values of their own, and things that it does not need. */
function createSong(): Libraries & { song: SavedPatch } {
  const libraries = createLibraries()
  const { patches, machines, libs } = libraries
  add(libs, 'Shapes', shapes)
  add(libs, 'Other', 'export const A = 1;')
  add(machines, 'Drum', drum, { decay: 0.9, mode: 'b' })
  add(machines, 'Kit', kit, { level: 0.2, 'kick.decay': 0.1 })
  add(machines, 'Unused', 'out[0] = 0;')
  return { ...libraries, song: add(patches, 'Song', song, { 'snare.decay': 0.7 }) }
}

/** All that decides how a patch sounds: the module, and the value of each param, as the player completes them. */
function getSound({ machines, libs }: Libraries, { code, params }: SavedPatch) {
  const { patch, diagnostics } = compileCode(code, { machines: machines.getCode(), libs: libs.getCode() })
  expect(diagnostics).toEqual([])
  const start = listStartValues(patch!.instances, (name, isStandard) => machines.find(name, isStandard)?.params)
  const getSettings = (values: ReadonlyMap<string, ParamValue>) => Object.fromEntries(carryOver(patch!.params, new Map([...start, ...values])))
  return { bytes: patch!.bytes, values: getSettings(params), valuesAfterReset: getSettings(new Map()) }
}

const exportSong = ({ song, machines, libs }: ReturnType<typeof createSong>) => {
  const { content, sources } = bundlePatch(song, machines, libs)
  return exportPatch({ ...song, ...content }, sources)
}

test('a standard machine keeps its name with a space and the choices of its menus, in a file and in a link', () => {
  const libraries = createLibraries()
  const params: Values = { 'bus.threshold': -20, 'bus.attackMs': '0.3', 'bus.releaseMs': '600' }
  const patch = add(libraries.patches, 'Mix', "const bus = useMachine('Bus Compressor'); out[0] = bus([in[0], in[1]])[0];", params)
  const { content, sources, problem } = bundlePatch(patch, libraries.machines, libraries.libs)
  expect([problem, sources]).toEqual([null, { machines: [], libs: [] }])
  const copy = createLibraries()
  addImport(importFile(exportPatch({ ...patch, ...content }, sources)), copy)
  expect(copy.patches.find('Mix', false)!.code).toBe(patch.code)
  expect(getValues(copy.patches, 'Mix')).toEqual(params)
  const link = formatPatchLink('https://example.com/', 'Mix', content, { name: 'off' }, 120, sources)
  expect(parsePatchLink(new URL(link).hash)).toMatchObject({ content: { code: patch.code, params: patch.params } })
})

describe('a piece with machines', () => {
  const original = createSong()
  const sound = getSound(original, original.song)

  test('has the values of its machines', () => {
    expect(sound.values).toMatchObject({ 'kit.level': 0.2, 'kit.kick.decay': 0.1, 'kit.kick.mode': 'b', 'snare.decay': 0.7, 'snare.mode': 'b' })
  })

  test('takes along what it needs, and not more', () => {
    const { content, sources, problem } = bundlePatch(original.song, original.machines, original.libs)
    expect(problem).toBeNull()
    expect(content.code).toBe(song)
    expect(sources.machines.map(({ name }) => name)).toEqual(['Drum', 'Kit'])
    expect(sources.libs.map(({ name }) => name)).toEqual(['Shapes'])
  })

  test('sounds the same from its file', () => {
    const target = createLibraries()
    const added = addImport(importFile(exportSong(original)), target)
    expect(getNames(target.machines)).toEqual(['Drum', 'Kit'])
    expect(getNames(target.libs)).toEqual(['Shapes'])
    expect(getSound(target, added.patches[0]!)).toEqual(sound)
  })

  test('sounds the same from a link', () => {
    const { content, sources } = bundlePatch(original.song, original.machines, original.libs)
    const link = parsePatchLink(new URL(formatPatchLink('https://example.com/', 'Song', content, { name: 'off' }, 120, sources)).hash)!
    const target = createLibraries()
    const { patches } = addImport({ patches: [{ name: link.name, ...link.content }], ...link.sources, skippedPatches: 0, skippedMachines: 0, skippedLibs: 0 }, target)
    expect(getSound(target, patches[0]!)).toEqual(sound)
  })

  test('sounds the same from a file with everything', () => {
    const { patches, machines, libs } = original
    const target = createLibraries()
    addImport(importFile(exportAll(patches.list(), machines.list(), libs.list(), new Date())), target)
    expect(getNames(target.machines)).toEqual(['Drum', 'Kit', 'Unused'])
    expect(getNames(target.libs)).toEqual(['Other', 'Shapes'])
    expect(getSound(target, target.patches.list()[0]!)).toEqual(sound)
  })

  test.each<[string, (target: Libraries) => void, { machines: string[]; libs: string[] }]>([
    ['the same ones', ({ machines, libs }) => {
      add(libs, 'Shapes', shapes)
      // In another order.
      add(machines, 'Drum', drum, { mode: 'b', decay: 0.9 })
    }, { machines: ['Drum', 'Kit'], libs: ['Shapes'] }],
    ['a machine with other code', ({ machines }) => add(machines, 'Drum', 'out[0] = 1;'), { machines: ['Drum', 'Drum 2', 'Kit'], libs: ['Shapes'] }],
    ['a machine with other values', ({ machines, libs }) => {
      add(libs, 'Shapes', shapes)
      add(machines, 'Drum', drum, { decay: 0.4, mode: 'b' })
    }, { machines: ['Drum', 'Drum 2', 'Kit'], libs: ['Shapes'] }],
    ['a machine in another case', ({ machines }) => add(machines, 'drum', 'out[0] = 1;'), { machines: ['drum', 'Drum 2', 'Kit'], libs: ['Shapes'] }],
    // The same code means another machine if it uses another lib.
    ['another lib', ({ machines, libs }) => {
      add(libs, 'Shapes', 'export fn soften(x) => x;')
      add(machines, 'Drum', drum, { decay: 0.9, mode: 'b' })
    }, { machines: ['Drum', 'Drum 2', 'Kit'], libs: ['Shapes', 'Shapes 2'] }],
  ])('keeps its sound where there is %s, and changes nothing there', (_, prepare, names) => {
    const target = createLibraries()
    prepare(target)
    const before = [...target.machines.list(), ...target.libs.list()]
    const file = importFile(exportSong(original))
    const [imported] = addImport(file, target).patches
    expect(getSound(target, imported!)).toEqual(sound)
    expect(getNames(target.machines)).toEqual(names.machines)
    expect(getNames(target.libs)).toEqual(names.libs)
    for (const patch of before) expect([...target.machines.list(), ...target.libs.list()]).toContain(patch)

    // Once is enough.
    const again = addImport(file, target)
    expect([...again.machines, ...again.libs]).toEqual([])
    expect(getSound(target, again.patches[0]!)).toEqual(sound)
  })

  test('uses an own machine with the name of a standard one under a new name', () => {
    const target = createLibraries()
    const machine = { name: 'Beat', code: 'const a = createParam(0, 1, 0.5); out[0] = a;', params: new Map([['a', 0.1]]) }
    const patches = [{ name: 'P', code: "const beat = useMachine('Beat'); out[0] = beat();", params: new Map() }]
    const added = addImport({ patches, machines: [machine], libs: [], skippedPatches: 0, skippedMachines: 0, skippedLibs: 0 }, target)
    expect(added.patches[0]!.code).toContain("useMachine('Beat 2')")
    expect(getValues(target.machines, 'Beat 2')).toEqual({ a: 0.1 })
  })

  test('can have machines in a circle, which is an error as before', () => {
    const libraries = createLibraries()
    const nested = (name: string) => `const m = useMachine('${name}'); out[0] = m();`
    add(libraries.machines, 'A', nested('B'))
    add(libraries.machines, 'B', nested('A'))
    const patch = add(libraries.patches, 'P', nested('A'))
    const file = importFile(exportSong({ ...libraries, song: patch }))
    const target = createLibraries()
    addImport(file, target)
    expect(target.machines.list().map(({ code }) => code)).toEqual([nested('B'), nested('A')])
    expect(addImport(file, target).machines).toEqual([])
  })
})

describe('what a patch takes along', () => {
  test.each([
    ["const a = useMachine('A'); const b = useMachine('B'); out[0] = a() + b();", 'The machine "B" is not in it, because there is none'],
    ["const a = useMachine('A'); const { x } = useLib('L'); out[0] = a() * x;", 'The lib "L" is not in it, because there is none'],
  ])('is incomplete for %j', (code, problem) => {
    const { machines, libs } = createLibraries()
    add(machines, 'A', 'out[0] = 1;')
    expect(bundlePatch({ code, params: new Map() }, machines, libs).problem).toBe(problem)
  })

  test('is in its own code without own machines', () => {
    const { machines, libs } = createLibraries()
    add(libs, 'Shapes', shapes)
    const code = "const beat = useMachine('Beat'); const { soften } = useLib('Shapes'); out[0] = soften(beat());"
    const { content, sources, problem } = bundlePatch({ code, params: new Map() }, machines, libs)
    expect(problem).toBeNull()
    expect(sources).toEqual({ machines: [], libs: [] })
    expect(content.code).toContain('// From the lib "Shapes"')
    expect(content.code).toContain("useMachine('Beat')")

    const broken = bundlePatch({ code: `${code} let`, params: new Map() }, machines, libs)
    expect(broken.problem).toBe('It is without the libs, because the patch has an error')
  })
})
