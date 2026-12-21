import type { ParamValue, ParamValuesByName } from './param-values'
import { compareNames, findCopyName, findFreeName, isSameName, tidyName } from './patch-names'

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

/** The rest of the key is the id. Another kind of saved code can have a prefix of its own. */
const prefix = 'yxz1.patch.'

/** The same in every tab, so that two that start at once create one patch and not two. */
const firstId = 'first'

/** For a new patch, and for the one that the first visit starts with. */
export const defaultName = 'Patch'

/**
 * All patches by name. Each has its own key in the storage, and only changes to that patch write
 * it, so that tabs do not overwrite each other's patches. `localStorage` is written at once, so
 * nothing is lost if the page closes right after a change.
 *
 * What cannot be saved stays here, and is tried again with every later change.
 */
export class PatchLibrary {
  private readonly patches = new Map<string, SavedPatch>()
  /** The text in the storage for each patch that was read. */
  private readonly texts = new Map<string, string>()
  private readonly unsaved = new Set<string>()
  private readonly unreadable = new Set<string>()

  /** Reads all patches. Without a storage, as when the browser does not allow one, they only live as long as the page. */
  constructor(private readonly storage: KeyValueStorage | null) {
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
    this.write({ id: isFirst ? firstId : createId(), name: defaultName, code, params: new Map() })
  }

  /** Sorted by name. */
  list(): SavedPatch[] {
    return [...this.patches.values()].sort((a, b) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1))
  }

  get(id: string | null): SavedPatch | undefined {
    return id === null ? undefined : this.patches.get(id)
  }

  /** The patch that comes after this one in the list, or the one before if it is the last. It need not be in the list any more. */
  findNeighbor({ id, name }: SavedPatch): SavedPatch | undefined {
    const others = this.list().filter((other) => other.id !== id)
    return others.find((other) => compareNames(other.name, name) > 0) ?? others.at(-1)
  }

  /** Gives the patch the name, or the next free one like it. */
  create(name: string, { code, params }: PatchContent): SavedPatch {
    return this.write({ id: createId(), name: findFreeName(tidyName(name) || defaultName, this.names()), code, params })
  }

  duplicate(id: string): SavedPatch {
    const patch = this.patches.get(id)!
    return this.create(findCopyName(patch.name, this.names()), patch)
  }

  /** Returns what is wrong with the name, or null if the patch has it now. */
  rename(id: string, newName: string): string | null {
    const patch = this.patches.get(id)
    const name = tidyName(newName)
    if (!patch || name === patch.name) return null
    if (name === '') return 'A patch needs a name'
    const other = this.list().find((other) => other.id !== id && isSameName(other.name, name))
    if (other) return `There already is a patch "${other.name}"`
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
      this.storage?.removeItem(prefix + id)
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

  /** Reads what another tab saved under a key, or everything if it is null. What this tab could not save stays. */
  refresh(key: string | null): void {
    if (key !== null) {
      if (key.startsWith(prefix)) this.read(key.slice(prefix.length))
      return
    }
    for (const id of new Set([...this.findIds(), ...this.patches.keys(), ...this.unreadable])) this.read(id)
  }

  /** What the user should know about the storage. Null if all is well. */
  get problem(): string | null {
    const problems: string[] = []
    if (!this.storage) problems.push('Not saved: the browser does not allow this page to store anything. Export what you want to keep.')
    else if (this.hasUnsaved) problems.push('Not saved: the storage of the browser is full. Export patches, then delete some.')
    if (this.unreadable.size > 0) {
      const keys = Array.from(this.unreadable, (id) => prefix + id).join(', ')
      problems.push(`Some saved patches cannot be read. They are left as they are in the storage, as ${keys}.`)
    }
    return problems.length > 0 ? problems.join('\n') : null
  }

  /** Whether the storage did not take a change, though there is one. */
  get hasUnsaved(): boolean {
    return this.storage !== null && this.unsaved.size > 0
  }

  private names(): string[] {
    return Array.from(this.patches.values(), ({ name }) => name)
  }

  private findIds(): string[] {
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

  private read(id: string): void {
    if (this.unsaved.has(id)) return
    let text: string | null
    try {
      text = this.storage?.getItem(prefix + id) ?? null
    } catch {
      return
    }
    // The same object as before tells that nothing changed.
    if (text !== null && text === this.texts.get(id)) return
    const patch = text === null ? null : parsePatch(id, text)
    if (patch) {
      this.patches.set(id, patch)
      this.texts.set(id, text!)
    } else {
      this.patches.delete(id)
      this.texts.delete(id)
    }
    if (text !== null && !patch) this.unreadable.add(id)
    else this.unreadable.delete(id)
  }

  private write(patch: SavedPatch): SavedPatch {
    this.patches.set(patch.id, patch)
    this.unsaved.add(patch.id)
    this.save()
    return patch
  }

  private save(): void {
    if (!this.storage) return
    for (const id of this.unsaved) {
      const text = formatPatch(this.patches.get(id)!)
      try {
        // The same text again would not harm, but costs time while typing.
        if (text !== this.texts.get(id)) this.storage.setItem(prefix + id, text)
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
  const isParamValue = (entry: [string, unknown]): entry is [string, ParamValue] =>
    isNumber(entry[1]) || typeof entry[1] === 'string' || (Array.isArray(entry[1]) && entry[1].length > 0 && entry[1].every(isNumber))
  const entries = typeof params === 'object' && params !== null ? Object.entries(params) : []
  return { name, code, params: new Map(entries.filter(isParamValue)) }
}
