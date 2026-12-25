import { standardMachines, type StandardMachine } from '../machines'
import { pickParams } from '../machines/pick-params'
import { compileCode, standardSources } from './code-sources'
import { readSettings, type ParamValuesByName } from './param-values'
import type { SavedPatch } from './patch-library'

/** The standard libs, as the library shows them. */
export function listStandardLibs(): SavedPatch[] {
  return Array.from(standardSources.libs, ([name, code]) => ({ id: createId(name), name, code, params: new Map() }))
}

/** The standard machines. The values of their params are only computed when they are needed, because the code has to be compiled for that. */
export function listStandardMachines(): SavedPatch[] {
  return Array.from(standardMachines, ([name, machine]) => {
    let params: ParamValuesByName | undefined
    return {
      id: createId(name),
      name,
      code: machine.code,
      get params() {
        return (params ??= pickValues(machine))
      },
    }
  })
}

function createId(name: string): string {
  return `standard.${name}`
}

function pickValues({ code, seed }: StandardMachine): ParamValuesByName {
  // The tests make sure that all of them compile.
  const { params } = compileCode(code).patch!
  return readSettings(params, seed === undefined ? [] : pickParams(params, seed))
}
