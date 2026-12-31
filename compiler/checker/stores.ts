import { maxDelaySamples } from '../../runtime/abi'
import { evaluateConstant } from '../constants'
import type { Span } from '../diagnostics'
import { choose, combine, createConstant, createUnary, type IrExpression, type Share } from '../ir'
import { translateLerp } from '../language-functions'
import { creators } from '../language-names'
import type { Call, Expression, MethodCall } from '../syntax'
import { canFollow } from './branches'
import type { CodeChecker, Place } from './context'
import { describePassed, describePath, describePlace, getTableWriteProblem, getReadExample, showMethod, writers } from './messages'
import type { Reporter } from './reporter'
import { undecided, type ValueTracker } from './value-tracker'
import { translateTableRead, translateWriteIndex } from './tables'
import type { Delay, Store, StoreWrite, Table, Timer, WritableStore, Zbuf } from './values'

/** What only one statement can change in a sample. The `declaration` is missing for an argument, which can come from anywhere. */
type Writable = Pick<Store, 'name' | 'list' | 'writes'> & Partial<Pick<Store, 'declaration'>>

/** Those that take what they are given at the end of their block. */
type MovingStore = Exclude<WritableStore, Table>

export type StoreChecker = ReturnType<typeof createStoreChecker>

/** Creates what checks zbufs, delays, timers and tables: how they are read and changed, and how all but tables are created. */
export function createStoreChecker(
  current: Place,
  { report, reportUse, reportCreation, reportCreationValue, reportMismatch, reportRepetition }: Reporter,
  { isUndecided, followsTempo, requireNumber, evaluateCreatorValue, shareValue, inherit }: ValueTracker,
  { checkValue, checkExpression }: CodeChecker,
) {
  function createStore(name: string) {
    const { scope, builder, oversampling } = current
    return { name, list: null, declaration: scope.declaration, isRead: false, writes: [], isPassedOn: false, builder, block: builder.block, oversampling, pending: null }
  }

  /** Null if there was an error. */
  function checkZbuf(name: string, { args, span }: Call): Zbuf | null {
    if (args.length > 1) {
      report('"createZbuf" takes at most one value, the initial one, as in "const z = createZbuf(1);"', span)
      args.forEach(checkExpression)
      return null
    }
    const [argument] = args
    const checked = argument && checkExpression(argument)
    if (checked === null) return null
    const value = checked ? evaluateCreatorValue('createZbuf', name, checked, argument!.span) : 0
    return value === null ? null : createZbuf(name, value)
  }

  function createZbuf(name: string, value: number | typeof undecided): Zbuf {
    if (value === undecided) return { kind: 'zbuf', ...createStore(name), state: current.builder.createState(0), initial: null }
    // Flushed like what is written, so that a zbuf never holds a tiny value.
    const initial = evaluateConstant(flush({ kind: 'constant', type: 'sample', value }))!
    const state = current.builder.createState(initial)
    return { kind: 'zbuf', ...createStore(name), state, initial }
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
    return checked && createDelay(name, checked, argument.span)
  }

  /** Null if there was an error. The hint is for the end of messages about it. */
  function createDelay(name: string, checked: IrExpression, span: Span, hint = ''): Delay | null {
    const fixed = isUndecided(checked) ? checked : current.builder.createFixed(checked)
    if (!fixed) {
      const tempoHint = followsTempo(checked) ? '. One beat takes at most 1.5 seconds, at the slowest tempo, so "secToSamples(1.5)" is enough for that' : ''
      reportCreation(
        name,
        `The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables${tempoHint}${hint}`,
        span,
      )
      return null
    }
    const maximum = inherit(checked, fixed)
    // One that depends on the sample rate can only be checked when the patch starts.
    const constant = evaluateConstant(maximum) ?? 1
    const { builder } = current
    const count = builder.bins?.count ?? 1
    const longest = Math.floor(maxDelaySamples / count)
    if (!(constant >= 1 && constant <= longest)) {
      const range = builder.bins ? `${longest} frames here, where each of the ${count} bins has one of its own` : `${longest} samples`
      reportCreationValue(name, `The maximum of a delay has to be from 1 to ${range}, not ${constant}${hint}`, span)
      return null
    }
    builder.delaySamples += Math.ceil(constant) * count
    if (builder.delaySamples > maxDelaySamples) {
      const reason = builder.bins ? `. This one counts ${count} times, once for each bin` : ''
      reportCreationValue(name, `The delays of a patch can be up to ${maxDelaySamples} samples long together, and with this one they are longer${reason}${hint}`, span)
      return null
    }
    const line = builder.createDelay(describePlace(current, name), maximum)
    return { kind: 'delay', ...createStore(name), line, maximum }
  }

  /** Null if there was an error. */
  function checkTimer(name: string, { args, span }: Call): Timer | null {
    if (args.length > 0) {
      report(`"createTimer" takes no values, as in "${creators.get('createTimer')}"`, span)
      args.forEach(checkExpression)
      return null
    }
    // Infinity stands for "never", and stays the same when samples are added.
    const time = current.builder.createState(Infinity)
    const previous = current.builder.createState(0)
    return { kind: 'timer', ...createStore(name), time, previous }
  }

  /** A call of a method that is used as a value, which can only be `read`. Null if there was an error. */
  function checkStoreRead(store: WritableStore, { receiver, method, args, span }: MethodCall): IrExpression | null {
    const path = describePath(receiver) ?? store.name
    const count = store.kind === 'delay' || store.kind === 'table' ? 1 : 0
    if (method !== 'read' && method !== showMethod && isReadOnly(store)) {
      reportUse(getTableWriteProblem(store, path), span)
    } else if (method !== 'read') {
      reportUse(`"${path}.${method}" gives no value, so it has to be a statement of its own`, span)
    } else if (args.length !== count) {
      const expected = count === 0 ? 'no values' : store.kind === 'table' ? 'one value, the position' : 'one value, the time in samples'
      reportUse(`"${path}.read" takes ${expected}, as in "${getReadExample(store.kind, path)}"`, span)
    } else {
      store.isRead = true
      if (store.kind === 'zbuf') return store.state.read
      if (store.kind === 'timer') return store.time.read
      const time = checkExpression(args[0]!)
      if (!time) return null
      if (store.kind === 'delay') return translateDelayRead(store, time, shareValue)
      // Read at this point, because a later statement can change it in the same sample.
      return current.builder.createLocal(translateTableRead(store, time, shareValue))
    }
    args.forEach(checkExpression)
    return null
  }

  /** A call of a method as a statement, which can only be the one that changes the zbuf, delay, timer or table. */
  function checkStoreStatement(store: WritableStore, call: MethodCall): void {
    const { receiver, method, args, span } = call
    const path = describePath(receiver) ?? store.name
    const count = store.kind === 'table' ? 2 : 1
    if (method === 'read') {
      reportUse(`"${path}.read" has no effect as a statement, only as a value, as in "out[0] = ${getReadExample(store.kind, path)};"`, span)
    } else if (isReadOnly(store)) {
      reportUse(getTableWriteProblem(store, path), span)
    } else if (args.length !== count) {
      const { expected, example } = writers[store.kind]
      reportUse(`"${path}.${method}" takes ${expected}, as in "${path}.${method}(${example});"`, span)
    }
    if (store.kind === 'table' && store.oversampling !== current.oversampling) {
      reportUse(`"${path}" is a table outside of the "oversample", which can only read it. Create it inside, or write to it below`, span)
    }
    if (store.kind === 'table') {
      store.writes.push(createWrite(call))
      if (method === 'read' || isReadOnly(store) || args.length !== count) return void args.forEach(checkExpression)
      return checkTableWrite(store, path, args as [Expression, Expression])
    }
    // Before its value, because that can call a function which writes it too.
    if (method !== 'read' && args.length === count) addWrite(store, describePassed(store), call)
    const [value] = args.map(checkExpression)
    // A condition is not flushed, because tiny values hold as well.
    if (value) translateWrite(store, store.kind === 'timer' ? value : flush(value))
  }

  /** Unlike the others, a table changes at once, and as often as it is written. */
  function checkTableWrite(table: Table, path: string, [positionExpression, valueExpression]: [Expression, Expression]): void {
    const position = checkExpression(positionExpression)
    const value = checkValue(valueExpression)
    if (value?.kind === 'list') {
      const advice = `Write its items one after the other, as in "for (let i = 0; i < 4; i++) ${path}.write(i, list[i]);"`
      return reportMismatch(`"${path}.write" takes a single number, not a list. ${advice}`, valueExpression.span)
    }
    const number = requireNumber(value, valueExpression)
    if (!position || !number) return
    const index = translateWriteIndex(table, position, shareValue)
    current.builder.block.body.push({ kind: 'writeTable', table: table.table, index, value: flush(number) })
  }

  function createWrite(call: MethodCall): StoreWrite {
    const { builder, branch, isLeftOut, callSpan, passes } = current
    return { call, builder, branch, isLeftOut, callSpan, passes: [...passes] }
  }

  /**
   * Adds a statement that writes or restarts something, which can also be what stands for an argument.
   * Reports it if another one can happen in the same sample. `kind` is how messages name what it is.
   */
  function addWrite({ name, list, declaration, writes }: Writable, kind: string, call: MethodCall): void {
    const { span } = call
    const next = createWrite(call)
    const other = writes.find((write) => canBothHappen(write, next))
    writes.push(next)
    if (!other) return
    const isTimer = call.method === writers.timer.method
    const isShow = call.method === showMethod
    const done = isTimer ? 'restarted' : isShow ? 'shown' : 'written'
    const pass = isSameStatement(other, next) ? next.passes.find((pass, i) => pass !== other.passes[i]) : undefined
    if (pass && list !== null) {
      const advice = `Every pass has to write to another item, as with "${list}[i]" and "i" as the counter`
      reportMismatch(`"${name}" is written in more than one pass of the loop, but ${kind} can only be written once. ${advice}`, span)
      return
    }
    if (pass) {
      const limit = isTimer ? 'a timer can only have one "restart"' : isShow ? `${kind} can only have one "show"` : `${kind} can only be written once`
      // No loop can create a scope, a param table or a curve.
      const isCreatedThere = kind !== 'a scope' && !isShow && declaration !== undefined && declaration === pass.scope.declaration
      const advice = isCreatedThere ? `. Create it inside of the loop, so that every pass has ${kind} of its own` : ''
      reportRepetition(`"${name}" is ${done} in every pass of the loop, but ${limit}${advice}`, span)
      return
    }
    // A timer restarts again and again, so "only once" would be wrong there.
    const problem = isTimer ? 'already has a "restart", and a timer can only have one' : isShow ? `already has a "show", and ${kind} can only have one` : `is already written, and ${kind} can only be written once`
    const exception = other.branch || next.branch ? '. More than one can only be in different branches of the same "if"' : ''
    reportMismatch(`"${name}" ${problem}${exception}`, span)
  }

  /** Computes the value where the statement stands, because the variables in it can change later, but does not store it until the end. */
  function translateWrite(store: MovingStore, value: IrExpression): void {
    const { builder } = current
    // Otherwise, only one of the two gets into the patch.
    if (store.builder !== builder) return
    if (store.block === builder.block) return updateStore(store, builder.createLocal(value))
    if (store.pending === null) {
      // In front of the outermost `if` that the statement is in, for the samples in which no branch writes.
      store.pending = builder.addLocal(store.block)
      builder.setLocal(store.pending, getValueWithoutWrite(store), store.block)
      updateStore(store, { kind: 'local', type: 'sample', local: store.pending })
    }
    builder.setLocal(store.pending, value)
  }

  /** Adds what a store does at the end of its block, with the value that it was given. */
  function updateStore(store: MovingStore, written: IrExpression): void {
    const { stateUpdates } = store.block
    switch (store.kind) {
      case 'zbuf':
        stateUpdates.push(store.state.write(written))
        break
      case 'delay':
        stateUpdates.push(...store.line.write(written))
        break
      case 'timer':
        stateUpdates.push(store.time.write(translateTimerUpdate(store, written)), store.previous.write(written))
    }
  }

  return { createStore, checkZbuf, createZbuf, checkDelay, createDelay, checkTimer, checkStoreRead, checkStoreStatement, addWrite }
}

