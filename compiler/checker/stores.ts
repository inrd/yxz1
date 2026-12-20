import { maxDelaySamples } from '../../runtime/abi'
import { evaluateConstant } from '../constants'
import { choose, combine, createConstant, createUnary, type IrExpression, type Share } from '../ir'
import { translateLerp } from '../language-functions'
import { creators } from '../language-names'
import type { Call, Expression, MethodCall } from '../syntax'
import type { CodeChecker, Place } from './context'
import { getReadExample, writers } from './messages'
import type { Reporter } from './reporter'
import { undecided, type ValueTracker } from './value-tracker'
import type { Delay, Store, Timer, Zbuf } from './values'

export type StoreChecker = ReturnType<typeof createStoreChecker>

/** Creates what checks zbufs, delays and timers: how they are created, read and changed. */
export function createStoreChecker(
  current: Place,
  { report, reportCreation, reportRepetition }: Reporter,
  { isUndecided, evaluateCreatorValue, shareValue }: ValueTracker,
  { checkExpression }: CodeChecker,
) {
  /** Null if there was an error. */
  function checkZbuf(name: string, { args, span }: Call): Zbuf | null {
    if (args.length > 1) {
      report('"createZbuf" takes at most one value, the initial one, as in "const z = createZbuf(1);"', span)
      args.forEach(checkExpression)
      return null
    }
    const value = args[0] ? checkCreatorValue('createZbuf', name, args[0]) : 0
    if (value === null) return null
    if (value === undecided) return { kind: 'zbuf', name, state: current.builder.addState(0), initial: null, isRead: false, write: null }
    // Flushed like what is written, so that a zbuf never holds a tiny value.
    const initial = evaluateConstant(flush({ kind: 'constant', type: 'sample', value }))!
    const state = current.builder.addState(initial)
    return { kind: 'zbuf', name, state, initial, isRead: false, write: null }
  }

  /** Null if there was an error. */
  function checkDelay(name: string, { args, span }: Call): Delay | null {
    const [argument] = args
    if (!argument || args.length > 1) {
      report(`"createDelay" takes one value, the maximum time in samples, as in "${creators.get('createDelay')}"`, span)
      args.forEach(checkExpression)
      return null
    }
    const checked = checkExpression(argument)
    if (!checked) return null
    const maximum = isUndecided(checked) ? checked : current.builder.createFixed(checked)
    if (!maximum) {
      reportCreation(
        name,
        'The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers or "let" variables',
        argument.span,
      )
      return null
    }
    // One that depends on the sample rate can only be checked when the patch starts.
    const constant = evaluateConstant(maximum) ?? 1
    if (!(constant >= 1 && constant <= maxDelaySamples)) {
      reportCreation(name, `The maximum of a delay has to be from 1 to ${maxDelaySamples} samples, not ${constant}`, argument.span)
      return null
    }
    current.builder.delaySamples += Math.ceil(constant)
    if (current.builder.delaySamples > maxDelaySamples) {
      reportCreation(name, `The delays of a patch can be up to ${maxDelaySamples} samples long together, and with this one they are longer`, argument.span)
      return null
    }
    const delay = current.builder.addDelay(current.scope.name === null ? name : `${name} in ${current.scope.name}`, maximum)
    return { kind: 'delay', name, delay, maximum, isRead: false, write: null }
  }

  /** Null if there was an error. */
  function checkTimer(name: string, { args, span }: Call): Timer | null {
    if (args.length > 0) {
      report(`"createTimer" takes no values, as in "${creators.get('createTimer')}"`, span)
      args.forEach(checkExpression)
      return null
    }
    // Infinity stands for "never", and stays the same when samples are added.
    const time = current.builder.addState(Infinity)
    const previous = current.builder.addState(0)
    return { kind: 'timer', name, time, previous, isRead: false, write: null }
  }

  /** A value that a creator takes, which has to be known before the patch starts. Null if there was an error. */
  function checkCreatorValue(creator: string, name: string, expression: Expression): number | typeof undecided | null {
    const checked = checkExpression(expression)
    return checked && evaluateCreatorValue(creator, name, checked, expression.span)
  }

  /** A call of a method that is used as a value, which can only be `read`. Null if there was an error. */
  function checkStoreRead(store: Store, { method, args, span }: MethodCall): IrExpression | null {
    const count = store.kind === 'delay' ? 1 : 0
    if (method !== 'read') {
      report(`"${store.name}.${method}" gives no value, so it has to be a statement of its own`, span)
    } else if (args.length !== count) {
      const expected = count === 1 ? 'one value, the time in samples' : 'no values'
      report(`"${store.name}.read" takes ${expected}, as in "${getReadExample(store)}"`, span)
    } else {
      store.isRead = true
      if (store.kind === 'zbuf') return createStateRead(store.state)
      if (store.kind === 'timer') return createStateRead(store.time)
      const time = checkExpression(args[0]!)
      return time && translateDelayRead(store, time, shareValue)
    }
    args.forEach(checkExpression)
    return null
  }

  /** A call of a method as a statement, which can only be the one that changes the zbuf, delay or timer. */
  function checkStoreStatement(store: Store, call: MethodCall): void {
    const { method, args, span } = call
    if (method === 'read') {
      report(`"${store.name}.read" has no effect as a statement, only as a value, as in "out[0] = ${getReadExample(store)};"`, span)
    } else if (args.length !== 1) {
      const { expected, example } = writers[store.kind]
      report(`"${store.name}.${method}" takes ${expected}, as in "${store.name}.${method}(${example});"`, span)
    } else if (store.write?.call === call) {
      // In another pass of a loop, or in none so far.
      if (store.write.builder === current.builder) {
        const limit = store.kind === 'timer' ? 'a timer can only have one "restart"' : `a ${store.kind} can only be written once`
        const advice = `Create it inside of the loop, so that every pass has a ${store.kind} of its own`
        reportRepetition(`"${store.name}" is ${writers[store.kind].done} in every pass of the loop, but ${limit}. ${advice}`, span)
      }
    } else if (store.write) {
      // A timer restarts again and again, so "only once" would be wrong there.
      const problem =
        store.kind === 'timer'
          ? 'already has a "restart", and a timer can only have one'
          : `is already written, and a ${store.kind} can only be written once`
      report(`"${store.name}" ${problem}`, span)
    }
    const [value] = args.map(checkExpression)
    store.write = { call, builder: current.builder }
    if (!value) return
    // Computed here, because the variables in it can change later, but not stored until the end of the sample.
    // A condition is not flushed, because tiny values hold as well.
    const written = current.builder.createLocal(store.kind === 'timer' ? value : flush(value))
    switch (store.kind) {
      case 'zbuf':
        current.builder.stateUpdates.push({ kind: 'setState', state: store.state, value: written })
        break
      case 'delay':
        current.builder.stateUpdates.push({ kind: 'writeDelay', delay: store.delay, value: written })
        break
      case 'timer':
        current.builder.stateUpdates.push(
          { kind: 'setState', state: store.time, value: translateTimerUpdate(store, written) },
          { kind: 'setState', state: store.previous, value: written },
        )
    }
  }

  return { checkZbuf, checkDelay, checkTimer, checkStoreRead, checkStoreStatement }
}

