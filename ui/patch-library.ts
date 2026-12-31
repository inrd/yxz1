import { isCurveValue, isFileListValue, isFileValue, isScopeValue, type ParamValue, type ParamValuesByName } from './param-values'
import { createId, parseSaved, SavedLibrary, type ContentType, type KeyValueStorage, type Saved, type SavedKind } from './saved-library'

export type { KeyValueStorage, SavedKind } from './saved-library'

/** What makes up a patch, apart from its name. */
export interface PatchContent {
  code: string
  /** The positions of its knobs, menus and sliders. Those of params that the code does not have do no harm. */
  params: ParamValuesByName
}

export type SavedPatch = Saved<PatchContent>

/** The same in every tab, so that two that start at once create one patch and not two. */
const firstId = 'first'

export const patchKind: SavedKind = {
  noun: 'patch',
  plural: 'patches',
  prefix: 'yxz1.patch.',
  defaultName: 'Patch',
  isNameInCode: false,
}

export const machineKind: SavedKind = {
  noun: 'machine',
  plural: 'machines',
  // `yxz1.machine.` has the numbers of the test source.
  prefix: 'yxz1.userMachine.',
  defaultName: 'Machine',
  isNameInCode: true,
}

export const libKind: SavedKind = {
  noun: 'lib',
  plural: 'libs',
  prefix: 'yxz1.lib.',
  defaultName: 'Lib',
  isNameInCode: true,
}

const patchContent: ContentType<PatchContent> = {
  copy: ({ code, params }) => ({ code, params: new Map(params) }),
  format: ({ code, params }) => ({ code, params: Object.fromEntries(params) }),
  parse: parseContent,
}

/** All patches, or all machines, or all libs, which are the same without params. */
export class PatchLibrary extends SavedLibrary<PatchContent> {
  constructor(storage: KeyValueStorage | null, kind = patchKind, standard: readonly SavedPatch[] = []) {
    super(storage, kind, patchContent, standard)
  }

  /**
   * Makes sure that there is a patch: one with the code from before there were several if nothing
   * was ever saved here, or else with the initial code. Returns whether nothing at all was there, as on a first visit.
   */
  ensurePatch(initialCode: string, earlierCode: string | null): boolean {
    if (this.patches.size > 0) return false
    const isFirst = this.unreadable.size === 0
    const code = (isFirst ? earlierCode : null) ?? initialCode
    this.write({ id: isFirst ? firstId : createId(), name: this.kind.defaultName, code, params: new Map() })
    return isFirst && earlierCode === null
  }

  /** The code of each of these by its name. */
  getCode(): Map<string, string> {
    return new Map(this.listUsable().map(({ name, code }) => [name, code]))
  }
}

/** Checks data from outside. Null if it has no name or code. Positions that make no sense are left out. */
export function parsePatchData(data: unknown): Omit<SavedPatch, 'id'> | null {
  return parseSaved(data, parseContent)
}

function parseContent({ code, params }: Record<string, unknown>): PatchContent | null {
  return typeof code === 'string' ? { code, params: parseParamValues(params) } : null
}

/** The values by name in data from outside, without those that no param can have. */
export function parseParamValues(data: unknown): Map<string, ParamValue> {
  const entries = typeof data === 'object' && data !== null ? Object.entries(data) : []
  return new Map(entries.filter((entry): entry is [string, ParamValue] => isParamValue(entry[1])))
}

function isParamValue(value: unknown): value is ParamValue {
  const isNumber = (value: unknown) => typeof value === 'number'
  if (typeof value !== 'object' || value === null) return isNumber(value) || typeof value === 'string'
  if (isScopeValue(value) || isFileValue(value) || isFileListValue(value)) return true
  // A list with lists in it can only be a curve. Otherwise it has numbers, as has an object with the amounts of a matrix.
  if (Array.isArray(value) && Array.isArray(value[0])) return isCurveValue(value)
  const numbers = Object.values(value)
  return numbers.length > 0 && numbers.every(isNumber)
}
