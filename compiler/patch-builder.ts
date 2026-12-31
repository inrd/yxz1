import { evaluateConstant, isFixed } from './constants'
import { findConstantTraits, findTraits, Trait } from './held-values'
import type { MemoryNotes } from './memory-notes'
import { choose, combine, createConstant, createUnary, type IrDelay, type IrExpression, type IrPatch, type IrState, type IrStatement, type IrTable, type IrTableParams, type IrType, type Share } from './ir'

/** What gives a value without computing anything. */
export type SimpleExpression = Extract<IrExpression, { kind: 'constant' | 'sampleRate' | 'fixed' | 'param' | 'local' }>

export type LocalExpression = Extract<IrExpression, { kind: 'local' }>

/** Statements that always run together: those of the patch itself, those of a branch of an `if`, or the steps of an `oversample`. */
export interface Block {
  readonly body: IrStatement[]
  /** What ends the block: the states that belong to it take their new values once nothing reads the old ones any more. */
  readonly stateUpdates: IrStatement[]
  /** The one that it stands in. Null for the patch itself. */
  readonly parent: Block | null
  /** Whether it is a branch that can run in one sample and not in the next, depending on a signal. */
  readonly isChanging: boolean
  /** The innermost steps that it belongs to. Null if it runs at most once per sample. */
  readonly steps: Steps | null
}

/** The filters that an `oversample` can have: a fixed delay for all frequencies, or as little delay as possible. */
export type StepFilter = 'linearPhase' | 'lowLatency'

/** The steps of an `oversample`, which run several times per sample. */
export interface Steps {
  /** Those around it. Null if there are none. */
  parent: Steps | null
  /** How often they run each time that the statement is reached. */
  amount: number
  /** How often they run per sample, together with those around it. */
  total: number
  /** What the values go through on the way in and out. */
  filter: StepFilter
  /** Where the statement stands. What is added there now runs before the steps. */
  outer: Block
  /** The statements of the steps. */
  block: Block
  /** What comes before them in each step. */
  start: Block
  /** Counts the steps, from 0. */
  index: LocalExpression
  /** Tells the steps apart in the names of the memory. */
  name: string
  /** The keys of the values from outside, in the order in which the steps first use them, those included that need no copy. */
  readonly sources: Set<string>
  /** What stands in the steps for a value from outside, by the key of that. */
  copies: Map<string, LocalExpression>
  /** The variables and outputs from outside that the steps assign. */
  assigned: Map<string, LocalExpression>
  /** The higher sample rate, as soon as something uses it. */
  sampleRate: IrExpression | null
}

/** What a zbuf, a timer or a call of a function keeps for the next time that its code runs. */
export interface State {
  readonly read: IrExpression
  /** Gives the statement that changes it, which takes effect at once. */
  write: (value: IrExpression) => IrStatement
}

/** What a delay keeps of the values that it was given. */
export interface DelayLine {
  /** The value from a time ago, which is a whole number of at least 1. */
  readAt: (time: IrExpression, share: Share) => IrExpression
  /** Gives the statements that add a value, which take effect at once. */
  write: (value: IrExpression) => IrStatement[]
}

/** The loop over the bins of a `spectral` while the body of its function is added. Each bin has states and delays of its own. */
export interface Bins {
  /** How the tables with the states are named. */
  readonly name: string
  readonly count: number
  readonly index: IrExpression
  /** The tables that hold a state or a delay for each bin. */
  readonly tables: Set<number>
}

