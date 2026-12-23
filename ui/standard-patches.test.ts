import { describe, expect, test } from 'bun:test'
import { compileCode, standardSources } from './code-sources'
import { carryOver } from './param-values'
import { machineKind, PatchLibrary } from './patch-library'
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

test('a copy gets the values of the standard machine, or those that it is given', () => {
  const library = new PatchLibrary(null, machineKind, machines)
  const [{ id, name, code, params }] = machines as [(typeof machines)[number]]
  expect(library.duplicate(id)).toMatchObject({ name: `${name} copy`, code, params })
  expect(library.duplicate(id, new Map([['swing', 0.1]])).params).toEqual(new Map([['swing', 0.1]]))
})
