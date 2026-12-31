import { defaultScopeSeconds, maxScopes, maxScopeSeconds, minScopeSeconds, scopeViews, type ChannelCounts, type FileParam, type ScopeParam, type ScopeView } from '../../runtime/abi'
import { choose, combine, createConstant, type IrExpression } from '../ir'
import { getRootBlock, type State } from '../patch-builder'
import { creators } from '../language-names'
import type { Call, Expression, MethodCall } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describeKind, describePath, getReadExample } from './messages'
import { findMemberExpression, type ObjectChecker, type OptionInfo } from './objects'
import type { ParamChecker } from './params'
import type { Reporter } from './reporter'
import type { StoreChecker } from './stores'
import { translateLimitedIndex } from './tables'
import type { ValueTracker } from './value-tracker'
import type { Curve, SignalScope, Store, Table, Value } from './values'

const creator = 'createScope'

/** How messages name one. */
const kind = 'scope'

/** What a playhead gives while there is nothing to mark. */
const none = -1

/** How many signals one can show. */
const maxSignals = 2

const options: OptionInfo[] = [
  { name: 'seconds', isRequired: false, example: '2' },
  { name: 'min', isRequired: false, example: '0' },
  { name: 'max', isRequired: false, example: '1' },
  { name: 'show', isRequired: false, example: "'spectrum'" },
]

/** What a scope is given, which ends up in a channel of its own. */
export interface ScopeSignal {
  /** Set by the statement that writes it. Belongs to the patch itself, also if that statement is in a branch. */
  local: number
  /** Keeps the value for the samples in which no statement writes it. Null if one always does. */
  held: State | null
}

export type ScopeChecker = ReturnType<typeof createScopeChecker>

/**
 * Creates what checks `createScope` and what is written to one. The IR has no scopes: what they are given goes into
 * further output channels, behind all others, which only the display reads. So a scope cannot change the sound. The same
 * goes for `show` of a param table or a curve, with the item or the position that the page marks.
 */
