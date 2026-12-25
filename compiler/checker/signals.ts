import { translateUpsample, type CreateLine } from '../../runtime/oversampling'
import { combine, createConstant, type IrExpression } from '../ir'
import { languageValues } from '../language-names'
import type { LocalExpression, Steps } from '../patch-builder'
import type { Place } from './context'
import { describePlace } from './messages'

/** About as many expressions as a filter for a signal consists of. */
const expressionsPerFilter = 100

const sampleRate: IrExpression = { kind: 'sampleRate', type: 'sample' }

export type SignalTracker = ReturnType<typeof createSignalTracker>

/**
 * Creates what gives the steps of an `oversample` the values from outside. Signals are upsampled, once for each,
 * however often they are read. Params, conditions and what is computed from params alone stay as they are for all steps.
 */
export function createSignalTracker(current: Place) {
  /**
   * What stands for a value in the current steps. That can only be another one if it is given as it is, as in a
   * variable, because everything that is computed in the steps consists of such values already.
   */
  function bringSignalIn(value: IrExpression): IrExpression {
    const { steps } = current.builder.block
    return steps ? bringInto(steps, value) : value
  }

  function bringInto(steps: Steps, value: IrExpression): IrExpression {
    const { builder } = current
    const key = findKey(value)
    if (key === null || builder.findSteps(value) === steps) return value
    const known = steps.copies.get(key)
    if (known) return known
    const source = steps.parent ? bringInto(steps.parent, value) : value
    if (builder.isHeld(source)) return source
    const table = createStepTable(steps)
    builder.addTo(steps.outer, () => {
      const values = translateUpsample(source, steps.amount, (value) => builder.share(value), createLine)
      for (const [i, value] of values.entries()) builder.block.body.push({ kind: 'writeTable', table, index: createConstant(i), value })
    })
    return createCopy(steps, key, { kind: 'readTable', type: 'sample', table, index: steps.index })
  }

  function createCopy({ block, start, copies }: Steps, key: string, value: IrExpression): LocalExpression {
    const { builder } = current
    const local = builder.addLocal(block)
    builder.setLocal(local, value, start)
    const copy: LocalExpression = { kind: 'local', type: 'sample', local }
    copies.set(key, copy)
    return copy
  }

  /**
   * What an assignment to a variable or an output changes. In the steps, that is a copy, which starts each of them with
   * the value from outside. What all of them leave in it is downsampled afterwards.
   */
  function getTarget(variable: LocalExpression): LocalExpression {
    const { steps } = current.builder.block
    if (!steps || current.builder.findSteps(variable) === steps) return variable
    const key = findKey(variable)!
    steps.assigned.set(key, variable)
    const value = bringInto(steps, variable)
    return steps.copies.get(key) ?? createCopy(steps, key, value)
  }

  /** A table with a value for each step. */
  function createStepTable({ amount }: Steps): number {
    return current.builder.addTable(describePlace(current, 'oversample'), createConstant(amount), null)
  }

  /** Keeps the latest values of a signal for a filter, in the block where that is. */
  const createLine: CreateLine = (maximum) => {
    const { builder } = current
    if (current.callSpan || current.passes.length > 0) current.insertedExpressions += expressionsPerFilter
    const delay = builder.addDelay(describePlace(current, 'oversample'), createConstant(maximum))
    return {
      read: (time) => ({ kind: 'readDelay', type: 'sample', delay, time: createConstant(time) }),
      write: (value) => void builder.block.body.push({ kind: 'writeDelay', delay, value: { kind: 'flush', type: 'sample', operand: value } }),
    }
  }

  /** How many steps there are per second, or samples outside of an `oversample`. */
  function getSampleRate(): IrExpression {
    const { builder } = current
    const { steps } = builder.block
    if (!steps) return sampleRate
    return (steps.sampleRate ??= builder.createFixed(combine('multiply', sampleRate, createConstant(steps.total)))!)
  }

  /** The value of a name of the language, which can be another one in each step. */
  function findLanguageValue(name: string): IrExpression | undefined {
    const value = languageValues.get(name)
    if (value?.kind === 'sampleRate') return getSampleRate()
    const { steps } = current.builder.block
    if (value?.kind !== 'beats' || !steps) return value
    return combine('add', value, combine('multiply', { kind: 'beatStep', type: 'sample' }, getStepTime(steps)))
  }

  return { bringSignalIn, getTarget, createStepTable, createLine, getSampleRate, findLanguageValue }
}

/** How far a step is from the start of the sample, from 0 up to 1. */
function getStepTime({ parent, index, total }: Steps): IrExpression {
  const time = combine('divide', index, createConstant(total))
  return parent ? combine('add', getStepTime(parent), time) : time
}

/** What tells the values apart that can be given as they are and change with every sample. Null for all others. */
function findKey(value: IrExpression): string | null {
  switch (value.kind) {
    case 'local':
      return `local ${value.local}`
    case 'state':
      return `state ${value.state}`
    case 'input':
      return `input ${value.channel}`
    case 'beats':
      return 'beats'
    default:
      return null
  }
}