/** Collects what the statements of a patch translate to. */
export class PatchBuilder {
  readonly fixedValues: IrExpression[] = []
  private readonly main = createBlock(null)
  /** The one that gets the statements at the moment. */
  block: Block = this.main
  readonly locals: IrType[] = []
  /** The block that each local belongs to. */
  private readonly localBlocks = new Map<number, Block>()
  /** What all values have in common that each local was given so far. */
  private readonly localTraits = new Map<number, Trait>()
  readonly states: IrState[] = []
  private readonly stateBlocks = new Map<number, Block>()
  /** Null outside of a `spectral`. */
  bins: Bins | null = null
  /** Which number each kind of `spectral` has, by what it does and the machine that it is in. Those of the same kind work on their frames at the same time. */
  readonly spectralKinds = new Map<string, number>()
  readonly delays: IrDelay[] = []
  /** In the order of the delays. */
  readonly delayNames: string[] = []
  /** How long the delays are together at least, each rounded up to whole samples. One in a `spectral` counts for each bin. */
  delaySamples = 0
  readonly tables: IrTable[] = []
  /** In the order of the tables. */
  readonly tableNames: string[] = []
  /** How many items the tables have together at least. */
  tableItems = 0
  /** The constant tables, by their items. */
  private readonly constantTables = new Map<string, number>()
  /** What all items of each constant table have in common. */
  private readonly constantTraits = new Map<number, Trait>()

  /** Notes what belongs to which machine. Null if nothing of what is added gets into a patch. */
  notes: MemoryNotes | null = null

  /** With `isEvaluated`, what is added is only computed while compiling, which cannot read tables. */
  constructor(readonly isEvaluated = false) {}

  /** The value without the work of computing it on every sample. Null if it is not fixed once the patch has started. */
  createFixed(value: IrExpression): SimpleExpression | null {
    const constant = evaluateConstant(value)
    if (constant !== null) return { kind: 'constant', type: 'sample', value: constant }
    if (!isFixed(value)) return null
    if (value.kind === 'sampleRate' || value.kind === 'fixed') return value
    const fixed = this.fixedValues.length
    this.fixedValues.push(value)
    return { kind: 'fixed', type: 'sample', fixed }
  }

  /** Computes a value at this point of the patch, for later use. */
  createLocal(value: IrExpression): LocalExpression {
    const local = this.addLocal()
    this.setLocal(local, value)
    return { kind: 'local', type: 'sample', local }
  }

  /** Only for use while the variables in it cannot change, because a variable or param is given as it is. */
  share(value: IrExpression): IrExpression {
    const fixed = this.createFixed(value)
    if (fixed) return fixed
    const isComputed = 'operand' in value || 'left' in value || 'condition' in value || 'time' in value || 'index' in value
    return isComputed ? this.createLocal(value) : value
  }

  /** Returns its index, and leaves it to the caller to set it. The block is where that happens first. */
  addLocal(block = this.block): number {
    const local = this.locals.push('sample') - 1
    this.localBlocks.set(local, block)
    return local
  }

  setLocal(local: number, value: IrExpression, block = this.block): void {
    block.body.push({ kind: 'setLocal', local, value })
    this.noteValue(local, value, block)
  }

  /** For a statement that sets a local, but is added in another way than with `setLocal`. */
  noteValue(local: number, value: IrExpression, block: Block): void {
    let traits = this.findTraits(value)
    const home = this.localBlocks.get(local)
    // What a signal decides about changes with it, even if it only picks between values that do not.
    for (let next: Block | null = block; next && next !== home; next = next.parent) if (next.isChanging) traits &= ~Trait.steady
    this.localTraits.set(local, (this.localTraits.get(local) ?? Trait.all) & traits)
  }

  private findTraits(value: IrExpression): Trait {
    return findTraits(value, (local) => this.localTraits.get(local) ?? Trait.none, (table) => (this.tables[table]?.params || this.tables[table]?.file != null ? Trait.steady : (this.constantTraits.get(table) ?? Trait.none)))
  }

  /** Whether the steps of an `oversample` take a value as it is, instead of as a signal. */
  isHeld(value: IrExpression): boolean {
    return this.findTraits(value) !== Trait.none
  }

  /** The steps in which a value was computed that is given as it is. Null if that happens once per sample. */
  findSteps(value: IrExpression): Steps | null {
    const block = value.kind === 'local' ? this.localBlocks.get(value.local) : value.kind === 'state' ? this.stateBlocks.get(value.state) : undefined
    return block?.steps ?? null
  }

