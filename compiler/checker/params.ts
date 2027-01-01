import type { ParamInfo, RangeParam } from '../../runtime/abi'
import { countSteps, getStepValue, isOnStep } from '../../runtime/params'
import type { Span } from '../diagnostics'
import type { IrExpression, IrParam } from '../ir'
import { creators } from '../language-names'
import type { SimpleExpression } from '../patch-builder'
import type { Call, Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describeChoices, describeKind, describePath } from './messages'
import { findMemberExpression, type ObjectChecker, type OptionInfo } from './objects'
import type { Reporter } from './reporter'
import type { SettingChecker } from './settings'
import type { ValueTracker } from './value-tracker'
import type { ChoiceValue, ListValue, ObjectValue, Value } from './values'

/** What `createParam` can take in braces after its other values. */
const rangeOptions: OptionInfo[] = [
  { name: 'mid', isRequired: false, example: '1' },
  { name: 'step', isRequired: false, example: '1' },
]

/** What all of them can take there too, also with choices. */
const randomizeOption: OptionInfo = { name: 'randomize', isRequired: false, example: '0' }

/** What `createParam` can take in braces instead of its other values. */
const choiceOptions: OptionInfo[] = [
  { name: 'choices', isRequired: true, example: "['sine', 'saw']" },
  { name: 'default', isRequired: false, example: "'saw'" },
  randomizeOption,
]

export const choiceExample = "const wave = createParam({ choices: ['sine', 'saw'] });"

/** A constant number that a param is created with. */
export interface ParamNumber {
  value: number
  span: Span
  /** For the end of messages about it, if the span does not tell which number it is. */
  hint?: string
}

/** What all params with a range can take in braces. */
const numberOptions = [...rangeOptions, randomizeOption]

/** The options that are numbers, by name. */
type ParamNumbers = ReadonlyMap<string, ParamNumber>

export type ParamRange = Pick<RangeParam, 'min' | 'max' | 'mid' | 'step'>

export const noOptions: ParamNumbers = new Map()

export type ParamChecker = ReturnType<typeof createParamChecker>

