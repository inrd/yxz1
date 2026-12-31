import { inlineLibs } from './inline-libs'
import { findLibUses, findMachineUses, sortByUse } from './lib-uses'
import { noSources, type FileSources } from './patch-files'
import type { Graph } from '../graph/graph'
import { isFileValue, type FileValue, type ParamValuesByName } from './param-values'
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
  const usedMachines = pickUsed(machines.list(), findNames([code], findMachineUses), findMachineUses)
  if (usedMachines.length === 0) {
    const { code: inlined, problem } = inlineLibs(code, getCodeByName(libs.list()), getCodeByName(libs.standard), getCodeByName(machines.standard))
    return { content: { code: inlined, params }, sources: noSources, problem: problem && `It is without the libs, because ${problem}` }
  }
  return { content: { code, params }, ...bundleSources(usedMachines, [code], findNames([code], findMachineUses), machines, libs) }
}

/** The same for a graph, which has no code of its own. */
export function bundleGraph({ instances }: Graph, machines: PatchLibrary, libs: PatchLibrary): Omit<PatchBundle, 'content'> {
  const names = instances.map(({ machine }) => machine)
  return bundleSources(pickUsed(machines.list(), names, findMachineUses), [], names, machines, libs)
}

/** Adds the libs to the machines that something uses, by their `names` and in its `codes`. */
function bundleSources(usedMachines: readonly SavedPatch[], codes: readonly string[], names: readonly string[], machines: PatchLibrary, libs: PatchLibrary): Omit<PatchBundle, 'content'> {
  const machineCodes = usedMachines.map(({ code }) => code)
  const usedLibs = pickUsed(libs.list(), findNames([...codes, ...machineCodes], findLibUses), findLibUses)
  const allCodes = [...codes, ...machineCodes, ...usedLibs.map(({ code }) => code)]
  const problem = findMissing('machine', [...names, ...findNames(machineCodes, findMachineUses)], machines) ?? findMissing('lib', findNames(allCodes, findLibUses), libs)
  return { sources: { machines: usedMachines, libs: usedLibs }, problem }
}

/** The audio files that the values of params need, each once. */
export function listAudio(values: readonly ParamValuesByName[]): FileValue[] {
  const picked = values.flatMap((values) => Array.from(values.values())).filter(isFileValue).filter(({ audio }) => audio !== '')
  return Array.from(new Map(picked.map((value) => [value.audio, value])).values())
}

/** Which audio files the values of params need, because neither a file nor a link contains them. A sentence without a period, or null if there are none. */
export function describeAudio(values: readonly ParamValuesByName[]): string | null {
  const names = listAudio(values).map(({ name }) => `"${name}"`)
  if (names.length === 0) return null
  return names.length === 1 ? `The audio file ${names[0]} is not in it, only its name` : `The audio files ${names.join(', ')} are not in it, only their names`
}

/** The values of each machine of a graph. */
export function listGraphValues({ instances }: Graph): ParamValuesByName[] {
  return instances.map(({ values }) => new Map(Object.entries(values)) as ParamValuesByName)
}

const findNames = (codes: readonly string[], findUses: typeof findLibUses) => codes.flatMap(findUses).map(({ name }) => name)

/** Those with these names, and those that these use. */
function pickUsed(sources: readonly SavedPatch[], names: readonly string[], findUses: typeof findLibUses): SavedPatch[] {
  return sortByUse(sources, sources.filter(({ name }) => names.includes(name)), findUses)
}

function findMissing(noun: string, names: readonly string[], library: PatchLibrary): string | null {
  const usable = library.getCode()
  const missing = names.find((name) => !usable.has(name))
  return missing !== undefined ? `The ${noun} "${missing}" is not in it, because there is none` : null
}

function getCodeByName(patches: readonly SavedPatch[]): ReadonlyMap<string, string> {
  return new Map(patches.map(({ name, code }) => [name, code]))
}
