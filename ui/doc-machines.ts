import type { StandardMachine } from '../machines'
import { readLabels } from '../machines/groups'
import type { DocHeading } from './doc-heading'

/** Adds the search words in the code of the machines to their headings, so that the index finds them by the same words as the lists of machines. */
export function addSearchWords(headings: readonly DocHeading[], machines: ReadonlyMap<string, StandardMachine>): DocHeading[] {
  return headings.map((heading) => {
    const machine = heading.depth === 3 ? machines.get(heading.title) : undefined
    return machine ? { ...heading, searchWords: readLabels(machine.code).searchWords.split(', ') } : heading
  })
}
