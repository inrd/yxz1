import type { ChannelCounts, ParamInfo } from '../runtime/abi'

/**
 * The intermediate representation: all that a backend gets to see of a patch.
 *
 * `sample` is the type of signals. Each backend chooses the number format it
 * stands for. The WebAssembly backend uses f64.
 */
export type IrType = 'sample'

export interface IrPatch {
  channels: ChannelCounts
  /**
   * The id of each is its index. `init` sets them to their defaults. `setParam`
   * limits values to the range, and ignores NaN and unknown ids.
   */
  params: ParamInfo[]
  /** Runs once per sample, in order. Sets every output channel at least once. */
  body: IrStatement[]
  /** The type of each local. A local is set before it is read, in every sample. */
  locals: IrType[]
}

export type IrStatement =
  /** The last value set in a sample is the one heard. */
  | { kind: 'setOutput'; channel: number; value: IrExpression }
  | { kind: 'setLocal'; local: number; value: IrExpression }

export type IrExpression =
  | { kind: 'constant'; type: IrType; value: number }
  | { kind: 'input'; type: IrType; channel: number }
  /** In Hz. Known once the patch starts, and then fixed. */
  | { kind: 'sampleRate'; type: IrType }
  /** Keeps its value during a call of `process`. */
  | { kind: 'param'; type: IrType; param: number }
  | { kind: 'local'; type: IrType; local: number }
  /** Flips the sign, even of zero, unlike a subtraction from zero. */
  | { kind: 'negate'; type: IrType; operand: IrExpression }
  | { kind: IrOperation; type: IrType; left: IrExpression; right: IrExpression }

/** IEEE arithmetic: dividing by zero gives an infinity or NaN. */
export type IrOperation = 'add' | 'subtract' | 'multiply' | 'divide'
