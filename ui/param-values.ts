import { maxCurveBend, maxCurvePoints, maxListedFiles, type ButtonParam, type CurveParam, type CurvePoint, type FileParam, type MatrixParam, type ParamInfo, type RangeParam, type ScopeParam } from '../runtime/abi'
import { createPoint, listCurveNumbers, readCurveNumbers } from '../runtime/param-curves'
import { getPosition, getSlope, getValueAt, limitToRange, limitValue, moveBySteps } from '../runtime/params'
import { isAudioId } from './audio-library'
import { isScopeValue, type ScopeValue } from './scope-settings'

export { isScopeValue, type ScopeValue }

/**
 * A number, or the name of a choice, because that stays the same when choices are added or change their order.
 * For a table, the numbers of its items. There can be more of them than it has now, see `carryOver`. For a curve,
 * its points. For a scope, how it is shown. For an audio file, which one was picked, or which ones for a list.
 */
export type ParamValue = number | string | readonly number[] | MatrixValue | CurveValue | ScopeValue | FileValue | FileListValue

/** An audio file, by its id in the `AudioLibrary`, with the name that it had when it was picked, to tell which one is missing. */
export interface FileValue {
  readonly audio: string
  readonly name: string
}

/** The audio files of a list, in their order. There can be more of them than the param has room for, which then do not play. */
export interface FileListValue {
  readonly files: readonly FileValue[]
}

/** That no file was picked, also if the machine that the param belongs to starts with one. */
export const noFile: FileValue = { audio: '', name: '' }

/** Only the values of the audio files. */
export function pickFiles(values: ParamValuesByName): Map<string, ParamValue> {
  return new Map(Array.from(values).filter(([, value]) => isFileValue(value) || isFileListValue(value)))
}

/** The files that a value of any param stands for, without those that were not picked. */
export function listFiles(value: ParamValue | undefined): readonly FileValue[] {
  const files = isFileListValue(value) ? value.files : isFileValue(value) ? [value] : []
  return files.filter(({ audio }) => audio !== '')
}

/** The value of a param for these files, of which a single one takes the first. */
export function createFilesValue({ count }: FileParam, files: readonly FileValue[]): FileValue | FileListValue {
  return count === undefined ? (files[0] ?? noFile) : { files: files.slice(0, count) }
}

/** The points of a curve, by the rules for those of a `CurveParam`. Its heights can be out of the range that the param has now. */
export type CurveValue = readonly CurvePoint[]

/**
 * The amounts of a matrix, each by the names of its row and its column with a space in between, as in
 * "dry left", so that they stay with these wherever they are. There can be more of them than the matrix
 * has now, see `carryOver`.
 */
export type MatrixValue = Readonly<Record<string, number>>

/** A param with a value to keep and to save, so any but a button. */
export type ValueParam = Exclude<ParamInfo, ButtonParam>

export function hasValue(param: ParamInfo): param is ValueParam {
  return !param.isButton
}

/** The values of a patch's params, by name. */
export type ParamValuesByName = ReadonlyMap<string, ParamValue>

/**
 * The values that a new patch starts with. A param keeps the value that one with
 * the same name had before, limited to its range and its steps, or else has its default.
 * The same goes for a choice, if there still is one with that name, and for each item of a table, by its position.
 * If a table has fewer items than before, the values of the others stay behind them. So typing 12 in the
 * place of 16 loses none, although the patch has a single item in between. Each amount of a matrix stays with
 * the names of its row and its column, and those of other names stay behind them in the same way.
 * A curve keeps all of its points, with their heights limited to the range. Buttons have none, a scope only has
 * one if something other than in the code was picked for it, and an audio file only if one was picked.
 */
export function carryOver(params: readonly ParamInfo[], previous: ParamValuesByName): Map<string, ParamValue> {
  return new Map(
    params.filter(hasValue).flatMap((param): Array<[string, ParamValue]> => {
      const value = previous.get(param.name)
      // A list also takes a single one, and the other way round, in case only the code has changed.
      if (param.isFile) return isFileValue(value) || isFileListValue(value) ? [[param.name, (param.count === undefined) === isFileValue(value) ? value : createFilesValue(param, listFiles(value))]] : []
      if (param.isScope) return isScopeValue(value) ? [[param.name, value]] : []
      return [[param.name, adapt(param, value)]]
    }),
  )
}

