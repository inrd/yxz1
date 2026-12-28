import { compareNames, findCopyName, findFreeName, isSameName, removeQuotes, tidyName } from './patch-names'

/** Something that is saved, such as a patch. */
export type Saved<Content> = Content & {
  /** Stays the same when it is renamed. */
  readonly id: string
  /** Unique, apart from case. */
  readonly name: string
}

/** The part of `localStorage` that is needed. */
export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

/** What sets patches, machines, libs and graphs apart, which are saved alike. */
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

/** What to do with all that is saved apart from the name. */
export interface ContentType<Content> {
  /** Leaves out anything else, and shares nothing that can change. */
  copy: (content: Content) => Content
  /** As data for JSON. What was saved once has to stay readable. */
  format: (content: Content) => object
  /** Checks data from outside. Null if it makes no sense. */
  parse: (data: Record<string, unknown>) => Content | null
}

/**
 * All patches by name, or all machines, libs or graphs, which are called patches here too. Each has its own key in the
 * storage, and only changes to that patch write it, so that tabs do not overwrite each other's
 * patches. `localStorage` is written at once, so nothing is lost if the page closes right after a
 * change.
 *
 * What cannot be saved stays here, and is tried again with every later change.
 *
 * The standard ones come with the app. They are not in the storage and never change, and no other
 * gets one of their names.
 */
export class SavedLibrary<Content extends object> {
  protected readonly patches = new Map<string, Saved<Content>>()
  /** The text in the storage for each patch that was read. */
  private readonly texts = new Map<string, string>()
  private readonly unsaved = new Set<string>()
  protected readonly unreadable = new Set<string>()

  /** Reads all patches. Without a storage, as when the browser does not allow one, they only live as long as the page. */
  constructor(
    private readonly storage: KeyValueStorage | null,
    readonly kind: SavedKind,
    private readonly type: ContentType<Content>,
    readonly standard: ReadonlyArray<Saved<Content>> = [],
  ) {
    this.refresh(null)
  }

  /** Those of the user, sorted by name. */
  list(): Array<Saved<Content>> {
    return [...this.patches.values()].sort((a, b) => compareNames(a.name, b.name) || (a.id < b.id ? -1 : 1))
  }

  get(id: string | null): Saved<Content> | undefined {
    return id === null ? undefined : (this.patches.get(id) ?? this.standard.find((patch) => patch.id === id))
  }

  isStandard(id: string): boolean {
    return this.standard.some((patch) => patch.id === id)
  }

  /** The one with exactly this name, as code uses it, among those of the user or the standard ones. */
  find(name: string, isStandard: boolean): Saved<Content> | undefined {
    return (isStandard ? this.standard : this.list()).find((patch) => patch.name === name)
  }

  /** Those that code can use by their names. One that the user had before there was a standard one with the same name counts instead of that. */
  listUsable(): Array<Saved<Content>> {
    return [...new Map([...this.standard, ...this.list()].map((patch) => [patch.name, patch])).values()]
  }

  /** The patch that comes after this one in the list, or the one before if it is the last. It need not be in the list any more. Only those that fit count. */
  findNeighbor({ id, name }: Saved<Content>, fits: (patch: Saved<Content>) => boolean = () => true): Saved<Content> | undefined {
    const others = this.list().filter((other) => other.id !== id && fits(other))
    return others.find((other) => compareNames(other.name, name) > 0) ?? others.at(-1)
  }

  /** Gives the patch the name, or the next free one like it. */
  create(name: string, content: Content): Saved<Content> {
    return this.write({ ...this.type.copy(content), id: createId(), name: findFreeName(this.tidyName(name), this.names()) })
  }

  /** Makes any text a possible name, whether that is free or not. */
  tidyName(name: string): string {
    const { defaultName, isNameInCode } = this.kind
    return tidyName(isNameInCode ? removeQuotes(name) : name) || defaultName
  }

  /** The copy has the content that is given, if it is not the saved one. */
  duplicate(id: string, content?: Content): Saved<Content> {
    const patch = this.get(id)!
    return this.create(findCopyName(patch.name, this.names()), content ?? patch)
  }

  /** Returns what is wrong with the name, or null if the patch has it now. What uses it does not follow here, but with `renameSaved`. */
  rename(id: string, newName: string): string | null {
    const patch = this.patches.get(id)
    const problem = this.findNameProblem(id, newName)
    const name = tidyName(newName)
    if (problem === null && patch && name !== patch.name) this.write({ ...patch, name })
    return problem
  }

  /** Why a patch cannot have a name. Null if it can. */
  findNameProblem(id: string, newName: string): string | null {
    const name = tidyName(newName)
    if (name === this.patches.get(id)?.name) return null
    const { noun, isNameInCode } = this.kind
    if (name === '') return `A ${noun} needs a name`
    if (isNameInCode && removeQuotes(name) !== name) return `The name of a ${noun} cannot contain quotes or backslashes`
    const other = this.list().find((other) => other.id !== id && isSameName(other.name, name))
    if (other) return `There already is a ${noun} "${other.name}"`
    const standard = this.standard.find((other) => isSameName(other.name, name))
    if (standard) return `"${standard.name}" is the name of a standard ${noun}`
    return null
  }

  update(id: string, content: Content): void {
    const patch = this.patches.get(id)
    if (patch) this.write({ ...patch, ...this.type.copy(content) })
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
  restore(patch: Saved<Content>): Saved<Content> {
    return this.write({ ...patch, name: findFreeName(patch.name, this.names()) })
  }

  /**
   * Moves a patch to another library, where it keeps its id. If its name is taken or not possible there, it
   * gets another one. Returns it as it is there.
   */
  moveTo(target: SavedLibrary<Content>, id: string): Saved<Content> {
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
    const patch = text === null ? null : this.parse(id, text)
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

  protected write(patch: Saved<Content>): Saved<Content> {
    this.patches.set(patch.id, patch)
    this.unsaved.add(patch.id)
    this.save()
    return patch
  }

  /** Tries to save again what the storage did not take. */
  save(): void {
    if (!this.storage) return
    for (const id of this.unsaved) {
      const text = this.format(this.patches.get(id)!)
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

  private format(patch: Saved<Content>): string {
    return JSON.stringify({ name: patch.name, ...this.type.format(patch) })
  }

  /** Null if the text is none of these, as when it is damaged or from a later version. */
  private parse(id: string, text: string): Saved<Content> | null {
    try {
      const content = parseSaved(JSON.parse(text), this.type.parse)
      return content && { ...content, id }
    } catch {
      return null
    }
  }
}

/** Checks data from outside. Null if it has no name, or if its content makes no sense. */
export function parseSaved<Content extends object>(data: unknown, parse: ContentType<Content>['parse']): (Content & { name: string }) | null {
  if (typeof data !== 'object' || data === null) return null
  const { name } = data as { name?: unknown }
  const content = parse(data as Record<string, unknown>)
  return typeof name === 'string' && content ? { ...content, name } : null
}

export function createId(): string {
  return crypto.randomUUID()
}
