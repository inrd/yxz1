import type { Span } from '../diagnostics'
import { choose, combine, createConstant, type IrExpression } from '../ir'
import type { Expression } from '../syntax'
import type { Place } from './context'
import { describeItemCount, describeKind, describeMembers, describePath, describeSubject, describeSymbols, describeUse } from './messages'
import { findMemberExpression, type ObjectChecker } from './objects'
import type { ParamChecker } from './params'
import type { Reporter } from './reporter'
import { translateTableIndex } from './tables'
import type { ValueTracker } from './value-tracker'
import type { ChoiceValue, ListValue, ObjectValue, Value } from './values'

export type SelectorChecker = ReturnType<typeof createSelectorChecker>

/** Creates what checks an index that picks a member of an object by its name, or an item of a list by a number that is not constant. */
export function createSelectorChecker(
  current: Place,
  { reportMismatch, reportValue }: Reporter,
  { createUnknown, findUnknown, findKind, requireNumber, useMember, shareValue }: ValueTracker,
  { findMember }: ObjectChecker,
  { findParam }: ParamChecker,
) {
  /** The member of an object, or of an unknown value that can be one, that an index stands for. Null if there was an error. */
  function selectMember(owner: Value, expression: Expression, index: Expression, name: Value): Value | null {
    const kind = findKind(name)
    if (kind !== null && kind !== 'symbol') {
      const object = findUnknown(owner) ? 'also used as an object' : 'an object'
      reportMismatch(`${describeSubject(expression)} is ${object}, so its index has to be a symbol or a param with choices, not ${describeActual(name)}`, index.span)
      return null
    }
    const unknown = findUnknown(owner)
    if (name.kind === 'choice') return selectByChoice(owner, expression, index, name)
    if (name.kind === 'symbol') return unknown ? useMember(unknown, name.name) : findMember(owner, expression, name.name, index.span)
    // Each call of the function decides which one it is.
    findUnknown(name)!.use = 'symbol'
    if (unknown) unknown.use = 'object'
    return createUnknown()
  }

  /** Null if there was an error. */
  function selectByChoice(owner: Value, expression: Expression, index: Expression, choice: ChoiceValue): IrExpression | null {
    const { choices, number } = choice
    const unknown = findUnknown(owner)
    if (!unknown && !checkChoices(owner as ObjectValue, expression, index, choice)) return null
    countSelects(choices.length)
    const members: IrExpression[] = []
    for (const name of choices) {
      const member = unknown ? useMember(unknown, name) : (owner as ObjectValue).members.get(name)!
      const memberExpression: Expression = { kind: 'member', receiver: expression, name, nameSpan: index.span, span: index.span }
      const span = expression.kind === 'object' ? findMemberExpression(expression, name).span : index.span
      const picked = requirePicked(member, 'A param with choices', memberExpression, `the member "${name}"`, span)
      if (!picked) return null
      members.push(picked)
    }
    // The param is always one of its choices, so the last one needs no comparison.
    return members.reduceRight((others, member, i) => choose(combine('equal', number, createConstant(i)), member, others))
  }

  /** The item of a list that a number stands for which is not constant. Null if there was an error. */
  function selectByNumber({ items }: ListValue, expression: Expression, index: Expression, number: IrExpression): IrExpression | null {
    if (!checkCount(items.length, expression, index, number)) return null
    countSelects(items.length)
    const picked: IrExpression[] = []
    for (const [i, item] of items.entries()) {
      const position: Expression = { kind: 'number', value: i, span: index.span }
      const itemExpression: Expression = { kind: 'item', receiver: expression, index: position, span: index.span }
      const span = expression.kind === 'list' ? expression.items[i]!.span : index.span
      const value = requirePicked(item, 'An index that is not constant', itemExpression, `the item ${i}`, span)
      if (!value) return null
      picked.push(value)
    }
    // A param stays within its range, which fits.
    const position = findParam(number) ? number : shareValue(translateTableIndex({ length: createConstant(items.length), ends: 'wrap' }, number, shareValue))
    return chooseItem(picked, position)
  }

  /** Whether a list has items to pick from, as many as the range of a param needs that is used as the index. */
  function checkCount(count: number, expression: Expression, index: Expression, number: IrExpression): boolean {
    const param = findParam(number)
    if (count > 0 && (!param || (param.min >= 0 && param.max < count))) return true
    const path = describePath(expression)
    const start = `${path === null ? 'This list' : `"${path}"`} has ${describeItemCount(count)}, so`
    if (count === 0) {
      reportValue(`${start} there is none to read`, index.span)
      return false
    }
    const { name, min, max } = param!
    const range = `"${describePath(index) ?? name}", which goes from ${min} to ${max}`
    const problem = count === 1 ? `a param has nothing to pick there, such as ${range}` : `a param as the index has to stay within 0 to ${count - 1}, unlike ${range}`
    reportValue(`${start} ${problem}`, index.span)
    return false
  }

  /** Counts what a selector inserts, as a chain of `?:` would count too. */
  function countSelects(count: number): void {
    if (current.callSpan || current.passes.length > 0) current.insertedExpressions += count
  }

  /**
   * One of the values that a selector picks from, which all have to be numbers. The `fallback` is how
   * messages name it if the expression for it has no name. Null if there was an error.
   */
  function requirePicked(value: Value | null, selector: string, expression: Expression, fallback: string, span: Span): IrExpression | null {
    // An error in it was reported where the object or the list is created.
    if (!value) return null
    const kind = findKind(value)
    if (kind === null || kind === 'number') return requireNumber(value, expression)
    const path = describePath(expression)
    const verb = findUnknown(value) ? 'is also used as' : 'is'
    reportMismatch(`${selector} can only pick numbers, but ${path === null ? fallback : `"${path}"`} ${verb} ${describeActual(value)}`, span)
    return null
  }

  /** Whether an object has a member for every choice of a param. */
  function checkChoices({ members, privateNames }: ObjectValue, expression: Expression, index: Expression, { name, choices }: ChoiceValue): boolean {
    const names = [...members.keys()].filter((name) => !privateNames?.has(name))
    const missing = choices.filter((choice) => !names.includes(choice))
    if (missing.length === 0) return true
    const param = describePath(index) ?? name
    reportMismatch(
      `${describeSubject(expression)} needs a member for every choice of "${param}", but has none for ${describeSymbols(missing)}. ${describeMembers(names)}`,
      index.span,
    )
    return false
  }

  /** How messages name what a value is instead of what it should be. */
  function describeActual(value: Value): string {
    const unknown = findUnknown(value)
    return unknown ? describeUse(unknown) : describeKind(value)
  }

  return { selectMember, selectByNumber, describeActual }
}

/**
 * The item at or below a position, which is the first one for NaN. Halves the list each time instead
 * of going through it, so that the expression for a long one is not nested deeply.
 */
function chooseItem(items: readonly IrExpression[], position: IrExpression, first = 0): IrExpression {
  if (items.length === 1) return items[0]!
  const half = Math.ceil(items.length / 2)
  const isAbove = combine('greaterOrEqual', position, createConstant(first + half))
  return choose(isAbove, chooseItem(items.slice(half), position, first + half), chooseItem(items.slice(0, half), position, first))
}
