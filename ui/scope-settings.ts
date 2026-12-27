import { maxScopeSeconds, minScopeSeconds, type ScopeParam } from '../runtime/abi'
import type { Range } from './scope-trace'

/** The ranges that can be picked for any scope, by the names that they are saved under. */
export type ScopeRange = 'auto' | 'unipolar' | 'bipolar'

/** What was picked on the page. What is missing is as in the code. */
export interface ScopeValue {
  readonly seconds?: number
  readonly range?: ScopeRange
}

const ranges: ReadonlyMap<ScopeRange, Range | null> = new Map([
  ['auto', null],
  ['unipolar', { min: 0, max: 1 }],
  ['bipolar', { min: -1, max: 1 }],
])

const times = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10]

export interface RangeChoice {
  /** Undefined for one that only the code has. */
  range: ScopeRange | undefined
  /** Null if it follows the signals. */
  edges: Range | null
  label: string
  /** Whether it is what the code says. */
  isDefault: boolean
}

/** Whether anything, also from outside, is what can be saved for a scope. */
export function isScopeValue(value: unknown): value is ScopeValue {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const entries = Object.entries(value)
  return entries.length > 0 && entries.every(([key, item]) => (key === 'seconds' ? isTime(item) : key === 'range' && ranges.has(item)))
}

function isTime(value: unknown): boolean {
  return typeof value === 'number' && value >= minScopeSeconds && value <= maxScopeSeconds
}

/** The menu for the time, from short to long, with what the code says and what is set. */
export function listTimes(param: ScopeParam, current: number): number[] {
  return Array.from(new Set([...times, param.seconds, current])).sort((a, b) => a - b)
}

/** The menu for the range. That of the code comes last if it is none of the others. */
export function listRanges({ range }: ScopeParam): RangeChoice[] {
  const isSame = (edges: Range | null) => (edges && range ? edges.min === range.min && edges.max === range.max : edges === range)
  const choices = Array.from(ranges, ([name, edges]): RangeChoice => ({ range: name, edges, label: describe(edges), isDefault: isSame(edges) }))
  return choices.some(({ isDefault }) => isDefault) ? choices : [...choices, { range: undefined, edges: range, label: describe(range), isDefault: true }]
}

function describe(edges: Range | null): string {
  return edges ? `${edges.min} to ${edges.max}`.replaceAll('-', '−') : 'auto'
}

export function formatSeconds(seconds: number): string {
  const round = (value: number) => Number(value.toPrecision(3))
  return seconds < 1 ? `${round(seconds * 1000)} ms` : `${round(seconds)} s`
}
