import { beforeEach, expect, test } from 'bun:test'
import { WasmPatch, type PatchModule } from '../engine/patch'
import { addInstance, connect, disconnect, emptyGraph, renameInstance, replaceMachine, type Graph } from '../graph/graph'
import { createGraph, parseSocket } from '../graph/test-utils'
import { standardSources } from './code-sources'
import { GraphPlayer } from './graph-player'
import { MachineCache } from './machine-cache'
import { createTestAudio } from './test-audio'

/** Notes what it is told to do. */
class FakeEngine {
  calls: string[] = []
  patch: PatchModule | null = null
  settings = new Map<number, number>()
  /** For each swap, whether the machines go on. */
  keepsMemory: boolean[] = []

  swap(patch: PatchModule, params: ReadonlyArray<readonly [number, number]>, otherwise: string, keepsMemory: boolean): void {
    this.patch = patch
    this.keepsMemory.push(keepsMemory)
    this.settings = new Map(params)
    this.calls.push(`swap or ${otherwise}`)
  }

  silence(): void {
    this.calls.push('silence')
  }

  setParams(params: ReadonlyArray<readonly [number, number]>): void {
    for (const [id, value] of params) this.settings.set(id, value)
    this.calls.push(`set ${params.map(([, value]) => value).join(' and ')}`)
  }

  setButton(_: number, isHeld: boolean): void {
    this.calls.push(isHeld ? 'press' : 'release')
  }

  take(): string[] {
    return this.calls.splice(0)
  }

  /** What the patch gives for silence, with everything that it was set to. */
  play(): number {
    const { patch } = this
    const input = Array.from({ length: patch!.channels.inputs }, () => new Float32Array(128))
    return new WasmPatch(patch!, 48000, 128, [...this.settings]).process(input)[0]![0]!
  }
}

const machines = new Map([
  ...standardSources.machines,
  ['Level', 'const level = createParam(0, 1, 0.5); const hit = createButton(); out.signal = level + hit;'],
  ['Sample', 'const file = createAudioFile(); out.signal = file[0].read(0);'],
  ['Pass', 'const gain = createParam(0, 1, 1); out.signal = in.signal * gain;'],
])
let sources = { libs: standardSources.libs, machines }
let engine: FakeEngine
let player: GraphPlayer
/** The graph after each change. */
let saved: Graph[]

beforeEach(() => {
  saved = []
  sources = { libs: standardSources.libs, machines }
  const cache = new MachineCache(() => sources)
  player = new GraphPlayer({ audio: createTestAudio().files, findMachine: cache.find, getSources: () => sources, onChange: (graph) => saved.push(graph), onMessages: () => {} })
  engine = new FakeEngine()
  player.start(engine)
})

const change = (graph: Graph) => {
  player.change(graph)
  return player.compile()
}

test('plays the graph once it is open, and nothing after it was closed', async () => {
  expect(engine.take()).toEqual([])
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  expect(engine.take()).toEqual(['swap or silence'])
  expect(engine.play()).toBe(0.5)
  player.close()
  await change(createGraph({ other: 'Level' }, ['other > out']))
  player.setValue('other', 'level', 1)
  expect(engine.take()).toEqual([])
})

test('an engine that comes later gets what plays', async () => {
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  const later = new FakeEngine()
  player.start(later)
  expect(later.play()).toBe(0.5)
})

test('only compiles when the code is another one', async () => {
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  engine.take()
  await change({ ...player.graph, instances: player.graph.instances.map((instance) => ({ ...instance, x: 5 })), output: { x: 1, y: 2 } })
  expect(engine.take()).toEqual([])
  await change(addInstance(player.graph, 'Level', { x: 0, y: 0 }).graph)
  expect(engine.take()).toEqual(['swap or previous'])
})

test('a machine whose panel changes plays on, without a swap', async () => {
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  engine.take()
  sources = { ...sources, machines: new Map([...machines, ['Level', `${machines.get('Level')} panel({ color: 'red', big: [level] });`]]) }
  await player.compile(true)
  expect(engine.take()).toEqual([])
})

test('a value is set in the patch that plays, and kept for the next one', async () => {
  await player.open(createGraph({ level: 'Level', pass: 'Pass' }, ['level > out']))
  engine.take()
  player.setValue('level', 'level', 0.25)
  expect(engine.take()).toEqual(['set 0.25'])
  expect(engine.play()).toBe(0.25)
  await change(connect(disconnect(player.graph, parseSocket('out')), parseSocket('pass'), parseSocket('out')))
  await change(connect(player.graph, parseSocket('level'), parseSocket('pass')))
  expect(engine.play()).toBe(0.25)
})

