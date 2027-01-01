import { evaluateConstant } from '../constants'
import type { Span } from '../diagnostics'
import { creators } from '../language-names'
import type { Expression, ListExpression } from '../syntax'
import type { CodeChecker } from './context'
import { describeKind, describePath, describeSubject, describeUse, getOutputItemHint } from './messages'
import type { NameChecker } from './names'
import type { OwnerChecker } from './owners'
import type { Reporter } from './reporter'
import type { Selector, SelectorChecker } from './selectors'
import type { ShapeChecker } from './shapes'
import type { ValueTracker } from './value-tracker'
import { isComplete, type ListValue, type Store, type Value } from './values'

const storeCreators = new Map<string, Store['kind']>([
  ['createZbuf', 'zbuf'],
  ['createDelay', 'delay'],
  ['createTimer', 'timer'],
  ['createTable', 'table'],
])

export type ListChecker = ReturnType<typeof createListChecker>

/** Creates what checks lists and their items. */
export function createListChecker(
  { report, reportMismatch }: Reporter,
  { createUnknown, findUnknown, findKind, requireNumber, isUndecided, useItem, settleValue, describeActual, getPairHint }: ValueTracker,
  { rejectMemory }: NameChecker,
  { checkPosition }: OwnerChecker,
  { selectMember, selectByNumber }: SelectorChecker,
  { pickValue }: ShapeChecker,
  { checkValue }: CodeChecker,
) {
  function checkList({ items }: ListExpression): ListValue {
    const values = items.map((item) => {
      const value = rejectCreator(item) || rejectMemory(item, describeProblem) ? null : checkValue(item)
      return value && settleValue(value)
    })
    return { kind: 'list', items: values, isComplete: values.every(isComplete) }
  }

  /** Whether an item creates memory, which is reported then. */
  function rejectCreator(item: Expression): boolean {
    const store = item.kind === 'call' && storeCreators.get(item.name)
    if (!store) return false
    const example = creators.get(`${item.name}s`)
    const hint = example ? `. To create several at once, write "${example}"` : ''
    report(describeProblem(`a ${store}`) + hint, item.span)
    return true
  }

  function describeProblem(memory: string): string {
    return `A list in brackets cannot hold ${memory}, only numbers, symbols, objects, functions and other lists`
  }

  /** The item of what an expression gives, or the member if that is an object. Null if there was an error. */
  function checkItem(owner: Value | null, expression: Expression, index: Expression, span: Span): Value | null {
    const indexValue = checkValue(index)
    if (owner?.kind === 'object' && owner.isMachineOutput && indexValue && findKind(indexValue) === 'number') {
      const path = describePath(expression)
      reportMismatch(`${describeSubject(expression)} is ${describeKind(owner)}, not a list, so it has no items${path ? getOutputItemHint(owner, path, index) : ''}`, span)
      return null
    }
    return owner && pickItem(owner, expression, index, indexValue, span, ({ picker, candidates }) => pickValue(picker, candidates))
  }

  /**
   * Like `checkItem`, for an index that was checked already, and has the value null if it has an error.
   * Which item it is can change while the patch plays, and `pick` gives the value then.
   */
  function pickItem(owner: Value, expression: Expression, index: Expression, indexValue: Value | null, span: Span, pick: Selector): Value | null {
    const [kind, indexKind] = [findKind(owner), indexValue && findKind(indexValue)]
    const unknown = findUnknown(owner)
    // Without the index, it could be a list or an object.
    if (kind === null && !indexValue) return null
    if (unknown && indexValue && (kind === null || kind === 'memory')) {
      // An unknown value with methods can still be an object.
      if (indexKind === 'symbol') return selectMember(owner, expression, index, indexValue, pick)
      // It can be a list or an object, and each call decides.
      if (indexKind === null && kind === null) return createUnknown()
    }
    if (kind === 'object') return indexValue && selectMember(owner, expression, index, indexValue, pick)
    const path = describePath(expression)
    const subject = path === null ? 'This' : `"${path}"`
    if (kind !== 'list' && !(unknown && kind === null)) {
      const [expected, parts] = indexKind === 'symbol' ? ['an object', 'members'] : ['a list', 'items']
      const actual = unknown ? `also used as ${describeUse(unknown)}` : `${describeKind(owner)}, not ${expected}`
      reportMismatch(`${subject} is ${actual}, so it has no ${parts}${getPairHint(owner)}`, span)
      return null
    }
    if (unknown) unknown.use = 'list'
    if (indexValue && indexKind === 'symbol') {
      reportMismatch(`${subject} is ${unknown ? 'also used as ' : ''}a list, so its index has to be a number, not ${describeActual(indexValue)}`, index.span)
      return null
    }
    const checkedIndex = requireNumber(indexValue, index)
    if (!checkedIndex) return null
    if (isUndecided(checkedIndex)) return createUnknown()
    const value = evaluateConstant(checkedIndex)
    // Of an unknown list, each call decides whether such an index can pick its items.
    if (value === null) return owner.kind === 'list' ? selectByNumber(owner, expression, index, checkedIndex, pick) : createUnknown()
    const position = checkPosition(owner.kind === 'list' ? owner.items.length : null, path, index, value)
    if (position === null) return null
    return owner.kind === 'list' ? owner.items[position]! : useItem(unknown!, position)
  }

  return { checkList, checkItem, pickItem }
}