/** Whether the patch can read it, but not write it. */
function isReadOnly(store: WritableStore): store is Table {
  return store.kind === 'table' && store.setBy !== 'patch'
}

/** Whether two statements that change the same store can run in the same sample. */
function canBothHappen(write: StoreWrite, next: StoreWrite): boolean {
  if (!canFollow(write.branch, next.branch)) return false
  if (write.builder === next.builder) return true
  // The same statement is only translated anew in another pass, or was in none so far.
  return !isSameStatement(write, next) && !write.isLeftOut && !next.isLeftOut
}

/** Whether two writes come from the same place in the code, and if that is in a function, also from the same call. */
function isSameStatement(write: StoreWrite, next: StoreWrite): boolean {
  return write.call === next.call && write.callSpan === next.callSpan
}

/** What a store is given if no branch writes it: a zbuf keeps its value, a delay gets silence, and the condition of a timer does not hold. */
function getValueWithoutWrite(store: MovingStore): IrExpression {
  return store.kind === 'zbuf' ? store.state.read : createConstant(0)
}

/** The time on the next sample: 0 if the condition holds now and did not on the previous sample, otherwise one more. */
function translateTimerUpdate({ time, previous }: Timer, condition: IrExpression): IrExpression {
  const didNotHold = combine('equal', previous.read, createConstant(0))
  return choose(
    combine('and', condition, didNotHold),
    createConstant(0),
    combine('add', time.read, createConstant(1)),
  )
}

/**
 * Limits the time to what the delay holds, and interpolates between two samples. Without a fraction
 * the result is the value itself, whatever the next one is. NaN as the time has a NaN as its
 * fraction, and so gives NaN.
 */
function translateDelayRead({ line, maximum }: Delay, time: IrExpression, share: Share): IrExpression {
  const readAt = (time: IrExpression) => line.readAt(time, share)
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