test('the knob of a param that has a cable, and its amount, have other names in the patch', async () => {
  await player.open(createGraph({ source: 'Level', level: 'Level' }, ['level > out', 'source > level.level']))
  engine.take()
  player.setValue('level', 'level', 0.25)
  expect(engine.play()).toBe(0.25)
  player.setAmount(parseSocket('level.level'), 0.5)
  expect(engine.take()).toEqual(['set 0.25', 'set 0.5'])
  expect(engine.play()).toBe(0.5)
  expect(player.graph.cables.at(-1)!.amount).toBe(0.5)
})

test('a new name keeps the values', async () => {
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  player.setValue('level', 'level', 0.25)
  await change(renameInstance(player.graph, 'level', 'other'))
  expect(engine.play()).toBe(0.25)
  player.setValue('other', 'level', 0.75)
  expect(engine.play()).toBe(0.75)
})

test('a button that is held is let go before another patch comes', async () => {
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  engine.take()
  player.setButton('level', 'hit', true)
  player.setButton('level', 'hit', true)
  await change(addInstance(player.graph, 'Level', { x: 0, y: 0 }).graph)
  expect(engine.take()).toEqual(['press', 'release', 'swap or previous'])
})

test('what is missing is reported, and the rest plays', async () => {
  await player.open(createGraph({ level: 'Level', gone: 'Gone' }, ['level > out', 'gone > level.level']))
  expect(player.problems.length).toBe(2)
  expect(engine.play()).toBe(0.5)
})

test('an empty graph is silent', async () => {
  await player.open(emptyGraph)
  expect(engine.take()).toEqual(['silence'])
  await change(createGraph({ level: 'Level' }, ['level > out']))
  await change(emptyGraph)
  expect(engine.take()).toEqual(['swap or previous', 'silence'])
  expect(player.diagnostics).toEqual([])
})

test('a patch that cannot start is compiled again with the next change', async () => {
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  player.handleStartError('Too long')
  expect(player.startError).toBe('Too long')
  engine.take()
  await player.compile()
  expect(player.startError).toBeNull()
  expect(engine.take()).toEqual(['swap or previous'])
})

test('the scopes are found in the patch, wherever their channels are', async () => {
  await player.open(createGraph({ clock: 'Clock', envelope: 'Envelope' }, ['clock.gate > envelope.gate']))
  expect([player.getScopeChannel('clock', 'view'), player.getScopeChannel('envelope', 'view')].sort()).toEqual([0, 2])
  expect(player.getScopeChannel('clock', 'other')).toBeNull()
})

test('a machine that changed is compiled again when the cache forgets it', async () => {
  const cache = new MachineCache(() => sources)
  expect(cache.find('Pass')).toBe(cache.find('Pass'))
  expect(cache.find('Gone')).toBeNull()
  const clock = cache.find('Clock')
  sources = { ...sources, machines: new Map([...machines, ['Pass', 'out.other = in.other;']]) }
  cache.forget()
  expect(cache.find('Pass')!.patch!.outputPorts![0]!.name).toBe('other')
  expect(cache.find('Clock')).toBe(clock)
})

test('undo takes back what was changed, also in the patch that plays', async () => {
  const graph = createGraph({ level: 'Level' }, ['level > out'])
  await player.open(graph)
  expect(player.undo()).toBe(false)
  expect([player.canUndo, player.canRedo]).toEqual([false, false])
  // All that one knob does in a row is one step.
  for (const value of [0.6, 0.7, 0.8]) player.setValue('level', 'level', value)
  await change(disconnect(player.graph, parseSocket('out')))
  expect(player.undo()).toBe(true)
  await player.compile()
  expect(engine.play()).toBe(0.8)
  engine.take()
  expect(player.undo()).toBe(true)
  await player.compile()
  // Without starting over.
  expect(engine.take()).toEqual(['set 0.5'])
  expect(player.graph).toBe(graph)
  expect([player.canUndo, player.canRedo]).toEqual([false, true])
  expect(player.undo()).toBe(false)
  expect(player.redo()).toBe(true)
  await player.compile()
  expect(engine.play()).toBe(0.8)
  // Each of them is saved, and a new change ends what can be redone.
  expect(saved.at(-1)).toBe(player.graph)
  player.setValue('level', 'level', 0.1)
  expect(player.redo()).toBe(false)
})

