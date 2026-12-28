import { describe, expect, test } from 'bun:test'
import { compileCode, standardSources } from './code-sources'
import { carryOver } from './param-values'
import { machineKind, PatchLibrary } from './patch-library'
import { PatchPlayer } from './patch-player'
import { listStandardMachines } from './standard-patches'

const machines = listStandardMachines()

describe.each(machines)('the standard machine $name', (machine) => {
  test('has a value for each param but scopes, which is not changed when it is opened', () => {
    const { params } = compileCode(machine.code).patch!
    expect([...machine.params.keys()]).toEqual(params.filter(({ isButton, isScope }) => !isButton && !isScope).map(({ name }) => name))
    expect(carryOver(params, machine.params)).toEqual(new Map(machine.params))
  })

  test('can be used by a patch, with all of its params', () => {
    const { params, channels, inputPorts, outputPorts } = compileCode(machine.code).patch!
    const inputs = Array(channels.inputs).fill('0').join(', ')
    const input = inputPorts ? `{ ${inputPorts.map(({ name }) => `${name}: 0`).join(', ')} }` : channels.inputs > 1 ? `[${inputs}]` : inputs
    const output = outputPorts ? `.${outputPorts[0]!.name}${outputPorts[0]!.isPair ? '[0]' : ''}` : channels.outputs > 1 ? '[0]' : ''
    const { patch, diagnostics } = compileCode(`const m = useMachine('${machine.name}'); const y = m(${input}); out[0] = y${output};`, standardSources)
    expect(diagnostics).toEqual([])
    expect(patch!.params.map(({ name }) => name)).toEqual(params.map(({ name }) => `m.${name}`))
  })
})

test('only those of the test source start with other values than the defaults in their code', () => {
  const changed = machines.filter(({ code, params }) => !Bun.deepEquals(carryOver(compileCode(code).patch!.params, new Map()), new Map(params)))
  expect(changed.map(({ name }) => name)).toEqual(['Arpeggio', 'Beat', 'Pad'])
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
