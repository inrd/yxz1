/**
 * How a control, such as a knob, maps its travel to the values of a param, for every host that
 * shows one. None of this runs in a patch, so it can use the `Math` of JS.
 */
import type { ParamInfo } from './abi'

/**
 * How strongly the travel is bent. 0 is a straight line, and above 0 the low values get more room.
 * Limited to what `expm1` can take, which only moves a `mid` closer than 1e-150 of the range to an end.
 */
function getBend({ min, max, mid }: ParamInfo): number {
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
export function getValueAt(param: ParamInfo, position: number): number {
  const { min, max } = param
  if (position <= 0) return min
  if (position >= 1) return max
  const bend = getBend(param)
  const fraction = bend === 0 ? position : Math.expm1(bend * position) / Math.expm1(bend)
  return limitToRange(param, min * (1 - fraction) + max * fraction)
}

/** The position from 0 to 1 of a value, which is the other way round. */
export function getPosition(param: ParamInfo, value: number): number {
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
export function getSlope(param: ParamInfo, value: number): number {
  const { min, max } = param
  const bend = getBend(param)
  return bend === 0 ? max - min : bend * (value - min + (max - min) / Math.expm1(bend))
}

export function limitToRange({ min, max }: ParamInfo, value: number): number {
  return Math.min(Math.max(value, min), max)
}
