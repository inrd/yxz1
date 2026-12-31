import { renameMachines, type Graph } from '../graph/graph'
import { findMachineUses, renameLibUses, renameMachineUses, sortByUse } from './lib-uses'
import { haveSameValues } from './param-values'
import type { GraphLibrary, SavedGraph } from './graph-library'
import type { FileSources, Import, ImportedPatch } from './patch-files'
import type { PatchLibrary, SavedPatch } from './patch-library'
import { findNumberedName, isSameName } from './patch-names'

export interface Libraries {
  patches: PatchLibrary
  machines: PatchLibrary
  libs: PatchLibrary
  graphs: GraphLibrary
}

/** What an import added. */
export interface Added {
  patches: SavedPatch[]
  graphs: SavedGraph[]
  /** Without those that were there already, as with the libs. */
  machines: AddedSource[]
  libs: AddedSource[]
}

/** A machine or a lib. */
export interface AddedSource {
  name: string
  /** The one in the file. */
  originalName: string
}

/** How many new names a message lists for each kind. */
const maxNewNames = 3

/** Adds the content of a file, and changes nothing that is there. */
export function addImport(file: Import, libraries: Libraries): Added {
  // First, so that no patch is ever there without what it uses.
  const { machines, libs, rename, machineNames } = addSources(file, libraries)
  const patches = file.patches.map(({ name, code, params }) => libraries.patches.create(name, { code: rename(code), params }))
  const graphs = file.graphs.map(({ name, graph }) => libraries.graphs.create(name, { graph: renameMachines(graph, machineNames) }))
  return { patches, machines, libs, graphs }
}

/**
 * Adds machines and libs. One that is there with the same code is used as it is, a machine only if it has the
 * same values too, so that all that uses it sounds as it did. If another one has the name, the one of the file gets
 * a free one. `rename` lets code of the file use the new names, and `machineNames` has those of the machines by the ones in the file.
 */
export function addSources({ machines, libs }: FileSources, libraries: Pick<Libraries, 'machines' | 'libs'>): Pick<Added, 'machines' | 'libs'> & { rename: (code: string) => string; machineNames: ReadonlyMap<string, string> } {
  const newNames = { machines: new Map<string, string>(), libs: new Map<string, string>() }
  const rename = (code: string) => renameMachineUses(renameLibUses(code, newNames.libs), newNames.machines)

  function add(kind: 'machines' | 'libs', sorted: readonly ImportedPatch[]): AddedSource[] {
    const fileNames = sorted.map(({ name }) => name)
    return sorted.flatMap(({ name: originalName, code, params }) => {
      // With the names that it gets here, because the same code can only be the same if what it uses is too.
      const { name, isNew } = findOrAdd({ name: originalName, code: rename(code), params }, libraries[kind], fileNames)
      newNames[kind].set(originalName, name)
      return isNew ? [{ name, originalName }] : []
    })
  }

  // In a circle, one that comes before what it uses does not follow its new name.
  const addedLibs = add('libs', sortByUse(libs).map((lib) => ({ ...lib, params: new Map() })))
  // They can use the libs, but not the other way round.
  const addedMachines = add('machines', sortByUse(machines, machines, findMachineUses))
  return { machines: addedMachines, libs: addedLibs, rename, machineNames: newNames.machines }
}

/** `fileNames` are those of all of this kind in the file, which one with a new name leaves to the others. */
function findOrAdd({ name, code, params }: ImportedPatch, library: PatchLibrary, fileNames: readonly string[]): { name: string; isNew: boolean } {
  const existing = library.listUsable()
  const ownName = library.tidyName(name)
  // The values last, because those of a standard machine have to be computed.
  const findSame = (candidate: string) => existing.find((other) => other.code === code && isSameName(other.name, candidate) && haveSameValues(other.params, params))
  const isFree = (candidate: string) =>
    !existing.some((other) => isSameName(other.name, candidate)) &&
    (candidate === ownName || !fileNames.some((other) => isSameName(other, candidate)))
  // Also finds the one with a new name that an earlier import of the same file added.
  const found = findNumberedName(ownName, (candidate) => findSame(candidate) !== undefined || isFree(candidate))
  const same = findSame(found)
  return same ? { name: same.name, isNew: false } : { name: library.create(found, { code, params }).name, isNew: true }
}

