import { isCurveValue, isScopeValue, type ParamValue, type ParamValuesByName } from './param-values'
import { compareNames, findCopyName, findFreeName, isSameName, removeQuotes, tidyName } from './patch-names'

/** What makes up a patch, apart from its name. */
export interface PatchContent {
  code: string
  /** The positions of its knobs, menus and sliders. Those of params that the code does not have do no harm. */
  params: ParamValuesByName
}

export interface SavedPatch extends PatchContent {
  /** Stays the same when the patch is renamed. */
  readonly id: string
  /** Unique, apart from case. */
  readonly name: string
}

/** The part of `localStorage` that is needed. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** The same in every tab, so that two that start at once create one patch and not two. */
const firstId = 'first'

/** What sets patches, machines and libs apart, which are saved alike. */
export interface SavedKind {
  noun: string
  plural: string
  /** The start of the keys in the storage. The rest of a key is the id. */
  prefix: string
  /** For a new one, and for the patch that the first visit starts with. */
  defaultName: string
  /** Whether the name stands in quotes in the code of patches, which some characters do not allow. */
  isNameInCode: boolean
}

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

/**
 * All patches by name, or all machines, or all libs, which are the same without params. Each has its own key in the
 * storage, and only changes to that patch write it, so that tabs do not overwrite each other's
 * patches. `localStorage` is written at once, so nothing is lost if the page closes right after a
 * change.
 *
 * What cannot be saved stays here, and is tried again with every later change.
 *
 * The standard ones come with the app. They are not in the storage and never change, and no other
 * gets one of their names.
 */
export class PatchLibrary {
  private readonly patches = new Map<string, SavedPatch>()
  /** The text in the storage for each patch that was read. */
  private readonly texts = new Map<string, string>()
  private readonly unsaved = new Set<string>()
  private readonly unreadable = new Set<string>()

  /** Reads all patches. Without a storage, as when the browser does not allow one, they only live as long as the page. */
  constructor(
    private readonly storage: KeyValueStorage | null,
    readonly kind = patchKind,
    readonly standard: readonly SavedPatch[] = [],
  ) {
    this.refresh(null)
  }

  /**
   * Makes sure that there is a patch: one with the code from before there were several if nothing
   * was ever saved here, or else with the initial code.
   */
  ensurePatch(initialCode: string, earlierCode: string | null): void {
    if (this.patches.size > 0) return
    const isFirst = this.unreadable.size === 0
    const code = (isFirst ? earlierCode : null) ?? initialCode
    this.write({ id: isFirst ? firstId : createId(), name: this.kind.defaultName, code, params: new Map() })
  }

