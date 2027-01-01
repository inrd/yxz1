import { beforeEach, describe, expect, test } from 'bun:test'
import { WasmPatch, type PatchModule } from '../engine/patch'
import { maxFileSamples, type ButtonParam, type ParamInfo } from '../runtime/abi'
import type { ParamValue, ValueParam } from './param-values'
import { libKind, machineKind, PatchLibrary } from './patch-library'
import { PatchPlayer } from './patch-player'
import { createTestAudio } from './test-audio'

/** Notes what it is told to do. */
class FakeEngine {
  calls: string[] = []
  /** The latest one. */
  patch: PatchModule | null = null
  /** For each swap, whether the machines go on. */
  keepsMemory: boolean[] = []

  swap(patch: PatchModule, params: Array<[number, number]>, otherwise: string, keepsMemory: boolean): void {
    this.patch = patch
    this.keepsMemory.push(keepsMemory)
    this.calls.push(`swap ${JSON.stringify(params)} or ${otherwise}`)
  }

  silence(): void {
    this.calls.push('silence')
  }

  setParams(params: ReadonlyArray<readonly [number, number]>): void {
    this.calls.push(`set ${params.map(([id, value]) => `${id} to ${value}`).join(' and ')}`)
  }

  setButton(id: number, isHeld: boolean): void {
    this.calls.push(`${isHeld ? 'press' : 'release'} ${id}`)
  }

  /** What happened since the last time. */
  take(): string[] {
    return this.calls.splice(0)
  }
}

const gainCode = 'const gain = createParam(0, 1, 0.5); out[0] = in[0] * gain;'

let patches: PatchLibrary
let machines: PatchLibrary
let libs: PatchLibrary
let engine: FakeEngine
let player: PatchPlayer
/** How often there was a reason to replace the controls. */
let announcements = 0

beforeEach(() => {
  patches = new PatchLibrary(null)
  machines = new PatchLibrary(null, machineKind)
  libs = new PatchLibrary(null, libKind)
  engine = new FakeEngine()
  player = new PatchPlayer({
    audio: createTestAudio().files,
    onAudio() {},
    libraries: [patches, machines],
    getSources: () => ({ libs: libs.getCode(), machines: machines.getCode() }),
    getMachineValues: (name, isStandard) => machines.find(name, isStandard)?.params,
    onParams: () => announcements++,
  })
  player.start(engine)
})

function create(library: PatchLibrary, name: string, code: string, params: Array<[string, ParamValue]> = []): string {
  return library.create(name, { code, params: new Map(params) }).id
}

/** Opens a new patch and waits until it plays. */
async function play(code: string, params?: Array<[string, ParamValue]>): Promise<string> {
  const id = create(patches, 'Patch', code, params)
  player.open(id)
  await player.compile()
  return id
}

/** Changes the code of a lib, as the editor does. */
function writeLib(id: string, code: string): void {
  libs.update(id, { code, params: new Map() })
}

test('a patch gets the input on all channels with numbers, but only on the first one with names', async () => {
  const [left, right] = [new Float32Array(128).fill(0.25), new Float32Array(128).fill(0.5)]
  const hear = () => new WasmPatch(engine.patch!, 48000, 128).process([left, right]).map(([first]) => first)
  await play('out[0] = in[0]; out[1] = in[1];')
  expect(hear()).toEqual([0.25, 0.5])
  // Its module is the same.
  player.saveCode('out[0] = in.signal; out[1] = in.fm;')
  await player.compile()
  expect(hear()).toEqual([0.25, 0])
  player.saveCode('out[1] = in.fm; out[0] = in.signal;')
  await player.compile()
  expect(hear()).toEqual([0, 0.25])
})

