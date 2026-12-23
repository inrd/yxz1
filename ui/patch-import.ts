import { findLibUses, renameLibUses } from './lib-uses'
import type { Import, ImportedLib } from './patch-files'
import type { PatchLibrary, SavedPatch } from './patch-library'
import { findNumberedName, isSameName } from './patch-names'

/** What an import added. */
export interface Added {
  patches: SavedPatch[]
  /** Without those that were there already. */
  libs: AddedLib[]
}

export interface AddedLib {
  name: string
  /** The one in the file. */
  originalName: string
}

/** How many new names of libs a message lists. */
const maxNewNames = 3

/**
 * Adds the content of a file, and changes nothing that is there. A lib that is there with the same
 * code is used as it is. If different code has the name, the imported lib gets a free one, which the
 * patches and the other libs of the file then use.
 */
export function addImport(file: Import, patches: PatchLibrary, libs: PatchLibrary): Added {
  const fileNames = file.libs.map(({ name }) => name)
  const newNames = new Map<string, string>()
  const addedLibs: AddedLib[] = []
  // First, so that no patch is ever there without its libs.
  for (const { name: originalName, code } of sortByUse(file.libs)) {
    // With the names that it gets here, because the same code can only be the same lib if what it uses is too.
    const { name, isNew } = findOrAddLib({ name: originalName, code: renameLibUses(code, newNames) }, libs, fileNames)
    newNames.set(originalName, name)
    if (isNew) addedLibs.push({ name, originalName })
  }
  const addedPatches = file.patches.map(({ name, code, params }) => patches.create(name, { code: renameLibUses(code, newNames), params }))
  return { patches: addedPatches, libs: addedLibs }
}

/**
 * Puts each lib behind those that it uses, and leaves the others in their order. In a circle, which is
 * an error in all of its libs, one of them comes before what it uses, and does not follow its new name.
 */
function sortByUse(libs: readonly ImportedLib[]): ImportedLib[] {
  const libsByName = new Map(libs.map((lib) => [lib.name, lib]))
  const visited = new Set<ImportedLib>()
  const sorted: ImportedLib[] = []
  function visit(lib: ImportedLib): void {
    if (visited.has(lib)) return
    visited.add(lib)
    for (const { name } of findLibUses(lib.code)) {
      const used = libsByName.get(name)
      if (used) visit(used)
    }
    sorted.push(lib)
  }
  libs.forEach(visit)
  return sorted
}

/** `fileNames` are those of all libs in the file, which one with a new name leaves to the others. */
function findOrAddLib({ name, code }: ImportedLib, libs: PatchLibrary, fileNames: readonly string[]): { name: string; isNew: boolean } {
  const existing = Array.from(libs.getCode(), ([name, code]) => ({ name, code }))
  const ownName = libs.tidyName(name)
  const findSame = (candidate: string) => existing.find((lib) => lib.code === code && isSameName(lib.name, candidate))
  const isFree = (candidate: string) =>
    !existing.some((lib) => isSameName(lib.name, candidate)) &&
    (candidate === ownName || !fileNames.some((other) => isSameName(other, candidate)))
  // Also finds the one with a new name that an earlier import of the same file added.
  const found = findNumberedName(ownName, (candidate) => findSame(candidate) !== undefined || isFree(candidate))
  const same = findSame(found)
  return same ? { name: same.name, isNew: false } : { name: libs.create(found, { code, params: new Map() }).name, isNew: true }
}

/** Tells the user what an import did. The problems are sentences without a period. */
export function describeImport({ patches, libs }: Added, problems: readonly string[]): string {
  const [first] = patches
  const patchText = patches.length === 1 ? `"${first!.name}"` : formatCount(patches.length, 'patch', 'patches')
  const summary = joinWithAnd([patchText, formatCount(libs.length, 'lib', 'libs')])
  const sentences = summary ? [`Imported ${summary}`] : problems.length === 0 ? ['Nothing new to import'] : []
  const renamed = libs.filter(({ name, originalName }) => name !== originalName)
  if (renamed.length > 0) {
    const names = renamed.slice(0, maxNewNames).map(({ name, originalName }) => `"${originalName}" as "${name}"`)
    const others = renamed.length - names.length
    sentences.push(`Libs with a new name: ${names.join(', ')}${others > 0 ? ` and ${others} more` : ''}`)
  }
  return [...sentences, ...problems].join('. ')
}

/** What to tell about the entries of a file that make no sense. Null if there are none. */
export function describeSkipped({ skippedPatches, skippedLibs }: Import, fileName: string): string | null {
  const count = joinWithAnd([formatCount(skippedPatches, 'patch', 'patches'), formatCount(skippedLibs, 'lib', 'libs')])
  return count === '' ? null : `${count} in "${fileName}" could not be read`
}

/** Empty if there are none. */
function formatCount(count: number, noun: string, plural: string): string {
  return count === 0 ? '' : `${count} ${count === 1 ? noun : plural}`
}

function joinWithAnd(parts: readonly string[]): string {
  return parts.filter((part) => part !== '').join(' and ')
}