  /** Those of the user, sorted by name. */
  list(): SavedPatch[] {
    return [...this.patches.values()].sort((a, b) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1))
  }

  get(id: string | null): SavedPatch | undefined {
    return id === null ? undefined : (this.patches.get(id) ?? this.standard.find((patch) => patch.id === id))
  }

  isStandard(id: string): boolean {
    return this.standard.some((patch) => patch.id === id)
  }

  /** The one with exactly this name, as code uses it, among those of the user or the standard ones. */
  find(name: string, isStandard: boolean): SavedPatch | undefined {
    return (isStandard ? this.standard : this.list()).find((patch) => patch.name === name)
  }

  /** Those that code can use by their names. One that the user had before there was a standard one with the same name counts instead of that. */
  listUsable(): SavedPatch[] {
    return [...new Map([...this.standard, ...this.list()].map((patch) => [patch.name, patch])).values()]
  }

  /** The code of each of these by its name. */
  getCode(): Map<string, string> {
    return new Map(this.listUsable().map(({ name, code }) => [name, code]))
  }

  /** The patch that comes after this one in the list, or the one before if it is the last. It need not be in the list any more. Only those that fit count. */
  findNeighbor({ id, name }: SavedPatch, fits: (patch: SavedPatch) => boolean = () => true): SavedPatch | undefined {
    const others = this.list().filter((other) => other.id !== id && fits(other))
    return others.find((other) => compareNames(other.name, name) > 0) ?? others.at(-1)
  }

  /** Gives the patch the name, or the next free one like it. */
  create(name: string, { code, params }: PatchContent): SavedPatch {
    return this.write({ id: createId(), name: findFreeName(this.tidyName(name), this.names()), code, params })
  }

  /** Makes any text a possible name, whether that is free or not. */
  tidyName(name: string): string {
    const { defaultName, isNameInCode } = this.kind
    return tidyName(isNameInCode ? removeQuotes(name) : name) || defaultName
  }

  /** The copy has other values for its params if they are given. */
  duplicate(id: string, params?: ParamValuesByName): SavedPatch {
    const patch = this.get(id)!
    return this.create(findCopyName(patch.name, this.names()), { code: patch.code, params: new Map(params ?? patch.params) })
  }

  /** Returns what is wrong with the name, or null if the patch has it now. */
  rename(id: string, newName: string): string | null {
    const patch = this.patches.get(id)
    const name = tidyName(newName)
    if (!patch || name === patch.name) return null
    const { noun, isNameInCode } = this.kind
    if (name === '') return `A ${noun} needs a name`
    if (isNameInCode && removeQuotes(name) !== name) return `The name of a ${noun} cannot contain quotes or backslashes`
    const other = this.list().find((other) => other.id !== id && isSameName(other.name, name))
    if (other) return `There already is a ${noun} "${other.name}"`
    const standard = this.standard.find((other) => isSameName(other.name, name))
    if (standard) return `"${standard.name}" is the name of a standard ${noun}`
    this.write({ ...patch, name })
    return null
  }

  update(id: string, { code, params }: PatchContent): void {
    const patch = this.patches.get(id)
    if (patch) this.write({ ...patch, code, params: new Map(params) })
  }

  remove(id: string): void {
    this.patches.delete(id)
    this.texts.delete(id)
    this.unsaved.delete(id)
    try {
      this.storage?.removeItem(this.kind.prefix + id)
    } catch {
      // It is back after a reload, which is better than losing one.
    }
    // There may be room for others now.
    this.save()
  }

  /** Brings back a patch that was removed, with a free name in case its own was given away. */
  restore(patch: SavedPatch): SavedPatch {
    return this.write({ ...patch, name: findFreeName(patch.name, this.names()) })
  }

  /**
   * Moves a patch to another library, where it keeps its id. If its name is taken or not possible there, it
   * gets another one. Returns it as it is there.
   */
  moveTo(target: PatchLibrary, id: string): SavedPatch {
    const patch = this.patches.get(id)!
    // First, so that it is never gone if the page closes in between.
    const moved = target.restore({ ...patch, name: target.tidyName(patch.name) })
    this.remove(id)
    // There may only be room for it now.
    target.save()
    return moved
  }

  /**
   * Reads what another tab saved under a key, or everything if it is null. What this tab could not
   * save stays. Returns whether anything changed.
   */
  refresh(key: string | null): boolean {
    const { prefix } = this.kind
    if (key !== null) {
      return key.startsWith(prefix) && this.read(key.slice(prefix.length))
    }
    const ids = new Set([...this.findIds(), ...this.patches.keys(), ...this.unreadable])
    return Array.from(ids, (id) => this.read(id)).includes(true)
  }

  /** What the user should know about the storage, with a line for each problem. Null if all is well. */
  get problem(): string | null {
    const problems: string[] = []
    if (!this.storage) problems.push('Not saved: the browser does not allow this page to store anything. Export what you want to keep.')
    else if (this.hasUnsaved) problems.push('Not saved: the storage of the browser is full. Export patches, then delete some.')
    if (this.unreadable.size > 0) {
      const { plural, prefix } = this.kind
      const keys = Array.from(this.unreadable, (id) => prefix + id).join(', ')
      problems.push(`Some saved ${plural} cannot be read. They are left as they are in the storage, as ${keys}.`)
    }
    return problems.length > 0 ? problems.join('\n') : null
  }

  /** Whether the storage did not take a change, though there is one. */
  get hasUnsaved(): boolean {
    return this.storage !== null && this.unsaved.size > 0
  }

  /** Those that are taken. */
  private names(): string[] {
    return [...this.standard, ...this.patches.values()].map(({ name }) => name)
  }

  private findIds(): string[] {
    const { prefix } = this.kind
    const ids: string[] = []
    try {
      for (let i = 0; i < (this.storage?.length ?? 0); i++) {
        const key = this.storage!.key(i)
        if (key?.startsWith(prefix)) ids.push(key.slice(prefix.length))
      }
    } catch {
      // As if it were empty.
    }
    return ids
  }

  /** Returns whether the patch is another one now, or gone. */
  private read(id: string): boolean {
    if (this.unsaved.has(id)) return false
    let text: string | null
    try {
      text = this.storage?.getItem(this.kind.prefix + id) ?? null
    } catch {
      return false
    }
    // The same object as before tells that nothing changed.
    if (text !== null && text === this.texts.get(id)) return false
    const patch = text === null ? null : parsePatch(id, text)
    const isChanged = patch !== null || this.patches.has(id)
    if (patch) {
      this.patches.set(id, patch)
      this.texts.set(id, text!)
    } else {
      this.patches.delete(id)
      this.texts.delete(id)
    }
    if (text !== null && !patch) this.unreadable.add(id)
    else this.unreadable.delete(id)
    return isChanged
  }

  private write(patch: SavedPatch): SavedPatch {
    this.patches.set(patch.id, patch)
    this.unsaved.add(patch.id)
    this.save()
    return patch
  }

  /** Tries to save again what the storage did not take. */
  save(): void {
    if (!this.storage) return
    for (const id of this.unsaved) {
      const text = formatPatch(this.patches.get(id)!)
      try {
        // The same text again would not harm, but costs time while typing.
        if (text !== this.texts.get(id)) this.storage.setItem(this.kind.prefix + id, text)
        this.texts.set(id, text)
        this.unsaved.delete(id)
      } catch {
        // `problem` tells the user.
      }
    }
  }
}

