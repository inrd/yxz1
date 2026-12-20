import { choose, combine, createConstant, createUnary, type IrExpression, type Share } from '../compiler/ir'

// The exponential function and what is made of it. Like `sine.ts`, this consists only of IR
// operations that are exact or correctly rounded, so every backend gives the same bits.

/**
 * ln(2) in two parts. The first one has 33 bits, so that its products with whole numbers of up to
 * 20 bits are exact.
 */
export const ln2Parts = [0.6931471803691238, 1.9082149292705877e-10] as const

/**
 * The factors of r^2, r^3 and so on in e^r - 1, after the first one, which is r itself. A minimax
 * fit of the relative error for r from -ln(2)/2 to ln(2)/2, where it is below 2e-17.
 */
const coefficients = [
  0.5000000000000006,
  0.16666666666666588,
  0.04166666666657676,
  0.008333333333389549,
  0.001388888893156488,
  0.00019841269719010512,
  2.4801505273765124e-5,
  2.755740754066374e-6,
  2.762603790496515e-7,
  2.5053775319705586e-8,
]

/**
 * e to the power of `x`. The relative error is below 2e-16, unless the result is denormal. NaN gives NaN.
 */
export function translateExp(x: IrExpression, share: Share): IrExpression {
  // Beyond these limits, the result is an infinity or 0, as it is at them.
  const limited = share(combine('min', combine('max', x, createConstant(-746)), createConstant(710)))
  const { count, rest } = removeOctaves(limited, share)
  const power = combine('add', createConstant(1), translateSmallExpMinusOne(rest, share))
  return scale(power, count, share)
}

/**
 * The hyperbolic tangent of `x`, never beyond -1 to 1. The relative error is below 5e-16, also for
 * the tiniest `x`. NaN gives NaN.
 */
export function translateTanh(x: IrExpression, share: Share): IrExpression {
  const signed = share(x)
  // With p = e^(2 |x|) - 1, the result is p / (p + 2). It is 1 long before the limit.
  const limited = combine('min', createUnary('absolute', signed), createConstant(22))
  const p = share(translateExpMinusOne(combine('multiply', limited, createConstant(2)), share))
  const result = share(combine('divide', p, combine('add', p, createConstant(2))))
  return choose(combine('lessThan', signed, createConstant(0)), createUnary('negate', result), result)
}

/**
 * e^x - 1, for `x` from -700 to 700. The relative error is below 4e-16, also for the tiniest `x`. NaN gives NaN.
 */
export function translateExpMinusOne(x: IrExpression, share: Share): IrExpression {
  const { count, rest } = removeOctaves(share(x), share)
  const factor = share(createUnary('powerOfTwo', count))
  // For a small x, the factor is 1, so nothing is added and the result keeps its precision.
  return combine(
    'add',
    combine('multiply', factor, translateSmallExpMinusOne(rest, share)),
    combine('subtract', factor, createConstant(1)),
  )
}

/** Splits `x`, which has to be shared, into `count * ln(2) + rest`, with the nearest whole number as the count. */
function removeOctaves(x: IrExpression, share: Share): { count: IrExpression; rest: IrExpression } {
  const position = combine('multiply', x, createConstant(1 / Math.LN2))
  const count = share(createUnary('floor', combine('add', position, createConstant(0.5))))
  const rest = ln2Parts.reduce(
    (rest, part) => combine('subtract', rest, combine('multiply', count, createConstant(part))),
    x,
  )
  return { count, rest }
}

/** e^r - 1, for `r` from -ln(2)/2 to ln(2)/2. The relative error stays small around 0. */
export function translateSmallExpMinusOne(r: IrExpression, share: Share): IrExpression {
  const rest = share(r)
  const square = share(combine('multiply', rest, rest))
  // The even and the odd powers apart, because a processor can compute two short chains at once.
  const evaluate = (coefficients: number[]) =>
    coefficients
      .map<IrExpression>(createConstant)
      .reduceRight((sum, coefficient) => combine('add', combine('multiply', sum, square), coefficient))
  const even = evaluate(coefficients.filter((_, i) => i % 2 === 0))
  const odd = evaluate(coefficients.filter((_, i) => i % 2 === 1))
  const sum = combine('add', even, combine('multiply', odd, rest))
  return combine('add', rest, combine('multiply', square, sum))
}

/**
 * `value * 2^count`, for a value around 1 and a whole `count` from -1100 to 1100. In two steps,
 * because the power alone can be out of range. Only the second one can round, if the result is denormal.
 */
export function scale(value: IrExpression, count: IrExpression, share: Share): IrExpression {
  const half = share(createUnary('floor', combine('multiply', count, createConstant(0.5))))
  const scaled = combine('multiply', value, createUnary('powerOfTwo', half))
  return combine('multiply', scaled, createUnary('powerOfTwo', combine('subtract', count, half)))
}

/**
 * 2 to the power of `x`. Exact for whole numbers, so that octaves are exact. The relative error is
 * below 2e-16 otherwise, unless the result is denormal. NaN gives NaN.
 */
export function translateExp2(x: IrExpression, share: Share): IrExpression {
  // Beyond these limits, the result is an infinity or 0, as it is at them.
  const limited = share(combine('min', combine('max', x, createConstant(-1100)), createConstant(1100)))
  const count = share(createUnary('floor', combine('add', limited, createConstant(0.5))))
  // Exact, because the count is the nearest whole number.
  const rest = combine('multiply', combine('subtract', limited, count), createConstant(Math.LN2))
  return scale(combine('add', createConstant(1), translateSmallExpMinusOne(rest, share)), count, share)
}
