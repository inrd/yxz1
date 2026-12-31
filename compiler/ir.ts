import { binaryOperations, unaryOperations } from './arithmetic'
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
  /**
   * `init` sets them to their defaults. `setParam` limits values to the range, and ignores NaN and
   * unknown ids. The items of a table can be params too, see `IrTable`.
   */
  params: IrParam[]
  /**
   * What depends on nothing but the sample rate and the audio files, so that `init` can compute it once, in order.
   * Consists of constants, the sample rate, the lengths of audio files, fixed values before it and operations on them.
   */
  fixedValues: IrExpression[]
  /**
   * Runs once at the start of each call of `process`, in order, before the first sample. Only sets locals,
   * which then keep their values for all samples of the call, and computes with nothing that can change
   * during it: no inputs, beats, states or delays, and no tables that a statement writes.
   */
  blockBody: IrStatement[]
  /** Runs once per sample, in order. Sets every output channel at least once. */
  body: IrStatement[]
  /** The type of each local. A local is set before it is read, in every sample or in the `blockBody`, whichever branches run. */
  locals: IrType[]
  /** The values that are kept between samples. */
  states: IrState[]
  delays: IrDelay[]
  tables: IrTable[]
}

/** All finite, with `min` below `max` and `default` within them. A param with choices is the number of one. */
export interface IrParam {
  /** What `setParam` takes for it. No two params have the same one, those in tables included. */
  id: number
  min: number
  max: number
  default: number
}

export interface IrState {
  type: IrType
  /** Finite or infinity. What `init` and `reset` set the state to, as it is, without flushing it. */
  initial: number
}

/** Keeps the latest values that it was given. `init` and `reset` set all of them to 0. */
export interface IrDelay {
  type: IrType
  /**
   * How many values back the oldest one is that can be read. Can be a fraction.
   * Consists of the same as the `fixedValues`. `init` checks the limits in `runtime/abi.ts`,
   * because it can depend on the sample rate.
   */
  maximum: IrExpression
}

/** Memory that can be read and written anywhere, at any time. */
export interface IrTable {
  type: IrType
  /**
   * How many items it has, a whole number. Consists of the same as the `fixedValues`. `init` checks
   * the limits in `runtime/abi.ts`, because it can depend on the sample rate.
   */
  length: IrExpression
  /**
   * What `init` and `reset` set the items to. As many as the length, which is constant then. Can be
   * infinite, but NaN only in a constant table. Null for zeros.
   */
  content: readonly number[] | null
  /**
   * Null for an ordinary table. Otherwise, only `setParam` changes the items, and no statement writes
   * them. `init` sets them to the content, which is there then, and `reset` leaves them as they are.
   */
  params: IrTableParams | null
  /**
   * Whether nothing ever changes the items, so `reset` can leave them as they are. The content is there then, and
   * can have any values, NaN included. Such a table does not count towards the limits in `runtime/abi.ts`.
   */
  isConstant: boolean
  /**
   * Null for an ordinary table. Otherwise, it holds this many delays of the same length, whose values take turns.
   * The length is then that of each, can be a fraction, which is rounded up, and counts as that of delays.
   */
  delays: number | null
  /**
   * Null for an ordinary table. Otherwise, the number of the first of its audio files, counted from 0, and how many there
   * can be. The items are their samples as f32, as the host has them: first all of the left side of a file,
   * then all of the right side. Those of several files are anywhere in the table, as `fileInfo` tells, and equal ones can be the same.
   * `length` is not used. No statement writes them, `reset` leaves them as they are, and they do not count towards any limit.
   */
  file: { first: number; count: number } | null
}

/** What turns the items of a table into params. The first one has the id `firstId`, and each of the others the next one. */
export interface IrTableParams {
  firstId: number
  min: number
  max: number
}

/** See the IR operation `flush`. */
export const flushThreshold = 1e-30

export type IrStatement =
  /** The last value set in a sample is the one heard. */
  | { kind: 'setOutput'; channel: number; value: IrExpression }
  | { kind: 'setLocal'; local: number; value: IrExpression }
  /** Takes effect immediately, so a delay has to set its state after everything that reads it. */
  | { kind: 'setState'; state: number; value: IrExpression }
  /**
   * Gives a delay its next value, which moves it on. At most one per delay, after everything that
   * reads the delay, so that the value can take the place of the oldest one. In a branch, the delay
   * stands still in the samples in which that does not run. Without any, it always reads as 0.
   */
  | { kind: 'writeDelay'; delay: number; value: IrExpression }
  /** Takes effect immediately. The index is that of `readTable`, and the value is stored as it is, without flushing it. */
  | { kind: 'writeTable'; table: number; index: IrExpression; value: IrExpression }
  /**
   * Runs `whenFalse` if the condition is 0 or -0, otherwise `whenTrue`, also for NaN. Either can be
   * empty. Unlike with a `select`, the other one takes no time.
   */
  | { kind: 'if'; condition: IrExpression; whenTrue: IrStatement[]; whenFalse: IrStatement[] }
  /**
   * Runs the body `count` times in a row, a whole number from 2 on, with the local `index` set to 0, 1 and
   * so on. Every time uses the same locals, states, delays and tables, so each goes on from the one before.
   * A delay that is written in the body gets a value every time.
   */
  | { kind: 'repeat'; count: number; index: number; body: IrStatement[] }