describe('a patch', () => {
  test('starts with the saved values', async () => {
    await play(gainCode, [['gain', 0.25]])
    expect(engine.take()).toEqual(['swap [[0,0.25]] or silence'])
  })

  test('plays on if a change makes no difference', async () => {
    await play(gainCode)
    engine.take()
    player.saveCode(`// Louder\n${gainCode}`)
    await player.compile()
    expect(engine.take()).toEqual([])
  })

  test('keeps its last version if there are errors', async () => {
    await play(gainCode)
    engine.take()
    player.saveCode('out[0] = nothing;')
    await player.compile()
    expect(player.diagnostics).toHaveLength(1)
    expect(player.params).toHaveLength(1)
    player.saveCode(gainCode.replace('0.5', '0.75'))
    await player.compile()
    expect(engine.take()).toEqual(['swap [[0,0.5]] or previous'])
  })

  test('lets its machines go on after a change, but not those of another one', async () => {
    await play(gainCode)
    player.saveCode(gainCode.replace('0.5', '0.75'))
    await player.compile()
    await play(gainCode)
    expect(engine.keepsMemory).toEqual([false, true, false])
  })

  test('starts over when that is asked for, with the same values', async () => {
    player.restart()
    expect(engine.take()).toEqual([])
    await play(gainCode, [['gain', 0.25]])
    const { patch } = engine
    engine.take()
    player.restart()
    expect(engine.take()).toEqual(['swap [[0,0.25]] or previous'])
    expect(engine.keepsMemory).toEqual([false, false])
    expect(engine.patch).toBe(patch)
  })

  test('takes the place of the one before even with errors', async () => {
    await play(gainCode)
    engine.take()
    await play('out[0] = nothing;')
    expect(engine.take()).toEqual(['silence'])
    expect(player.params).toEqual([])
  })

  test('is not played if another one was opened while it compiled', async () => {
    player.open(create(patches, 'A', 'out[0] = 0.1;'))
    const compiled = player.compile()
    await play('out[0] = 0.2;')
    await compiled
    expect(engine.take()).toHaveLength(1)
  })

  test('plays once there is an engine', async () => {
    player = new PatchPlayer({ audio: createTestAudio().files, onAudio() {}, libraries: [patches], getSources: () => ({ libs: new Map(), machines: new Map() }), getMachineValues: () => undefined, onParams() {} })
    await play(gainCode)
    player.start(engine)
    expect(engine.take()).toEqual(['swap [[0,0.5]] or silence'])
  })

  test('is tried again after it could not start', async () => {
    await play(gainCode)
    player.handleStartError('Too long')
    engine.take()
    await player.compile()
    expect(engine.take()).toHaveLength(1)
  })
})

describe('the values of params', () => {
  test('are saved when they are set', async () => {
    const id = await play(gainCode)
    engine.take()
    player.setParam(player.params[0] as ValueParam, 0.75)
    expect(engine.take()).toEqual(['set 0 to 0.75'])
    expect(patches.get(id)).toMatchObject({ code: gainCode, params: new Map([['gain', 0.75]]) })
    player.resetParams()
    expect(engine.take()).toEqual(['set 0 to 0.5'])
    expect(patches.get(id)!.params).toEqual(new Map([['gain', 0.5]]))
  })

  test('of a matrix stay with their names when a row is added, and are saved like that', async () => {
    const getCode = (rows: string) => `const m = createParamMatrix([${rows}], ['x'], 0, 1, 0); out[0] = m.read('a', 'x');`
    const id = await play(getCode("'a', 'b'"), [['m', { 'a x': 0.25 }]])
    expect(engine.take()).toEqual(['swap [[0,0.25],[1,0]] or silence'])
    player.setParam(player.params[0] as ValueParam, { 'a x': 0.25, 'b x': 0.5 })
    expect(engine.take()).toEqual(['set 1 to 0.5'])
    player.saveCode(getCode("'new', 'b', 'a'"))
    await player.compile()
    expect(engine.take()).toEqual(['swap [[0,0],[1,0.5],[2,0.25]] or previous'])
    expect(patches.get(id)!.params.get('m')).toEqual({ 'new x': 0, 'b x': 0.5, 'a x': 0.25 })
  })

  test('of a curve are set all at once, and stay when the code has other points', async () => {
    const getCode = (args: string) => `const c = createParamCurve(${args}); out[0] = c.read(in[0]);`
    const id = await play(getCode('0, 1, [[0, 0], [1, 1]]'))
    engine.take()
    const drawn: ParamValue = [[0, 0], [0.25, 0.75, 4], [1, 1]]
    player.setParam(player.params[0] as ValueParam, drawn)
    // The position, the height and the bend of the second point. The others are already at the end.
    expect(engine.take()).toEqual(['set 0 to 0.25 and 16 to 0.75 and 31 to 4'])
    player.setParam(player.params[0] as ValueParam, drawn)
    expect(engine.take()).toEqual([])
    player.saveCode(getCode('0, 0.5, [[0, 0], [0.5, 0.5], [1, 0]]'))
    await player.compile()
    expect(engine.take()).toHaveLength(1)
    expect(patches.get(id)!.params.get('c')).toEqual([[0, 0], [0.25, 0.5, 4], [1, 0.5]])
    player.resetParams()
    expect(engine.take()).toHaveLength(1)
    expect(patches.get(id)!.params.get('c')).toEqual([[0, 0], [0.5, 0.5], [1, 0]])
  })

  test('are not saved just because the patch was opened', async () => {
    const id = await play(gainCode)
    expect(patches.get(id)!.params).toEqual(new Map())
  })

  test('follow the library', async () => {
    const id = await play(gainCode)
    engine.take()
    patches.update(id, { code: gainCode, params: new Map([['gain', 0.25]]) })
    expect(player.follow()).toBeNull()
    expect(engine.take()).toEqual(['set 0 to 0.25'])
  })
})