test('a value can be a step of its own', async () => {
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  const getLevel = () => player.graph.instances[0]!.values.level
  player.setValue('level', 'level', 0.1)
  player.setValue('level', 'level', 0.2, true)
  player.setValue('level', 'level', 0.3, true)
  player.setValue('level', 'level', 0.4)
  const levels = [getLevel()]
  while (player.undo()) levels.push(getLevel())
  expect(levels).toEqual([0.4, 0.3, 0.2, 0.1, undefined])
})

test('another graph has nothing to undo from the one before, and takes its place even if it is silent', async () => {
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  player.setValue('level', 'level', 0.1)
  engine.take()
  await player.open(emptyGraph)
  expect(engine.take()).toEqual(['silence'])
  expect(player.undo()).toBe(false)
  expect(saved.length).toBe(1)
})

test('what somebody else made of the graph is heard, and not saved again', async () => {
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  engine.take()
  const { graph } = player
  player.follow({ ...graph, instances: graph.instances.map((instance) => ({ ...instance, values: { level: 0.3 } })) })
  await player.compile()
  expect(engine.take()).toEqual(['set 0.3'])
  expect(saved).toEqual([])
})

test('the machines go on after a change, but not in another graph or when starting over is asked for', async () => {
  const graph = createGraph({ level: 'Level' }, ['level > out'])
  await player.open(graph)
  await change(addInstance(player.graph, 'Level', { x: 0, y: 0 }).graph)
  player.setValue('level', 'level', 0.8)
  player.restart()
  expect(engine.play()).toBe(0.8)
  await player.open(graph)
  expect(engine.keepsMemory).toEqual([false, true, false, false])
  player.close()
  player.restart()
  expect(engine.keepsMemory).toHaveLength(4)
})

test('what goes round in a loop of cables goes on after a change', async () => {
  const graph = createGraph({ a: 'Pass', b: 'Pass' }, ['a > b', 'b > a', 'b > out'])
  await player.open(graph)
  const before = engine.patch!.memory!.machines.find(({ path }) => path === '')!
  expect(before.states.names).toHaveLength(1)
  await change(connect(addInstance(player.graph, 'Level', { x: 0, y: 0 }).graph, parseSocket('level'), parseSocket('a.gain')))
  expect(engine.patch!.memory!.machines.find(({ path }) => path === '')).toMatchObject({ code: before.code, states: { names: before.states.names } })
})

test('a copy of a machine takes its place without a swap, because the patch is the same', async () => {
  machines.set('Level copy', machines.get('Level')!)
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  player.setValue('level', 'level', 0.25)
  engine.take()
  await change(replaceMachine(player.graph, 'level', 'Level copy'))
  expect(player.problems).toEqual([])
  expect(player.code).toContain("useMachine('Level copy')")
  expect(engine.take().filter((call) => call.startsWith('swap'))).toEqual([])
  expect(engine.play()).toBe(0.25)
})

test('all values of a machine are set in one step, and the others get their defaults', async () => {
  await player.open(createGraph({ level: 'Level', other: 'Level' }, ['level > out']))
  player.setValue('other', 'level', 0.75)
  player.setValue('level', 'level', 0.25)
  await player.setValues('level', new Map())
  expect(engine.play()).toBe(0.5)
  expect(player.graph.instances.map(({ values }) => values)).toEqual([{}, { level: 0.75 }])
  player.undo()
  await player.compile()
  expect(engine.play()).toBe(0.25)
})

test('many values are set at once, in a single step for the same control, without a swap', async () => {
  await player.open(createGraph({ level: 'Level', other: 'Level' }, ['level > out']))
  const { graph } = player
  engine.take()
  for (const level of [0.25, 0.75]) player.setAllValues(new Map([['level', new Map([['level', level]])], ['other', new Map([['level', level]])], ['gone', new Map()]]), 'morph')
  expect(engine.play()).toBe(0.75)
  expect(engine.take().every((call) => call.startsWith('set'))).toBe(true)
  expect(player.graph.instances.map(({ values }) => values)).toEqual([{ level: 0.75 }, { level: 0.75 }])
  const changed = player.graph
  player.setAllValues(new Map(), null)
  expect(player.graph).toBe(changed)
  player.undo()
  expect(player.graph).toBe(graph)
})

