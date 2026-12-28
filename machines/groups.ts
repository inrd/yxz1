/** The groups of the standard machines, in the order in which they are shown. A machine of the user can also name one of its own. */
export const machineGroups: readonly string[] = ['Sources', 'Sequencing', 'Movement', 'Shaping', 'Modulation', 'Delays', 'Reverbs', 'Glitch', 'Dynamics', 'Tools']

/** What the comments at the top of a machine say about where to find it. Nothing else depends on it, so it can change without breaking a patch. */
export interface MachineLabels {
  /** Empty if it has none. */
  group: string
  /** Other words to find it by, with commas in between. Empty if there are none. */
  searchWords: string
}

const label = /^\s*\/\/+\s*(group|search):(.*?)\s*$/i

/** Whether a line of the code is such a comment, as in "// Group: Delays" or "// Search: echo, dub". */
export function isLabel(line: string): boolean {
  return label.test(line)
}

/** Reads the comments above the first line of the code. For the standard groups, case does not matter. */
export function readLabels(code: string): MachineLabels {
  let group = ''
  const searchWords: string[] = []
  for (const line of code.split('\n')) {
    if (!/^\s*(\/\/|$)/.test(line)) break
    const [, kind, value = ''] = label.exec(line) ?? []
    const text = value.normalize('NFC').replace(/\s+/g, ' ').trim()
    if (text === '') continue
    if (kind!.toLowerCase() === 'search') searchWords.push(text)
    else group = machineGroups.find((name) => name.toLowerCase() === text.toLowerCase()) ?? text
  }
  return { group, searchWords: searchWords.join(', ') }
}
