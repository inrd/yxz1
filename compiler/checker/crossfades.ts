import { translateAmounts, translateMix, type Memory } from '../../runtime/memory'
import { isFixed } from '../constants'
import { createConstant, type IrExpression } from '../ir'
import type { Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import type { ListChecker } from './lists'
import type { Selection } from './selectors'
import type { ShapeChecker } from './shapes'
import type { ValueTracker } from './value-tracker'
import type { Value } from './values'

/** How many expressions the amount of a signal takes if it is written by hand, as in `smooth(source == 'low', time)`. */
const expressionsPerAmount = 5

export type CrossfadeChecker = ReturnType<typeof createCrossfadeChecker>

/** Creates what checks calls of `crossfade`, which picks like an index in brackets, but fades to what it picks. */
export function createCrossfadeChecker(
  current: Place,
  { shareValue }: ValueTracker,
  { pickItem }: ListChecker,
  { pickValue }: ShapeChecker,
  { checkValue, checkExpression }: CodeChecker,
) {
  /** Takes the right number of values, and `checkTime` reports a time that is not fixed. Null if there was an error. */
  function checkCrossfade(args: readonly Expression[], memory: Memory, checkTime: (time: IrExpression) => boolean): Value | null {
    const [signals, index, timing] = args as [Expression, Expression, Expression]
    const owner = checkValue(signals)
    const indexValue = checkValue(index)
    const checkedTime = checkExpression(timing)
    const time = checkedTime && checkTime(checkedTime) ? checkedTime : null
    // Without the time, there can still be errors in the rest.
    const value = owner && pickItem(owner, signals, index, indexValue, signals.span, (selection) => fade(selection, time ?? createConstant(0), memory))
    return time && value
  }

  /** Null if there was an error. */
  function fade({ picker, candidates, position, getNumber, getResultParts }: Selection, time: IrExpression, memory: Memory): Value | null {
    const base = {
      canPickSymbols: false,
      start: '"crossfade" can only fade between',
      getResultExample: (call: string, position: number) => {
        const { values, index } = getResultParts(call, position)
        return `crossfade(${values}, ${index}, time)`
      },
    }
    // It never changes, so there is nothing to fade.
    if (isFixed(position) || candidates.length === 1) return pickValue({ ...picker, ...base }, candidates)
    if (current.callSpan || current.passes.length > 0) current.insertedExpressions += candidates.length * expressionsPerAmount
    // Computed once for all numbers of an object or a list.
    const amounts = translateAmounts(getNumber(), candidates.length, time, shareValue, memory)
    return pickValue({ ...base, pickNumber: (numbers) => translateMix(numbers, amounts) }, candidates)
  }

  return { checkCrossfade }
}