/** Tells the user what an import did, with the number of audio files that were not there before. The problems are sentences without a period. */
export function describeImport({ patches, machines, libs, graphs }: Added, problems: readonly string[], audioCount = 0): string {
  const [first] = patches
  const [firstGraph] = graphs
  const graphText = graphs.length === 1 && patches.length === 0 ? `"${firstGraph!.name}"` : formatCount(graphs.length, 'graph', 'graphs')
  const patchText = patches.length === 1 ? `"${first!.name}"` : formatCount(patches.length, 'patch', 'patches')
  const summary = joinWithAnd([patchText, ...countSources({ machines, libs }), graphText, formatCount(audioCount, 'audio file', 'audio files')])
  const sentences = summary ? [`Imported ${summary}`] : problems.length === 0 ? ['Nothing new to import'] : []
  return [...sentences, ...describeNewNames('Machines', machines), ...describeNewNames('Libs', libs), ...problems].join('. ')
}

/** How many machines and libs were added. Empty if there are none. */
export function describeSources(added: Pick<Added, 'machines' | 'libs'>): string {
  return joinWithAnd(countSources(added))
}

function countSources({ machines, libs }: Pick<Added, 'machines' | 'libs'>): string[] {
  return [formatCount(machines.length, 'machine', 'machines'), formatCount(libs.length, 'lib', 'libs')]
}

function describeNewNames(plural: string, sources: readonly AddedSource[]): string[] {
  const renamed = sources.filter(({ name, originalName }) => name !== originalName)
  if (renamed.length === 0) return []
  const names = renamed.slice(0, maxNewNames).map(({ name, originalName }) => `"${originalName}" as "${name}"`)
  const others = renamed.length - names.length
  return [`${plural} with a new name: ${names.join(', ')}${others > 0 ? ` and ${others} more` : ''}`]
}

/** What to tell about the entries of a file that make no sense. Null if there are none. */
export function describeSkipped({ skippedPatches, skippedMachines, skippedLibs, skippedGraphs }: Import, fileName: string): string | null {
  const count = joinWithAnd([
    formatCount(skippedPatches, 'patch', 'patches'),
    formatCount(skippedMachines, 'machine', 'machines'),
    formatCount(skippedLibs, 'lib', 'libs'),
    formatCount(skippedGraphs, 'graph', 'graphs'),
  ])
  return count === '' ? null : `${count} in "${fileName}" could not be read`
}

/** What to tell about graphs that were only read in part. Null if there are none. */
export function describeIncomplete({ incompleteGraphs }: Import, fileName: string): string | null {
  if (incompleteGraphs === 0) return null
  return `Parts of ${formatCount(incompleteGraphs, 'graph', 'graphs')} in "${fileName}" could not be read. They may be from a later version`
}

/** What to tell about the machines of graphs that are not there, as when one came with a later version. Null if there are none. */
export function describeMissingMachines(graphs: readonly Graph[], machines: PatchLibrary): string | null {
  const usable = machines.getCode()
  const missing = [...new Set(graphs.flatMap(({ instances }) => instances.map(({ machine }) => machine)))].filter((name) => !usable.has(name))
  if (missing.length === 0) return null
  const names = missing.slice(0, maxNewNames).map((name) => `"${name}"`)
  const others = missing.length - names.length
  const list = others > 0 ? `${names.join(', ')} and ${others} more` : joinWithAnd(names)
  return missing.length === 1 ? `The machine ${list} is missing. It may be from a later version` : `The machines ${list} are missing. They may be from a later version`
}

/** Empty if there are none. */
function formatCount(count: number, noun: string, plural: string): string {
  return count === 0 ? '' : `${count} ${count === 1 ? noun : plural}`
}

function joinWithAnd(parts: readonly string[]): string {
  const given = parts.filter((part) => part !== '')
  return given.length < 3 ? given.join(' and ') : `${given.slice(0, -1).join(', ')} and ${given.at(-1)}`
}