function adapt(param: Exclude<ValueParam, ScopeParam | FileParam>, value: ParamValue | undefined): ParamValue {
  if (param.rows) return adaptMatrix(param, isMatrixValue(value) ? value : {})
  if (param.points) return adaptCurve(param, isCurveValue(value) ? value : param.points)
  if (param.items) {
    const values = isList(value) ? value : []
    const items = param.items.map((item, i) => limitValue(item, values[i] ?? item.default))
    return [...items, ...values.slice(items.length)]
  }
  if (param.choices) return param.choices.find((choice) => choice === value) ?? param.choices[param.default]!
  return limitValue(param, typeof value === 'number' ? value : param.default)
}

function adaptMatrix(param: MatrixParam, amounts: MatrixValue): MatrixValue {
  const { items } = param
  const own = setAmounts(param, {}, items.map((item, i) => limitValue(item, amounts[getAmountKey(param, i)] ?? item.default)))
  // Those at the default would come back with it anyway. Without them, a name leaves nothing behind while it is typed.
  const others = Object.entries(amounts).filter(([key, amount]) => !Object.hasOwn(own, key) && items.some((item) => item.default !== amount))
  return { ...own, ...Object.fromEntries(others) }
}

function adaptCurve({ min, max }: CurveParam, points: CurveValue): CurveValue {
  return points.map(([position, height, bend]) => createPoint(position, Math.min(Math.max(height, min), max), bend))
}

function isList(value: ParamValue | undefined): value is readonly number[] {
  return Array.isArray(value) && !Array.isArray(value[0])
}

/** Whether anything, also from outside, is a curve that a param can have, whatever its range is. */
export function isCurveValue(value: unknown): value is CurveValue {
  if (!Array.isArray(value) || value.length < 2 || value.length > maxCurvePoints) return false
  const isPoint = (point: unknown, i: number) => {
    if (!Array.isArray(point) || point.length < 2 || point.length > (i === 0 ? 2 : 3) || !point.every(Number.isFinite)) return false
    return Math.abs(point[2] ?? 0) <= maxCurveBend && (i === 0 ? point[0] === 0 : point[0] >= value[i - 1][0])
  }
  return value.every(isPoint) && value.at(-1)[0] === 1
}

export function isMatrixValue(value: ParamValue | undefined): value is MatrixValue {
  return typeof value === 'object' && !Array.isArray(value) && !isScopeValue(value) && !isFileValue(value) && !isFileListValue(value)
}

/** Whether anything, also from outside, stands for an audio file. */
export function isFileValue(value: unknown): value is FileValue {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 2) return false
  const { audio, name } = value as Partial<Record<string, unknown>>
  return typeof audio === 'string' && (audio === '' || isAudioId(audio)) && typeof name === 'string'
}

/** Whether anything, also from outside, stands for the audio files of a list. */
export function isFileListValue(value: unknown): value is FileListValue {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 1) return false
  const { files } = value as Partial<Record<string, unknown>>
  return Array.isArray(files) && files.length <= maxListedFiles && files.every((file) => isFileValue(file) && file.audio !== '')
}

/** Whether two patches have values for the same params, and the same ones, in whatever order. */
export function haveSameValues(a: ParamValuesByName, b: ParamValuesByName): boolean {
  return a.size === b.size && Array.from(a).every(([name, value]) => b.has(name) && isSameValue(value, b.get(name)!))
}

export function isSameValue(a: ParamValue, b: ParamValue): boolean {
  if (typeof a !== 'object' || typeof b !== 'object') return a === b
  // The same file can have another name by now.
  if (isFileValue(a) && isFileValue(b)) return a.audio === b.audio
  if (isFileListValue(a) && isFileListValue(b)) return a.files.length === b.files.length && a.files.every((file, i) => file.audio === b.files[i]!.audio)
  if (Array.isArray(a) !== Array.isArray(b)) return false
  // The items of a list have their positions as keys, and the points of a curve are lists too.
  const [entries, others] = [listEntries(a), new Map(listEntries(b))]
  return entries.length === others.size && entries.every(([key, item]) => others.has(key) && isSameValue(item, others.get(key)!))
}

