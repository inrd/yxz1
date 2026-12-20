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
  /** The values that are kept between samples. */
  states: IrState[]
}

export interface IrState {
  type: IrType
  /** Finite. What `init` and `reset` set the state to, as it is, without flushing it. */
  initial: number
}

/** See the IR operation `flush`. */
export const flushThreshold = 1e-30

export type IrStatement =
  /** The last value set in a sample is the one heard. */
  | { kind: 'setOutput'; channel: number; value: IrExpression }
  | { kind: 'setLocal'; local: number; value: IrExpression }
  /** Takes effect immediately, so a delay has to set its state after everything that reads it. */
  | { kind: 'setState'; state: number; value: IrExpression }

export type IrExpression =
  | { kind: 'constant'; type: IrType; value: number }
  | { kind: 'input'; type: IrType; channel: number }
  /** In Hz. Known once the patch starts, and then fixed. */
  | { kind: 'sampleRate'; type: IrType }
  /** Keeps its value during a call of `process`. */
  | { kind: 'param'; type: IrType; param: number }
  | { kind: 'local'; type: IrType; local: number }
  | { kind: 'state'; type: IrType; state: number }
  /**
   * 0 if the magnitude is below `flushThreshold`, otherwise the value itself,
   * infinities and NaN included. Keeps feedback from decaying into denormals, which are slow.
   */
  | { kind: 'flush'; type: IrType; operand: IrExpression }
  | { kind: IrUnaryOperation; type: IrType; operand: IrExpression }
  | { kind: IrBinaryOperation; type: IrType; left: IrExpression; right: IrExpression }
  /**
   * `whenFalse` if the condition is 0 or -0, otherwise `whenTrue`, also for NaN. Nothing
   * in an expression has side effects, so a backend is free to compute both.
   */
  | { kind: 'select'; type: IrType; condition: IrExpression; whenTrue: IrExpression; whenFalse: IrExpression }

/** All exact or correctly rounded, so that every backend gives the same result. NaN gives NaN. */
export type IrUnaryOperation =
  /** Flips the sign, even of zero, unlike a subtraction from zero. */
  | 'negate'
  /** Clears the sign, even of zero. */
  | 'absolute'
  /** NaN below zero. -0 stays as it is. */
  | 'squareRoot'
  /** Rounds down, towards negative infinity. Infinities and -0 stay as they are. */
  | 'floor'

export type IrBinaryOperation =
  /** IEEE arithmetic: dividing by zero gives an infinity or NaN. */
  | 'add'
  | 'subtract'
  | 'multiply'
  | 'divide'
  /**
   * The lesser and the greater operand. NaN if either of them is NaN, so that
   * mistakes reach the output protection, and -0 is less than 0. `f64.min` and
   * `f64.max` do this. `fmin` and `fmax` of C do not: they ignore a NaN next to
   * a number, and can return either zero.
   */
  | 'min'
  | 'max'
  | IrComparison
  /**
   * Give 1 if both operands, or at least one, are something else than 0 and -0,
   * otherwise 0. NaN counts as something else.
   */
  | 'and'
  | 'or'

/**
 * Gives 1 if it holds, otherwise 0. As in IEEE, -0 equals 0, and NaN differs from
 * everything, itself included: with it, only `notEqual` holds.
 */
export type IrComparison = 'equal' | 'notEqual' | 'lessThan' | 'lessOrEqual' | 'greaterThan' | 'greaterOrEqual'

export function createConstant(value: number): IrExpression {
  return { kind: 'constant', type: 'sample', value }
}

export function createUnary(kind: IrUnaryOperation, operand: IrExpression): IrExpression {
  return { kind, type: 'sample', operand }
}

export function combine(kind: IrBinaryOperation, left: IrExpression, right: IrExpression): IrExpression {
  return { kind, type: 'sample', left, right }
}