describe('a button', () => {
  const code = `const play = createButton(); ${gainCode.replace('in[0]', 'play')}`

  function getButton(): ButtonParam {
    const button = player.params[0]!
    if (!button.isButton) throw new Error('Not a button')
    return button
  }

  test('is neither set when the patch starts nor saved', async () => {
    const id = await play(code)
    expect(engine.take()).toEqual(['swap [[1,0.5]] or silence'])
    player.setButton(getButton(), true)
    player.setButton(getButton(), false)
    // It may be reported more than once.
    player.setButton(getButton(), false)
    expect(engine.take()).toEqual(['press 0', 'release 0'])
    expect(patches.get(id)!.params).toEqual(new Map())
    player.setParam(player.params[1] as ValueParam, 0.75)
    expect(patches.get(id)!.params).toEqual(new Map([['gain', 0.75]]))
  })

  test('is released before another version takes over', async () => {
    await play(code)
    player.setButton(getButton(), true)
    engine.take()
    player.saveCode(code.replace('0.5', '0.25'))
    await player.compile()
    expect(engine.take()).toEqual(['release 0', 'swap [[1,0.5]] or previous'])
  })

  test('stays held if the patch goes on', async () => {
    await play(code)
    player.setButton(getButton(), true)
    engine.take()
    player.saveCode(`${code} // Same`)
    await player.compile()
    expect(engine.take()).toEqual([])
  })

  test('is released by a reset of the params', async () => {
    await play(code)
    player.setButton(getButton(), true)
    engine.take()
    player.resetParams()
    expect(engine.take()).toContain('release 0')
  })
})

test('only new code has to be compiled', async () => {
  const id = await play(gainCode)
  engine.take()
  patches.rename(id, 'Other')
  expect(player.follow()).toBeNull()
  patches.update(id, { code: 'out[0] = 0;', params: new Map() })
  expect(player.follow()).toBe('later')
})

describe('while a lib is edited', () => {
  const code = "const { gain } = useLib('Gain'); out[0] = in[0] * gain;"
  let lib: string

  beforeEach(async () => {
    lib = create(libs, 'Gain', 'export const gain = 0.5;')
    await play(code)
    engine.take()
  })

  test('plays each change', async () => {
    writeLib(lib, 'export const gain = 0.25;')
    await player.compile()
    expect(engine.take()).toEqual(['swap [] or previous'])
  })

  test('plays each change to a lib that this one uses', async () => {
    const base = create(libs, 'Base', 'export const half = 0.5;')
    writeLib(lib, "const { half } = useLib('Base'); export const gain = half * 1;")
    await player.compile()
    expect(engine.take()).toEqual([])
    writeLib(base, 'export const half = 0.25;')
    await player.compile()
    expect(engine.take()).toEqual(['swap [] or previous'])
  })

  test('plays on if the change makes no difference', async () => {
    writeLib(lib, '// Half\nexport const gain = 1 / 2;\nexport const other = 3;')
    await player.compile()
    expect(engine.take()).toEqual([])
  })

  test('plays on without a restart when an error comes and goes', async () => {
    for (const broken of ['export const gain = ;', 'export const other = 1;']) {
      writeLib(lib, broken)
      await player.compile()
      expect(player.diagnostics).toHaveLength(1)
      writeLib(lib, 'export const gain = 0.5;')
      await player.compile()
      expect(player.diagnostics).toEqual([])
    }
    expect(engine.take()).toEqual([])
  })
})