export type IrExpression =
  | { kind: 'constant'; type: IrType; value: number }
  | { kind: 'input'; type: IrType; channel: number }
  /** In Hz. Known once the patch starts, and then fixed. */
  | { kind: 'sampleRate'; type: IrType }
  /** In beats per minute. Keeps its value during a call of `process`. */
  | { kind: 'tempo'; type: IrType }
  /** The position of the sample in beats, which `setTransport` sets and every sample moves on. */
  | { kind: 'beats'; type: IrType }
  /** How far each sample moves `beats` on, which is 0 while it stands still. Keeps its value during a call of `process`. */
  | { kind: 'beatStep'; type: IrType }
  /**
   * Something about a file of a table with audio files. The operand is its number in that table, a whole one from 0 to
   * below the `count` of the table. `length` is how many items each of its sides has, at least 1, `start` the index of its
   * first item in the table, and `count` how many files are picked, at least 1, which only that with the number 0 tells.
   * Fixed once the patch starts, for each number.
   */
  | { kind: 'fileInfo'; type: IrType; table: number; info: 'length' | 'start' | 'count'; operand: IrExpression }
  /** One of the `fixedValues`. */
  | { kind: 'fixed'; type: IrType; fixed: number }
  /** Keeps its value during a call of `process`. */
  | { kind: 'param'; type: IrType; param: number }
  | { kind: 'local'; type: IrType; local: number }
  | { kind: 'state'; type: IrType; state: number }
  /**
   * The value that the delay was given `time` values ago, so 1 stands for the latest one. 0 before
   * the first. For a delay that gets a value in every sample, this counts the samples. `time` is a
   * whole number from 1 to the maximum, rounded up. With anything else, NaN included, the result can
   * be any number, but nothing outside the delay may be accessed. Converting NaN to an integer is
   * undefined in C, so it needs a check there.
   */
  | { kind: 'readDelay'; type: IrType; delay: number; time: IrExpression }
  /**
   * An item of a table, counted from 0. The index is rounded down, and limited to what the table has:
   * below 0 stands for the first item, and so does NaN, and too large a one for the last item. Every
   * backend has to do this itself, so that nothing outside of the table is ever accessed. In C, only
   * convert an index that was compared before. The value can change between two statements.
   */
  | { kind: 'readTable'; type: IrType; table: number; index: IrExpression }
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

/** All exact or correctly rounded, so that every backend gives the same result. NaN gives NaN, except for `IrBitOperation`. */
export type IrUnaryOperation =
  /** Flips the sign, even of zero, unlike a subtraction from zero. */
  | 'negate'
  /** Clears the sign, even of zero. */
  | 'absolute'
  /** NaN below zero. -0 stays as it is. */
  | 'squareRoot'
  /** Rounds down, towards negative infinity. Infinities and -0 stay as they are. */
  | 'floor'
  | IrBitOperation

/**
 * These take a number apart into `fraction * 2^exponent` and put it together again, for the
 * functions in `runtime/`. They work on the bits of an f64: the sign, 11 bits for the exponent plus
 * 1023, and 52 bits for the fraction. Copying the bits to an integer and back does the same in C.
 */
export type IrBitOperation =
  /**
   * 2 to the power of a whole number from -1022 to 1023, exactly. With anything else, NaN included,
   * the result can be any value, so what uses it has to limit the operand, and bring in a NaN in
   * another way.
   */
  | 'powerOfTwo'
  /**
   * The whole number from -1022 to 1023 for which the magnitude of `operand / 2^exponent` is from 1
   * up to 2. For zeros and denormals it is always -1023, and for infinities and NaN 1024.
   */
  | 'exponent'
  /**
   * `operand / 2^exponent`, with the sign of the operand. For zeros and infinities it is 1 or -1. For
   * denormals and NaN, it can be any value with a magnitude from 1 up to 2.
   */
  | 'fraction'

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

/** Gives an expression for the same value that can be used any number of times, so that it is computed once. */
export type Share = (value: IrExpression) => IrExpression

export function createConstant(value: number): IrExpression {
  return { kind: 'constant', type: 'sample', value }
}

/** Computes the result right away if the operand is constant, which gives the bits that the patch would compute. */
export function createUnary(kind: IrUnaryOperation, operand: IrExpression): IrExpression {
  return operand.kind === 'constant' ? createConstant(unaryOperations[kind](operand.value)) : { kind, type: 'sample', operand }
}

/** Like `createUnary`, for two operands. */
export function combine(kind: IrBinaryOperation, left: IrExpression, right: IrExpression): IrExpression {
  if (left.kind === 'constant' && right.kind === 'constant') return createConstant(binaryOperations[kind](left.value, right.value))
  return { kind, type: 'sample', left, right }
}

/** See the IR operation `select`. */
export function choose(condition: IrExpression, whenTrue: IrExpression, whenFalse: IrExpression): IrExpression {
  return { kind: 'select', type: 'sample', condition, whenTrue, whenFalse }
}

export function getOperands(expression: IrExpression): IrExpression[] {
  if ('operand' in expression) return [expression.operand]
  if ('left' in expression) return [expression.left, expression.right]
  if ('condition' in expression) return [expression.condition, expression.whenTrue, expression.whenFalse]
  if ('time' in expression) return [expression.time]
  return 'index' in expression ? [expression.index] : []
}

/** How many expressions it consists of, itself included. */
export function countNodes(expression: IrExpression): number {
  return getOperands(expression).reduce((count, operand) => count + countNodes(operand), 1)
}
