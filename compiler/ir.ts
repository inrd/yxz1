import type { ChannelCounts } from '../runtime/abi'

/**
 * The intermediate representation: all that a backend gets to see of a patch.
 *
 * `sample` is the type of signals. Each backend chooses the number format it
 * stands for. The WebAssembly backend uses f64.
 */
export type IrType = 'sample'

export interface IrPatch {
  channels: ChannelCounts
  /** Runs once per sample, in order. Sets every output channel at least once. */
  body: IrStatement[]
}

/** Sets an output channel. The last value set in a sample is the one heard. */
export interface IrStatement {
  kind: 'setOutput'
  channel: number
  value: IrExpression
}

export type IrExpression =
  | { kind: 'constant'; type: IrType; value: number }
  | { kind: 'input'; type: IrType; channel: number }
  /** Flips the sign, even of zero, unlike a subtraction from zero. */
  | { kind: 'negate'; type: IrType; operand: IrExpression }
  | { kind: IrOperation; type: IrType; left: IrExpression; right: IrExpression }

/** IEEE arithmetic: dividing by zero gives an infinity or NaN. */
export type IrOperation = 'add' | 'subtract' | 'multiply' | 'divide'
