import { expect, test } from 'bun:test'
import type { ParamValues, PatchModule } from '../engine/patch'
import { MachinePlayer } from './machine-player'

function setUp(saved: string | null = null) {
  const storage = { seed: saved }
  const calls: Array<{ patch: PatchModule | null; params: ParamValues }> = []
  const player = new MachinePlayer({ loadSeed: () => storage.seed, saveSeed: (_, seed) => (storage.seed = seed) })
  const engine = { setMachine: (patch: PatchModule | null, params: ParamValues = []) => void calls.push({ patch, params }) }
  return { player, engine, calls, storage }
}

test('plays the selected machine once there is an engine', async () => {
  const { player, engine, calls } = setUp()
  await player.select('arpeggio')
  expect(calls).toEqual([])
  await player.start(engine)
  expect(calls).toHaveLength(1)
  expect(calls[0]!.patch).not.toBeNull()
  // As when the level changes.
  await player.select('arpeggio')
  expect(calls).toHaveLength(1)
})

test('brings back the same result after a reload', async () => {
  const first = setUp()
  await first.player.start(first.engine)
  await first.player.select('arpeggio')
  await first.player.randomize()
  const second = setUp(first.storage.seed)
  await second.player.start(second.engine)
  await second.player.select('arpeggio')
  expect(second.calls.at(-1)!.params).toEqual(first.calls.at(-1)!.params)
  expect(first.calls.at(-1)!.params).not.toEqual(first.calls.at(-2)!.params)
})

test('recalls a result from its number', async () => {
  const { player, engine, calls, storage } = setUp('1')
  await player.start(engine)
  await player.recall('arpeggio', 2)
  await player.select('arpeggio')
  expect(player.getSeed('arpeggio')).toBe(2)
  expect(storage.seed).toBe('2')
  const count = calls.length
  // It just goes on.
  await player.recall('arpeggio', 2)
  expect(calls).toHaveLength(count)
  await player.recall('arpeggio', 3)
  expect(calls).toHaveLength(count + 1)
  expect(calls.at(-1)!.params).not.toEqual(calls.at(-2)!.params)
})

test('replaces a saved number that makes no sense', async () => {
  const { player, engine, storage } = setUp('x')
  await player.start(engine)
  await player.select('arpeggio')
  expect(storage.seed).toMatch(/^\d+$/)
})

test('only plays the last of several changes', async () => {
  const { player, engine, calls } = setUp()
  await player.start(engine)
  calls.length = 0
  await Promise.all([player.select('arpeggio'), player.randomize(), player.randomize()])
  expect(calls).toHaveLength(1)
  calls.length = 0
  await Promise.all([player.select(null), player.select('arpeggio'), player.select(null)])
  expect(calls.every(({ patch }) => patch === null)).toBe(true)
})
