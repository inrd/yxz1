import { combine, createConstant, type IrExpression, type Share } from '../compiler/ir'

// The filters of `oversample`. Each stage doubles or halves the rate with a halfband filter: a windowed
// sinc, in which every second factor is 0, apart from the one in the middle. Like `sine.ts`, they consist
// only of IR operations that are exact or correctly rounded, so every backend gives the same bits.

/** How many samples each direction delays a signal, whatever the amount is. */
export const filterDelay = 16

/** Keeps the latest values of a signal, one per sample. */
export interface Line {
  /** The value from a whole number of samples ago, at least 1. */
  read: (time: number) => IrExpression
  /** Has to come after everything that reads the line. */
  write: (value: IrExpression) => void
}

export type CreateLine = (maximum: number) => Line

/**
 * The factors on each side of the middle, from there on, for every second value. The middle one is 0.5.
 * More of them make the filter steeper. All of them add up to 1, so that a constant value stays the same.
 */
type Halfband = readonly number[]

/**
 * The first stage has to be steep, because what it removes starts right above what can be heard: it is flat up to
 * 20 kHz at 48 kHz. For the others, there is nothing nearby. Together, they delay by a little less than `filterDelay`.
 */
const halfbands: readonly Halfband[] = [createHalfband(14, 7.5), createHalfband(4, 7), createHalfband(3, 5)]

/** Uses no function of JS that is not exact, so that the factors are the same everywhere. */
function createHalfband(count: number, beta: number): Halfband {
  const factors = Array.from({ length: count }, (_, i) => {
    const distance = 2 * i + 1
    const window = computeBessel(beta * Math.sqrt(1 - (distance / (2 * count)) ** 2))
    return ((i % 2 === 0 ? 1 : -1) / distance) * window
  })
  const sum = factors.reduce((sum, factor) => sum + factor)
  return factors.map((factor) => factor / sum / 4)
}

/** The modified Bessel function of the first kind of order 0, for the Kaiser window. */
function computeBessel(x: number): number {
  let sum = 1
  let term = 1
  for (let i = 1; i < 40; i++) {
    const ratio = x / 2 / i
    term *= ratio * ratio
    sum += term
  }
  return sum
}

/** How many steps of the highest rate are missing from the delay of the stages to `filterDelay`. */
function findPadding(amount: number): number {
  let padding = filterDelay * amount
  for (const [i, factors] of getStages(amount).entries()) padding -= getMiddle(factors) * (amount / 2 ** (i + 1))
  return padding
}

/** Those for a power of two, starting at the lowest rate. */
function getStages(amount: number): readonly Halfband[] {
  return halfbands.slice(0, Math.log2(amount))
}

/** How many values a filter delays by. */
function getMiddle(factors: Halfband): number {
  return 2 * factors.length - 1
}

/** Gives the values of a signal for the steps of this sample, in order. The amount is 2, 4 or 8. */
export function translateUpsample(value: IrExpression, amount: number, share: Share, createLine: CreateLine): IrExpression[] {
  let values = [share(value)]
  for (const factors of getStages(amount)) {
    const count = values.length * 2
    const middle = getMiddle(factors)
    const shift = middle + (count === amount ? findPadding(amount) : 0)
    values = withHistory(values, Math.ceil((shift + middle) / 2), createLine, (readAt) =>
      Array.from({ length: count }, (_, i) => {
        const center = i - shift
        // Every second value is there already.
        return share(isEven(center) ? readAt(center / 2) : translateSides(factors, 2, (distance) => readAt((center + distance) / 2)))
      }),
    )
  }
  return values
}

/** Gives the value of a signal for this sample, from those of its steps, in order and shared. */
export function translateDownsample(steps: readonly IrExpression[], share: Share, createLine: CreateLine): IrExpression {
  let values = steps
  for (const factors of getStages(steps.length).toReversed()) {
    const middle = getMiddle(factors)
    const shift = middle + (values.length === steps.length ? findPadding(steps.length) : 0)
    values = withHistory(values, shift + middle, createLine, (readAt) =>
      Array.from({ length: values.length / 2 }, (_, i) => {
        const center = 2 * i - shift
        const sides = translateSides(factors, 1, (distance) => readAt(center + distance))
        return share(combine('add', combine('multiply', readAt(center), createConstant(0.5)), sides))
      }),
    )
  }
  return values[0]!
}

/** The sum of the values around the middle of a filter, times its factors. Both sides have the same ones. */
function translateSides(factors: Halfband, gain: number, readAt: (distance: number) => IrExpression): IrExpression {
  return factors
    .map((factor, i) => combine('multiply', combine('add', readAt(-2 * i - 1), readAt(2 * i + 1)), createConstant(factor * gain)))
    .reduce((sum, product) => combine('add', sum, product))
}

/**
 * Lets a filter read the values of a signal by their position: from 0 on those of this sample, and below that
 * the ones before, down to `-reach`. There is a line for each of the values that a sample has.
 */
function withHistory(values: readonly IrExpression[], reach: number, createLine: CreateLine, filter: (readAt: (position: number) => IrExpression) => IrExpression[]): IrExpression[] {
  const count = values.length
  const lines = values.map(() => createLine(Math.ceil(reach / count)))
  const result = filter((position) => {
    if (position >= 0) return values[position]!
    const samples = Math.ceil(-position / count)
    return lines[position + samples * count]!.read(samples)
  })
  for (const [i, line] of lines.entries()) line.write(values[i]!)
  return result
}

function isEven(value: number): boolean {
  return value % 2 === 0
}