/** Creates what checks the params of the patch and its machines, and collects those that the call of a machine does not set. */
export function createParamChecker(
  current: Place,
  { report }: Reporter,
  { requireNumber, evaluateCreatorValue }: ValueTracker,
  { checkOptions }: ObjectChecker,
  { findSetting, setRange, setButton, setChoice, findRangeStart, findChoiceStart, rejectButtonStart }: SettingChecker,
  { checkValue }: CodeChecker,
) {
  /** With the name of the instance in front for those of a machine. */
  const infos: ParamInfo[] = []
  /** Those that are not in tables. */
  const irParams: IrParam[] = []
  let nextId = 0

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

  /** A number that is 1 while the button is held, and 0 otherwise. Null if there was an error. */
  function checkButton(name: string, { args, span }: Call): SimpleExpression | null {
    args.forEach(checkValue)
    if (args.length > 0) {
      report(`"createButton" takes no values, as in "${creators.get('createButton')}"`, span)
      return null
    }
    const setting = findSetting(name)
    if (setting) return setButton(name, setting)
    rejectButtonStart(name)
    const id = takeIds(1)
    infos.push({ id, name: getFullName(name), isButton: true })
    return addIrParam({ id, min: 0, max: 1, default: 0 })
  }

  /** Null if there was an error. */
  function checkRangeParam(name: string, args: Expression[], values: (Value | null)[], span: Span): SimpleExpression | null {
    const [min, max, initial, options] = args
    if (!min || !max || !initial || args.length > 4) {
      const hint = args.length > 4 ? '. Options can follow in braces, as in "{ mid: 0.1 }"' : ''
      report(`"createParam" takes the minimum, the maximum and the default, as in "${creators.get('createParam')}"${hint}`, span)
      return null
    }
    const numbers = [min, max, initial].map((expression, i) => evaluateNumber('createParam', name, values[i]!, expression))
    const optionValues = options ? checkRangeOptions('createParam', name, values[3]!, options) : noOptions
    if (!numbers.every((number) => number !== null)) return null
    const [minValue, maxValue, defaultValue] = numbers as [ParamNumber, ParamNumber, ParamNumber]
    const range = checkRange('param', minValue, maxValue, [defaultValue], optionValues)
    if (!range) return null
    const { min: low, max: high, ...curve } = range
    const info = { name: getFullName(name), min: low, max: high, default: defaultValue.value, ...curve, ...describeRandomize(optionValues) }
    const setting = findSetting(name)
    if (setting) return setRange(name, info, setting)
    const start = findRangeStart(name, info, defaultValue.value)
    const id = takeIds(1)
    infos.push({ id, ...info, default: start })
    return addIrParam({ id, min: low, max: high, default: start })
  }

  /** A value that has to be a constant number, and where it is given. Null if there was an error. */
  function evaluateNumber(creator: string, name: string, checked: Value | null, expression: Expression, hint?: string): ParamNumber | null {
    const number = requireNumber(checked, expression)
    const value = number && evaluateCreatorValue(creator, name, number, expression.span, hint)
    return typeof value === 'number' ? { value, span: expression.span, hint } : null
  }

  /** The constant numbers in a list. Null if there was an error. */
  function evaluateNumbers(creator: string, name: string, { items }: ListValue, expression: Expression): ParamNumber[] | null {
    const path = describePath(expression)
    const numbers = items.map((item, i) => {
      if (expression.kind === 'list') return evaluateNumber(creator, name, item!, expression.items[i]!)
      const hint = `. This happens at ${path ? `"${path}[${i}]"` : `item ${i} of the list`}`
      return evaluateNumber(creator, name, item!, findItemExpression(expression, i), hint)
    })
    return numbers.every((number) => number !== null) ? numbers : null
  }

  /** The symbols in a list, which have to be different. `kind` is how messages name one. Null if there was an error. */
  function checkNames(kind: string, { items }: ListValue, expression: Expression): string[] | null {
    const names: string[] = []
    for (const [i, item] of items.entries()) {
      // Reported where it is.
      if (!item) return null
      const { span } = findItemExpression(expression, i)
      if (item.kind !== 'symbol') {
        report(`A ${kind} has to be a symbol, which is a name in quotes, not ${describeKind(item)}`, span)
        return null
      }
      if (names.includes(item.name)) {
        report(`There already is a ${kind} '${item.name}'`, span)
        return null
      }
      names.push(item.name)
    }
    return names
  }

  /** The values of `mid`, `step` and `randomize` that are given in the options. Null if there was an error. Leaves out the other options, of which `others` tells what they can be. */
  function checkRangeOptions(creator: string, name: string, options: Value | null, expression: Expression, others: OptionInfo[] = []): ParamNumbers | null {
    if (!options || !checkOptions(creator, [...numberOptions, ...others], options, expression) || options.kind !== 'object') return null
    const values = new Map<string, ParamNumber>()
    const members = [...options.members].filter(([option]) => numberOptions.some(({ name }) => name === option))
    for (const [option, member] of members) {
      const value = evaluateNumber(creator, name, member, findMemberExpression(expression, option))
      if (value && (option !== randomizeOption.name || checkRandomize(value))) values.set(option, value)
    }
    return values.size === members.length ? values : null
  }

  /** Whether the value of `randomize` is one that it can have. */
  function checkRandomize({ value, span }: ParamNumber): boolean {
    if (value === 0 || value === 1) return true
    report(`"randomize" has to be 0, so that Randomize leaves the param alone at first, or 1, not ${value}`, span)
    return false
  }

  /** Checks whether all numbers of a param fit together. `kind` is how messages name it. Null if there was an error, also if the options had one. */
  function checkRange(kind: string, { value: min, span: minSpan }: ParamNumber, { value: max, span: maxSpan }: ParamNumber, defaults: ParamNumber[], options: ParamNumbers | null): ParamRange | null {
    if (min >= max) {
      report(`The minimum of a ${kind} has to be less than its maximum, but ${min} is not less than ${max}`, { start: minSpan.start, end: maxSpan.end })
      return null
    }
    const outside = defaults.find(({ value }) => value < min || value > max)
    if (outside) {
      report(`The default of a ${kind} has to be from ${min} to ${max}, not ${outside.value}${outside.hint ?? ''}`, outside.span)
      return null
    }
    if (!options) return null
    const mid = options.get('mid')
    const midProblem = mid && findMidProblem(kind, min, max, mid.value)
    if (midProblem) report(midProblem, mid.span)
    const step = options.get('step')
    const stepProblem = step && findStepProblem(kind, min, max, defaults, step.value)
    if (stepProblem) report(stepProblem, step.span)
    if (midProblem || stepProblem) return null
    return { min, max, ...(mid && { mid: mid.value }), ...(step && { step: step.value }) }
  }

  /** How a param is named outside of the code, where those of all machines are together. */
  function getFullName(name: string): string {
    return current.namePrefix + name
  }

  /** The first of as many ids in a row as are needed, for `setParam`. */
  function takeIds(count: number): number {
    const id = nextId
    nextId += count
    return id
  }

  function addIrParam(param: IrParam): SimpleExpression {
    return { kind: 'param', type: 'sample', param: irParams.push(param) - 1 }
  }

  /** The param that an expression is, with nothing computed from it. Null if it is something else. */
  function findParam(expression: IrExpression): Pick<IrParam, 'min' | 'max'> & { name: string } | null {
    if (expression.kind !== 'param') return null
    const { id, min, max } = irParams[expression.param]!
    return { name: infos.find((info) => 'id' in info && info.id === id)!.name, min, max }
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
    const choices = checkNames('choice', list, listExpression)
    if (!choices) return null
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
    const randomize = options.members.get(randomizeOption.name)
    const randomizeValue = randomize && evaluateNumber('createParam', name, randomize, findMemberExpression(expression, randomizeOption.name))
    if (randomizeValue === null || (randomizeValue && !checkRandomize(randomizeValue))) return null
    const setting = findSetting(name)
    if (setting) return setChoice(name, choices, setting)
    const start = findChoiceStart(name, choices, number)
    const id = takeIds(1)
    infos.push({ id, name: getFullName(name), choices, default: start, ...describeRandomize(new Map(randomizeValue && [[randomizeOption.name, randomizeValue]])) })
    return { kind: 'choice', name, choices, number: addIrParam({ id, min: 0, max: choices.length - 1, default: start }) }
  }

  return { infos, irParams, getFullName, checkParam, checkButton, findParam, evaluateNumber, evaluateNumbers, checkNames, checkRangeOptions, checkRange, takeIds }
}

