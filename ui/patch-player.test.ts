import { beforeEach, describe, expect, test } from 'bun:test'
import type { PatchModule } from '../engine/patch'
import type { ButtonParam } from '../runtime/abi'
import type { ParamValue, ValueParam } from './param-values'
import { libKind, machineKind, PatchLibrary } from './patch-library'
import { PatchPlayer } from './patch-player'

/** Notes what it is told to do. */
class FakeEngine {
  calls: string[] = []

  swap(_: PatchModule, params: Array<[number, number]>, otherwise: string): void {
    this.calls.push(`swap ${JSON.stringify(params)} or ${otherwise}`)
  }

  silence(): void {
    this.calls.push('silence')
  }

  setParam(id: number, value: number): void {
    this.calls.push(`set ${id} to ${value}`)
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

beforeEach(() => {
  patches = new PatchLibrary(null)
  machines = new PatchLibrary(null, machineKind)
  libs = new PatchLibrary(null, libKind)
  engine = new FakeEngine()
  player = new PatchPlayer({
    libraries: [patches, machines],
    getSources: () => ({ libs: libs.getCode(), machines: machines.getCode() }),
    onParams() {},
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
    player = new PatchPlayer({ libraries: [patches], getSources: () => ({ libs: new Map(), machines: new Map() }), onParams() {} })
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
    player = new PatchPlayer({ libraries: [patches, machines], getSources: () => ({ libs: new Map(), machines: new Map() }), onParams() {} })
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
