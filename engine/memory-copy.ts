import { delayFields, tableFields, totalFields, type MachineMemory, type MemoryItems, type PatchMemory } from '../runtime/abi'

/** The memory of an instance of a patch, whose `init` has been called, and what is known about it. */
export interface KeptMemory extends PatchMemory {
  buffer: ArrayBufferLike
}

/** The memory of a machine in two versions of a patch, as far as both have the same. */
interface MachineCopy {
  /** Pairs of states. */
  states: ReadonlyArray<readonly [from: number, to: number]>
  /** The samples of the delays and the items of the tables. */
  signals: ReadonlyArray<readonly [from: Float64Array, to: Float64Array]>
  /** Where the counts of the delays are, in units of an i32. */
  positions: ReadonlyArray<readonly [from: number, to: number]>
}

/**
 * Hands on what the machines of a patch keep to another version of it, which has not run yet. A machine is the same if its
 * instance has the same path, or if it is the only one that can have got another name, and if the code is the same. All others, and
 * what only one of the two has, start as `init` left them.
 */
export class MemoryCopy {
  private readonly machines: readonly MachineCopy[]
  private readonly states: readonly [from: Float64Array, to: Float64Array]
  private readonly integers: readonly [from: Int32Array, to: Int32Array]

  /** Finds out what to copy, which allocates memory. */
  constructor(from: KeptMemory, to: KeptMemory) {
    this.states = [new Float64Array(from.buffer, 0, from.states), new Float64Array(to.buffer, 0, to.states)]
    this.integers = [new Int32Array(from.buffer), new Int32Array(to.buffer)]
    this.machines = pairMachines(from.machines, to.machines).map(([a, b]) => {
      const delays = pairItems(a.delays, b.delays).map(([i, j]) => [findDelay(from, i), findDelay(to, j)] as const)
      const tables = pairItems(a.tables, b.tables).map(([i, j]) => [findTable(from, i), findTable(to, j)] as const)
      return {
        states: pairItems(a.states, b.states),
        signals: [...delays, ...tables].flatMap(([i, j]) => {
          const signals = [this.view(from, i), this.view(to, j)] as const
          return signals[0].length === signals[1].length ? [signals] : []
        }),
        // Also for a delay with another length, which is empty, so its position does not matter.
        positions: delays.map(([i, j]) => [this.integers[0][i + 2]! >> 2, this.integers[1][j + 2]! >> 2] as const),
      }
    })
  }

  /** Copies what is there now. Runs on the audio thread between two blocks, so it must not allocate. */
  run(): void {
    const [from, to] = this.states
    const [fromIntegers, toIntegers] = this.integers
    for (let i = 0; i < this.machines.length; i++) {
      const { states, signals, positions } = this.machines[i]!
      if (this.isBroken(states)) continue
      for (let k = 0; k < states.length; k++) to[states[k]![1]] = from[states[k]![0]]!
      for (let k = 0; k < signals.length; k++) signals[k]![1].set(signals[k]![0])
      for (let k = 0; k < positions.length; k++) toIntegers[positions[k]![1]] = fromIntegers[positions[k]![0]]!
    }
  }

  /**
   * Whether a machine keeps an infinity or NaN, which would never go away again. Only the states are looked at, because
   * whatever goes round in a delay for good most likely goes through one, and reading long delays takes too long. A state that starts
   * with an infinity can have one, as the time of a timer does.
   */
  private isBroken(states: MachineCopy['states']): boolean {
    const [from, to] = this.states
    for (let k = 0; k < states.length; k++) {
      const value = from[states[k]![0]]!
      if (value - value !== 0 && value !== to[states[k]![1]]) return true
    }
    return false
  }

  /** The samples of a delay or a table, whose entry in the map is at this place. */
  private view({ buffer }: KeptMemory, entry: number): Float64Array {
    const integers = buffer === this.integers[0].buffer ? this.integers[0] : this.integers[1]
    return new Float64Array(buffer, integers[entry]!, integers[entry + 1]!)
  }
}

/** Where the map tells about a delay, in units of an i32. */
function findDelay({ states }: PatchMemory, delay: number): number {
  return states * 2 + totalFields + delay * delayFields
}

function findTable({ states, delays }: PatchMemory, table: number): number {
  return states * 2 + totalFields + delays * delayFields + table * tableFields
}

/** The machines that are the same in both. */
function pairMachines(from: readonly MachineMemory[], to: readonly MachineMemory[]): (readonly [MachineMemory, MachineMemory])[] {
  const before = new Map(from.map((machine) => [machine.path, machine]))
  const paths = new Set(to.map(({ path }) => path))
  const renamed = findRenamed(from.filter(({ path }) => !paths.has(path)), to.filter(({ path }) => !before.has(path)))
  return to.flatMap((machine) => {
    const other = before.get(findOldPath(machine.path, renamed))
    return other?.code === machine.code ? [[other, machine] as const] : []
  })
}

/** The old paths of instances of the patch itself that have another name now, by the new ones. They have to be the only ones with their code. */
function findRenamed(gone: readonly MachineMemory[], added: readonly MachineMemory[]): Map<string, string> {
  const findAll = (machines: readonly MachineMemory[], code: string) => machines.filter((machine) => machine.code === code && !machine.path.includes('.'))
  return new Map(
    added.flatMap(({ path, code }) => {
      const [before, after] = [findAll(gone, code), findAll(added, code)]
      return before.length === 1 && after.length === 1 && after[0]!.path === path ? [[path, before[0]!.path]] : []
    }),
  )
}

/** What a machine uses itself moves along with it. */
function findOldPath(path: string, renamed: ReadonlyMap<string, string>): string {
  const [instance, ...inner] = path.split('.') as [string, ...string[]]
  return [renamed.get(instance) ?? instance, ...inner].join('.')
}

/** Pairs of the numbers that what has the same name has in both. */
function pairItems(from: MemoryItems, to: MemoryItems): (readonly [number, number])[] {
  const before = new Map(from.names.map((name, i) => [name, from.indices[i]!]))
  return to.names.flatMap((name, i) => {
    const index = before.get(name)
    return index === undefined ? [] : [[index, to.indices[i]!] as const]
  })
}