function createStateRead(state: number): IrExpression {
  return { kind: 'state', type: 'sample', state }
}

/** The time on the next sample: 0 if the condition holds now and did not on the previous sample, otherwise one more. */
function translateTimerUpdate({ time, previous }: Timer, condition: IrExpression): IrExpression {
  const didNotHold = combine('equal', createStateRead(previous), createConstant(0))
  return choose(
    combine('and', condition, didNotHold),
    createConstant(0),
    combine('add', createStateRead(time), createConstant(1)),
  )
}

/**
 * Limits the time to what the delay holds, and interpolates between two samples. Without a fraction
 * the result is the value itself, whatever the next one is. NaN as the time has a NaN as its
 * fraction, and so gives NaN.
 */
function translateDelayRead({ delay, maximum }: Delay, time: IrExpression, share: Share): IrExpression {
  const readAt = (time: IrExpression): IrExpression => ({ kind: 'readDelay', type: 'sample', delay, time })
  const limited = share(combine('min', combine('max', time, createConstant(1)), maximum))
  const whole = share(createUnary('floor', limited))
  const fraction = share(combine('subtract', limited, whole))
  if (evaluateConstant(fraction) === 0) return readAt(whole)
  const value = share(readAt(whole))
  const next = readAt(combine('add', whole, createConstant(1)))
  return choose(combine('equal', fraction, createConstant(0)), value, translateLerp([value, next, fraction], share))
}

function flush(operand: IrExpression): IrExpression {
  return { kind: 'flush', type: 'sample', operand }
}
