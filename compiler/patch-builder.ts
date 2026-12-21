import { evaluateConstant, isFixed } from './constants'
import { type IrDelay, type IrExpression, type IrPatch, type IrState, type IrStatement, type IrTable, type IrTableParams, type IrType } from './ir'

/** What gives a value without computing anything. */
export type SimpleExpression = Extract<IrExpression, { kind: 'constant' | 'sampleRate' | 'fixed' | 'param' | 'local' }>

/** Statements that always run together: those of the patch itself, or those of a branch of an `if`. */
export interface Block {
  readonly body: IrStatement[]
  /** What ends the block: the states that belong to it take their new values once nothing reads the old ones any more. */
  readonly stateUpdates: IrStatement[]
}

/** Collects what the statements of a patch translate to. */
export class PatchBuilder {
  readonly fixedValues: IrExpression[] = []
  private readonly main = createBlock()
  /** The one that gets the statements at the moment. */
  block: Block = this.main
  readonly locals: IrType[] = []
  readonly states: IrState[] = []
  readonly delays: IrDelay[] = []
  /** In the order of the delays. */
  readonly delayNames: string[] = []
  /** How long the delays are together at least, each rounded up to whole samples. */
  delaySamples = 0
  readonly tables: IrTable[] = []
  /** In the order of the tables. */
  readonly tableNames: string[] = []
  /** How many items the tables have together at least. */
  tableItems = 0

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
  createLocal(value: IrExpression): SimpleExpression {
    const local = this.addLocal()
    this.block.body.push({ kind: 'setLocal', local, value })
    return { kind: 'local', type: 'sample', local }
  }

  /** Only for use while the variables in it cannot change, because a variable or param is given as it is. */
  share(value: IrExpression): IrExpression {
    const fixed = this.createFixed(value)
    if (fixed) return fixed
    const isComputed = 'operand' in value || 'left' in value || 'condition' in value || 'time' in value || 'index' in value
    return isComputed ? this.createLocal(value) : value
  }

  /** Returns its index, and leaves it to the caller to set it. */
  addLocal(): number {
    return this.locals.push('sample') - 1
  }

  /** Returns its index. */
  addState(initial: number): number {
    return this.states.push({ type: 'sample', initial }) - 1
  }

  /** Returns its index. */
  addDelay(name: string, maximum: IrExpression): number {
    this.delayNames.push(name)
    return this.delays.push({ type: 'sample', maximum }) - 1
  }

  /** Returns its index. */
  addTable(name: string, length: IrExpression, content: IrTable['content'], params: IrTableParams | null = null): number {
    this.tableNames.push(name)
    return this.tables.push({ type: 'sample', length, content, params }) - 1
  }

  /** Starts a block for what is added from here on. Returns the one before, which `closeBlock` goes back to. */
  openBlock(): Block {
    const outer = this.block
    this.block = createBlock()
    return outer
  }

  /** Returns the statements of the block. */
  closeBlock(outer: Block): IrStatement[] {
    const statements = finishBlock(this.block)
    this.block = outer
    return statements
  }

  build(channels: IrPatch['channels'], params: IrPatch['params']): IrPatch {
    const { fixedValues, main, locals, states, delays, tables } = this
    return { channels, params, fixedValues, body: finishBlock(main), locals, states, delays, tables }
  }
}

function createBlock(): Block {
  return { body: [], stateUpdates: [] }
}

function finishBlock({ body, stateUpdates }: Block): IrStatement[] {
  return [...body, ...stateUpdates]
}