  /** Returns its index. */
  addState(initial: number): number {
    const state = this.states.push({ type: 'sample', initial }) - 1
    this.stateBlocks.set(state, this.block)
    this.notes?.add('states', state)
    return state
  }

  /**
   * Creates a state that belongs to where the code is at the moment. For the bins of a `spectral`, that is one
   * for each, which can start with a value of its own.
   */
  createState(initial: number, getInitialOfBin = (_bin: number) => initial): State {
    const { bins } = this
    if (!bins) {
      const state = this.addState(initial)
      return { read: { kind: 'state', type: 'sample', state }, write: (value) => ({ kind: 'setState', state, value }) }
    }
    const { name, count, index, tables } = bins
    this.tableItems += count
    const table = this.addTable(name, createConstant(count), initial === 0 ? null : Array.from({ length: count }, (_, bin) => getInitialOfBin(bin)))
    tables.add(table)
    return { read: { kind: 'readTable', type: 'sample', table, index }, write: (value) => ({ kind: 'writeTable', table, index, value }) }
  }

  /**
   * Creates a delay that belongs to where the code is at the moment. For the bins of a `spectral`, that is one for
   * each, all in one table, in which the values of all bins for the same frame stand next to each other. Each has its
   * own position, because one in a branch stands still for the bins for which that does not run.
   */
  createDelay(name: string, maximum: IrExpression): DelayLine {
    const { bins } = this
    if (!bins) {
      const delay = this.addDelay(name, maximum)
      return { readAt: (time) => ({ kind: 'readDelay', type: 'sample', delay, time }), write: (value) => [{ kind: 'writeDelay', delay, value }] }
    }
    const { count, index } = bins
    const table = this.addTable(name, maximum, null, null, count)
    bins.tables.add(table)
    // Rounded up. It is not fixed while the function around it is checked by itself.
    const roundedUp = combine('subtract', createConstant(0), createUnary('floor', combine('subtract', createConstant(0), maximum)))
    const length = this.createFixed(roundedUp) ?? roundedUp
    const position = this.createState(0)
    const getItem = (position: IrExpression) => combine('add', combine('multiply', position, createConstant(count)), index)
    return {
      readAt: (time, share) => {
        const start = share(combine('subtract', position.read, time))
        const wrapped = choose(combine('lessThan', start, createConstant(0)), combine('add', start, length), start)
        return { kind: 'readTable', type: 'sample', table, index: getItem(wrapped) }
      },
      write: (value) => {
        const next = combine('add', position.read, createConstant(1))
        return [
          { kind: 'writeTable', table, index: getItem(position.read), value },
          position.write(choose(combine('lessThan', next, length), next, createConstant(0))),
        ]
      },
    }
  }

  /** Returns its index. */
  addDelay(name: string, maximum: IrExpression): number {
    this.delayNames.push(name)
    const delay = this.delays.push({ type: 'sample', maximum }) - 1
    this.notes?.add('delays', delay)
    return delay
  }

  /** Returns its index. */
  addTable(name: string, length: IrExpression, content: IrTable['content'], params: IrTableParams | null = null, delays: IrTable['delays'] = null): number {
    this.tableNames.push(name)
    const table = this.tables.push({ type: 'sample', length, content, params, isConstant: false, delays, file: null }) - 1
    if (!params) this.notes?.add('tables', table)
    return table
  }

  /** Returns the index of a table with `count` audio files, of which this is the first one. The host keeps its items, so it is no memory that could be handed on. */
  addFileTable(name: string, first: number, count: number, sides: number): number {
    this.tableNames.push(name)
    const table = this.tables.length
    const getInfo = (info: 'start' | 'length'): IrExpression => ({ kind: 'fileInfo', type: 'sample', table, info, operand: createConstant(count - 1) })
    const length = combine('add', getInfo('start'), combine('multiply', createConstant(sides), getInfo('length')))
    this.tables.push({ type: 'sample', length, content: null, params: null, isConstant: false, delays: null, file: { first, count } })
    return table
  }

