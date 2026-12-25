import { combine, createConstant, type IrExpression, type Share } from '../compiler/ir'

// The other filters of `oversample`, which delay a signal as little as possible. In exchange, they delay high
// frequencies longer than low ones. Each stage is a halfband filter of two chains of allpasses, one for every
// second value. At the higher rate, both together remove what is above the middle.

/** What an allpass keeps from one value to the next. */
export interface AllpassState {
  read: IrExpression
  /** Has to come after everything that reads the state. */
  write: (value: IrExpression) => void
}

export type CreateAllpassState = () => AllpassState

/** The factors of the allpasses in each of the two chains. */
type Halfband = readonly [even: readonly number[], odd: readonly number[]]

/**
 * Elliptic halfbands, as numbers, because computing them takes functions that are not the same everywhere. All of
 * them remove about 96 dB. The first is flat up to 20 kHz at 44.1 kHz, and the others only have to remove what is
 * further up, so they are shorter.
 */
const halfbands: readonly Halfband[] = [
  [
    [0.047659511410584186, 0.34304720820299367, 0.6746785907232593, 0.9369924812480682],
    [0.17446136269081947, 0.5168968402311378, 0.8119810246801986],
  ],
  [[0.06687030230470327, 0.6763597685457587], [0.2756202830232181]],
  [[0.11191816543491542], [0.539763789136287]],
]

/** Gives the values of a signal for the steps of this sample, in order. The amount is 2, 4 or 8. */
export function translateLowLatencyUpsample(value: IrExpression, amount: number, share: Share, createState: CreateAllpassState): IrExpression[] {
  let values = [share(value)]
  for (const [even, odd] of getStages(amount)) {
    const [first, second] = [even, odd].map((factors) => translateAllpasses(values, factors, share, createState))
    values = first!.flatMap((value, i) => [value, second![i]!])
  }
  return values
}

/** Gives the value of a signal for this sample, from those of its steps, in order and shared. */
export function translateLowLatencyDownsample(steps: readonly IrExpression[], share: Share, createState: CreateAllpassState): IrExpression {
  let values = steps
  for (const [even, odd] of getStages(steps.length).toReversed()) {
    // The latest value goes through the chain that delays less.
    const later = translateAllpasses(values.filter((_, i) => i % 2 === 1), even, share, createState)
    const earlier = translateAllpasses(values.filter((_, i) => i % 2 === 0), odd, share, createState)
    values = later.map((value, i) => share(combine('multiply', combine('add', value, earlier[i]!), createConstant(0.5))))
  }
  return values[0]!
}

/** Those for a power of two, starting at the lowest rate. */
function getStages(amount: number): readonly Halfband[] {
  return halfbands.slice(0, Math.log2(amount))
}

/** Sends values that follow each other through a chain of allpasses. */
function translateAllpasses(values: readonly IrExpression[], factors: readonly number[], share: Share, createState: CreateAllpassState): readonly IrExpression[] {
  return factors.reduce((values, factor) => {
    const { read, write } = createState()
    let state = read
    const results = values.map((value) => {
      const result = share(combine('add', combine('multiply', value, createConstant(factor)), state))
      state = share(combine('subtract', value, combine('multiply', result, createConstant(factor))))
      return result
    })
    write(state)
    return results
  }, values)
}