test('a patch that plays goes on when it is opened again', async () => {
  const id = await play(gainCode)
  player.setParam(player.params[0] as ValueParam, 0.75)
  engine.take()
  player.open(id)
  await player.compile()
  expect(engine.take()).toEqual([])
  expect(player.paramValues).toEqual(new Map([['gain', 0.75]]))
})

test('a deleted patch stops, and plays again when it is back', async () => {
  const id = await play(gainCode, [['gain', 0.25]])
  const patch = patches.get(id)!
  engine.take()
  patches.remove(id)
  expect(player.follow()).toBeNull()
  await player.compile()
  expect(engine.take()).toEqual(['silence'])
  expect(player.name).toBeUndefined()
  expect(player.params).toEqual([])
  patches.restore(patch)
  expect(player.follow()).toBe('now')
  await player.compile()
  expect(engine.take()).toEqual(['swap [[0,0.25]] or silence'])
})

test('a patch that is deleted while it compiles does not play', async () => {
  const id = create(patches, 'Patch', gainCode)
  player.open(id)
  const compiled = player.compile()
  patches.remove(id)
  player.follow()
  await compiled
  expect(engine.take()).toEqual(['silence'])
})

test('nothing plays if the patch to open is gone', async () => {
  player.open('gone')
  await player.compile()
  expect(engine.take()).toEqual(['silence'])
})

describe('machines', () => {
  const pulse = 'const level = createParam(0, 1, 0.5); out[0] = level;'
  const user = "const pulse = useMachine('Pulse'); out[0] = pulse();"

  test('play by themselves, and save their values', async () => {
    const id = create(machines, 'Pulse', pulse, [['level', 0.25]])
    player.open(id)
    await player.compile()
    expect(player.name).toBe('Pulse')
    expect(engine.take()).toEqual(['swap [[0,0.25]] or silence'])
    player.setParam(player.params[0] as ValueParam, 0.75)
    expect(machines.get(id)!.params).toEqual(new Map([['level', 0.75]]))
    expect(patches.list()).toEqual([])
  })

  test('change the patch that uses them, also through others', async () => {
    const id = create(machines, 'Pulse', pulse)
    create(machines, 'Outer', user)
    await play("const outer = useMachine('Outer'); out[0] = outer();")
    expect(engine.take()).toEqual(['swap [[0,0.5]] or silence'])
    expect(player.params.map(({ name }) => name)).toEqual(['outer.pulse.level'])
    machines.update(id, { code: pulse.replace('0.5', '0.6'), params: new Map() })
    await player.compile()
    expect(engine.take()).toEqual(['swap [[0,0.5]] or previous'])
  })

  test('play on if they were a patch until now', async () => {
    const id = await play(pulse, [['level', 0.25]])
    engine.take()
    patches.moveTo(machines, id)
    expect(player.follow()).toBeNull()
    await player.compile()
    expect(engine.take()).toEqual([])
    player.setParam(player.params[0] as ValueParam, 0.75)
    expect(machines.get(id)!.params).toEqual(new Map([['level', 0.75]]))
  })

  test('are an error in the patch after they are gone, which plays on', async () => {
    const id = create(machines, 'Pulse', pulse)
    await play(user)
    engine.take()
    machines.rename(id, 'Kick')
    await player.compile()
    expect(player.diagnostics).toMatchObject([{ message: 'There is no machine "Pulse" in the Machines tab' }])
    expect(engine.take()).toEqual([])
  })

  test('that come with the app keep no changes, and are reset to their own values', async () => {
    const id = 'standard.Pulse'
    machines = new PatchLibrary(null, machineKind, [{ id, name: 'Pulse', code: pulse, params: new Map([['level', 0.25]]) }])
    player = new PatchPlayer({ audio: createTestAudio().files, onAudio() {}, libraries: [patches, machines], getSources: () => ({ libs: new Map(), machines: new Map() }), getMachineValues: () => undefined, onParams() {} })
    player.start(engine)
    player.open(id)
    await player.compile()
    player.setParam(player.params[0] as ValueParam, 0.75)
    expect(player.paramValues).toEqual(new Map([['level', 0.75]]))
    expect(machines.get(id)!.params).toEqual(new Map([['level', 0.25]]))
    engine.take()
    player.resetParams()
    expect(engine.take()).toEqual(['set 0 to 0.25'])
  })
})

