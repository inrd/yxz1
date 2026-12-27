import { evaluateConstant, isFixed } from '../constants'
import { choose, combine, createConstant, type IrExpression } from '../ir'
import type { Expression } from '../syntax'
import type { Place } from './context'
import { describeItemCount, describeMembers, describePath, describePlace, describeSubject, describeSymbols } from './messages'
import { findMemberExpression, type ObjectChecker } from './objects'
import type { ParamChecker } from './params'
import type { Reporter } from './reporter'
import type { Candidate, Picker } from './shapes'
import { translateTableIndex } from './tables'
import type { ValueTracker } from './value-tracker'
import type { ChoiceValue, ListValue, ObjectValue, Value } from './values'

/** From how many constant items on a list is read from memory. With fewer, choosing between them takes no longer. */
const minTableItems = 4

/** Several values, and what tells which one of them is picked while the patch plays. */
export interface Selection {
  /** What picks at once. */
  picker: Picker
  /** At least one. */
  candidates: readonly Candidate[]
  /** What the choice depends on. If it is fixed, the same one is always picked. */
  position: IrExpression
  /** The number of the one that is picked, which can be used any number of times. */
  getNumber: () => IrExpression
  /** What the code of a selection from the results of functions would have for the values and the index, for messages. The call is as in `Picker`. */
  getResultParts: (call: string, position: number) => { values: string; index: string }
}

/** Gives the value for a selection. Null if there was an error. */
export type Selector = (selection: Selection) => Value | null

export type SelectorChecker = ReturnType<typeof createSelectorChecker>