function createId(): string {
  return crypto.randomUUID()
}

function formatPatch({ name, code, params }: SavedPatch): string {
  return JSON.stringify({ name, code, params: Object.fromEntries(params) })
}

/** Null if the text is not a patch, as when it is damaged or from a later version. */
function parsePatch(id: string, text: string): SavedPatch | null {
  try {
    const content = parsePatchData(JSON.parse(text))
    return content && { id, ...content }
  } catch {
    return null
  }
}

/** Checks data from outside. Null if it has no name or code. Positions that make no sense are left out. */
export function parsePatchData(data: unknown): Omit<SavedPatch, 'id'> | null {
  if (typeof data !== 'object' || data === null) return null
  const { name, code, params } = data as Record<string, unknown>
  if (typeof name !== 'string' || typeof code !== 'string') return null
  const isNumber = (value: unknown) => typeof value === 'number'
  const isParamValue = (entry: [string, unknown]): entry is [string, ParamValue] => {
    const [, value] = entry
    if (typeof value !== 'object' || value === null) return isNumber(value) || typeof value === 'string'
    if (isScopeValue(value)) return true
    // A list with lists in it can only be a curve. Otherwise it has numbers, as has an object with the amounts of a matrix.
    if (Array.isArray(value) && Array.isArray(value[0])) return isCurveValue(value)
    const numbers = Object.values(value)
    return numbers.length > 0 && numbers.every(isNumber)
  }
  const entries = typeof params === 'object' && params !== null ? Object.entries(params) : []
  return { name, code, params: new Map(entries.filter(isParamValue)) }
}