describe('the values of an instance', () => {
  const kick = 'const decay = createParam(0, 1, 0.3); const steps = createParamTable(2, 0, 1, 0); out[0] = decay + steps.read(0);'
  const code = "const kick = useMachine('Kick'); const level = createParam(0, 1, 0.5); out[0] = kick() * level;"
  const drums = "const kick = useMachine('Kick'); out[0] = kick();"
  const piece = "const drums = useMachine('Drums'); out[0] = drums();"
  let kickId: string

  beforeEach(() => {
    kickId = create(machines, 'Kick', kick, [['decay', 0.6], ['steps', [1, 0.5]]])
  })

  test('start at what the code says, before what is saved with the machine', async () => {
    await play(code.replace("'Kick'", "'Kick', { decay: 0.9 }"))
    expect(values()).toEqual({ 'kick.decay': 0.9, 'kick.steps': [1, 0.5], level: 0.5 })
    player.setParam(player.params.find(({ name }) => name === 'kick.decay') as ValueParam, 0.1)
    expect(values()).toMatchObject({ 'kick.decay': 0.1 })
    player.resetParams()
    expect(values()).toMatchObject({ 'kick.decay': 0.9, 'kick.steps': [1, 0.5] })
    await play(code.replace("'Kick'", "'Kick', { steps: [0.2, 0.3] }"))
    expect(values()).toMatchObject({ 'kick.decay': 0.6, 'kick.steps': [0.2, 0.3] })
  })

  test('start at what is saved with the outer machine, before what its code says', async () => {
    const startCode = drums.replace("'Kick'", "'Kick', { decay: 0.9 }")
    const id = create(machines, 'Drums', startCode)
    await play(piece)
    expect(values()).toMatchObject({ 'drums.kick.decay': 0.9 })
    machines.update(id, { code: startCode, params: new Map([['kick.decay', 0.2]]) })
    player.resetParams()
    expect(values()).toMatchObject({ 'drums.kick.decay': 0.2 })
  })

  const values = () => Object.fromEntries(player.paramValues)
  const setDecay = (value: number) => machines.update(kickId, { code: kick, params: new Map([['decay', value]]) })
  const setParam = (name: string, value: ParamValue) => player.setParam(player.params.find((param) => param.name === name) as ValueParam, value)

  /** Closes the patch and opens it again, as after a reload. */
  async function reopen(id: string): Promise<void> {
    player.open('')
    player.open(id)
    await player.compile()
  }

  test('start with those of the machine, and stay when that changes', async () => {
    const id = await play(code)
    const start = { 'kick.decay': 0.6, 'kick.steps': [1, 0.5], level: 0.5 }
    expect(values()).toEqual(start)
    setDecay(0.9)
    await player.compile()
    expect(values()).toEqual(start)
    await reopen(id)
    expect(values()).toEqual(start)
  })

  test('that were saved with the patch before stay', async () => {
    await play(code, [['kick.decay', 0.3]])
    expect(values()).toMatchObject({ 'kick.decay': 0.3, 'kick.steps': [1, 0.5] })
  })

  test('start again when the variable gets another name', async () => {
    await play(code)
    setParam('kick.decay', 0.1)
    player.saveCode(code.replaceAll('kick', 'boom'))
    await player.compile()
    expect(values()).toMatchObject({ 'boom.decay': 0.6 })
    expect(values()).not.toHaveProperty(['kick.decay'])
  })

  test('start with those of the machine when the code does not set a param any more', async () => {
    await play(code.replace('kick()', 'kick({ decay: 1 })'))
    expect(values()).not.toHaveProperty(['kick.decay'])
    player.saveCode(code)
    await player.compile()
    expect(values()).toMatchObject({ 'kick.decay': 0.6 })
  })

  test('go back to those of the machine with a reset, and the others to the code', async () => {
    await play(code)
    setParam('kick.decay', 0.1)
    setParam('level', 1)
    setDecay(0.9)
    player.resetParams()
    expect(values()).toEqual({ 'kick.decay': 0.9, 'kick.steps': [0, 0], level: 0.5 })
  })

  test('in another machine come from the outer one, or else from its own', async () => {
    const outer = create(machines, 'Drums', drums)
    await play(piece)
    expect(values()).toMatchObject({ 'drums.kick.decay': 0.6 })
    machines.update(outer, { code: drums, params: new Map([['kick.decay', 0.2]]) })
    await play(piece)
    expect(values()).toEqual({ 'drums.kick.decay': 0.2, 'drums.kick.steps': [1, 0.5] })
  })

  test('go along with a machine that gets another name', async () => {
    await play(code)
    setParam('kick.decay', 0.1)
    engine.take()
    machines.rename(kickId, 'Boom')
    player.saveCode(code.replace("'Kick'", "'Boom'"))
    announcements = 0
    await player.compile()
    expect(engine.take()).toEqual([])
    expect(announcements).toBe(1)
    expect(player.instances).toEqual([{ path: 'kick', machine: 'Boom', isStandard: false }])
    expect(values()).toMatchObject({ 'kick.decay': 0.1 })
  })
})

