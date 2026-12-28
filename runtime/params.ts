/**
 * How a control, such as a knob, maps its travel to the values of a param, and which values it can
 * have, for every host that sets one. Params with choices need none of this. None of this runs in a patch, so it can use the `Math` of JS.
 */
import type { RangeParam } from './abi'

/** What decides which values a param can have. */
export type Range = Pick<RangeParam, 'min' | 'max' | 'default' | 'step'>

/**
 * How strongly the travel is bent. 0 is a straight line, and above 0 the low values get more room.
 * Limited to what `expm1` can take, which only moves a `mid` closer than 1e-150 of the range to an end.
 */
function getBend({ min, max, mid }: RangeParam): number {
  if (mid === undefined) return 0
  const unit = getUnit(min, max)
  const bend = 2 * Math.log((max / unit - mid / unit) / (mid / unit - min / unit))
  return Math.min(Math.max(bend, -700), 700)
}

/** Dividing by it keeps the differences between values from getting infinite. */
function getUnit(min: number, max: number): number {
  return Math.max(Math.abs(min), Math.abs(max))
}

/**
 * The value at a position from 0 to 1, on the exponential curve through the minimum, `mid` at 0.5
 * and the maximum. This is a logarithmic scale if `mid` is the geometric mean of the ends.
 */
export function getValueAt(param: RangeParam, position: number): number {
  const { min, max } = param
  if (position <= 0) return min
  if (position >= 1) return max
  const bend = getBend(param)
  const fraction = bend === 0 ? position : Math.expm1(bend * position) / Math.expm1(bend)
  return limitToRange(param, min * (1 - fraction) + max * fraction)
}

/** The position from 0 to 1 of a value, which is the other way round. */
export function getPosition(param: RangeParam, value: number): number {
  const { min, max } = param
  if (value <= min) return 0
  if (value >= max) return 1
  const unit = getUnit(min, max)
  const fraction = (value / unit - min / unit) / (max / unit - min / unit)
  const bend = getBend(param)
  const position = bend === 0 ? fraction : Math.log1p(fraction * Math.expm1(bend)) / bend
  return Math.min(Math.max(position, 0), 1)
}

/** How fast the value changes at that place: by how much over the whole travel, if it went on like that. */
export function getSlope(param: RangeParam, value: number): number {
  const { min, max } = param
  const bend = getBend(param)
  return bend === 0 ? max - min : bend * (value - min + (max - min) / Math.expm1(bend))
}

/** Whether a param can only be 0 or 1, so that it is switched and not turned. */
export function isToggle({ min, max, step }: Pick<RangeParam, 'min' | 'max' | 'step'>): boolean {
  return min === 0 && max === 1 && step === 1
}

/**
 * The value that a param takes when it is set to any other: within its range, and on the nearest
 * step if it has steps. The ends and the default stay as the code has them, even if they only fall
 * on a step apart from a rounding error.
 */
export function limitValue(param: Range, value: number): number {
  const { min, max, step } = param
  if (step === undefined || value <= min || value >= max) return limitToRange(param, value)
  const index = Math.round(countSteps(min, step, value))
  if (index === Math.round(countSteps(min, step, param.default))) return param.default
  if (index >= Math.round(countSteps(min, step, max))) return max
  return getStepValue(min, step, index)
}

/** The value that is some steps away, or the end of the range if that comes first. Only for a param with steps. */
export function moveBySteps(param: RangeParam, value: number, count: number): number {
  const { min, step } = param
  return limitValue(param, getStepValue(min, step!, Math.round(countSteps(min, step!, value)) + count))
}

/** How many steps a value is away from the minimum. Not a whole number if it lies between two. */
export function countSteps(min: number, step: number, value: number): number {
  return (value - min) / step
}

/**
 * The value a whole number of steps above the minimum. Rounded to the decimals of the two, so that
 * 3 steps of 0.1 give 0.3 and not 0.30000000000000004.
 */
export function getStepValue(min: number, step: number, index: number): number {
  const decimals = Math.max(countDecimals(min), countDecimals(step))
  // Turns -0 into 0.
  return Number((min + index * step).toFixed(Math.min(decimals, 100))) + 0
}

/**
 * What makes the minimum and the step whole numbers if they are multiplied by it, so that a value on a step can be
 * computed without rounding errors: as a whole number, which is divided by this in the end. Null if there is no such
 * number, because they have too many decimals.
 */
export function getStepScale(min: number, max: number, step: number): number | null {
  const decimals = Math.max(countDecimals(min), countDecimals(step))
  // As a text, because a power of 10 can have a rounding error.
  const scale = Number(`1e${decimals}`)
  const isExact = decimals <= 22 && Math.max(Math.abs(min), Math.abs(max)) * scale <= Number.MAX_SAFE_INTEGER
  return isExact ? scale : null
}

/** Whether a value within a range falls on a step, apart from what numbers such as 0.1 are off in binary. */
export function isOnStep(min: number, max: number, step: number, value: number): boolean {
  const count = countSteps(min, step, value)
  const tolerance = 1e-9 + (Number.EPSILON * (Math.abs(min) + Math.abs(max))) / step
  return Math.abs(count - Math.round(count)) <= tolerance
}

/** How many decimals the shortest way to write a number has. */
function countDecimals(value: number): number {
  const [digits, exponent] = String(value).split('e')
  const { length } = digits!.split('.')[1] ?? ''
  return Math.max(0, length - Number(exponent ?? 0))
}

export function limitToRange({ min, max }: Range, value: number): number {
  return Math.min(Math.max(value, min), max)
}
