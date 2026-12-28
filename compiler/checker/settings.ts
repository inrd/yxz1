import { getStepScale, isOnStep, limitValue, type Range } from '../../runtime/params'
import { evaluateConstant } from '../constants'
import { combine, createConstant, createUnary, type IrExpression } from '../ir'
import type { SimpleExpression } from '../patch-builder'
import type { Port } from '../ports'
import type { Place } from './context'
import { describeChoices, describeKind, describeSymbols } from './messages'
import { findStepsAround } from './params'
import { chooseByChoice } from './selectors'
import { isNumber, type ChoiceValue, type Value } from './values'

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
}

export function createSettings(path: string, inputPorts: readonly Port[] | null, members: ReadonlyMap<string, Value>): Settings {
  const values = new Map([...members].filter(([name]) => !inputPorts?.some((port) => port.name === name)))
  return { path, inputPorts, values, names: [], fixedNames: new Map(), problems: new Map() }
}

export type SettingChecker = ReturnType<typeof createSettingChecker>

/**
 * Creates what gives the params of a machine their values, if its call sets them. Each is limited to what the
 * param can have, and goes through a local. A constant that does not fit is an error of the call.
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
    const { min, max, step } = param
    if (!(constant >= min && constant <= max)) return reject(name, `goes from ${min} to ${max}, so it cannot be ${constant}`)
    if (step !== undefined && !isOnStep(min, max, step, constant)) {
      const [below, above] = findStepsAround(min, step, constant)
      return reject(name, `has a step of ${step}, so it has to be ${below} or ${above}, not ${constant}`)
    }
    return createParamLocal(createConstant(limitValue(param, constant)))
  }

  /** Held as long as the value is something else than 0. Null if there was an error. */
  function setButton(name: string, value: Value): SimpleExpression | null {
    if (!isNumber(value)) return reject(name, `is a button, so it has to be a number or a condition, not ${describeKind(value)}`)
    return createParamLocal(combine('notEqual', value, createConstant(0)))
  }

  /** Takes a symbol, or one that changes, all of whose choices have to be among these. Null if there was an error. */
  function setChoice(name: string, choices: readonly string[], value: Value): ChoiceValue | null {
    if (value.kind !== 'symbol' && value.kind !== 'choice') return reject(name, `has to be one of its choices, not ${describeKind(value)}. ${describeChoices(choices)}`)
    const given = value.kind === 'symbol' ? [value.name] : value.choices
    const missing = given.filter((choice) => !choices.includes(choice))
    if (missing.length > 0) return reject(name, `has no choice ${describeSymbols(missing)}. ${describeChoices(choices)}`)
    const positions = given.map((choice) => createConstant(choices.indexOf(choice)))
    const number = value.kind === 'symbol' ? positions[0]! : chooseByChoice(value.number, positions)
    return { kind: 'choice', name, choices, number: createParamLocal(number) }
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

  return { findSetting, setRange, setButton, setChoice }
}
