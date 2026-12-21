import type { ChoiceParam, RangeParam } from '../../runtime/abi'
import { countSteps, getStepValue, isOnStep } from '../../runtime/params'
import type { Span } from '../diagnostics'
import type { IrParam } from '../ir'
import { creators } from '../language-names'
import type { SimpleExpression } from '../patch-builder'
import type { Call, Expression } from '../syntax'
import type { CodeChecker } from './context'
import { describeChoices, describeKind } from './messages'
import { findMemberExpression, type ObjectChecker, type OptionInfo } from './objects'
import type { Reporter } from './reporter'
import type { ValueTracker } from './value-tracker'
import type { ChoiceValue, ObjectValue, Value } from './values'

/** What `createParam` can take in braces after its other values. */
const rangeOptions: OptionInfo[] = [
  { name: 'mid', isRequired: false, example: '1' },
  { name: 'step', isRequired: false, example: '1' },
]

/** What `createParam` can take in braces instead of its other values. */
const choiceOptions: OptionInfo[] = [
  { name: 'choices', isRequired: true, example: "['sine', 'saw']" },
  { name: 'default', isRequired: false, example: "'saw'" },
]

export const choiceExample = "const wave = createParam({ choices: ['sine', 'saw'] });"

/** The value of an option that has to be a constant number. */
interface OptionValue {
  value: number
  span: Span
}

const noOptions: ReadonlyMap<string, OptionValue> = new Map()

/** Creates what checks the params of the patch, and collects them. */
export function createParamChecker(
  { report }: Reporter,
  { requireNumber, evaluateCreatorValue }: ValueTracker,
  { checkOptions }: ObjectChecker,
  { checkValue }: CodeChecker,
) {
  /** The id of each is its index. */
  const infos: Array<RangeParam | ChoiceParam> = []

  /** Null if there was an error. */
  function checkParam(name: string, { args, span }: Call): SimpleExpression | ChoiceValue | null {
    const values = args.map(checkValue)
    const hasChoices = values.map((value) => value?.kind === 'object' && value.members.has('choices'))
    if (values[0]?.kind === 'object' && args.length === 1) {
      if (hasChoices[0]) return checkChoiceParam(name, values[0], args[0]!)
      report(`"createParam" takes either a range of numbers, as in "${creators.get('createParam')}", or choices, as in "${choiceExample}"`, span)
      return null
    }
    if (hasChoices.includes(true)) {
      report(`A param has either a range of numbers or choices. With choices, the braces are all that "createParam" takes, as in "${choiceExample}"`, span)
      return null
    }
    return checkRangeParam(name, args, values, span)
  }

  /** Null if there was an error. */
  function checkRangeParam(name: string, args: Expression[], values: (Value | null)[], span: Span): SimpleExpression | null {
    const [min, max, initial, options] = args
    if (!min || !max || !initial || args.length > 4) {
      const hint = args.length > 4 ? '. Options can follow in braces, as in "{ mid: 0.1 }"' : ''
      report(`"createParam" takes the minimum, the maximum and the default, as in "${creators.get('createParam')}"${hint}`, span)
      return null
    }
    const numbers = [min, max, initial].map((expression, i) => {
      const number = requireNumber(values[i]!, expression)
      return number && evaluateCreatorValue('createParam', name, number, expression.span)
    })
    const optionValues = options ? checkRangeOptions(name, values[3]!, options) : noOptions
    if (!numbers.every((value) => typeof value === 'number')) return null
    const [minValue, maxValue, defaultValue] = numbers as [number, number, number]
    if (minValue >= maxValue) {
      report(
        `The minimum of a param has to be less than its maximum, but ${minValue} is not less than ${maxValue}`,
        { start: min.span.start, end: max.span.end },
      )
      return null
    }
    if (defaultValue < minValue || defaultValue > maxValue) {
      report(`The default of a param has to be from ${minValue} to ${maxValue}, not ${defaultValue}`, initial.span)
      return null
    }
    if (!optionValues) return null
    const id = infos.length
    const param: RangeParam = { id, name, min: minValue, max: maxValue, default: defaultValue }
    const mid = optionValues.get('mid')
    const midProblem = mid && findMidProblem(param, mid.value)
    if (midProblem) report(midProblem, mid.span)
    const step = optionValues.get('step')
    const stepProblem = step && findStepProblem(param, step.value)
    if (stepProblem) report(stepProblem, step.span)
    if (midProblem || stepProblem) return null
    if (mid) param.mid = mid.value
    if (step) param.step = step.value
    infos.push(param)
    return { kind: 'param', type: 'sample', param: id }
  }

  /** The values of the options of a param that are given, and where. Null if there was an error. */
  function checkRangeOptions(name: string, options: Value | null, expression: Expression): ReadonlyMap<string, OptionValue> | null {
    if (!options || !checkOptions('createParam', rangeOptions, options, expression) || options.kind !== 'object') return null
    const values = new Map<string, OptionValue>()
    for (const [option, member] of options.members) {
      const memberExpression = findMemberExpression(expression, option)
      const number = requireNumber(member, memberExpression)
      const value = number && evaluateCreatorValue('createParam', name, number, memberExpression.span)
      if (typeof value === 'number') values.set(option, { value, span: memberExpression.span })
    }
    return values.size === options.members.size ? values : null
  }

  /** Null if there was an error. */
  function checkChoiceParam(name: string, options: ObjectValue, expression: Expression): ChoiceValue | null {
    const misplaced = rangeOptions.find(({ name }) => options.members.has(name))
    if (misplaced) {
      report(`"${misplaced.name}" is only for params with a range of numbers, not for choices`, findMemberExpression(expression, misplaced.name).span)
      return null
    }
    if (!checkOptions('createParam', choiceOptions, options, expression) || !options.isComplete) return null
    const list = options.members.get('choices')!
    const listExpression = findMemberExpression(expression, 'choices')
    if (list.kind !== 'list') {
      report('The choices of a param have to be a list of symbols, as in "[\'sine\', \'saw\']"', listExpression.span)
      return null
    }
    const choices: string[] = []
    const getSpan = (i: number) => ((listExpression.kind === 'list' && listExpression.items[i]) || listExpression).span
    for (const [i, item] of list.items.entries()) {
      if (item!.kind !== 'symbol') {
        report(`A choice has to be a symbol, which is a name in quotes, not ${describeKind(item!)}`, getSpan(i))
        return null
      }
      const span = getSpan(i)
      if (choices.includes(item.name)) {
        report(`There already is a choice '${item.name}'`, span)
        return null
      }
      choices.push(item.name)
    }
    if (choices.length < 2) {
      report('A param needs at least two choices', listExpression.span)
      return null
    }
    const initial = options.members.get('default') ?? { kind: 'symbol', name: choices[0]! }
    const number = initial.kind === 'symbol' ? choices.indexOf(initial.name) : -1
    if (number < 0) {
      const { span } = findMemberExpression(expression, 'default')
      const actual = initial.kind === 'symbol' ? `'${initial.name}'` : describeKind(initial)
      report(`The default of a param with choices has to be one of them, not ${actual}. ${describeChoices(choices)}`, span)
      return null
    }
    const id = infos.length
    infos.push({ id, name, choices, default: number })
    return { kind: 'choice', name, choices, number: { kind: 'param', type: 'sample', param: id } }
  }

  return { infos, checkParam }
}

