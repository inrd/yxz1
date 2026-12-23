import { inlineLibs } from './inline-libs'
import { findLibUses, findMachineUses, sortByUse } from './lib-uses'
import { noSources, type FileSources } from './patch-files'
import type { PatchContent, PatchLibrary, SavedPatch } from './patch-library'

/** A patch with all that it needs of the user's own machines and libs, for a file or a link. */
export interface PatchBundle {
  content: PatchContent
  sources: FileSources
  /** What is missing in it, as a sentence without a period. Null if nothing is. */
  problem: string | null
}

/**
 * Collects what a patch needs, without the standard machines and libs, which are everywhere. A patch without
 * own machines has the code of its libs in its own. Otherwise the libs stay apart, as the machines do, because
 * several of them can need the same lib.
 */
export function bundlePatch({ code, params }: PatchContent, machines: PatchLibrary, libs: PatchLibrary): PatchBundle {
  const usedMachines = pickUsed(machines.list(), [code], findMachineUses)
  if (usedMachines.length === 0) {
    const { code: inlined, problem } = inlineLibs(code, getCodeByName(libs.list()), getCodeByName(libs.standard), getCodeByName(machines.standard))
    return { content: { code: inlined, params }, sources: noSources, problem: problem && `It is without the libs, because ${problem}` }
  }
  const codes = [code, ...usedMachines.map(({ code }) => code)]
  const usedLibs = pickUsed(libs.list(), codes, findLibUses)
  const missing =
    findMissing('machine', codes.flatMap(findMachineUses), machines) ?? findMissing('lib', [...codes, ...usedLibs.map(({ code }) => code)].flatMap(findLibUses), libs)
  return { content: { code, params }, sources: { machines: usedMachines, libs: usedLibs }, problem: missing }
}

/** Those that some code uses, and those that these use. */
function pickUsed(sources: readonly SavedPatch[], codes: readonly string[], findUses: typeof findLibUses): SavedPatch[] {
  const names = new Set(codes.flatMap(findUses).map(({ name }) => name))
  return sortByUse(sources, sources.filter(({ name }) => names.has(name)), findUses)
}

function findMissing(noun: string, uses: ReturnType<typeof findLibUses>, library: PatchLibrary): string | null {
  const usable = library.getCode()
  const missing = uses.find(({ name }) => !usable.has(name))
  return missing ? `The ${noun} "${missing.name}" is not in it, because there is none` : null
}

function getCodeByName(patches: readonly SavedPatch[]): ReadonlyMap<string, string> {
  return new Map(patches.map(({ name, code }) => [name, code]))
}
