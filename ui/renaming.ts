import { renameMachines } from '../graph/graph'
import type { GraphLibrary } from './graph-library'
import { renameLibUses, renameMachineUses } from './lib-uses'
import type { Libraries } from './patch-import'
import type { PatchLibrary } from './patch-library'

/** What code and graphs find by its name: the new names of machines and libs, by the old ones. */
export interface NewNames {
  machines: ReadonlyMap<string, string>
  libs: ReadonlyMap<string, string>
}

const noNames: NewNames = { machines: new Map(), libs: new Map() }

/**
 * Gives something that is saved another name, and lets all that uses it follow: graphs for a machine, and code for a machine or a lib.
 * Returns what is wrong with the name, or null, and what is open has to follow too.
 */
export function renameSaved(library: PatchLibrary | GraphLibrary, id: string, newName: string, libraries: Libraries): { problem: string | null; newNames: NewNames } {
  const before = library.get(id)
  // If two have the same name, the other one may be the one that is used.
  const isUsed = before !== undefined && library.listUsable().some((other) => other === before)
  const problem = library.rename(id, newName)
  const after = library.get(id)
  if (problem !== null || !isUsed || !after || after.name === before.name) return { problem, newNames: noNames }
  const names = new Map([[before.name, after.name]])
  const newNames = { machines: library === libraries.machines ? names : noNames.machines, libs: library === libraries.libs ? names : noNames.libs }
  renameUses(newNames, libraries)
  return { problem, newNames }
}

/**
 * Reads what another tab saved under a key, or everything if it is null. If that gave something another name, all that uses it follows
 * here as well. The other tab did the same, but this one may have saved a change with the old name in between, and each graph arrives by itself.
 */
export function refreshLibraries(key: string | null, libraries: Libraries): { haveSourcesChanged: boolean; newNames: NewNames } {
  const { patches, machines, libs, graphs } = libraries
  const before = { machines: machines.list(), libs: libs.list() }
  const findNewNames = (): NewNames => ({ machines: findRenamed(before.machines, machines), libs: findRenamed(before.libs, libs) })
  const refresh = (key: string | null) => {
    graphs.refresh(key)
    patches.refresh(key)
    return [machines, libs].map((library) => library.refresh(key)).includes(true)
  }
  const haveSourcesChanged = refresh(key)
  if (!hasNames(findNewNames())) return { haveSourcesChanged, newNames: noNames }
  // Otherwise what is saved here could replace something newer.
  refresh(null)
  const newNames = findNewNames()
  renameUses(newNames, libraries)
  return { haveSourcesChanged, newNames }
}

export function hasNames({ machines, libs }: NewNames): boolean {
  return machines.size > 0 || libs.size > 0
}

/** Those with another name than before. Not if one of the user's has the old name now, because that is what is meant by it since then. */
function findRenamed(before: ReturnType<PatchLibrary['list']>, library: PatchLibrary): Map<string, string> {
  const names = new Set(library.list().map(({ name }) => name))
  return new Map(
    before.flatMap(({ id, name }) => {
      const newName = library.get(id)?.name
      return newName === undefined || names.has(name) ? [] : [[name, newName]]
    }),
  )
}

/** Only writes what changes. */
function renameUses({ machines: machineNames, libs: libNames }: NewNames, { patches, machines, libs, graphs }: Libraries): void {
  for (const library of [patches, machines, libs]) {
    for (const { id, code, params } of library.list()) {
      const renamed = renameMachineUses(renameLibUses(code, libNames), machineNames)
      if (renamed !== code) library.update(id, { code: renamed, params })
    }
  }
  for (const { id, graph } of graphs.list()) {
    const renamed = renameMachines(graph, machineNames)
    if (renamed !== graph) graphs.update(id, { graph: renamed })
  }
}
