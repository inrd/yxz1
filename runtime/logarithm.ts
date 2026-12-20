import { choose, combine, createConstant, createUnary, type IrExpression, type Share } from '../compiler/ir'
import { ln2Parts } from './exponential'

// The natural logarithm. Like `sine.ts`, this consists only of IR operations that are exact or
// correctly rounded, so every backend gives the same bits.

/**
 * The factors of s^3, s^5 and so on in ln((1 + s) / (1 - s)), after the first one, which is 2 s. A
 * minimax fit of the relative error for magnitudes of s up to 0.172, where it is below 2e-18.
 */
const coefficients = [
  0.6666666666666734,
  0.3999999999941432,
  0.28571428742474964,
  0.22222198563475395,
  0.18183564867221297,
  0.15314035821180103,
  0.147961055799481,
]

/**
 * The natural logarithm of `x`. The relative error is below 2e-16, also close to 1. 0 gives
 * negative infinity, and a negative `x` or NaN gives NaN.
 */
export function translateLog(x: IrExpression, share: Share): IrExpression {
  const shared = share(x)
  const { count, excess, reduction } = translateLogParts(shared, share)
  const [high, low] = ln2Parts.map((part) => combine('multiply', count, createConstant(part)))
  // From the smallest to the greatest, so that only the last addition matters for the error.
  const result = combine('add', high!, combine('subtract', excess, combine('subtract', reduction, low!)))
  const edge = choose(combine('lessThan', shared, createConstant(0)), createConstant(NaN), translateLogEdge(shared))
  return choose(isPositiveAndFinite(shared), result, edge)
}

export interface LogParts {
  count: IrExpression
  excess: IrExpression
  reduction: IrExpression
}

/**
 * Splits a positive, finite `x` into `2^count * (1 + excess)`, with the factor from √½ to √2, so that
 * its logarithm is `count * ln(2) + excess - reduction`. Both `x` and the count are exact. For any
 * other `x`, the parts are arbitrary, but finite.
 */
export function translateLogParts(x: IrExpression, share: Share): LogParts {
  // The fraction of a denormal has fewer bits, so it is made a normal number first.
  const isTiny = combine('lessThan', x, createConstant(2 ** -1022))
  const normal = share(choose(isTiny, combine('multiply', x, createConstant(2 ** 54)), x))
  const fraction = share(createUnary('fraction', normal))
  const isGreat = combine('greaterThan', fraction, createConstant(Math.SQRT2))
  const exponent = combine('add', createUnary('exponent', normal), isGreat)
  const count = share(combine('subtract', exponent, choose(isTiny, createConstant(54), createConstant(0))))
  const factor = choose(isGreat, combine('multiply', fraction, createConstant(0.5)), fraction)
  const excess = share(combine('subtract', factor, createConstant(1)))

  // ln(1 + excess) is 2 s + s^3 * (...), and 2 s is the same as excess - s * excess.
  const s = share(combine('divide', excess, combine('add', excess, createConstant(2))))
  const square = share(combine('multiply', s, s))
  const polynomial = coefficients
    .map<IrExpression>(createConstant)
    .reduceRight((sum, coefficient) => combine('add', combine('multiply', sum, square), coefficient))
  const reduction = combine('multiply', s, combine('subtract', excess, combine('multiply', square, polynomial)))
  return { count, excess, reduction }
}

/** The logarithm of 0, an infinity or NaN. */
export function translateLogEdge(x: IrExpression): IrExpression {
  return choose(combine('equal', x, createConstant(0)), createConstant(-Infinity), x)
}

export function isPositiveAndFinite(x: IrExpression): IrExpression {
  return combine('and', combine('greaterThan', x, createConstant(0)), combine('lessThan', x, createConstant(Infinity)))
}