test('tells whether what plays only has outputs that are not heard', async () => {
  const states: boolean[] = []
  for (const code of ['cv.a = 1;', 'cv.a = 1; out.b = 1;', 'out[0] = 1;', 'const a = 1;', 'cv.a = 1;']) {
    player.open(create(patches, 'P', code))
    await player.compile()
    states.push(player.hasOnlyCv)
  }
  expect(states).toEqual([true, false, false, false, true])
})

describe('a scope', () => {
  const code = 'const view = createScope({ seconds: 2 }); view.write(in[0]); out[0] = in[0];'
  const getScope = () => player.params.find((param): param is ValueParam => param.name === 'view')!

  test('only has a value for what differs from the code, and sends nothing', async () => {
    const { id } = patches.create('Scope', { code, params: new Map() })
    player.open(id)
    await player.compile()
    expect(player.paramValues).toEqual(new Map())
    engine.take()
    player.setParam(getScope(), { seconds: 5, range: 'bipolar' })
    expect(patches.get(id)!.params).toEqual(new Map([['view', { seconds: 5, range: 'bipolar' }]]))
    player.setParam(getScope(), {})
    expect(patches.get(id)!.params).toEqual(new Map())
    player.setParam(getScope(), { seconds: 5 })
    player.resetParams()
    expect(patches.get(id)!.params).toEqual(new Map())
    expect(engine.take().filter((call) => call !== 'set ')).toEqual([])
  })

  test('of a machine starts as the machine shows it, and keeps what is set in the patch', async () => {
    machines.create("Meter", { code, params: new Map([['view', { seconds: 1 }]]) })
    const { id } = patches.create("User", { code: "const a = useMachine('Meter'); out[0] = a(in[0]);", params: new Map() })
    player.open(id)
    await player.compile()
    expect(player.paramValues).toEqual(new Map([['a.view', { seconds: 1 }]]))
    expect(player.params.map(({ name }) => name)).toEqual(['a.view'])
    // As in the code of the machine, which is not what it starts with.
    player.setParam(player.params[0] as ValueParam, { seconds: 2 })
    player.open(patches.create('Other', { code, params: new Map() }).id)
    player.open(id)
    await player.compile()
    expect(player.paramValues).toEqual(new Map([['a.view', { seconds: 2 }]]))
  })
})

