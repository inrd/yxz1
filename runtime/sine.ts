import { combine, createConstant, createUnary, type IrExpression } from '../compiler/ir'

// Sine and cosine, made only of IR operations. These are exact or correctly rounded, so every
// backend and the evaluation of constants give the same bits without a definition of their own.
//
// The error is below 2.5e-16 for a magnitude of x up to 1e8. Beyond that it grows with the
// distance between neighboring f64 values, and stays below that distance at x.

/** Gives an expression for the same value that can be used any number of times. */
type Share = (value: IrExpression) => IrExpression

/**
 * π in three parts. The first two have 27 bits, so that their products with up to 2^26 half
 * periods, or 2^25 and a half, are exact.
 */
const piParts = [3.141592651605606, 1.9841871479187034e-9, 1.1442377452219664e-17]

/**
 * The factors of r^3, r^5 and so on in the sine of r, after the first one, which is r itself.
 * A minimax fit of the relative error for r from -π/2 to π/2, where it is below 3e-19.
 */
const coefficients = [
  -0.16666666666666666,
  0.008333333333333194,
  -0.0001984126984120922,
  2.755731921113738e-6,
  -2.5052106872807772e-8,
  1.6058939706021564e-10,
  -7.642991489712886e-13,
  2.721174944957633e-15,
]

/** The sine of `x`, in radians. NaN and infinities give NaN. */
export function translateSin(x: IrExpression, share: Share): IrExpression {
  return translateShiftedSine(x, 0, share)
}

/** The cosine of `x`, in radians. NaN and infinities give NaN. */
export function translateCos(x: IrExpression, share: Share): IrExpression {
  // Without the sign, the result is the same for -x to the last bit.
  return translateShiftedSine(createUnary('absolute', x), 0.5, share)
}

/** The sine of `x + shift * π`. The shift is applied to the number of half periods, where it is exact. */
function translateShiftedSine(x: IrExpression, shift: 0 | 0.5, share: Share): IrExpression {
  const angle = share(x)
  // The nearest whole number of half periods. What is left of the angle, r, is from -π/2 to π/2.
  const position = combine('add', combine('multiply', angle, createConstant(1 / Math.PI)), createConstant(0.5 + shift))
  const count = share(createUnary('floor', position))
  const removed = shift === 0 ? count : share(combine('subtract', count, createConstant(shift)))
  const rest = piParts.reduce<IrExpression>(
    (rest, part) => combine('subtract', rest, combine('multiply', removed, createConstant(part))),
    angle,
  )
  // For a huge angle, rounding can leave far more. The limits keep the result from -1 to 1 even then.
  const limit = Math.PI / 2
  const r = share(combine('min', combine('max', rest, createConstant(-limit)), createConstant(limit)))

  const square = share(combine('multiply', r, r))
  const polynomial = coefficients
    .map<IrExpression>(createConstant)
    .reduceRight((sum, coefficient) => combine('add', combine('multiply', sum, square), coefficient))
  // Adding r last keeps the error small, and the result from passing 1 at the peak.
  const sine = combine('add', r, combine('multiply', combine('multiply', r, square), polynomial))

  // Every other half period is upside down.
  const half = createUnary('floor', combine('multiply', count, createConstant(0.5)))
  const isOdd = combine('subtract', count, combine('multiply', half, createConstant(2)))
  const sign = combine('subtract', createConstant(1), combine('multiply', isOdd, createConstant(2)))
  return combine('multiply', sign, sine)
}
