import { pickValue } from '../machines/pick-params'
import type { RangeParam } from '../runtime/abi'
import { getPosition, isToggle } from '../runtime/params'
import { turnTo } from './param-values'

/** Something that the menu of a row does to all of its values at once. */
export interface RowOperation {
  name: string
  /** Gives each item its new value. `random` gives numbers from 0 up to 1. */
  apply: (items: readonly RangeParam[], values: readonly number[], random: () => number) => number[]
}

/** Draws a shape in place of what the row had. `getPlace` gives the position of an item on its travel, from 0 to 1. */
function createShape(name: string, getPlace: (index: number, count: number) => number): RowOperation {
  return { name, apply: (items) => items.map((item, i) => turnTo(item, getPlace(i, items.length))) }
}

const random: RowOperation = { name: 'Random', apply: (items, _, random) => items.map((item) => pickValue(item, random())) }

const sliderShapes: readonly RowOperation[] = [
  // From one end to the other.
  createShape('Ramp up', (i, count) => i / Math.max(count - 1, 1)),
  createShape('Ramp down', (i, count) => 1 - i / Math.max(count - 1, 1)),
  // A whole period, so that it goes on smoothly when the row starts again.
  createShape('Triangle', (i, count) => 1 - Math.abs(1 - (2 * i) / count)),
  createShape('Sine', (i, count) => 0.5 + 0.5 * Math.sin((2 * Math.PI * i) / count)),
  createShape('Maximum', () => 1),
  createShape('Center', () => 0.5),
  createShape('Minimum', () => 0),
  random,
]

const toggleShapes: readonly RowOperation[] = [createShape('All on', () => 1), createShape('All off', () => 0), random]

/** The items of a row have the same range, so each can take the value of any other. */
const changes: readonly RowOperation[] = [
  { name: 'Shift left', apply: (_, values) => [...values.slice(1), ...values.slice(0, 1)] },
  { name: 'Shift right', apply: (_, values) => [...values.slice(-1), ...values.slice(0, -1)] },
  { name: 'Reverse', apply: (_, values) => values.toReversed() },
  { name: 'Invert', apply: (items, values) => items.map((item, i) => turnTo(item, 1 - getPosition(item, values[i]!))) },
  // The first half is the longer one if the number is odd.
  { name: 'Repeat half', apply: (_, values) => values.map((_, i) => values[i % Math.ceil(values.length / 2)]!) },
  { name: 'Palindrome', apply: (_, values) => values.map((_, i) => values[Math.min(i, values.length - 1 - i)]!) },
  { name: 'Shuffle', apply: (_, values, random) => shuffle(values, random) },
]

/** How far Vary moves a slider at most, as a part of its travel. */
const maxVariation = 0.1

const sliderChanges: readonly RowOperation[] = [
  ...changes,
  { name: 'Sort', apply: (_, values) => values.toSorted((a, b) => a - b) },
  { name: 'Smooth', apply: smooth },
  {
    name: 'Vary',
    apply: (items, values, random) =>
      items.map((item, i) => {
        // Far enough to reach the next step, if there are only a few.
        const reach = Math.max(maxVariation, (item.step ?? 0) / (item.max - item.min))
        return turnTo(item, getPosition(item, values[i]!) + (2 * random() - 1) * reach)
      }),
  },
]

const toggleChanges: readonly RowOperation[] = [
  ...changes,
  { name: 'Euclidean', apply: (_, values) => spread(values.filter((value) => value === 1).length, values.length) },
  {
    name: 'Vary',
    // Always some of them, so that each press does something.
    apply(_, values, random) {
      const flipped = shuffle([...values.keys()], random).slice(0, Math.max(Math.round(values.length / 8), 1))
      return values.map((value, i) => (flipped.includes(i) ? 1 - value : value))
    },
  },
]

/** What makes sense for a row: first what replaces its values, then what starts from them. */
export function listOperations(items: readonly RangeParam[]): [shapes: readonly RowOperation[], changes: readonly RowOperation[]] {
  return items.every(isToggle) ? [toggleShapes, toggleChanges] : [sliderShapes, sliderChanges]
}

/** Applies an operation to the values that have an item, and keeps those behind them. */
export function applyOperation({ apply }: RowOperation, items: readonly RangeParam[], values: readonly number[], random: () => number = Math.random): number[] {
  return [...apply(items, values.slice(0, items.length), random), ...values.slice(items.length)]
}

/** Moves each slider toward those next to it. The ends are next to each other, because the row starts again. */
function smooth(items: readonly RangeParam[], values: readonly number[]): number[] {
  const positions = items.map((item, i) => getPosition(item, values[i]!))
  return items.map((item, i) => turnTo(item, (positions.at(i - 1)! + 2 * positions[i]! + positions[(i + 1) % positions.length]!) / 4))
}

/** Spreads hits as evenly as possible, in the same way as `euclid` of `std_seq`. */
function spread(hits: number, length: number): number[] {
  return Array.from({ length }, (_, i) => Number((i * hits) % length < hits))
}

function shuffle(values: readonly number[], random: () => number): number[] {
  const shuffled = [...values]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const other = Math.floor(random() * (i + 1))
    ;[shuffled[i], shuffled[other]] = [shuffled[other]!, shuffled[i]!]
  }
  return shuffled
}
