import type { ParamInfo } from '../runtime/abi'

/** The values of a patch's params, by name. */
export type ParamValuesByName = ReadonlyMap<string, number>

/**
 * The values that a new patch starts with. A param keeps the value that one with
 * the same name had before, limited to its range, or else has its default.
 */
export function carryOver(params: readonly ParamInfo[], previous: ParamValuesByName): Map<string, number> {
  return new Map(params.map((param) => [param.name, limit(param, previous.get(param.name) ?? param.default)]))
}

/** The value that an entry stands for. Null if it is not a number, as when the field is empty. */
export function parseEntry(param: ParamInfo, entry: string): number | null {
  const value = Number(entry)
  return entry.trim() === '' || Number.isNaN(value) ? null : limit(param, value)
}

/**
 * Rounds a slider position to a decimal step of at most a thousandth of the
 * range, so that the value is short to read. The ends stay exact.
 */
export function roundPosition(param: ParamInfo, position: number): number {
  const { min, max } = param
  if (position <= min || position >= max) return limit(param, position)
  const decimals = 3 - Math.floor(Math.log10(max - min))
  return limit(param, Number(position.toFixed(Math.max(0, Math.min(decimals, 100)))))
}

function limit({ min, max }: ParamInfo, value: number): number {
  return Math.min(Math.max(value, min), max)
}
