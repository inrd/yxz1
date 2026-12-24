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

/**
 * Short labels for params that are shown together where there is little room. Without the words that all of them
 * have in common, "loopStart" and "loopEnd" are "S" and "E", as are "startLoop" and "endLoop". A name stays whole if
 * that does not leave a single word, as for a param on its own, or if another one would have the same letter.
 */
export function getShortLabels(names: readonly string[]): string[] {
  const words = names.map((name) => getShortName(name).split(/_+|(?<=[a-z0-9])(?=[A-Z])/).filter((word) => word !== '').map((word) => word.toUpperCase()))
  const letters = words.map((own) => {
    const left = own.filter((word) => !words.every((others) => others.includes(word)))
    return left.length === 1 ? left[0]!.charAt(0) : null
  })
  return names.map((name, i) => {
    const letter = letters[i] ?? null
    return letter === null || letters.indexOf(letter) !== letters.lastIndexOf(letter) ? getShortName(name) : letter
  })
}
