import { choose, combine, createConstant, createUnary, type IrExpression, type Share } from '../compiler/ir'
import { translateExp } from './exponential'

// Functions that keep values from one sample to the next, each call its own. Like `sine.ts`, they
// consist only of IR operations that are exact or correctly rounded, so every backend gives the same bits.

/** What a call of a function with memory can keep. */
export interface Memory {
  /** A value that `init` and `reset` set to `initial`. */
  createState: (initial: number) => State
  /** One that starts with a number of its own for the call, from 1 to `noiseModulus - 1`, which stays the same when the patch changes elsewhere. */
  createSeed: () => State
}

export interface State {
  read: IrExpression
  /** Takes effect at once, so it has to come after everything that reads the old value. */
  write: (value: IrExpression) => void
}

/**
 * The generator of noise is the one of C++ that is called `minstd_rand`: each number is the one
 * before times 48271, modulo 2^31 - 1. That goes through all numbers from 1 to 2^31 - 2, and it
 * is exact with f64, because the products stay below 2^47.
 */
export const noiseModulus = 2 ** 31 - 1
export const noiseFactor = 48271

/**
 * White noise from -1 to 1. Gives `(2 x - m) / m` for the next number x of the generator, so that
 * the values are spread evenly and symmetrically, and never reach -1 or 1.
 */
export function translateNoise(share: Share, { createSeed }: Memory): IrExpression {
  const state = createSeed()
  const product = share(combine('multiply', state.read, createConstant(noiseFactor)))
  // The quotient is close enough to the exact one to round down to the same whole number, because
  // it is below 2^16, and never closer to a whole number than 1 / m.
  const quotient = createUnary('floor', combine('multiply', product, createConstant(1 / noiseModulus)))
  const next = share(combine('subtract', product, combine('multiply', quotient, createConstant(noiseModulus))))
  state.write(next)
  const centered = combine('subtract', combine('multiply', next, createConstant(2)), createConstant(noiseModulus))
  return combine('multiply', centered, createConstant(1 / noiseModulus))
}

/** What is left of a step after the `time` of `smooth`. */
export const smoothRemainder = 0.01

/** Below this distance, `smooth` gets to the value at once, so that it never computes with denormals. */
export const smoothThreshold = 1e-30

/**
 * Follows a value with a one-pole lowpass, so that after `time` samples 1% of a step is left. Starts
 * with the first value, and gets to a value that stays the same exactly: once a step would not change
 * the result, or the distance is below `smoothThreshold`. A time of 0 or less follows at once.
 * NaN and infinities stay until `reset`, because nothing computed with them gives a number again.
 */
export function translateSmooth(value: IrExpression, time: IrExpression, share: Share, memory: Memory): IrExpression {
  return translateFollow(value, translateKeep(time, share), share, memory)
}

/** The fraction of the distance that `smooth` leaves after each sample, 0.01^(1 / time). */
function translateKeep(time: IrExpression, share: Share): IrExpression {
  const exponent = combine('divide', createConstant(Math.log(smoothRemainder)), combine('max', time, createConstant(0)))
  return share(translateExp(exponent, share))
}

function translateFollow(value: IrExpression, keep: IrExpression, share: Share, { createState }: Memory): IrExpression {
  const target = share(value)
  const current = createState(0)
  const isStarted = createState(0)
  // Exactly the value if nothing is kept.
  const step = share(combine('subtract', target, combine('multiply', combine('subtract', target, current.read), keep)))
  const isThere = combine(
    'or',
    combine('or', combine('equal', isStarted.read, createConstant(0)), combine('equal', step, current.read)),
    combine('lessThan', createUnary('absolute', combine('subtract', target, step)), createConstant(smoothThreshold)),
  )
  const result = share(choose(isThere, target, step))
  current.write(result)
  isStarted.write(createConstant(1))
  return result
}

/**
 * How much of each signal `crossfade` gives: 1 for the one whose number is the position, and 0 for
 * the others, each followed as with `smooth`. All go the same fraction of their way in each sample,
 * so they add up to 1 at any time, apart from rounding. The position has to be shared.
 */
export function translateAmounts(position: IrExpression, count: number, time: IrExpression, share: Share, memory: Memory): IrExpression[] {
  return translateSmoothAll(Array.from({ length: count }, (_, i) => combine('equal', position, createConstant(i))), time, share, memory)
}

/** Follows each of the values as `translateSmooth` does, but computes only once what the time takes. */
export function translateSmoothAll(values: readonly IrExpression[], time: IrExpression, share: Share, memory: Memory): IrExpression[] {
  const keep = translateKeep(time, share)
  return values.map((value) => translateFollow(value, keep, share, memory))
}

/**
 * The sum of the signals times their amounts. One with an amount of 0 is left out, because an infinity
 * or NaN times 0 would be NaN. What takes its place is -0, which changes nothing that it is added to,
 * not even another -0. Added in pairs, so that the expression for many signals is not nested deeply.
 */
export function translateMix(signals: readonly IrExpression[], amounts: readonly IrExpression[]): IrExpression {
  if (signals.length === 1) return choose(amounts[0]!, combine('multiply', signals[0]!, amounts[0]!), createConstant(-0))
  const half = Math.ceil(signals.length / 2)
  return combine('add', translateMix(signals.slice(0, half), amounts.slice(0, half)), translateMix(signals.slice(half), amounts.slice(half)))
}
