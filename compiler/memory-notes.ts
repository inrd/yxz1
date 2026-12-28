import type { MachineMemory, MemoryItems } from '../runtime/abi'

type MemoryKind = 'states' | 'delays' | 'tables'

/** A `MachineMemory` while it is put together. */
type OpenMemory = Omit<MachineMemory, MemoryKind> & Record<MemoryKind, { [Key in keyof MemoryItems]: Array<MemoryItems[Key][number]> }>

/** Where the checker is, as `Place` tells it. */
interface CodePlace {
  readonly seedPrefix: string
  readonly seedName: string
}

/** The machine that is being checked. */
interface Owner {
  memory: OpenMemory
  /** What the `seedPrefix` starts with in its code. */
  prefix: string
  /** How many names were taken so far, by what stands in front of the number. */
  counts: Map<string, number>
}

/**
 * Notes which machine each state, delay and table belongs to, under a name that says where in its code it was created. This
 * uses the same keys as the seeds of `noise`, so that code elsewhere makes no difference.
 */
export class MemoryNotes {
  readonly machines: OpenMemory[] = []
  private owner: Owner | null = null
  /** What stands in a name instead of the statement. */
  private part: string | null = null

  constructor(private readonly place: CodePlace) {}

  /** Whatever is added from here on belongs to a machine. Returns what ends that, and takes what stands for its code. */
  enterMachine(path: string): (code: string) => void {
    const { owner, part } = this
    const items = () => ({ names: [], indices: [] })
    const memory: OpenMemory = { path, code: '', states: items(), delays: items(), tables: items() }
    this.machines.push(memory)
    this.owner = { memory, prefix: this.place.seedPrefix, counts: new Map() }
    this.part = null
    return (code) => {
      memory.code = code
      Object.assign(this, { owner, part })
    }
  }

  add(kind: MemoryKind, index: number): void {
    if (!this.owner) return
    const { names, indices } = this.owner.memory[kind]
    names.push(this.takeName(kind))
    indices.push(index)
  }

  /** The next name for something of a kind that the current statement creates. */
  takeName(kind: string): string {
    if (!this.owner) return ''
    const { prefix, counts } = this.owner
    const { seedPrefix, seedName } = this.place
    const statement = this.part ?? `${seedPrefix.slice(prefix.length)}/${seedName}`
    const key = `${kind} ${statement}`
    const count = counts.get(key) ?? 0
    counts.set(key, count + 1)
    return `${statement}#${count}`
  }

  /** Lets what is added in the meantime have names with this instead of the statement. */
  namePart<Result>(part: string, add: () => Result): Result {
    const { part: outer } = this
    this.part = part
    const result = add()
    this.part = outer
    return result
  }
}
