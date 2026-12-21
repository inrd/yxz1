import { beforeEach, describe, expect, test } from 'bun:test'
import type { PatchModule } from '../engine/patch'
import type { ParamValue } from './param-values'
import { libKind, PatchLibrary } from './patch-library'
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

  /** What happened since the last time. */
  take(): string[] {
    return this.calls.splice(0)
  }
}

const gainCode = 'const gain = createParam(0, 1, 0.5); out[0] = in[0] * gain;'

let patches: PatchLibrary
let libs: PatchLibrary
let engine: FakeEngine
let player: PatchPlayer

beforeEach(() => {
  patches = new PatchLibrary(null)
  libs = new PatchLibrary(null, libKind)
  engine = new FakeEngine()
  player = new PatchPlayer({
    patches,
    getLibs: () => new Map(libs.list().map(({ name, code }) => [name, code])),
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
    player = new PatchPlayer({ patches, getLibs: () => new Map(), onParams() {} })
    await play(gainCode)
    player.start(engine)
    expect(engine.take()).toEqual(['swap [[0,0.5]] or silence'])
  })

  test('is tried again after it could not start', async () => {
    await play(gainCode)
    player.handleStartError()
    engine.take()
    await player.compile()
    expect(engine.take()).toHaveLength(1)
  })
})

describe('the values of params', () => {
  test('are saved when they are set', async () => {
    const id = await play(gainCode)
    engine.take()
    player.setParam(player.params[0]!, 0.75)
    expect(engine.take()).toEqual(['set 0 to 0.75'])
    expect(patches.get(id)).toMatchObject({ code: gainCode, params: new Map([['gain', 0.75]]) })
    player.resetParams()
    expect(engine.take()).toEqual(['set 0 to 0.5'])
    expect(patches.get(id)!.params).toEqual(new Map([['gain', 0.5]]))
  })

  test('are not saved just because the patch was opened', async () => {
    const id = await play(gainCode)
    expect(patches.get(id)!.params).toEqual(new Map())
  })

  test('follow the library', async () => {
    const id = await play(gainCode)
    engine.take()
    patches.update(id, { code: gainCode, params: new Map([['gain', 0.25]]) })
    expect(player.follow()).toBe(false)
    expect(engine.take()).toEqual(['set 0 to 0.25'])
  })
})

test('only new code has to be compiled', async () => {
  const id = await play(gainCode)
  engine.take()
  patches.rename(id, 'Other')
  expect(player.follow()).toBe(false)
  patches.update(id, { code: 'out[0] = 0;', params: new Map() })
  expect(player.follow()).toBe(true)
})

test('a change to a lib is played', async () => {
  const id = create(libs, 'Gain', 'export const gain = 0.5;')
  await play("const { gain } = useLib('Gain'); out[0] = in[0] * gain;")
  engine.take()
  writeLib(id, 'export const gain = 0.25;')
  await player.compile()
  expect(engine.take()).toEqual(['swap [] or previous'])
})
