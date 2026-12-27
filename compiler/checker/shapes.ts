import type { Span } from '../diagnostics'
import { createConstant, type IrExpression } from '../ir'
import type { Expression } from '../syntax'
import type { Place } from './context'
import type { GrowthChecker } from './growth'
import { describeItemCount, describePath } from './messages'
import type { Reporter } from './reporter'
import { chooseByChoice } from './selectors'
import type { ValueTracker } from './value-tracker'
import { isComplete, type ListValue, type ObjectValue, type Value } from './values'

/** What picks one of several values while the patch plays. */
export interface Picker {
  /** How messages about it start, up to what it can pick, as in "A param with choices can only pick". */
  start: string
  /** How to pick between the results of functions instead. The call is that of a function in the candidate with this position. */
  getResultExample: (call: string, position: number) => string
  /** Whether it always gives one of the values as it is, and never a mix of them. */
  canPickSymbols: boolean
  /** The expression that picks one of several numbers, in the order of the candidates. For an object or a list, it is used once per number in it. */
  pickNumber: (numbers: IrExpression[]) => IrExpression
}

/** One of the values that can be picked. */
export interface Candidate {
  /** Null if it has an error, which was reported where it is. */
  value: Value | null
  /** What gives it, for messages. */
  expression: Expression
  /** How messages name it if the expression has no name. */
  fallback: string
  /** The code of the value itself, if that stands right there. */
  literal: Expression | null
  /** Where to report what is wrong with it. */
  span: Span
}

export type ShapeChecker = ReturnType<typeof createShapeChecker>

/**
 * Creates what picks one of several values that all have the same shape: numbers, symbols, objects with the
 * same members, or lists of the same length. The IR has only numbers, so each one in an object or a
 * list is picked separately, and for symbols, it is the number of a choice.
 */
