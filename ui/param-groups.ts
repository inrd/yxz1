import type { MachineInstance } from '../compiler/compile'
import type { ParamInfo } from '../runtime/abi'

export interface ParamList {
  /** Those that belong to none of the groups. */
  params: ParamInfo[]
  /** The machines that are used here, without those that have no params. */
  groups: ParamGroup[]
}

/** What an instance of a machine has. */
export interface ParamGroup extends ParamList {
  instance: MachineInstance
}

/** Sorts the params of a patch by the machines that they belong to, and otherwise keeps their order. */
export function groupParams(params: readonly ParamInfo[], instances: readonly MachineInstance[]): ParamList {
  return groupBelow('', params, instances)
}

function groupBelow(prefix: string, params: readonly ParamInfo[], instances: readonly MachineInstance[]): ParamList {
  const isOwn = (name: string) => name.startsWith(prefix) && !name.slice(prefix.length).includes('.')
  const groups = instances
    .filter(({ path }) => isOwn(path))
    .map((instance) => ({ instance, ...groupBelow(`${instance.path}.`, params, instances) }))
    .filter(({ params, groups }) => params.length > 0 || groups.length > 0)
  return { params: params.filter(({ name }) => isOwn(name)), groups }
}

/** The name that a param has in the code of its machine, for where the group already tells the rest. */
export function getShortName(name: string): string {
  return name.slice(name.lastIndexOf('.') + 1)
}
