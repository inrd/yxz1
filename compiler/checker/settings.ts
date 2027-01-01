import { getStepScale, isOnStep, limitValue, type Range } from '../../runtime/params'
import { evaluateConstant } from '../constants'
import { createError, type Diagnostic } from '../diagnostics'
import { combine, createConstant, createUnary, type IrExpression } from '../ir'
import type { SimpleExpression } from '../patch-builder'
import type { Port } from '../ports'
import type { Expression } from '../syntax'
import type { Place } from './context'
import { describeChoices, describeKind, describeSymbols } from './messages'
import { findMemberExpression } from './objects'
import { findStepsAround, type ParamNumber, type ParamRange } from './params'
import { chooseByChoice } from './selectors'
import { isNumber, type ChoiceValue, type StartValues, type Value } from './values'

/** What the call of a machine sets its params to, and what is found out about these while its code is checked. */
export interface Settings {
  /** How messages name the machine. */
  path: string
  /** The inputs with names, which are set next to the params. Null if they have numbers, or if there are none. */
  inputPorts: readonly Port[] | null
  /** By the names of the params. Without what the call sets inputs to. */
  values: ReadonlyMap<string, Value>
  /** The names of all params that a call can set. */
  names: string[]
  /** The names of those that it cannot set, with how messages name what they are. */
  fixedNames: Map<string, string>
  /** What is wrong with the values, by the name of the param. */
  problems: Map<string, string>
  /** What the knobs start at that the call does not set. */
  starts: StartValues | null
  /** The names of all params that can start at something and are not set by the call. */
  startNames: string[]
  /** What is wrong with a single number or symbol. What is wrong with a list is reported right away. */
  startProblems: Map<string, string>
}

export function createSettings(path: string, inputPorts: readonly Port[] | null, members: ReadonlyMap<string, Value>, starts: StartValues | null): Settings {
  const values = new Map([...members].filter(([name]) => !inputPorts?.some((port) => port.name === name)))
  return { path, inputPorts, values, names: [], fixedNames: new Map(), problems: new Map(), starts, startNames: [], startProblems: new Map() }
}

export type SettingChecker = ReturnType<typeof createSettingChecker>

/**
 * Creates what gives the params of a machine their values, if its call sets them. Each is limited to what the
 * param can have, and goes through a local. A constant that does not fit is an error of the call. Also finds what the
 * knobs of the others start at.
 */
