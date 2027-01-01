import type { MachineInstance } from '../compiler/compile'
import type { ParamValue, ParamValuesByName } from './param-values'

/** The values that are saved with a machine, by the names of its params. Undefined if it is gone. */
export type GetMachineValues = (machine: string, isStandard: boolean) => ParamValuesByName | undefined

/**
 * What the params of machines start with in a patch, by their names there. For a machine in another one, a value
 * that is saved with the outer one counts more than its own, so that the outer one sounds as it does by itself. Leaves
 * out what the code that uses a machine gives a start value, which then is the default of the param.
 */
export function listStartValues(instances: readonly MachineInstance[], getMachineValues: GetMachineValues): Map<string, ParamValue> {
  // The outer ones come first in the list, and the last value counts.
  const values = instances.toReversed().flatMap(({ path, machine, isStandard, starts = [] }) => {
    const saved = getMachineValues(machine, isStandard) ?? new Map<string, ParamValue>()
    return Array.from(saved).flatMap(([name, value]): [string, ParamValue][] => (starts.includes(name) ? [] : [[`${path}.${name}`, value]]))
  })
  return new Map(values)
}
