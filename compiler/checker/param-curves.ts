import { maxCurveBend, maxCurvePoints, type CurvePoint } from '../../runtime/abi'
import { createPoint, curveIdCount, layOutCurve } from '../../runtime/param-curves'
import { createConstant } from '../ir'
import { creators } from '../language-names'
import type { Call, Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describeItemCount, describeKind } from './messages'
import { findMemberExpression, type ObjectChecker, type OptionInfo } from './objects'
import { findItemExpression, noOptions, type ParamChecker, type ParamNumber } from './params'
import type { Reporter } from './reporter'
import type { SettingChecker } from './settings'
import type { TableChecker } from './tables'
import { isNumber, type Curve, type Value } from './values'

const creator = 'createParamCurve'

/** How messages name one. */
const kind = 'curve'

const marksOption: OptionInfo = { name: 'marks', isRequired: false, example: '[loopStart, loopEnd]' }
const marksExample = `{ ${marksOption.name}: ${marksOption.example} }`

/** A point as the code gives it. */
interface GivenPoint {
  numbers: ParamNumber[]
  expression: Expression
}

/**
 * Creates what checks `createParamCurve`. In the IR, it is three tables with params: the positions, the
 * heights and the bends. How a patch reads it is up to `curves.ts`.
 */
export function createParamCurveChecker(
  current: Place,
  { report }: Reporter,
  { infos, getFullName, evaluateNumber, evaluateNumbers, checkRange, takeIds, findParam }: ParamChecker,
  { checkOptions }: ObjectChecker,
  { createTable }: TableChecker,
  { findStart }: SettingChecker,
  { checkValue }: CodeChecker,
) {
  /** Null if there was an error. */
  function checkParamCurve(name: string, { args, span }: Call): Curve | null {
    const values = args.map(checkValue)
    const [min, max, list, options] = args
    if (!min || !max || !list || args.length > 4) {
      const hint = args.length > 4 ? `. Options can follow in braces, as in "${marksExample}"` : ''
      report(`"${creator}" takes the minimum, the maximum and the points, as in "${creators.get(creator)}"${hint}`, span)
      return null
    }
    const [minValue, maxValue] = [min, max].map((expression, i) => evaluateNumber(creator, name, values[i]!, expression))
    const given = checkPoints(name, values[2]!, list)
    const marks = options ? checkMarks(values[3]!, options) : []
    if (!minValue || !maxValue || !given || !marks) return null
    const range = checkRange(kind, minValue, maxValue, [], noOptions)
    if (!range || !checkNumbers(given, range)) return null
    // Turns -0 into 0.
    const findPoints = (value: Value, expression: Expression) => {
      const points = checkPoints(name, value, expression, 'useMachine')
      return points && checkNumbers(points, range) ? points : null
    }
    const points = (findStart(name, findPoints) ?? given).map(({ numbers: [position, height, bend] }): CurvePoint => createPoint(position!.value + 0, height!.value, bend?.value))
    const id = takeIds(curveIdCount)
    current.settings?.fixedNames.set(name, 'a curve, whose points')
    infos.push({ id, name: getFullName(name), min: range.min, max: range.max, points, ...(marks.length > 0 && { marks }) })

    const { positions, heights, bends } = layOutCurve(points)
    const createPart = (content: number[], firstId: number, min: number, max: number) =>
      createTable(name, { length: createConstant(content.length), content, isUndecided: false }, 'clamp', span, { firstId, min, max })
    const positionTable = createPart(positions, id, 0, 1)
    const heightTable = createPart(heights, id + positions.length, range.min, range.max)
    const bendTable = createPart(bends, id + positions.length + heights.length, -maxCurveBend, maxCurveBend)
    if (!positionTable || !heightTable || !bendTable) return null
    return { ...positionTable, kind, positions: positionTable.table, heights: heightTable.table, bends: bendTable.table }
  }

  /** The full names of the params that are marked. Leaves out those that the call of a machine sets, because the page has none for them. Null if there was an error. */
  function checkMarks(options: Value | null, expression: Expression): string[] | null {
    if (!options || !checkOptions(creator, [marksOption], options, expression) || options.kind !== 'object' || !options.isComplete) return null
    const list = options.members.get(marksOption.name)
    if (!list) return []
    const listExpression = findMemberExpression(expression, marksOption.name)
    if (list.kind !== 'list') {
      report(`The marks of a ${kind} have to be a list of params, as in "${marksExample}", not ${describeKind(list)}`, listExpression.span)
      return null
    }
    const names: string[] = []
    for (const [i, item] of list.items.entries()) {
      // Reported where it is.
      if (!item) return null
      if (current.paramLocals.has(item)) continue
      const { span } = findItemExpression(listExpression, i)
      const param = isNumber(item) ? findParam(item) : null
      if (!param || infos.some(({ name, isButton }) => name === param.name && isButton)) {
        report(`A mark of a ${kind} has to be a param with a range of numbers itself, with nothing computed from it, as in "${marksExample}"`, span)
        return null
      }
      if (param.min < 0 || param.max > 1) {
        report(`A mark is a position from 0 to 1, but "${param.name}" goes from ${param.min} to ${param.max}`, span)
        return null
      }
      names.push(param.name)
    }
    return names
  }

  /** The numbers of each point. `giver` is what messages name as the one that is given them. Null if there was an error. */
  function checkPoints(name: string, checked: Value | null, expression: Expression, giver = creator): GivenPoint[] | null {
    if (!checked) return null
    if (checked.kind !== 'list') {
      report(`The points of a ${kind} have to be a list with a list for each, as in "[[0, 0], [0.1, 1], [1, 0]]", not ${describeKind(checked)}`, expression.span)
      return null
    }
    const { items } = checked
    if (items.length < 2 || items.length > maxCurvePoints) {
      report(`A ${kind} can have from 2 to ${maxCurvePoints} points, not ${items.length}`, expression.span)
      return null
    }
    const points: GivenPoint[] = []
    for (const [i, point] of items.entries()) {
      // Reported where it is.
      if (!point) return null
      const pointExpression = findItemExpression(expression, i)
      const hint = expression.kind === 'list' ? '' : `. This happens at the point ${i}, counted from 0`
      if (point.kind !== 'list') {
        report(`A point of a ${kind} has to be a list with its position and its height, as in "[0.1, 1]", not ${describeKind(point)}${hint}`, pointExpression.span)
        return null
      }
      const { length } = point.items
      if (length < 2 || length > 3) {
        report(`A point of a ${kind} has a position, a height and at most a bend, as in "[0.1, 1]" or "[0.1, 1, 4]", but this one has ${describeItemCount(length)}${hint}`, pointExpression.span)
        return null
      }
      if (i === 0 && length > 2) {
        report('The first point cannot have a bend, because no segment leads to it', findItemExpression(pointExpression, 2).span)
        return null
      }
      const numbers = evaluateNumbers(giver, name, point, pointExpression)
      if (!numbers) return null
      points.push({ numbers, expression: pointExpression })
    }
    return points
  }

  /** Whether the points are in order and within their limits. */
  function checkNumbers(points: readonly GivenPoint[], { min, max }: { min: number; max: number }): boolean {
    let previous = 0
    for (const [i, { numbers }] of points.entries()) {
      const [position, height, bend] = numbers as [ParamNumber, ParamNumber, ParamNumber?]
      const fail = ({ span, hint = '' }: ParamNumber, problem: string) => {
        report(problem + hint, span)
        return false
      }
      const end = i === 0 ? 0 : i === points.length - 1 ? 1 : null
      if (end !== null && position.value !== end) return fail(position, `The ${end === 0 ? 'first' : 'last'} point of a ${kind} has to be at the position ${end}, not ${position.value}`)
      if (!(position.value >= previous && position.value <= 1)) {
        return fail(position, `The points of a ${kind} have to be in order, so this one has to be at a position from ${previous} to 1, not ${position.value}`)
      }
      if (!(height.value >= min && height.value <= max)) return fail(height, `The height of a point has to be from ${min} to ${max}, not ${height.value}`)
      if (bend && Math.abs(bend.value) > maxCurveBend) return fail(bend, `The bend of a segment has to be from -${maxCurveBend} to ${maxCurveBend}, not ${bend.value}`)
      previous = position.value
    }
    return true
  }

  return { checkParamCurve }
}
