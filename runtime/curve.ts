import { maxCurveBend } from './abi'
import { choose, combine, createConstant, createUnary, type IrExpression, type Share } from '../compiler/ir'
import { translateExpMinusOne } from './exponential'

// Bends a straight line into a part of an exponential curve, from the same start to the same end. With
// an amount c, the position x from 0 to 1 becomes (1 - e^(-c x)) / (1 - e^-c). Like `sine.ts`, this
// consists only of IR operations that are exact or correctly rounded, so every backend gives the same bits.

/** Greater amounts count as this one, so that e^c stays well within the range of numbers. */
const maxAmount = maxCurveBend

/** Below this, the curve differs from the straight line by less than the rounding of an f64. */
const minAmount = 1e-17

/** What the curve needs apart from the position. Fixed if the amount is. */
export interface Bend {
  /** -c */
  exponent: IrExpression
  /** e^-c - 1 */
  divisor: IrExpression
}

/** NaN as the amount gives a bend that turns every position into NaN. */
export function translateBend(amount: IrExpression, share: Share): Bend {
  const limited = combine('min', combine('max', amount, createConstant(-maxAmount)), createConstant(maxAmount))
  const exponent = share(createUnary('negate', limited))
  return { exponent, divisor: share(translateExpMinusOne(exponent, share)) }
}

/**
 * Bends a `position` from 0 to 1. The result is exactly 0 at 0 and 1 at 1, and never beyond them. Any
 * other position gives any value, except that NaN gives NaN. An amount of 0 gives the position itself.
 */
export function translateBentPosition(position: IrExpression, { exponent, divisor }: Bend, share: Share): IrExpression {
  const x = share(position)
  const ratio = combine('divide', translateExpMinusOne(combine('multiply', exponent, x), share), divisor)
  const isStraight = combine('lessThan', createUnary('absolute', exponent), createConstant(minAmount))
  // Just before the end, rounding could lead past it.
  return choose(isStraight, x, combine('min', ratio, createConstant(1)))
}