describe('audio files', () => {
  const code = 'const a = createAudioFile(); const b = createAudioFile(); out[0] = a[0].read(0); out[1] = b[1].read(1);'
  const hear = () => new WasmPatch(engine.patch!, 48000, 128).process([]).map(([first]) => first)
  const pick = ({ id, name }: { id: string; name: string }): ParamValue => ({ audio: id, name })
  const getParam = (name: string) => player.params.find((param) => param.name === name) as Extract<ParamInfo, { isFile: true }>
  let audio: ReturnType<typeof createTestAudio>
  let messages = 0

  /** Plays without files at first. */
  async function start(params: Array<[string, ParamValue]> = []): Promise<void> {
    messages = 0
    player = new PatchPlayer({ audio: audio.files, onAudio: () => messages++, libraries: [patches], getSources: () => ({ libs: new Map(), machines: new Map() }), getMachineValues: () => undefined, onParams() {} })
    player.start(engine)
    await play(code, params)
  }

  const add = async (bytes: number[], name: string) => (await audio.files.add(new File([new Uint8Array(bytes)], name))).saved

  beforeEach(() => {
    audio = createTestAudio()
  })

  test('are silent until they are picked, and then swapped in', async () => {
    await start()
    expect(hear()).toEqual([0, 0])
    engine.take()
    player.setParam(getParam('b'), pick(await add([3, 4], 'x.wav')))
    await player.reloadAudio()
    expect(hear()).toEqual([0, 4])
    expect(engine.take()).toEqual(['swap [] or previous'])
  })

  test('count towards the size, the same one only once', async () => {
    const saved = await add([5, 6], 'x.wav')
    await start([['a', pick(saved)]])
    const { audioSamples } = player
    expect(audioSamples).toBeGreaterThan(0)
    player.setParam(getParam('b'), pick(saved))
    await player.reloadAudio()
    expect(player.audioSamples).toBe(audioSamples)
    expect(player.size!.code).toBeLessThan(0.01)
  })

  test('are there from the start if they were saved', async () => {
    const saved = await add([5, 6], 'x.wav')
    await start([['a', pick(saved)], ['b', pick(saved)]])
    expect(engine.take()).toEqual(['swap [] or silence'])
    expect(hear()).toEqual([5, 6])
  })

  test('stay the same with other code, other params and a reset', async () => {
    await start([['a', pick(await add([7], 'x.wav'))]])
    const { files } = engine.patch!
    player.saveCode(`${code} out[0] = 1;`.replace('out[0] = a', 'out[0] = 2 * a').replace(' out[0] = 1;', ''))
    await player.compile()
    player.resetParams()
    await player.reloadAudio()
    expect(engine.patch!.files).toBe(files!)
    expect(hear()).toEqual([14, 0])
  })

  test('are silent once they are deleted, and come back', async () => {
    const saved = await add([8], 'x.wav')
    await start([['a', pick(saved)]])
    audio.library.remove(saved.id)
    await player.reloadAudio()
    expect(hear()).toEqual([0, 0])
    audio.library.add(saved.id, 'Other name')
    await player.reloadAudio()
    expect(hear()).toEqual([8, 0])
  })

  test('are swapped in only once if they cannot be read', async () => {
    const [first, second] = [await add([1, 2], 'a.wav'), await add([3], 'b.wav')]
    audio.files.load = async () => null
    await start([['a', pick(first)], ['b', pick(second)]])
    await player.reloadAudio()
    expect(engine.take()).toEqual(['swap [] or silence'])
  })

  test('only count if they were picked last', async () => {
    const [first, second] = [await add([1], 'a.wav'), await add([2], 'b.wav')]
    await start()
    player.setParam(getParam('a'), pick(first))
    player.setParam(getParam('a'), pick(second))
    await player.reloadAudio()
    expect(hear()).toEqual([2, 0])
  })

  test('are all silent with a message if they are too long together', async () => {
    const saved = await add([9], 'x.wav')
    audio.files.load = async () => ({ length: maxFileSamples, numberOfChannels: 1, getChannelData: () => ({ length: maxFileSamples }) }) as unknown as AudioBuffer
    await start([['a', pick(saved)]])
    expect(player.startError).toContain('60000000 samples')
    // Also after a change that makes no difference.
    player.saveCode(`// ${code}\n${code}`)
    await player.compile()
    expect(player.startError).toContain('60000000 samples')
    expect(hear()).toEqual([0, 0])
    player.setParam(getParam('a'), { audio: '', name: '' })
    await player.reloadAudio()
    expect(player.startError).toBeNull()
    expect(messages).toBe(1)
  })
})
