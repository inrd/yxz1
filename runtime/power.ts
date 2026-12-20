import { choose, combine, createConstant, createUnary, type IrExpression, type Share } from '../compiler/ir'
import { scale, translateSmallExpMinusOne } from './exponential'
import { isPositiveAndFinite, translateLogEdge, translateLogParts } from './logarithm'

// Powers. Like `sine.ts`, this consists only of IR operations that are exact or correctly rounded,
// so every backend gives the same bits.

/**
 * `x` to the power of `y`, as 2^(y * log2(|x|)) with the sign added afterwards. The whole part of the
 * logarithm is kept apart, which makes whole octaves exact.
 *
 * The relative error is below 5e-15 for results from 1e-6 to 1e6. It grows with the logarithm of the
 * result, to 2e-13 at the ends of the range. Zeros, infinities and NaN give what they do in C, with
 * two exceptions: NaN is passed on unless `y` is 0, also by a base of 1. And negative infinity is like
 * any other negative base, so it gives NaN if `y` is not whole.
 */
export function translatePow(x: IrExpression, y: IrExpression, share: Share): IrExpression {
  const base = share(x)
  const exponent = share(y)
  const magnitude = share(createUnary('absolute', base))
  const { count, excess, reduction } = translateLogParts(magnitude, share)
  const octaves = choose(isPositiveAndFinite(magnitude), count, translateLogEdge(magnitude))
  const part = combine('multiply', combine('subtract', excess, reduction), createConstant(1 / Math.LN2))

  // An infinity would give NaN with a logarithm of 0, and this is far more than any result needs.
  const limited = share(limit(exponent, 1e300))
  const high = share(combine('multiply', limited, octaves))
  const low = share(combine('multiply', limited, part))
  // Enough for an infinity or 0. Then the rest can be anything, and its limit keeps it from mattering.
  const total = limit(combine('add', high, low), 1100)
  const whole = share(createUnary('floor', combine('add', total, createConstant(0.5))))
  const rest = limit(combine('add', combine('subtract', high, whole), low), 1)
  const power = translateSmallExpMinusOne(combine('multiply', rest, createConstant(Math.LN2)), share)
  const result = share(scale(combine('add', createConstant(1), power), whole, share))

  // Half of an odd number is not whole. From 2^53 on, all numbers are even.
  const half = share(combine('multiply', limited, createConstant(0.5)))
  const isWhole = share(combine('equal', createUnary('floor', limited), limited))
  const isOdd = combine('and', isWhole, combine('notEqual', createUnary('floor', half), half))
  // Unlike the base itself, its fraction tells -0 from 0.
  const isNegative = combine('lessThan', createUnary('fraction', base), createConstant(0))
  const signed = choose(combine('and', isNegative, isOdd), createUnary('negate', result), result)
  const isUndefined = combine('and', combine('lessThan', base, createConstant(0)), combine('equal', isWhole, createConstant(0)))
  const defined = choose(isUndefined, createConstant(NaN), signed)
  const exact = choose(combine('equal', exponent, createConstant(1)), base, defined)
  return choose(combine('equal', exponent, createConstant(0)), createConstant(1), exact)
}

/** Limits `value` to the range from `-maximum` to `maximum`. */
function limit(value: IrExpression, maximum: number): IrExpression {
  return combine('min', combine('max', value, createConstant(-maximum)), createConstant(maximum))
}
