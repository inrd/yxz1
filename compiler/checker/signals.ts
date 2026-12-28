import { translateLowLatencyDownsample, translateLowLatencyUpsample, type CreateAllpassState } from '../../runtime/low-latency-oversampling'
import { translateDownsample, translateUpsample, type CreateLine } from '../../runtime/oversampling'
import { combine, createConstant, type IrExpression } from '../ir'
import { languageValues } from '../language-names'
import type { LocalExpression, Steps } from '../patch-builder'
import type { Place } from './context'
import { describePlace } from './messages'

/** About as many expressions as a filter for a signal consists of. */
const expressionsPerFilter = 100

/** The same for an allpass, of which a filter with low latency has several. */
const expressionsPerAllpass = 20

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
    steps.sources.add(key)
    const known = steps.copies.get(key)
    if (known) return known
    const source = steps.parent ? bringInto(steps.parent, value) : value
    if (builder.isHeld(source)) return source
    // By the position among all values, so that a param that turns into a signal leaves the names of the others as they are.
    const table = nameMemory(`${steps.name} in ${[...steps.sources].indexOf(key)}`, () => {
      const table = createStepTable(steps)
      builder.addTo(steps.outer, () => {
        const values = upsample(steps, source)
        for (const [i, value] of values.entries()) builder.block.body.push({ kind: 'writeTable', table, index: createConstant(i), value })
      })
      return table
    })
    return createCopy(steps, key, { kind: 'readTable', type: 'sample', table, index: steps.index })
  }

  function nameMemory<Result>(name: string, add: () => Result): Result {
    const { notes } = current.builder
    return notes ? notes.namePart(name, add) : add()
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

  function upsample({ amount, filter }: Steps, value: IrExpression): IrExpression[] {
    const share = (value: IrExpression) => current.builder.share(value)
    return filter === 'lowLatency' ? translateLowLatencyUpsample(value, amount, share, createAllpassState) : translateUpsample(value, amount, share, createLine)
  }

  /** The value for this sample, from those that the steps gave, in order and shared. The number tells it from their other results. */
  function downsample({ filter, name }: Steps, number: number, values: readonly IrExpression[]): IrExpression {
    const share = (value: IrExpression) => current.builder.share(value)
    return nameMemory(`${name} out ${number}`, () =>
      filter === 'lowLatency' ? translateLowLatencyDownsample(values, share, createAllpassState) : translateDownsample(values, share, createLine),
    )
  }

  /** Keeps the latest values of a signal for a filter, in the block where that is. */
  const createLine: CreateLine = (maximum) => {
    const { builder } = current
    countInserted(expressionsPerFilter)
    const delay = builder.addDelay(describePlace(current, 'oversample'), createConstant(maximum))
    return {
      read: (time) => ({ kind: 'readDelay', type: 'sample', delay, time: createConstant(time) }),
      write: (value) => void builder.block.body.push({ kind: 'writeDelay', delay, value: { kind: 'flush', type: 'sample', operand: value } }),
    }
  }

  const createAllpassState: CreateAllpassState = () => {
    const { builder } = current
    countInserted(expressionsPerAllpass)
    const state = builder.addState(0)
    return {
      read: { kind: 'state', type: 'sample', state },
      write: (value) => void builder.block.body.push({ kind: 'setState', state, value: { kind: 'flush', type: 'sample', operand: value } }),
    }
  }

  /** Counts what a call or a pass of a loop adds, which limits how large these can make a patch. */
  function countInserted(expressions: number): void {
    if (current.callSpan || current.passes.length > 0) current.insertedExpressions += expressions
  }

  /** How often per second the current code runs: once per sample, step of an `oversample` or frame of a `spectral`. */
  function getSampleRate(): IrExpression {
    const { builder, hop } = current
    const rate = getStepRate()
    return hop === null ? rate : builder.createFixed(combine('divide', rate, createConstant(hop)))!
  }

  function getStepRate(): IrExpression {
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

  return { bringSignalIn, getTarget, createStepTable, downsample, getSampleRate, findLanguageValue }
}

/** How far a step is from the start of the sample, from 0 up to 1. */
function getStepTime({ parent, index, total }: Steps): IrExpression {
  const time = combine('divide', index, createConstant(total))
  return parent ? combine('add', getStepTime(parent), time) : time
}

/** What tells the values apart that can be given as they are, and that change while the patch plays. Null for all others. */
function findKey(value: IrExpression): string | null {
  switch (value.kind) {
    case 'local':
      return `local ${value.local}`
    case 'state':
      return `state ${value.state}`
    case 'input':
      return `input ${value.channel}`
    case 'param':
      return `param ${value.param}`
    case 'beats':
      return 'beats'
    default:
      return null
  }
}
