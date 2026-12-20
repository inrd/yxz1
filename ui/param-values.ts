import type { ParamInfo } from '../runtime/abi'
import { getSlope, getValueAt, limitToRange } from '../runtime/params'

/** The values of a patch's params, by name. */
export type ParamValuesByName = ReadonlyMap<string, number>

/**
 * The values that a new patch starts with. A param keeps the value that one with
 * the same name had before, limited to its range, or else has its default.
 */
export function carryOver(params: readonly ParamInfo[], previous: ParamValuesByName): Map<string, number> {
  return new Map(params.map((param) => [param.name, limitToRange(param, previous.get(param.name) ?? param.default)]))
}

/** The value that an entry stands for. Null if it is not a number, as when the field is empty. */
export function parseEntry(param: ParamInfo, entry: string): number | null {
  const value = Number(entry)
  return entry.trim() === '' || Number.isNaN(value) ? null : limitToRange(param, value)
}

/** The value for a position of the knob from 0 to 1. */
export function turnTo(param: ParamInfo, position: number): number {
  return roundValue(param, getValueAt(param, position))
}

/**
 * Rounds to a decimal step of at most a thousandth of the range, so that the value is short to
 * read. On a curve, it is at most a two-thousandth of what the range would be if the value went on
 * changing as it does there, so that the smallest movement of the knob, a pixel with Shift held,
 * still does something where the values are close together. The ends stay exact.
 */
export function roundValue(param: ParamInfo, value: number): number {
  const { min, max, mid } = param
  const round = (value: number) => {
    if (value <= min || value >= max) return limitToRange(param, value)
    const range = getSlope(param, value) / (mid === undefined ? 1 : 2)
    const decimals = 3 - Math.floor(Math.log10(range))
    return limitToRange(param, Number(value.toFixed(Math.max(0, Math.min(decimals, 100)))))
  }
  // Rounding can lead to a place with larger steps. Rounded to those too, the value stays the same the next time.
  return round(round(value))
}