/** Creates what checks an index that picks a member of an object by its name, or an item of a list by a number that is not constant. */
export function createSelectorChecker(
  current: Place,
  { reportMismatch, reportValue }: Reporter,
  { createUnknown, findUnknown, findKind, useMember, shareValue, describeActual }: ValueTracker,
  { findMember }: ObjectChecker,
  { findParam }: ParamChecker,
) {
  /** The member of an object, or of an unknown value that can be one, that an index stands for. Null if there was an error. */
  function selectMember(owner: Value, expression: Expression, index: Expression, name: Value, pick: Selector): Value | null {
    const kind = findKind(name)
    if (kind !== null && kind !== 'symbol') {
      const object = findUnknown(owner) ? 'also used as an object' : 'an object'
      reportMismatch(`${describeSubject(expression)} is ${object}, so its index has to be a symbol or a param with choices, not ${describeActual(name)}`, index.span)
      return null
    }
    const unknown = findUnknown(owner)
    if (name.kind === 'choice') return selectByChoice(owner, expression, index, name, pick)
    if (name.kind === 'symbol') return unknown ? useMember(unknown, name.name) : findMember(owner, expression, name.name, index.span)
    // Each call of the function decides which one it is.
    findUnknown(name)!.use = 'symbol'
    if (unknown) unknown.use = 'object'
    return createUnknown()
  }

  /** Null if there was an error. */
  function selectByChoice(owner: Value, expression: Expression, index: Expression, choice: ChoiceValue, pick: Selector): Value | null {
    const { choices, number } = choice
    const unknown = findUnknown(owner)
    if (!unknown) {
      const { members, privateNames } = owner as ObjectValue
      const names = [...members.keys()].filter((name) => !privateNames?.has(name))
      if (!checkChoices(describeSubject(expression), 'member', names, index, choice, describeMembers(names))) return null
    }
    const candidates = choices.map((name): Candidate => {
      const literal = expression.kind === 'object' ? findMemberExpression(expression, name) : null
      return {
        value: unknown ? useMember(unknown, name) : (owner as ObjectValue).members.get(name)!,
        expression: { kind: 'member', receiver: expression, name, nameSpan: index.span, span: index.span },
        fallback: `the member "${name}"`,
        literal,
        span: literal?.span ?? index.span,
      }
    })
    const getResultParts: Selection['getResultParts'] = (call, i) => ({ values: `{ ${choices[i]}: ${call}, ... }`, index: describePath(index) ?? choice.name ?? 'name' })
    const picker: Picker = {
      start: `${choice.name === null ? 'A changing symbol' : 'A param with choices'} can only pick`,
      getResultExample: (call, i) => getIndexExample(getResultParts(call, i)),
      canPickSymbols: true,
      pickNumber: (numbers) => chooseByChoice(number, numbers),
    }
    return pick({ picker, candidates, position: number, getNumber: () => number, getResultParts })
  }

  /** The item of a list that a number stands for which is not constant. Null if there was an error. */
  function selectByNumber({ items }: ListValue, expression: Expression, index: Expression, number: IrExpression, pick: Selector): Value | null {
    if (!checkCount(items.length, expression, index, number)) return null
    const candidates = items.map((value, i): Candidate => {
      const literal = expression.kind === 'list' ? expression.items[i]! : null
      const position: Expression = { kind: 'number', value: i, span: index.span }
      return {
        value,
        expression: { kind: 'item', receiver: expression, index: position, span: index.span },
        fallback: `the item ${i}`,
        literal,
        span: literal?.span ?? index.span,
      }
    })
    // A param stays within its range, which fits.
    const position = findParam(number) ? number : shareValue(translateTableIndex({ length: createConstant(items.length), ends: 'wrap' }, number, shareValue))
    const getResultParts: Selection['getResultParts'] = (call) => ({ values: `[${call}, ...]`, index: describePath(index) ?? 'i' })
    const picker: Picker = {
      start: 'An index that is not constant can only pick',
      getResultExample: (call, i) => getIndexExample(getResultParts(call, i)),
      canPickSymbols: true,
      pickNumber: (numbers) => readItem(numbers, position) ?? chooseItem(numbers, position),
    }
    // Chosen like an item, so that it is always the number of the same one, also for NaN and beyond 2^53.
    const getNumber = () => shareValue(chooseItem(items.map((_, i) => createConstant(i)), position))
    return pick({ picker, candidates, position, getNumber, getResultParts })
  }

  /**
   * The same as `chooseItem`, bit for bit, but read from memory, where equal lists are the same one. Null if that is
   * not possible or not worth it: a fixed position is only looked up once, and that has to stay a fixed value.
   */
  function readItem(items: readonly IrExpression[], position: IrExpression): IrExpression | null {
    const { builder } = current
    if (items.length < minTableItems || builder.isEvaluated || isFixed(position)) return null
    const values: number[] = []
    for (const item of items) {
      const value = evaluateConstant(item)
      if (value === null) return null
      values.push(value)
    }
    return { kind: 'readTable', type: 'sample', table: builder.addConstantTable(describePlace(current, 'list'), values), index: position }
  }

  /** Whether a list has items to pick from, as many as the range of a param needs that is used as the index. */
  function checkCount(count: number, expression: Expression, index: Expression, number: IrExpression): boolean {
    const path = describePath(expression)
    const start = `${path === null ? 'This list' : `"${path}"`} has ${describeItemCount(count)}, so`
    if (count === 0) {
      reportValue(`${start} there is none to read`, index.span)
      return false
    }
    return checkParamRange(start, 'index', count, index, number)
  }

  /**
   * Whether the range of a param that is used as a position fits what there is, of which there is at least
   * one. Anything else than a param fits, because it goes round. The `start` of the message tells how many there are.
   */
  function checkParamRange(start: string, kind: 'index' | 'row' | 'column', count: number, expression: Expression, number: IrExpression): boolean {
    const param = findParam(number)
    if (!param || (param.min >= 0 && param.max < count)) return true
    const range = `"${describePath(expression) ?? param.name}", which goes from ${param.min} to ${param.max}`
    const problem = count === 1 ? `the ${kind} can only be 0` : `a param as the ${kind} has to stay within 0 to ${count - 1}`
    reportValue(`${start} ${problem}, unlike ${range}`, expression.span)
    return false
  }

  /** Whether there is a member, a row, a column or a table for every choice of a changing symbol. The `end` of the message lists those that there are. */
  function checkChoices(subject: string, kind: 'member' | 'row' | 'column' | 'table', names: readonly string[], expression: Expression, { name, choices }: ChoiceValue, end: string): boolean {
    const missing = choices.filter((choice) => !names.includes(choice))
    if (missing.length === 0) return true
    const param = describePath(expression) ?? name
    reportMismatch(`${subject} needs a ${kind} for every choice of ${param === null ? 'this symbol' : `"${param}"`}, but has none for ${describeSymbols(missing)}. ${end}`, expression.span)
    return false
  }

  return { selectMember, selectByNumber, checkParamRange, checkChoices }
}

/** The number for the current choice of a param or of another changing symbol, in the order of the choices. */
export function chooseByChoice(choice: IrExpression, numbers: readonly IrExpression[]): IrExpression {
  // It is always one of its choices, so the last one needs no comparison.
  return numbers.reduceRight((others, number, i) => choose(combine('equal', choice, createConstant(i)), number, others))
}

function getIndexExample({ values, index }: ReturnType<Selection['getResultParts']>): string {
  return `${values}[${index}]`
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
