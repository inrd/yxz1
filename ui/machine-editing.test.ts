import { beforeEach, expect, test } from 'bun:test'
import type { Graph } from '../graph/graph'
import { createGraph } from '../graph/test-utils'
import { readLabels } from '../machines/groups'
import { standardSources, type CodeSources } from './code-sources'
import { GraphLibrary } from './graph-library'
import { GraphPlayer } from './graph-player'
import { MachineCache } from './machine-cache'
import { MachineEditing } from './machine-editing'
import { libKind, machineKind, PatchLibrary } from './patch-library'
import { renameSaved } from './renaming'
import { listStandardMachines } from './standard-patches'
import { createTestAudio } from './test-audio'

const ownCode = 'const level = createParam(0, 1, 0.5); out.signal = in.signal * level;'
const cables = ['clock.gate > low.cutoffHz', 'in > low', 'low.low > out', 'in > high']

let machines: PatchLibrary
let player: GraphPlayer
let editing: MachineEditing

beforeEach(() => {
  machines = new PatchLibrary(null, machineKind, listStandardMachines())
  const getSources = (): CodeSources => ({ libs: standardSources.libs, machines: machines.getCode() })
  const getGraphSources = () => editing.getGraphSources()
  player = new GraphPlayer({ audio: createTestAudio().files, findMachine: (name) => new MachineCache(getGraphSources).find(name), getSources: getGraphSources, onChange: () => {}, onMessages: () => {} })
  editing = new MachineEditing({ machines, player, getSources })
})

function openGraph(graph: Graph): Promise<void> {
  return player.open(graph)
}

const listMachines = () => player.graph.instances.map(({ name, machine }) => `${name}: ${machine}`)

test('a module with a standard machine gets a copy, and keeps the rest', async () => {
  await openGraph(createGraph({ clock: 'Clock', low: 'Filter', high: 'Filter' }, cables))
  player.setValue('low', 'cutoffHz', 300)
  const before = player.graph
  expect(editing.open('low')).toBe(true)
  expect(listMachines()).toEqual(['clock: Clock', 'low: Filter copy', 'high: Filter'])
  expect(player.graph).toEqual({ ...before, instances: before.instances.map((instance) => (instance.name === 'low' ? { ...instance, machine: 'Filter copy' } : instance)) })
  const { name, code, params } = editing.machine!
  const original = machines.find('Filter', true)!
  expect({ name, code, params }).toEqual({ name: 'Filter copy', code: original.code, params: new Map([['cutoffHz', 300]]) })
  expect(readLabels(code)).toEqual(readLabels(original.code))
  await player.compile()
  expect(player.problems).toEqual([])
  expect(player.diagnostics).toEqual([])
})

test('one of the own machines is opened itself, until the module gets a copy', async () => {
  machines.create('Mine', { code: ownCode, params: new Map([['level', 0.1]]) })
  await openGraph(createGraph({ a: 'Mine', b: 'Mine' }))
  const { graph } = player
  editing.open('a')
  expect(player.graph).toBe(graph)
  expect(editing.machine!.name).toBe('Mine')
  editing.save(`${ownCode} // changed`)
  expect(editing.machine!.params).toEqual(new Map([['level', 0.1]]))
  editing.useCopy()
  expect(listMachines()).toEqual(['a: Mine copy', 'b: Mine'])
  expect(editing.machine).toMatchObject({ name: 'Mine copy', code: `${ownCode} // changed` })
  expect(editing.instance).toBe('a')
})

test('undo gives the original back and redo the copy, which stays in the library', async () => {
  await openGraph(createGraph({ low: 'Filter' }))
  editing.open('low')
  expect(editing.isStale).toBe(false)
  player.undo()
  expect(listMachines()).toEqual(['low: Filter'])
  expect(editing.isStale).toBe(true)
  expect(machines.list().map(({ name }) => name)).toEqual(['Filter copy'])
  player.redo()
  expect(listMachines()).toEqual(['low: Filter copy'])
  expect(editing.isStale).toBe(false)
})

test('the graph goes on with the last version that worked while the code has errors', async () => {
  machines.create('Mine', { code: ownCode, params: new Map() })
  await openGraph(createGraph({ a: 'Mine' }, ['in > a', 'a > out']))
  editing.open('a')
  editing.save('out.signal = ;')
  expect(editing.compile()).toBe(false)
  expect(editing.check.source).toBe('out.signal = ;')
  expect(editing.check.diagnostics).toHaveLength(1)
  expect(editing.getGraphSources().machines.get('Mine')).toBe(ownCode)
  await player.compile(true)
  expect(player.problems).toEqual([])
  // Without the input, its cable does not fit any more.
  const other = 'out.signal = 0.5;'
  editing.save(other)
  expect(editing.getGraphSources().machines.get('Mine')).toBe(ownCode)
  expect(editing.compile()).toBe(true)
  await player.compile(true)
  expect(player.problems.map(({ message }) => message)).toEqual(['"a" has no input or param "signal"'])
  editing.save('out.signal = ;')
  editing.close()
  await player.compile(true)
  expect(player.problems[0]!.message).toBe('The machine "Mine" has errors')
})

test('one with errors can be opened to repair it, but not one that is missing', async () => {
  machines.create('Broken', { code: 'out.signal = ;', params: new Map() })
  await openGraph(createGraph({ a: 'Broken', b: 'Gone' }))
  expect(editing.open('b')).toBe(false)
  expect(editing.isOpen).toBe(false)
  expect(editing.open('a')).toBe(true)
  expect(editing.check.diagnostics).toHaveLength(1)
})

test('what is open does not fit any more once the module or its machine is gone', async () => {
  const { id } = machines.create('Mine', { code: ownCode, params: new Map() })
  await openGraph(createGraph({ a: 'Mine' }))
  editing.open('a')
  machines.rename(id, 'Other')
  expect(editing.isStale).toBe(true)
  machines.rename(id, 'Mine')
  expect(editing.isStale).toBe(false)
  machines.remove(id)
  expect(editing.isStale).toBe(true)
})

test('stays open with another name for its machine, or for what that uses', async () => {
  const inner = machines.create('Inner', { code: ownCode, params: new Map() })
  const user = "const inner = useMachine('Inner'); out.signal = inner({ signal: in.signal }).signal;"
  const { id } = machines.create('Mine', { code: user, params: new Map() })
  const libraries = { patches: new PatchLibrary(null), machines, libs: new PatchLibrary(null, libKind), graphs: new GraphLibrary(null) }
  const rename = (id: string, name: string) => {
    const { newNames } = renameSaved(machines, id, name, libraries)
    player.renameMachines(newNames.machines)
    editing.followRenames(newNames)
  }
  await openGraph(createGraph({ a: 'Mine' }, ['in > a', 'a > out']))
  editing.open('a')
  // The graph goes on with the version before.
  editing.save(`${user} const x = ;`)
  expect(editing.compile()).toBe(false)
  rename(id, 'Bass')
  rename(inner.id, 'Core')
  expect(editing.isStale).toBe(false)
  expect(editing.machine).toMatchObject({ name: 'Bass', code: `${user.replace("'Inner'", "'Core'")} const x = ;` })
  await player.compile(true)
  expect(player.problems).toEqual([])
  expect(player.diagnostics).toEqual([])
})
