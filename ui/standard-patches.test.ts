import { describe, expect, test } from 'bun:test'
import { compileCode, standardSources } from './code-sources'
import { carryOver } from './param-values'
import { machineKind, PatchLibrary } from './patch-library'
import { PatchPlayer } from './patch-player'
import { listStandardMachines } from './standard-patches'

const machines = listStandardMachines()

describe.each(machines)('the standard machine $name', (machine) => {
  test('has a value for each param, which is not changed when it is opened', () => {
    const { params } = compileCode(machine.code).patch!
    expect(machine.params.size).toBe(params.length)
    expect(carryOver(params, machine.params)).toEqual(new Map(machine.params))
    expect(carryOver(params, new Map())).not.toEqual(new Map(machine.params))
  })

  test('can be used by a patch, with all of its params', () => {
    const { patch, diagnostics } = compileCode(`const m = useMachine('${machine.name}'); out[0] = m();`, standardSources)
    expect(diagnostics).toEqual([])
    expect(patch!.params.map(({ name }) => name)).toEqual([...machine.params.keys()].map((name) => `m.${name}`))
  })
})

test('a patch plays them with the same values as they have by themselves', async () => {
  const patches = new PatchLibrary(null)
  const library = new PatchLibrary(null, machineKind, machines)
  const player = new PatchPlayer({ libraries: [patches], getSources: () => standardSources, getMachineValues: (name, isStandard) => library.find(name, isStandard)?.params, onParams() {} })
  player.open(patches.create('Patch', { code: "const b = useMachine('Beat'); out[0] = b();", params: new Map() }).id)
  await player.compile()
  const beat = library.find('Beat', true)!
  expect(player.paramValues).toEqual(new Map(Array.from(beat.params, ([name, value]) => [`b.${name}`, value])))
})

test('a copy gets the values of the standard machine, or those that it is given', () => {
  const library = new PatchLibrary(null, machineKind, machines)
  const [{ id, name, code, params }] = machines as [(typeof machines)[number]]
  expect(library.duplicate(id)).toMatchObject({ name: `${name} copy`, code, params })
  expect(library.duplicate(id, new Map([['swing', 0.1]])).params).toEqual(new Map([['swing', 0.1]]))
})