test('Randomize is one step for each press, and is heard without a swap', async () => {
  await player.open(createGraph({ level: 'Level', other: 'Level' }, ['level > out']))
  const { graph } = player
  engine.take()
  const levels: unknown[] = []
  for (let i = 0; i < 2; i++) {
    expect(player.randomize(['level'])).toBe(true)
    await player.compile()
    levels.push(player.graph.instances[0]!.values.level)
    expect(engine.play()).toBe(levels[i] as number)
  }
  expect(engine.take().every((call) => call.startsWith('set'))).toBe(true)
  expect(player.graph.instances[1]).toBe(graph.instances[1]!)
  expect(saved.at(-1)).toBe(player.graph)
  player.undo()
  expect(player.graph.instances[0]!.values.level).toBe(levels[0])
  player.undo()
  expect(player.graph).toBe(graph)
  await player.compile()
  expect(engine.play()).toBe(0.5)
})

test('Randomize for all machines is a single step, by the toggles of each', async () => {
  const graph = createGraph({ level: 'Level', other: 'Level', kept: 'Level', gone: 'Gone' }, ['level > out', 'other > kept.level'])
  await player.open({ ...graph, instances: graph.instances.map((instance) => (instance.name === 'kept' ? { ...instance, randomize: { level: false } } : instance)) })
  const before = player.graph
  expect(player.randomize(before.instances.map(({ name }) => name))).toBe(true)
  await player.compile()
  const [level, other, kept, gone] = player.graph.instances
  expect(level!.values.level).not.toBe(other!.values.level)
  expect([kept, gone]).toEqual(before.instances.slice(2))
  expect(player.graph.cables).toBe(before.cables)
  expect(engine.play()).toBe(level!.values.level as number)
  expect(saved).toHaveLength(1)
  player.undo()
  expect(player.graph).toBe(before)
  expect(player.canUndo).toBe(false)
})

test('Randomize without anything to change is no step', async () => {
  const graph = createGraph({ level: 'Level', gone: 'Gone' }, ['level > out'])
  await player.open({ ...graph, instances: graph.instances.map((instance) => ({ ...instance, randomize: { level: false } })) })
  expect([player.randomize(['level', 'gone', 'nothing']), player.randomize([])]).toEqual([false, false])
  expect(player.canUndo).toBe(false)
})

test('a machine gets another name in all steps, and what plays goes on', async () => {
  const names = new Map([['Level', 'Bass']])
  await player.open(createGraph({ level: 'Level' }, ['level > out']))
  await change(addInstance(player.graph, 'Pass', { x: 0, y: 0 }).graph)
  await change(addInstance(player.graph, 'Level', { x: 0, y: 0 }).graph)
  player.undo()
  await player.compile()
  engine.take()
  saved = []
  sources = { ...sources, machines: new Map([...machines, ['Bass', machines.get('Level')!]]) }
  sources.machines.delete('Level')
  player.renameMachines(names)
  await player.compile(true)
  const listMachines = () => player.graph.instances.map(({ machine }) => machine)
  expect(listMachines()).toEqual(['Bass', 'Pass'])
  expect(player.problems).toEqual([])
  expect(engine.take()).toEqual([])
  expect(saved).toEqual([])
  // As it comes back from the storage.
  expect(player.follow(JSON.parse(JSON.stringify(player.graph)))).toBe(false)
  player.redo()
  expect(listMachines()).toEqual(['Bass', 'Pass', 'Bass'])
  player.undo()
  player.undo()
  expect(listMachines()).toEqual(['Bass'])
  expect(player.undo()).toBe(false)
  expect(player.follow(createGraph({ other: 'Pass' }))).toBe(true)
  expect(player.redo()).toBe(false)
})

test('a machine gets the audio file that was picked for it, also after an undo', async () => {
  const audio = createTestAudio()
  const cache = new MachineCache(() => sources)
  player = new GraphPlayer({ audio: audio.files, findMachine: cache.find, getSources: () => sources, onChange: () => {}, onMessages: () => {} })
  player.start(engine)
  await player.open(createGraph({ sample: 'Sample' }, ['sample > out']))
  expect(engine.play()).toBe(0)
  for (const level of [1, 2]) {
    const { saved } = await audio.files.add(new File([new Uint8Array([level])], `${level}.wav`))
    player.setValue('sample', 'file', { audio: saved.id, name: saved.name })
    await player.reloadAudio()
    expect(engine.play()).toBe(level)
    expect(player.audioSamples).toBeGreaterThan(0)
  }
  player.undo()
  await player.reloadAudio()
  expect(engine.play()).toBe(0)
  expect(player.audioSamples).toBe(0)
})

test('the size is that of the graph, with its modules', async () => {
  await player.open(createGraph({ a: 'Pass', b: 'Pass' }, ['a > b', 'b > out']))
  expect(player.size!.machines.map(({ name }) => name).toSorted()).toEqual(['a', 'b'])
  await player.open(createGraph({}))
  expect(player.size).toBeNull()
})