export function translateParam(param: RangeParam | ChoiceParam): IrParam {
  const { id, default: initial } = param
  return param.choices
    ? { id, min: 0, max: param.choices.length - 1, default: initial }
    : { id, min: param.min, max: param.max, default: initial }
}

/** What is wrong with the `mid` of a param. Null if it is right. */
function findMidProblem({ min, max }: RangeParam, mid: number): string | null {
  if (mid > min && mid < max) return null
  return `The mid of a param has to be between its minimum and its maximum, so above ${min} and below ${max}, not ${mid}`
}

/** What is wrong with the `step` of a param. Null if it is right. */
function findStepProblem({ min, max, default: initial }: RangeParam, step: number): string | null {
  const range = max - min
  // Both can have rounding errors.
  if (!(step > 0 && step <= range * (1 + 1e-9))) {
    return `The step of a param has to be above 0 and at most ${Number(range.toPrecision(12))}, the distance from its minimum to its maximum, not ${step}`
  }
  if (range / step > Number.MAX_SAFE_INTEGER) return `A step of ${step} is too small for a range from ${min} to ${max}`
  for (const [name, value] of [['maximum', max], ['default', initial]] as const) {
    if (isOnStep(min, max, step, value)) continue
    const index = Math.floor(countSteps(min, step, value))
    const [below, above] = [getStepValue(min, step, index), getStepValue(min, step, index + 1)]
    return `With a step of ${step}, the ${name} of the param has to be ${below} or ${above}, not ${value}`
  }
  return null
}
