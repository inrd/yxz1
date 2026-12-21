import { maxTableParamItems, type RangeParam } from '../../runtime/abi'
import { createConstant } from '../ir'
import { creators } from '../language-names'
import type { Call, Expression } from '../syntax'
import type { CodeChecker } from './context'
import { describeItemCount, describeKind, describePath } from './messages'
import { noOptions, type ParamChecker, type ParamNumber } from './params'
import type { Reporter } from './reporter'
import { endsOption, type TableChecker } from './tables'
import { isNumber, type Table, type Value } from './values'

const creator = 'createParamTable'

/** How messages name one. */
const kind = 'param table'

/**
 * Creates what checks `createParamTable`. For the patch, it gives a table that it can only read. From
 * outside, each item is a param of its own.
 */
export function createParamTableChecker(
  { report }: Reporter,
  { infos, evaluateNumber, checkRangeOptions, checkRange, takeIds }: ParamChecker,
  { checkEnds, createTable }: TableChecker,
  { checkValue }: CodeChecker,
) {
  /** Null if there was an error. */
  function checkParamTable(name: string, { args, span }: Call): Table | null {
    const values = args.map(checkValue)
    const [count, min, max, initial, options] = args
    if (!count || !min || !max || !initial || args.length > 5) {
      const hint = args.length > 5 ? '. Options can follow in braces, as in "{ step: 1 }"' : ''
      report(`"${creator}" takes the number of sliders, the minimum, the maximum and the default, as in "${creators.get(creator)}"${hint}`, span)
      return null
    }
    const length = checkCount(name, values[0]!, count)
    const [minValue, maxValue] = [min, max].map((expression, i) => evaluateNumber(creator, name, values[i + 1]!, expression))
    const defaults = checkDefaults(name, length, values[3]!, initial)
    const optionValues = options ? checkRangeOptions(creator, name, values[4]!, options, [endsOption]) : noOptions
    // Only once it is known that it is an object with the right members.
    const ends = options && optionValues ? checkEnds(creator, values[4]!, options) : 'wrap'
    if (length === null || !minValue || !maxValue || !defaults) return null
    const range = checkRange(kind, minValue, maxValue, defaults, optionValues)
    if (!range || !ends) return null
    const numbers = Array.from({ length }, (_, i) => defaults[defaults.length === 1 ? 0 : i]!.value)
    const { min: low, max: high, ...curve } = range
    const firstId = takeIds(length)
    const items = numbers.map((value, i): RangeParam => ({ id: firstId + i, name: `${name} ${i}`, min: low, max: high, default: value, ...curve }))
    infos.push({ name, items })
    return createTable(name, { length: createConstant(length), content: numbers, isUndecided: false }, ends, span, { firstId, min: low, max: high })
  }

  /** The number of sliders. Null if there was an error. */
  function checkCount(name: string, checked: Value | null, expression: Expression): number | null {
    const count = evaluateNumber(creator, name, checked, expression)?.value ?? null
    if (count === null || (Number.isInteger(count) && count >= 1 && count <= maxTableParamItems)) return count
    report(`The number of sliders has to be a whole number from 1 to ${maxTableParamItems}, not ${count}`, expression.span)
    return null
  }

  /** The default of each slider, or a single one for all of them. The count is null if it is not known because of an error. Null if there was one here. */
  function checkDefaults(name: string, count: number | null, checked: Value | null, expression: Expression): ParamNumber[] | null {
    if (!checked) return null
    if (checked.kind !== 'list') {
      if (isNumber(checked)) {
        const number = evaluateNumber(creator, name, checked, expression)
        return number && [number]
      }
      report(`The default of a ${kind} has to be a number for all sliders, or a list with one for each, not ${describeKind(checked)}`, expression.span)
      return null
    }
    const { items } = checked
    if (count !== null && items.length !== count) {
      report(`The list has to have one default for each slider, but it has ${describeItemCount(items.length)} for ${count === 1 ? '1 slider' : `${count} sliders`}`, expression.span)
      return null
    }
    const path = describePath(expression)
    const numbers = items.map((item, i) => {
      if (expression.kind === 'list') return evaluateNumber(creator, name, item!, expression.items[i]!)
      const index: Expression = { kind: 'number', value: i, span: expression.span }
      const hint = `. This happens at ${path ? `"${path}[${i}]"` : `item ${i} of the list`}`
      return evaluateNumber(creator, name, item!, { kind: 'item', receiver: expression, index, span: expression.span }, hint)
    })
    return numbers.every((number) => number !== null) ? numbers : null
  }

  return { checkParamTable }
}
