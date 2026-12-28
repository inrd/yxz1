import { machineGroups, readLabels } from '../machines/groups'
import { compareNames } from './patch-names'

/** What is needed of a machine to find it. */
export interface NamedMachine {
  name: string
  code: string
}

export interface MachineGroup<Machine extends NamedMachine> {
  name: string
  /** Never empty. */
  machines: Machine[]
}

/** The title for the machines that name no group. */
export const noGroup = 'No group'

/**
 * The machines that a text finds by their names, groups and search words, in their groups. An empty text finds all of
 * them, in a fixed order: first those without a group, then the standard groups, then those of the user, each by the
 * alphabet. Any other text puts what fits best first, among the groups as well as in each of them.
 */
export function findMachines<Machine extends NamedMachine>(machines: readonly Machine[], text: string): Array<MachineGroup<Machine>> {
  const found = machines
    .map((machine) => ({ machine, group: readLabels(machine.code).group || noGroup, rank: rankMachine(machine, text) }))
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => a.rank! - b.rank! || compareNames(a.machine.name, b.machine.name))
  // Names of groups that only differ in case are the same one.
  const groups = Map.groupBy(found, ({ group }) => group.toLowerCase())
  return Array.from(groups.values(), (entries) => ({ name: entries[0]!.group, rank: entries[0]!.rank!, machines: entries.map(({ machine }) => machine) }))
    .sort((a, b) => a.rank - b.rank || getPosition(a.name) - getPosition(b.name) || compareNames(a.name, b.name))
    .map(({ name, machines }) => ({ name, machines }))
}

function getPosition(group: string): number {
  if (group === noGroup) return -1
  const index = machineGroups.indexOf(group)
  return index < 0 ? machineGroups.length : index
}

/** How well a text fits a machine, 0 being best. Null if it does not. */
function rankMachine({ name, code }: NamedMachine, text: string): number | null {
  const wanted = simplify(text).trim()
  const ownName = simplify(name)
  if (ownName.startsWith(wanted)) return 0
  if (hasWord(ownName, wanted)) return 1
  const words = wanted.split(/\s+/)
  if (words.every((word) => ownName.includes(word))) return 2
  const { group, searchWords } = readLabels(code)
  const others = simplify(`${group} ${searchWords}`)
  // Only from the start of a word, since there are many of them.
  return words.every((word) => ownName.includes(word) || hasWord(others, word)) ? 3 : null
}

/** Whether one of the words starts with this, which can also go on with the next one. */
function hasWord(text: string, start: string): boolean {
  return ` ${text}`.includes(` ${start}`)
}

/** Makes "Ping-Pong" and "ping pong" the same. */
function simplify(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/[-\s]+/g, ' ')
}