function listEntries(value: Exclude<ParamValue, number | string>): Array<[key: string, item: ParamValue]> {
  return Object.entries(value as Readonly<Record<string, ParamValue>>)
}

/** What an amount of a matrix is saved under, by its position in the `items`. */
function getAmountKey({ rows, columns }: MatrixParam, position: number): string {
  return `${rows[Math.floor(position / columns.length)]} ${columns[position % columns.length]}`
}

/** The amounts of a matrix in the order of its `items`. The value has to be one that `carryOver` gave for it, or `setAmounts`. */
export function listAmounts(param: MatrixParam, value: ParamValue): number[] {
  return param.items.map((_, i) => (value as MatrixValue)[getAmountKey(param, i)]!)
}

/** The value of a matrix with other amounts, in the order of its `items`. Keeps those that it has no item for. */
export function setAmounts(param: MatrixParam, value: ParamValue, amounts: readonly number[]): MatrixValue {
  return { ...(value as MatrixValue), ...Object.fromEntries(param.items.map((_, i) => [getAmountKey(param, i), amounts[i]!])) }
}

/**
 * What a patch has to be set to for a value of one of its params: a number for each id. If the value
 * before is given, leaves out what still has the same number in a table, a matrix or a curve. The patch has to
 * get all of them at once. It knows nothing of how a scope is shown, and gets its audio files in another way.
 */
export function listSettings(param: ValueParam, value: ParamValue, previous?: ParamValue): Array<[id: number, number: number]> {
  if (param.isScope || param.isFile) return []
  if (param.points) {
    const before = new Map(isCurveValue(previous) ? listCurveNumbers(param, previous) : [])
    return listCurveNumbers(param, value as CurveValue).filter(([id, number]) => before.get(id) !== number)
  }
  if (param.items) {
    const [values, before] = [value, previous].map((value) => (isList(value) ? value : param.rows && isMatrixValue(value) ? listAmounts(param, value) : []))
    return param.items.flatMap(({ id }, i) => (values![i] === undefined || values![i] === before![i] ? [] : [[id, values![i]!]]))
  }
  return [[param.id, typeof value === 'string' ? param.choices!.indexOf(value) : (value as number)]]
}

/** The values by name for what `listSettings` gives, with a number for each id. They are rounded, as if they were set by hand. Scopes and audio files have none. */
export function readSettings(params: readonly ParamInfo[], settings: Iterable<readonly [id: number, number: number]>): Map<string, ParamValue> {
  const numbers = new Map(settings)
  const read = (param: RangeParam) => {
    const value = numbers.get(param.id) ?? param.default
    return param.step === undefined ? roundValue(param, value) : value
  }
  return new Map(
    params.filter(hasValue).filter((param) => !param.isScope).filter((param) => !param.isFile).map((param): [string, ParamValue] => {
      if (param.points) return [param.name, readCurveNumbers(param, numbers)]
      if (param.rows) return [param.name, setAmounts(param, {}, param.items.map(read))]
      if (param.items) return [param.name, param.items.map(read)]
      if (param.choices) return [param.name, param.choices[numbers.get(param.id) ?? param.default]!]
      return [param.name, read(param)]
    }),
  )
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
  return moveValue(param, value, move.direction, move.isLarge)
}

/**
 * The value that is nearest to a tenth of the travel away, or for the small moves to a hundredth. If the
 * param has steps, a small move is one step, and a large one is at least that.
 */
export function moveValue(param: RangeParam, value: number, direction: 1 | -1, isLarge: boolean): number {
  const far = turnTo(param, getPosition(param, value) + direction * (isLarge ? 0.1 : 0.01))
  if (param.step === undefined) return far
  const next = moveBySteps(param, value, direction)
  if (!isLarge) return next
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