export function createSettingChecker(current: Place) {
  /** The value that the call sets a param to. Null if it does not. */
  function findSetting(name: string): Value | null {
    current.settings?.names.push(name)
    return current.settings?.values.get(name) ?? null
  }

  /** Null if there was an error. */
  function setRange(name: string, param: Range, value: Value): SimpleExpression | null {
    if (!isNumber(value)) return reject(name, `has to be a number, not ${describeKind(value)}`)
    const constant = evaluateConstant(value)
    if (constant === null) return createParamLocal(translateLimit(param, value))
    const problem = findRangeProblem(param, constant)
    if (problem) return reject(name, problem)
    return createParamLocal(createConstant(limitValue(param, constant)))
  }

  /** Held as long as the value is something else than 0. Null if there was an error. */
  function setButton(name: string, value: Value): SimpleExpression | null {
    if (!isNumber(value)) return reject(name, `is a button, so it has to be a number or a condition, not ${describeKind(value)}`)
    return createParamLocal(combine('notEqual', value, createConstant(0)))
  }

  /** Takes a symbol, or one that changes, all of whose choices have to be among these. Null if there was an error. */
  function setChoice(name: string, choices: readonly string[], value: Value): ChoiceValue | null {
    const problem = findChoiceProblem(choices, value)
    if (problem !== null || (value.kind !== 'symbol' && value.kind !== 'choice')) return reject(name, problem!)
    const given = value.kind === 'symbol' ? [value.name] : value.choices
    const positions = given.map((choice) => createConstant(choices.indexOf(choice)))
    const number = value.kind === 'symbol' ? positions[0]! : chooseByChoice(value.number, positions)
    return { kind: 'choice', name, choices, number: createParamLocal(number) }
  }

  /** Null if the patch gives none. */
  function findStartValue(name: string): Value | null {
    current.settings?.startNames.push(name)
    return current.settings?.starts?.values.get(name) ?? null
  }

  /**
   * What a table, a matrix or a curve starts at. Null if that is its default, also after an error. `check` is what checks
   * the default too. What it reports belongs to the code that gives the start value, and not to that of the machine.
   */
  function findStart<Start>(name: string, check: (value: Value, expression: Expression) => Start | null): Start | null {
    const value = findStartValue(name)
    const { source, settings } = current
    if (!value || !settings?.starts) return null
    const { starts, path } = settings
    const diagnostics: Diagnostic[] = []
    current.source = { ...starts.source, diagnostics }
    const start = check(value, findMemberExpression(starts.expression, name))
    current.source = source
    starts.source.diagnostics.push(...diagnostics.map(({ message, span }) => createError(`This does not fit "${name}" of "${path}". ${message}`, span)))
    return start
  }

  /** The same for a table or a matrix, whose numbers have to fit its range. Gives one for each, or a single one for all. */
  function findNumberStarts(name: string, range: ParamRange, check: (value: Value, expression: Expression) => ParamNumber[] | null): number[] | null {
    return findStart(name, (value, expression) => {
      const numbers = check(value, expression)
      const problems = (numbers ?? []).flatMap(({ value, span, hint = '' }) => {
        const problem = findRangeProblem(range, value)
        return problem ? [createError(`It ${problem}${hint}`, span)] : []
      })
      current.source.diagnostics.push(...problems)
      return numbers && problems.length === 0 ? numbers.map(({ value }) => limitValue({ ...range, default: value }, value)) : null
    })
  }

  /** What the knob of a param with a range starts at, which is its default unless the patch gives another one. */
  function findRangeStart(name: string, param: Range, initial: number): number {
    const value = findStartValue(name)
    if (!value) return initial
    if (!isNumber(value)) return rejectStart(name, `has to be a number, not ${describeKind(value)}`, initial)
    const constant = evaluateConstant(value)!
    const problem = findRangeProblem(param, constant)
    return problem ? rejectStart(name, problem, initial) : limitValue(param, constant)
  }

  /** The same for one with choices, as the number of one of them. */
  function findChoiceStart(name: string, choices: readonly string[], initial: number): number {
    const value = findStartValue(name)
    if (!value) return initial
    const problem = findChoiceProblem(choices, value)
    return problem !== null || value.kind !== 'symbol' ? rejectStart(name, problem!, initial) : choices.indexOf(value.name)
  }

  /** Reports a start value for a button, which cannot have one. */
  function rejectButtonStart(name: string): void {
    if (current.settings?.starts?.values.has(name)) rejectStart(name, 'is a button, which has no start value', 0)
  }

  /** Gives the default, to go on with. */
  function rejectStart(name: string, problem: string, initial: number): number {
    current.settings!.startProblems.set(name, `"${name}" of "${current.settings!.path}" ${problem}`)
    return initial
  }

  function reject(name: string, problem: string): null {
    current.settings!.problems.set(name, `"${name}" of "${current.settings!.path}" ${problem}`)
    return null
  }

  function createParamLocal(value: IrExpression): SimpleExpression {
    const local = current.builder.createLocal(value)
    current.paramLocals.add(local)
    return local
  }

  /** The same as `limitValue` for a value that is not constant. NaN stays NaN. */
  function translateLimit({ min, max, step }: Range, value: IrExpression): IrExpression {
    const limited = combine('min', combine('max', value, createConstant(min)), createConstant(max))
    if (step === undefined) return limited
    const [low, high, distance] = [min, max, step].map(createConstant) as [IrExpression, IrExpression, IrExpression]
    const count = createUnary('floor', combine('add', combine('divide', combine('subtract', limited, low), distance), createConstant(0.5)))
    const scale = getStepScale(min, max, step)
    if (scale === null) return combine('min', combine('add', low, combine('multiply', count, distance)), high)
    // Computed with whole numbers, so that 3 steps of 0.1 are exactly 0.3.
    const whole = combine('add', createConstant(Math.round(min * scale)), combine('multiply', count, createConstant(Math.round(step * scale))))
    return combine('min', combine('divide', whole, createConstant(scale)), high)
  }

  return { findSetting, setRange, setButton, setChoice, findRangeStart, findChoiceStart, findStart, findNumberStarts, rejectButtonStart }
}

/** Why a param cannot have a constant value. Null if it can. */
function findRangeProblem({ min, max, step }: ParamRange, constant: number): string | null {
  if (!(constant >= min && constant <= max)) return `goes from ${min} to ${max}, so it cannot be ${constant}`
  if (step === undefined || isOnStep(min, max, step, constant)) return null
  const [below, above] = findStepsAround(min, step, constant)
  return `has a step of ${step}, so it has to be ${below} or ${above}, not ${constant}`
}

/** Why a param with choices cannot have a value. Null if it can, which only goes for symbols and those that change. */
function findChoiceProblem(choices: readonly string[], value: Value): string | null {
  if (value.kind !== 'symbol' && value.kind !== 'choice') return `has to be one of its choices, not ${describeKind(value)}. ${describeChoices(choices)}`
  const given = value.kind === 'symbol' ? [value.name] : value.choices
  const missing = given.filter((choice) => !choices.includes(choice))
  return missing.length > 0 ? `has no choice ${describeSymbols(missing)}. ${describeChoices(choices)}` : null
}
