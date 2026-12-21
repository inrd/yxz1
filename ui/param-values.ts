import type { ParamInfo, RangeParam } from '../runtime/abi'
import { getPosition, getSlope, getValueAt, limitToRange, limitValue, moveBySteps } from '../runtime/params'

/**
 * A number, or the name of a choice, because that stays the same when choices are added or change their order.
 * For a table, the numbers of its items. There can be more of them than it has now, see `carryOver`.
 */
export type ParamValue = number | string | readonly number[]

/** The values of a patch's params, by name. */
export type ParamValuesByName = ReadonlyMap<string, ParamValue>

/**
 * The values that a new patch starts with. A param keeps the value that one with
 * the same name had before, limited to its range and its steps, or else has its default.
 * The same goes for a choice, if there still is one with that name, and for each item of a table, by its position.
 * If a table has fewer items than before, the values of the others stay behind them. So typing 12 in the
 * place of 16 loses none, although the patch has a single item in between.
 */
export function carryOver(params: readonly ParamInfo[], previous: ParamValuesByName): Map<string, ParamValue> {
  return new Map(params.map((param) => [param.name, adapt(param, previous.get(param.name))]))
}

function adapt(param: ParamInfo, value: ParamValue | undefined): ParamValue {
  if (param.items) {
    const values = typeof value === 'object' ? value : []
    const items = param.items.map((item, i) => limitValue(item, values[i] ?? item.default))
    return [...items, ...values.slice(items.length)]
  }
  if (param.choices) return param.choices.find((choice) => choice === value) ?? param.choices[param.default]!
  return limitValue(param, typeof value === 'number' ? value : param.default)
}

/**
 * What a patch has to be set to for a value of one of its params: a number for each id. If the value
 * before is given, leaves out the items of a table that still have the same number.
 */
export function listSettings(param: ParamInfo, value: ParamValue, previous?: ParamValue): Array<[id: number, number: number]> {
  if (param.items) {
    const [values, before] = [value, previous].map((numbers) => (typeof numbers === 'object' ? numbers : []))
    return param.items.flatMap(({ id }, i) => (values![i] === undefined || values![i] === before![i] ? [] : [[id, values![i]!]]))
  }
  return [[param.id, typeof value === 'string' ? param.choices!.indexOf(value) : (value as number)]]
}

/** The value that an entry stands for. Null if it is not a number, as when the field is empty. */
export function parseEntry(param: RangeParam, entry: string): number | null {
  const value = Number(entry)
  return entry.trim() === '' || Number.isNaN(value) ? null : limitValue(param, value)
}

/** The value for a position of the knob from 0 to 1. */
export function turnTo(param: RangeParam, position: number): number {
  const value = getValueAt(param, position)
  return param.step === undefined ? roundValue(param, value) : limitValue(param, value)
}

/** What the keys of a slider do, as it moves by a small or a large amount. */
const keyMoves: Partial<Record<string, { direction: 1 | -1; isLarge: boolean }>> = {
  ArrowUp: { direction: 1, isLarge: false },
  ArrowRight: { direction: 1, isLarge: false },
  PageUp: { direction: 1, isLarge: true },
  ArrowDown: { direction: -1, isLarge: false },
  ArrowLeft: { direction: -1, isLarge: false },
  PageDown: { direction: -1, isLarge: true },
}

/**
 * The value that a key leads to: the next step, or for the large moves what is nearest to a tenth
 * of the travel away, as with any slider. Null if the slider handles the key itself, which it does
 * with all of them if the param has no steps.
 */
export function moveByKey(param: RangeParam, value: number, key: string): number | null {
  const move = keyMoves[key]
  if (!move || param.step === undefined) return null
  const { direction, isLarge } = move
  const next = moveBySteps(param, value, direction)
  if (!isLarge) return next
  const far = turnTo(param, getPosition(param, value) + direction * 0.1)
  return direction > 0 ? Math.max(next, far) : Math.min(next, far)
}

/**
 * Rounds to a decimal step of at most a thousandth of the range, so that the value is short to
 * read. On a curve, it is at most a two-thousandth of what the range would be if the value went on
 * changing as it does there, so that the smallest movement of the knob, a pixel with Shift held,
 * still does something where the values are close together. The ends stay exact.
 */
export function roundValue(param: RangeParam, value: number): number {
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