export function createShapeChecker(
  current: Place,
  { reportMismatch }: Reporter,
  { createUnknown, findUnknown, findKind, requireNumber, useMember, useItem, shareValue, settleValue, describeActual }: ValueTracker,
  { isTooLarge, reportPickGrowth }: GrowthChecker,
) {
  /** Null if there was an error. There is at least one candidate. */
  function pickValue(picker: Picker, candidates: readonly Candidate[], isPart = false): Value | null {
    if (!candidates.every(({ value }) => isComplete(value))) return null
    const values = candidates.map(({ value }) => value!)
    const kinds = values.map(findKind)
    const unfit = kinds.findIndex((kind) => kind === 'function' || (kind === 'symbol' && !picker.canPickSymbols) || kind === 'machine' || kind === 'memory')
    if (unfit >= 0) {
      reportUnfit(picker, candidates[unfit]!, unfit)
      return null
    }
    const first = kinds.findIndex((kind) => kind !== null)
    // Each call of the function decides what they are.
    if (first < 0) return createUnknown()
    const kind = kinds[first]!
    const other = kinds.findIndex((other) => other !== null && other !== kind)
    if (other >= 0) {
      reportDifference(picker, candidates[other]!, `${describeKindOf(candidates[other]!)}, and ${describeCandidate(candidates[first]!)} ${describeKindOf(candidates[first]!)}`)
      return null
    }
    if (kind === 'object') return pickObject(picker, candidates, values)
    if (kind === 'list') return pickList(picker, candidates, values)
    if (kind === 'symbol') return pickSymbol(picker, values)
    const numbers = candidates.map(({ value, expression }) => requireNumber(value, expression))
    return numbers.every((number) => number !== null) ? pickNumber(picker, candidates, numbers, isPart) : null
  }

  function pickNumber({ pickNumber }: Picker, candidates: readonly Candidate[], numbers: IrExpression[], isPart: boolean): Value | null {
    const picked = pickNumber(numbers)
    countPicked(picked, numbers)
    if (!isPart) return picked
    if (isTooLarge()) {
      reportPickGrowth(candidates[0]!.span)
      return null
    }
    // An object or a list keeps its values, also if what picked them changes, and can be read many times.
    return settleValue(picked)
  }

  /** Has the different names that can be picked as its choices. If there is only one, it is a symbol that never changes. */
  function pickSymbol(picker: Picker, values: readonly Value[]): Value {
    if (values.some(findUnknown)) return pickUnknown(values, 'symbol')
    const names = values.map((value) => (value.kind === 'symbol' ? [value.name] : value.kind === 'choice' ? value.choices : []))
    const choices = [...new Set(names.flat())]
    if (choices.length === 1) return { kind: 'symbol', name: choices[0]! }
    const numbers = values.map((value, i) => {
      const positions = names[i]!.map((name) => createConstant(choices.indexOf(name)))
      return value.kind === 'choice' ? chooseByChoice(value.number, positions) : positions[0]!
    })
    const picked = picker.pickNumber(numbers)
    countPicked(picked, numbers)
    // Computed here, so that it stays the same if what picked it changes.
    return { kind: 'choice', name: null, choices, number: shareValue(picked) }
  }

  function countPicked(picked: IrExpression, { length }: readonly IrExpression[]): void {
    // As many as a chain of `?:` would insert, or a single one that reads them from memory.
    if (current.callSpan || current.passes.length > 0) current.insertedExpressions += picked.kind === 'readTable' ? 1 : length
  }

  /** Null if there was an error. */
  function pickObject(picker: Picker, candidates: readonly Candidate[], values: readonly Value[]): Value | null {
    const objects = values.map((value) => (value.kind === 'object' ? value : null))
    const first = objects.findIndex((object) => object !== null)
    if (first < 0) return pickUnknown(values, 'object')
    const names = getNames(objects[first]!)
    for (const [i, object] of objects.entries()) {
      if (!object) continue
      const otherNames = getNames(object)
      const missing = names.find((name) => !otherNames.includes(name))
      const added = otherNames.find((name) => !names.includes(name))
      if (missing === undefined && added === undefined) continue
      const [without, having] = missing === undefined ? [first, i] : [i, first]
      reportDifference(picker, candidates[without]!, `has no member "${missing ?? added}", unlike ${describeCandidate(candidates[having]!)}`)
      return null
    }
    const members = new Map<string, Value>()
    for (const name of names) {
      const parts = candidates.map((candidate, i) => {
        const value = objects[i] ? objects[i].members.get(name)! : useMember(findUnknown(values[i]!)!, name)
        const { literal, expression, fallback, span } = candidate
        const part = literal?.kind === 'object' ? (literal.members.find((member) => member.name === name)?.value ?? null) : null
        return {
          value,
          expression: { kind: 'member', receiver: expression, name, nameSpan: span, span } as const,
          fallback: `the member "${name}" of ${fallback}`,
          literal: part,
          span: part?.span ?? span,
        }
      })
      const member = pickValue(picker, parts, true)
      if (!member) return null
      members.set(name, member)
    }
    return { kind: 'object', members, isComplete: true }
  }

  /** Null if there was an error. */
  function pickList(picker: Picker, candidates: readonly Candidate[], values: readonly Value[]): Value | null {
    const lists = values.map((value) => (value.kind === 'list' ? value : null))
    const first = lists.findIndex((list) => list !== null)
    if (first < 0) return pickUnknown(values, 'list')
    const { length } = lists[first]!.items
    const other = lists.findIndex((list) => list && list.items.length !== length)
    if (other >= 0) {
      const [count, firstCount] = [lists[other]!.items.length, length].map(describeItemCount)
      reportDifference(picker, candidates[other]!, `has ${count}, and ${describeCandidate(candidates[first]!)} has ${firstCount}`)
      return null
    }
    const items: ListValue['items'][number][] = []
    for (let index = 0; index < length; index++) {
      const parts = candidates.map((candidate, i) => {
        const value = lists[i] ? lists[i].items[index]! : useItem(findUnknown(values[i]!)!, index)
        const { literal, expression, fallback, span } = candidate
        const part = literal?.kind === 'list' ? literal.items[index]! : null
        return {
          value,
          expression: { kind: 'item', receiver: expression, index: { kind: 'number', value: index, span }, span } as const,
          fallback: `the item ${index} of ${fallback}`,
          literal: part,
          span: part?.span ?? span,
        }
      })
      const item = pickValue(picker, parts, true)
      if (!item) return null
      items.push(item)
    }
    return { kind: 'list', items, isComplete: true }
  }

  /** What stands for one of several unknown values, of which at least one is used as an object, a list or a symbol. */
  function pickUnknown(values: readonly Value[], use: 'object' | 'list' | 'symbol'): Value {
    const result = createUnknown()
    for (const value of [...values, result]) findUnknown(value)!.use = use
    return result
  }

  function reportUnfit({ start, getResultExample, canPickSymbols }: Picker, candidate: Candidate, position: number): void {
    const { value, expression, literal, span } = candidate
    const path = describePath(expression) ?? (literal && describePath(literal)) ?? 'f'
    const hint = findKind(value!) === 'function' ? `. Choose between the results instead, as in "${getResultExample(`${path}(x)`, position)}"` : ''
    const kinds = canPickSymbols ? 'numbers and symbols, or objects and lists of them' : 'numbers, or objects and lists of numbers'
    reportMismatch(`${start} ${kinds}, but ${describeCandidate(candidate)} ${describeKindOf(candidate)}${hint}`, span)
  }

  function reportDifference({ start }: Picker, candidate: Candidate, difference: string): void {
    reportMismatch(`${start} values of the same shape, but ${describeCandidate(candidate)} ${difference}`, candidate.span)
  }

  function describeKindOf({ value }: Candidate): string {
    return `${findUnknown(value!) ? 'is also used as' : 'is'} ${describeActual(value!)}`
  }

  return { pickValue }
}

function describeCandidate({ expression, fallback }: Candidate): string {
  if (expression.kind === 'symbol') return `'${expression.name}'`
  const path = describePath(expression)
  return path === null ? fallback : `"${path}"`
}

/** The members that can be read. */
function getNames({ members, privateNames }: ObjectValue): string[] {
  return [...members.keys()].filter((name) => !privateNames?.has(name))
}
