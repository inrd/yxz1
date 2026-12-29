/** The groups of the standard machines, in the order in which they are shown. A machine of the user can also name one of its own. */
export const machineGroups: readonly string[] = ['Sources', 'Sequencing', 'Movement', 'Shaping', 'Modulation', 'Delays', 'Reverbs', 'Glitch', 'Spectral', 'Dynamics', 'Tools']

/** What the comments at the top of a machine say about where to find it. Nothing else depends on it, so it can change without breaking a patch. */
export interface MachineLabels {
  /** Empty if it has none. */
  group: string
  /** Other words to find it by, with commas in between. Empty if there are none. */
  searchWords: string
}

const label = /^\s*\/\/+\s*(group|search):(.*?)\s*$/i

const portComment = /^\s*\/\/+\s*(in|out|cv)(?:\.([^\s:.[\]]+)|\[(\d+)\]):(.*?)\s*$/

/** Whether a line of the code is such a comment, as in "// Group: Delays" or "// Search: echo, dub", or one about a port, as in "// in.gate: Plays a note". */
export function isLabel(line: string): boolean {
  return label.test(line) || portComment.test(line)
}

/** What the comments at the top of a machine say about its ports, by their names, or by the numbers of channels without one, as in "0". */
export interface PortComments {
  inputs: ReadonlyMap<string, string>
  /** Those of `cv` too, because an output has a single name for both. */
  outputs: ReadonlyMap<string, string>
}

export function readPortComments(code: string): PortComments {
  const inputs = new Map<string, string>()
  const outputs = new Map<string, string>()
  for (const line of listTopComments(code)) {
    const [, side, name, index, text = ''] = portComment.exec(line) ?? []
    if (side !== undefined && text.trim() !== '') (side === 'in' ? inputs : outputs).set((name ?? index)!, text.trim())
  }
  return { inputs, outputs }
}

/** The lines above the first one with code, some of which can be empty. */
function listTopComments(code: string): string[] {
  const lines = code.split('\n')
  const end = lines.findIndex((line) => !/^\s*(\/\/|$)/.test(line))
  return end < 0 ? lines : lines.slice(0, end)
}

/** Reads the comments above the first line of the code. For the standard groups, case does not matter. */
export function readLabels(code: string): MachineLabels {
  let group = ''
  const searchWords: string[] = []
  for (const line of listTopComments(code)) {
    const [, kind, value = ''] = label.exec(line) ?? []
    const text = value.normalize('NFC').replace(/\s+/g, ' ').trim()
    if (text === '') continue
    if (kind!.toLowerCase() === 'search') searchWords.push(text)
    else group = machineGroups.find((name) => name.toLowerCase() === text.toLowerCase()) ?? text
  }
  return { group, searchWords: searchWords.join(', ') }
}
