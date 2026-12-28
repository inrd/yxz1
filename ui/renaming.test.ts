import { beforeEach, describe, expect, test } from 'bun:test'
import { createGraph } from '../graph/test-utils'
import { GraphLibrary } from './graph-library'
import type { Libraries } from './patch-import'
import { libKind, machineKind, PatchLibrary, type KeyValueStorage } from './patch-library'
import { refreshLibraries, renameSaved } from './renaming'
import { listStandardLibs, listStandardMachines } from './standard-patches'

let storage: KeyValueStorage
/** The keys that were written, in their order. */
let written: string[]

beforeEach(() => {
  const items = new Map<string, string>()
  written = []
  storage = {
    get length() {
      return items.size
    },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem(key, value) {
      items.set(key, value)
      written.push(key)
    },
    removeItem: (key) => items.delete(key),
  }
})

/** What a tab of the browser has. */
const openTab = (): Libraries => ({
  patches: new PatchLibrary(storage),
  machines: new PatchLibrary(storage, machineKind, listStandardMachines()),
  libs: new PatchLibrary(storage, libKind, listStandardLibs()),
  graphs: new GraphLibrary(storage),
})

const create = (library: PatchLibrary, name: string, code: string) => library.create(name, { code, params: new Map([['a', 1]]) }).id
const getMachines = ({ graphs }: Libraries, id: string) => graphs.get(id)!.graph.instances.map(({ machine }) => machine)

describe('a new name', () => {
  test('of a machine is followed by graphs, patches and other machines, and by nothing else', () => {
    const tab = openTab()
    const { patches, machines, libs, graphs } = tab
    const id = create(machines, 'Filter copy', 'out[0] = in[0];')
    const user = create(machines, 'User', "const f = useMachine('Filter copy');")
    const patch = create(patches, 'P', "// useMachine('Filter copy')\nconst f = useMachine( \"Filter copy\" ); const l = useLib('Filter copy'); const x = ; %")
    const graph = graphs.create('G', { graph: createGraph({ a: 'Filter copy', b: 'Filter' }, ['a > out']) }).id
    const others = [patches.get(create(patches, 'Other', "const f = useMachine('Filter');")), graphs.create('Other', { graph: createGraph({ b: 'Filter' }) }), libs.get(create(libs, 'Filter copy', 'const a = 1;'))]
    const { graph: before } = graphs.get(graph)!
    written = []
    expect(renameSaved(machines, id, ' Warm  Filter ', tab)).toEqual({ problem: null, newNames: { machines: new Map([['Filter copy', 'Warm Filter']]), libs: new Map() } })
    expect(patches.get(patch)).toMatchObject({ code: "// useMachine('Filter copy')\nconst f = useMachine( \"Warm Filter\" ); const l = useLib('Filter copy'); const x = ; %", params: new Map([['a', 1]]) })
    expect(machines.get(user)!.code).toBe("const f = useMachine('Warm Filter');")
    expect(getMachines(tab, graph)).toEqual(['Warm Filter', 'Filter'])
    expect(graphs.get(graph)!.graph.cables).toBe(before.cables)
    expect([patches.get(others[0]!.id), graphs.get(others[1]!.id), libs.get(others[2]!.id)] as unknown[]).toEqual(others)
    // The machine and its three users.
    expect(written).toHaveLength(4)
  })

  test('of a lib is followed by patches, machines and other libs', () => {
    const tab = openTab()
    const { patches, machines, libs } = tab
    const id = create(libs, 'Lib', 'export const A = 1;')
    const users = [patches, machines, libs].map((library) => [library, create(library, 'User', "const { A } = useLib('Lib'); useMachine('Lib');")] as const)
    renameSaved(libs, id, 'Numbers', tab)
    for (const [library, id] of users) expect(library.get(id)!.code).toBe("const { A } = useLib('Numbers'); useMachine('Lib');")
  })

  test('changes nothing else if it is not possible, the same, or that of a patch', () => {
    const tab = openTab()
    const id = create(tab.machines, 'Mine', 'out[0] = 1;')
    const patch = create(tab.patches, 'Mine', "const f = useMachine('Mine');")
    written = []
    expect(renameSaved(tab.machines, id, 'filter', tab).problem).toBe('"Filter" is the name of a standard machine')
    expect(renameSaved(tab.machines, id, ' Mine', tab).problem).toBeNull()
    expect(written).toEqual([])
    renameSaved(tab.patches, patch, 'Other', tab)
    expect(tab.patches.get(patch)).toMatchObject({ name: 'Other', code: "const f = useMachine('Mine');" })
  })

  test('can differ only in case', () => {
    const tab = openTab()
    const id = create(tab.machines, 'mine', 'out[0] = 1;')
    const patch = create(tab.patches, 'P', "const f = useMachine('mine');")
    expect(renameSaved(tab.machines, id, 'Mine', tab).problem).toBeNull()
    expect(tab.patches.get(patch)!.code).toBe("const f = useMachine('Mine');")
  })
})

describe('another tab', () => {
  test('follows with the first key, and writes nothing that is there already', () => {
    const [here, there] = [openTab(), openTab()]
    const id = create(here.machines, 'Mine', 'out[0] = 1;')
    const graph = here.graphs.create('G', { graph: createGraph({ a: 'Mine' }) }).id
    refreshLibraries(null, there)
    written = []
    renameSaved(here.machines, id, 'Bass', here)
    const [key, ...others] = written
    expect(refreshLibraries(key!, there)).toEqual({ haveSourcesChanged: true, newNames: { machines: new Map([['Mine', 'Bass']]), libs: new Map() } })
    expect(getMachines(there, graph)).toEqual(['Bass'])
    for (const other of others) expect(refreshLibraries(other, there)).toEqual({ haveSourcesChanged: false, newNames: { machines: new Map(), libs: new Map() } })
    expect(written).toHaveLength(2)
  })

  test('repairs what it saved with the old name in between', () => {
    const [here, there] = [openTab(), openTab()]
    const id = create(here.libs, 'Lib', 'export const A = 1;')
    const patch = create(here.patches, 'P', "useLib('Lib');")
    refreshLibraries(null, there)
    renameSaved(here.libs, id, 'Numbers', here)
    there.patches.update(patch, { code: "useLib('Lib'); // typed", params: new Map() })
    refreshLibraries(null, there)
    expect(there.patches.get(patch)!.code).toBe("useLib('Numbers'); // typed")
    refreshLibraries(null, here)
    expect(here.patches.get(patch)!.code).toBe("useLib('Numbers'); // typed")
  })

  test('leaves the old name to a new machine that has it by then', () => {
    const [here, there] = [openTab(), openTab()]
    const id = create(here.machines, 'Mine', 'out[0] = 1;')
    refreshLibraries(null, there)
    renameSaved(here.machines, id, 'Bass', here)
    create(here.machines, 'Mine', 'out[0] = 2;')
    const graph = here.graphs.create('G', { graph: createGraph({ a: 'Mine', b: 'Bass' }) }).id
    refreshLibraries(null, there)
    expect(getMachines(there, graph)).toEqual(['Mine', 'Bass'])
  })
})