/** What the page gets to know about `randomize`, which is nothing if it is left out or 1. */
export function describeRandomize(options: ParamNumbers | null): Pick<RangeParam, 'isRandomizeOff'> {
  return options?.get(randomizeOption.name)?.value === 0 ? { isRandomizeOff: true } : {}
}

/** What gives an item of a list: its own expression if that is there in brackets, otherwise one that reads it. */
export function findItemExpression(list: Expression, position: number): Expression {
  if (list.kind === 'list') return list.items[position]!
  const { span } = list
  return { kind: 'item', receiver: list, index: { kind: 'number', value: position, span }, span }
}

/** What is wrong with the `mid` of a param. Null if it is right. */
function findMidProblem(kind: string, min: number, max: number, mid: number): string | null {
  if (mid > min && mid < max) return null
  return `The mid of a ${kind} has to be between its minimum and its maximum, so above ${min} and below ${max}, not ${mid}`
}

/** The values on the steps below and above another one. */
export function findStepsAround(min: number, step: number, value: number): [number, number] {
  const index = Math.floor(countSteps(min, step, value))
  return [getStepValue(min, step, index), getStepValue(min, step, index + 1)]
}

/** What is wrong with the `step` of a param. Null if it is right. */
function findStepProblem(kind: string, min: number, max: number, defaults: readonly ParamNumber[], step: number): string | null {
  const range = max - min
  // Both can have rounding errors.
  if (!(step > 0 && step <= range * (1 + 1e-9))) {
    return `The step of a ${kind} has to be above 0 and at most ${Number(range.toPrecision(12))}, the distance from its minimum to its maximum, not ${step}`
  }
  if (range / step > Number.MAX_SAFE_INTEGER) return `A step of ${step} is too small for a range from ${min} to ${max}`
  const values = [{ name: 'maximum', value: max, hint: '' }, ...defaults.map(({ value, hint = '' }) => ({ name: 'default', value, hint }))]
  for (const { name, value, hint } of values) {
    if (isOnStep(min, max, step, value)) continue
    const [below, above] = findStepsAround(min, step, value)
    return `With a step of ${step}, the ${name} of the ${kind} has to be ${below} or ${above}, not ${value}${hint}`
  }
  return null
}