export function createScopeChecker(
  current: Place,
  { report, reportUse }: Reporter,
  { infos, getFullName, evaluateNumber, checkRange }: ParamChecker,
  { checkOptions }: ObjectChecker,
  { createStore, addWrite }: StoreChecker,
  { shareValue }: ValueTracker,
  { checkValue, checkExpression }: CodeChecker,
) {
  const patchBuilder = current.builder
  /** Those of the patch and of its machines, in the order of the code. */
  const scopes: Array<{ scope: SignalScope; info: ScopeParam }> = []
  /** Also counts those that there is no room for, up to the first error. */
  let count = 0
  /** What the param tables, the curves and the audio files show, in the order in which the code does that first. */
  const playheads = new Map<Table | Curve | FileParam, ScopeSignal>()

  /** Null if there was an error. */
  function checkScope(name: string, { args, span }: Call): SignalScope | null {
    const settings = checkSettings(name, args, span)
    if (!settings) return null
    count++
    if (scopes.length === maxScopes) {
      report(`A patch can have up to ${maxScopes} scopes, those of its machines included, and this is one more`, span)
      return null
    }
    current.settings?.fixedNames.set(name, 'a scope, whose time and range')
    const info: ScopeParam = { isScope: true, name: getFullName(name), channel: 0, signals: 0, ...settings }
    infos.push(info)
    const scope: SignalScope = { kind, ...createStore(name), signals: [] }
    scopes.push({ scope, info })
    return scope
  }

  /** What the page starts with. Null if there was an error. */
  function checkSettings(name: string, args: Call['args'], span: Call['span']): Pick<ScopeParam, 'show' | 'seconds' | 'range'> | null {
    const values = args.map(checkValue)
    const [expression] = args
    if (!expression) return { show: scopeViews[0], seconds: defaultScopeSeconds, range: null }
    if (args.length > 1) {
      report(`"${creator}" takes nothing but options in braces, as in "${creators.get(creator)}"`, span)
      return null
    }
    const [value] = values
    if (!value || !checkOptions(creator, options, value, expression) || value.kind !== 'object') return null
    const evaluate = (option: string) => {
      const member = value.members.get(option)
      return member === undefined ? undefined : evaluateNumber(creator, name, member, findMemberExpression(expression, option))
    }
    const [seconds, min, max] = ['seconds', 'min', 'max'].map(evaluate)
    const show = checkView(value.members.get('show'), expression)
    // Reported where it is.
    if (seconds === null || min === null || max === null || show === null) return null
    if (seconds && !(seconds.value >= minScopeSeconds && seconds.value <= maxScopeSeconds)) {
      report(`A ${kind} can show from ${minScopeSeconds} to ${maxScopeSeconds} seconds, not ${seconds.value}`, seconds.span)
      return null
    }
    if (!min !== !max) {
      report(`The range of a ${kind} needs both "min" and "max", as in "{ min: 0, max: 1 }". Without them, it follows the signal`, expression.span)
      return null
    }
    const range = min && max ? checkRange(kind, min, max, [], new Map()) : null
    if (min && !range) return null
    return { show, seconds: seconds?.value ?? defaultScopeSeconds, range: range && { min: range.min, max: range.max } }
  }

  /** The default without a value. Null if there was an error. */
  function checkView(value: Value | null | undefined, expression: Expression): ScopeView | null {
    if (value === undefined) return scopeViews[0]
    if (value === null) return null
    const view = value.kind === 'symbol' ? scopeViews.find((view) => view === value.name) : undefined
    if (view) return view
    const names = scopeViews.map((view) => `'${view}'`)
    const actual = value.kind === 'symbol' ? `'${value.name}'` : describeKind(value)
    report(`The option "show" of "${creator}" has to be ${names.slice(0, -1).join(', ')} or ${names.at(-1)}, not ${actual}`, findMemberExpression(expression, 'show').span)
    return null
  }

  /** A call of a method as a statement, which can only be `write`. */
  function checkScopeWrite(scope: SignalScope, call: MethodCall): void {
    const { receiver, args, span } = call
    const path = describePath(receiver) ?? scope.name
    if (args.length < 1 || args.length > maxSignals) {
      reportUse(`"${path}.write" takes one or two signals, as in "${getReadExample(kind, path)}"`, span)
      return void args.forEach(checkExpression)
    }
    addWrite(scope, `a ${kind}`, call)
    const values = args.map(checkExpression)
    const { builder } = current
    // Otherwise, only one of the two gets into the patch.
    if (scope.builder !== builder || builder !== patchBuilder) return
    for (const [i, value] of values.entries()) {
      scope.signals[i] ??= createSignal(0)
      if (value) builder.setLocal(scope.signals[i].local, value)
    }
  }

  /** A call of `show` as a statement, which tells the page which item of a param table plays, or where a curve is read. */
  function checkShow(store: Table | Curve, call: MethodCall): void {
    const { receiver, args, span } = call
    const path = describePath(receiver) ?? store.name
    const [argument] = args
    if (!argument || args.length > 1) {
      const [expected, example] = store.kind === 'curve' ? ['from 0 to 1', 'position'] : ['of the item that plays', 'step']
      reportUse(`"${path}.show" takes one value, the position ${expected}, as in "${path}.show(${example});"`, span)
      return void args.forEach(checkExpression)
    }
    addWrite(store, store.kind === 'curve' ? 'a curve' : 'a param table', call)
    const position = checkExpression(argument)
    const { builder } = current
    if (!position || store.builder !== builder || builder !== patchBuilder) return
    showPlace(store, store.kind === 'curve' ? translateShownPosition(position) : translateShownItem(store, position))
  }

  /** Gives the playhead of something a place, or `none`. */
  function showPlace(shown: Table | Curve | FileParam, place: IrExpression): void {
    let signal = playheads.get(shown)
    if (!signal) playheads.set(shown, (signal = createSignal(none)))
    current.builder.setLocal(signal.local, place)
  }

  /** For the position in an audio file as a part of its length, with the number of the file in its list. */
  function showFilePlace(param: FileParam, item: IrExpression, position: IrExpression): void {
    if (current.builder !== patchBuilder) return
    const shown = shareValue(translateShownPosition(position))
    // Rounding to f32 must not turn the end of a file into the start of the next one.
    const place = combine('add', item, combine('min', shown, createConstant(0.9999)))
    showPlace(param, choose(combine('lessThan', shown, createConstant(0)), shown, place))
  }

  function translateShownItem(table: Table, position: IrExpression): IrExpression {
    const shared = shareValue(position)
    // Neither NaN nor an infinity gives 0.
    const isFinite = combine('equal', combine('subtract', shared, shared), createConstant(0))
    return choose(isFinite, translateLimitedIndex(table, shared, shareValue), createConstant(none))
  }

  /** From 1 on, the curve is over, so that an envelope at its end marks nothing. NaN fails both conditions. */
  function translateShownPosition(position: IrExpression): IrExpression {
    const shared = shareValue(position)
    const isBefore = combine('lessThan', shared, createConstant(1))
    const isAfterStart = combine('greaterOrEqual', shared, createConstant(0))
    return choose(isBefore, choose(isAfterStart, shared, createConstant(none)), createConstant(none))
  }

  function createSignal(initial: number): ScopeSignal {
    const root = getRootBlock(patchBuilder.block)
    return { local: patchBuilder.addLocal(root), held: patchBuilder.block === root ? null : patchBuilder.createState(initial) }
  }

  /** Reports a call of a method that gives no value but is used as one. */
  function rejectValue({ name }: Store, { receiver, method, args, span }: MethodCall): null {
    const path = describePath(receiver) ?? name
    reportUse(`"${path}.${method}" gives no value, so it has to be a statement of its own`, span)
    args.forEach(checkExpression)
    return null
  }

  /** Gives each signal its channel, once those of the patch are known. */
  function finishScopes(counts: ChannelCounts): void {
    const { body } = patchBuilder.block
    const first = counts.outputs + (counts.cv ?? 0)
    let channel = 0
    const finishSignal = ({ local, held }: ScopeSignal): void => {
      if (held) body.unshift({ kind: 'setLocal', local, value: held.read })
      body.push({ kind: 'setOutput', channel: first + channel++, value: { kind: 'local', type: 'sample', local } })
      if (held) body.push(held.write({ kind: 'local', type: 'sample', local }))
    }
    for (const { scope, info } of scopes) {
      Object.assign(info, { channel, signals: scope.signals.length })
      scope.signals.forEach(finishSignal)
    }
    if (channel > 0) counts.scopes = channel
    for (const [i, [store, signal]] of [...playheads].entries()) {
      finishSignal(signal)
      if ('isFile' in store) {
        store.playhead = i
        continue
      }
      const { firstId } = patchBuilder.tables[store.kind === 'curve' ? store.positions : store.table]!.params!
      Object.assign(infos.find((info) => (info.points ? info.id : info.items?.[0]!.id) === firstId)!, { playhead: i })
    }
    if (playheads.size > 0) counts.playheads = playheads.size
  }

  return { getCount: () => count, checkScope, checkScopeWrite, rejectValue, checkShow, showFilePlace, finishScopes }
}
