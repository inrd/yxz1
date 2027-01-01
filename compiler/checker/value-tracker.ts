import { evaluateConstant, isFixed } from '../constants'
import type { Span } from '../diagnostics'
import { createConstant, type IrExpression } from '../ir'
import type { SimpleExpression } from '../patch-builder'
import type { Declaration, Expression } from '../syntax'
import type { Place } from './context'
import { describeKind, describePath, describeSubject, describeUse, getCallExample, getNumberHint } from './messages'
import type { Reporter } from './reporter'
import type { SignalTracker } from './signals'
import { isFunction, isNumber, storeKinds, type Store, type UnknownValue, type Value, type ValueKind } from './values'

/** For a value that depends on the arguments of a function, when that is checked by itself. */
export const undecided = Symbol('undecided')

export type ValueTracker = ReturnType<typeof createValueTracker>

/** Creates what keeps track of what is known about the values, beyond what they are in the IR. */
export function createValueTracker(current: Place, { reportCreation, reportCreationValue, reportMismatch }: Reporter, { bringSignalIn }: SignalTracker) {
  /** What stands for the arguments of functions that are checked by themselves, and the variables that depend on nothing else that can change. */
  const assumedFixed = new Set<IrExpression>()
  /** Those of the `assumedFixed` that can be anything in a call. */
  const unknowns = new Map<IrExpression, UnknownValue>()
  /**
   * Constants that follow from comparing symbols alone, such as whether a function was called with a
   * certain option. As a condition, they leave out the side that is not chosen.
   */
  const symbolConditions = new Set<IrExpression>()
  /** Constants that differ between the passes of a loop, or come from the length of a list. As a condition, they leave out a side as well. */
  const passConstants = new Set<IrExpression>()
  /** What reads the variables that can be assigned again. */
  const changing = new Set<IrExpression>()
  /** What reads the variables that were computed from the tempo. */
  const tempoReads = new Set<IrExpression>()

  /** The inputs with a name that are single numbers, with how the code reads them. */
  const namedInputs = new Map<IrExpression, string>()

  /** What stands for a value that each call of the function decides about. */
  function createUnknown(): IrExpression {
    const value: IrExpression = { kind: 'local', type: 'sample', local: current.builder.addLocal() }
    assumedFixed.add(value)
    unknowns.set(value, { use: null, members: new Map(), items: new Map(), stores: storeKinds, writes: [] })
    return value
  }

  /** What stands for a value that is not known, because a function is checked by itself. */
  function findUnknown(value: Value): UnknownValue | undefined {
    return isNumber(value) ? unknowns.get(value) : undefined
  }

  /** What stands for a member of an unknown value, which has to be an object then. */
  function useMember(unknown: UnknownValue, name: string): IrExpression {
    unknown.use = 'object'
    const member = unknown.members.get(name) ?? createUnknown()
    unknown.members.set(name, member)
    return member
  }

  /** What stands for an item of an unknown value, which has to be a list then. */
  function useItem(unknown: UnknownValue, index: number): IrExpression {
    unknown.use = 'list'
    const item = unknown.items.get(index) ?? createUnknown()
    unknown.items.set(index, item)
    return item
  }

  /** Leaves only some kinds of memory that an unknown value can be. False if none would be left, and then changes nothing. */
  function narrowStores(unknown: UnknownValue, kinds: readonly Store['kind'][]): boolean {
    const left = unknown.stores.filter((kind) => kinds.includes(kind))
    if (left.length > 0) unknown.stores = left
    return left.length > 0
  }

  /** What stands for the `length` of an unknown value. That can be a list, a delay or a table, or an object with such a member. */
  function useLength(unknown: UnknownValue): IrExpression {
    const length = unknown.members.get('length') ?? createUnknown()
    unknown.members.set('length', length)
    return length
  }

  /** Null if it is not known yet. */
  function findKind(value: Value): ValueKind | null {
    if (isFunction(value)) return 'function'
    if (!isNumber(value)) return value.kind === 'choice' ? 'symbol' : value.kind
    const unknown = unknowns.get(value)
    return unknown ? unknown.use : 'number'
  }

  /** Reports anything else where only a number can be. `takesList` tells whether a list could stand there too, for the hint in the message. */
  function requireNumber(value: Value | null, expression: Expression, takesList = false): IrExpression | null {
    if (!value) return null
    if (isFunction(value)) {
      const path = describePath(expression)
      const hint = path ? `, as in "${getCallExample(value, path)}"` : '. Give it a name first, as in "const double = fn(x) { return x * 2; };"'
      reportMismatch(`${describeSubject(expression)} is a function, so it has to be called${hint}`, expression.span)
      return null
    }
    if (!isNumber(value)) {
      reportMismatch(`${describeSubject(expression)} is ${describeKind(value)}, not a number${getNumberHint(value, expression, takesList)}`, expression.span)
      return null
    }
    const unknown = unknowns.get(value)
    if (unknown) unknown.use ??= 'number'
    if (unknown?.use === 'number') return value
    if (!unknown) return bringIn(value)
    reportMismatch(`${describeSubject(expression)} is also used as ${describeUse(unknown)}, so it cannot be a number`, expression.span)
    return null
  }

  /**
   * What a value is where the checker is at the moment. In an `oversample`, something else can stand for one from
   * outside. This has to come before anything is computed from it.
   */
  function bringIn(value: IrExpression): IrExpression {
    if (isUndecided(value)) return value
    const own = bringSignalIn(value)
    if (own !== value && changing.has(value)) changing.add(own)
    return own
  }

  /** Remembers what an input is called that is a single number, for the hint in `getPairHint`. */
  function nameInput(value: IrExpression, path: string): void {
    namedInputs.set(value, path)
  }

  /** How to make an input a pair, for the end of a message about one that is used like a list. Empty for anything else. */
  function getPairHint(value: Value): string {
    const path = isNumber(value) && namedInputs.get(value)
    return path ? `. "${path}" is only a pair if its sides are read somewhere, as in "[${path}[0], ${path}[1]]"` : ''
  }

  /** How messages name what a value is instead of what it should be. If it is unknown, its use has to be known already. */
  function describeActual(value: Value): string {
    const unknown = findUnknown(value)
    return unknown ? describeUse(unknown) : describeKind(value)
  }

  /** Whether a value depends on the arguments of a function that is checked by itself, and could be fixed in a call. */
  function isUndecided(value: IrExpression): boolean {
    return value.kind !== 'constant' && !isFixed(value) && isFixed(value, assumedFixed)
  }

  /** The number that a creator is called with, which has to be constant. Null if there was an error. The hint is for the end of messages about it. */
  function evaluateCreatorValue(creator: string, name: string, checked: IrExpression, span: Span, hint = ''): number | typeof undecided | null {
    if (isUndecided(checked)) return undecided
    const value = evaluateConstant(checked)
    if (value === null) {
      reportCreation(
        name,
        `A value for "${creator}" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables${hint}`,
        span,
      )
      return null
    }
    if (!Number.isFinite(value)) {
      reportCreationValue(name, `A value for "${creator}" has to be finite, not ${value}${hint}`, span)
      return null
    }
    return value
  }

  /** What a variable with this number holds. */
  function createContent(keyword: Declaration['keyword'], value: IrExpression): SimpleExpression {
    if (keyword === 'let') {
      const content = current.builder.createLocal(value)
      changing.add(content)
      return content
    }
    return inherit(value, current.builder.createFixed(value) ?? current.builder.createLocal(value))
  }

  function shareValue(value: IrExpression): IrExpression {
    return inherit(value, current.builder.share(value))
  }

  /** A value that stays the same until the end of the sample, whatever is assigned until then. */
  function settleValue(value: Value): Value {
    if (!isNumber(value)) return value
    const own = bringIn(value)
    return changing.has(own) ? current.builder.createLocal(own) : shareValue(own)
  }

  /** Passes on what is known about a value to another expression for it, which it returns. */
  function inherit<Expression extends IrExpression>(value: IrExpression, expression: Expression): Expression {
    if (isUndecided(value)) assumedFixed.add(expression)
    if (symbolConditions.has(value)) symbolConditions.add(expression)
    if (passConstants.has(value)) passConstants.add(expression)
    if (expression.kind === 'local' && followsTempo(value)) tempoReads.add(expression)
    return expression
  }

  /** Whether a value is computed from the tempo, as far as messages have to know. */
  function followsTempo(value: IrExpression): boolean {
    if (value.kind === 'tempo' || tempoReads.has(value)) return true
    if ('operand' in value) return followsTempo(value.operand)
    return 'left' in value && (followsTempo(value.left) || followsTempo(value.right))
  }

  /** The value of a counter, or the length of a list. */
  function createPassConstant(value: number): IrExpression {
    const constant = createConstant(value)
    passConstants.add(constant)
    return constant
  }

  /** Marks what is computed from operands as one of the `passConstants` if it is constant because of one. */
  function combinePassConstants<Expression extends IrExpression>(result: Expression, ...operands: IrExpression[]): Expression {
    if (operands.some((operand) => passConstants.has(operand)) && evaluateConstant(result) !== null) passConstants.add(result)
    return result
  }

  /** Like `combinePassConstants`, and marks the result as a `symbolCondition` if all of the operands are. */
  function combineConditions(result: IrExpression, ...operands: IrExpression[]): IrExpression {
    if (operands.every((operand) => symbolConditions.has(operand))) symbolConditions.add(result)
    return combinePassConstants(result, ...operands)
  }

  return {
    passConstants,
    symbolConditions,
    nameInput,
    getPairHint,
    createUnknown,
    findUnknown,
    useMember,
    useItem,
    useLength,
    narrowStores,
    findKind,
    requireNumber,
    describeActual,
    isUndecided,
    followsTempo,
    evaluateCreatorValue,
    createContent,
    shareValue,
    settleValue,
    inherit,
    createPassConstant,
    combinePassConstants,
    combineConditions,
  }
}