  /** Returns the index of a table that always has these items, the same one for equal items. */
  addConstantTable(name: string, items: readonly number[]): number {
    // Tells -0 from 0, unlike the text of a number.
    const key = items.map((item) => (Object.is(item, -0) ? '-0' : item)).join()
    const known = this.constantTables.get(key)
    if (known !== undefined) return known
    this.tableNames.push(name)
    const table = this.tables.push({ type: 'sample', length: createConstant(items.length), content: items, params: null, isConstant: true, delays: null, file: null }) - 1
    this.constantTables.set(key, table)
    this.constantTraits.set(table, items.reduce((traits, item) => traits & findConstantTraits(item), Trait.all as Trait))
    return table
  }

  /**
   * Starts a block for what is added from here on, which only runs if the condition holds or does not.
   * Returns the one before, which `closeBlock` goes back to.
   */
  openBlock(condition: IrExpression): Block {
    const outer = this.block
    this.block = createBlock(outer, { isChanging: !(this.findTraits(condition) & Trait.steady) })
    return outer
  }

  /** Returns the statements of the block. */
  closeBlock(outer: Block): IrStatement[] {
    const statements = finishBlock(this.block)
    this.block = outer
    return statements
  }

  /** Starts a block that runs several times in a row, up to `closeSteps`. */
  openSteps(amount: number, filter: StepFilter): Steps {
    const outer = this.block
    const parent = outer.steps
    const index = this.addLocal()
    const steps: Steps = {
      parent,
      amount,
      total: amount * (parent?.total ?? 1),
      filter,
      outer,
      block: outer,
      start: outer,
      index: { kind: 'local', type: 'sample', local: index },
      name: this.notes?.takeName('steps') ?? '',
      sources: new Set(),
      copies: new Map(),
      assigned: new Map(),
      sampleRate: null,
    }
    steps.block = createBlock(outer, { steps })
    steps.start = createBlock(steps.block)
    this.block = steps.block
    this.localBlocks.set(index, this.block)
    this.localTraits.set(index, Trait.none)
    return steps
  }

  /** Adds the steps where they stand. */
  closeSteps({ outer, start, amount, index }: Steps): void {
    const body = this.closeBlock(outer)
    outer.body.push({ kind: 'repeat', count: amount, index: index.local, body: [...start.body, ...body] })
  }

  /** Runs what is added in the meantime several times in a row, with an index that counts from 0. */
  addRepeat(count: number, add: (index: LocalExpression) => void): void {
    const outer = this.block
    const index = this.addLocal(outer)
    this.localTraits.set(index, Trait.none)
    this.block = createBlock(outer)
    add({ kind: 'local', type: 'sample', local: index })
    outer.body.push({ kind: 'repeat', count, index, body: this.closeBlock(outer) })
  }

  /** Adds statements to another block than the current one. */
  addTo<Result>(block: Block, add: () => Result): Result {
    const { block: current } = this
    this.block = block
    const result = add()
    this.block = current
    return result
  }

  build(channels: IrPatch['channels'], params: IrPatch['params']): IrPatch {
    const { fixedValues, main, locals, states, delays, tables } = this
    return { channels, params, fixedValues, blockBody: [], body: finishBlock(main), locals, states, delays, tables }
  }
}

function createBlock(parent: Block | null, { isChanging = false, steps = parent?.steps ?? null }: Partial<Pick<Block, 'isChanging' | 'steps'>> = {}): Block {
  return { body: [], stateUpdates: [], parent, isChanging, steps }
}

/** The block of the patch itself, which all others stand in. */
export function getRootBlock(block: Block): Block {
  while (block.parent) block = block.parent
  return block
}

function finishBlock({ body, stateUpdates }: Block): IrStatement[] {
  return [...body, ...stateUpdates]
}
