import { evaluateConstant } from '../constants'
import type { Span } from '../diagnostics'
import type { Expression, ListExpression } from '../syntax'
import type { CodeChecker } from './context'
import { describeItemCount, describeKind, describePath } from './messages'
import type { NameChecker } from './names'
import type { Reporter } from './reporter'
import type { ValueTracker } from './value-tracker'
import { isComplete, isStore, valueNames, type ListValue, type Store, type Value } from './values'

const storeCreators = new Map<string, Store['kind']>([
  ['createZbuf', 'zbuf'],
  ['createDelay', 'delay'],
  ['createTimer', 'timer'],
])

/** Creates what checks lists and their items. */
export function createListChecker(
  { report, reportMismatch, reportInPass }: Reporter,
  { createUnknown, findUnknown, useItem, isUndecided, settleValue }: ValueTracker,
  { findVariable }: NameChecker,
  { checkValue, checkExpression }: CodeChecker,
) {
  function checkList({ items }: ListExpression): ListValue {
    const values = items.map((item) => {
      const store = findStoreKind(item)
      if (store) report(`A list cannot hold a ${store} so far, only numbers, symbols, objects, functions and other lists`, item.span)
      const value = store ? null : checkValue(item)
      return value && settleValue(value)
    })
    return { kind: 'list', items: values, isComplete: values.every(isComplete) }
  }

  /** The kind of store that an expression stands for or creates. Null if it is anything else. */
  function findStoreKind(expression: Expression): Store['kind'] | null {
    if (expression.kind === 'call') return storeCreators.get(expression.name) ?? null
    if (expression.kind !== 'reference' || expression.index) return null
    const content = findVariable(expression.name).variable?.content
    return isStore(content) ? content.kind : null
  }

  /** The item of what an expression gives. Null if there was an error. */
  function checkItem(owner: Value | null, expression: Expression, index: Expression, span: Span): Value | null {
    const checkedIndex = checkExpression(index)
    if (!owner) return null
    const path = describePath(expression)
    const unknown = findUnknown(owner)
    if (owner.kind !== 'list' && unknown?.use !== null && unknown?.use !== 'list') {
      const kind = unknown ? `also used as ${valueNames[unknown.use!]}` : `${describeKind(owner)}, not a list`
      reportMismatch(`${path === null ? 'This' : `"${path}"`} is ${kind}, so it has no items`, span)
      return null
    }
    if (unknown) unknown.use = 'list'
    if (!checkedIndex) return null
    if (isUndecided(checkedIndex)) return createUnknown()
    const position = evaluateConstant(checkedIndex)
    if (position === null) {
      reportMismatch(
        'The index of an item has to be known while compiling, so it cannot depend on inputs, params, zbufs, delays, timers, the sample rate or "let" variables',
        index.span,
      )
      return null
    }
    const count = owner.kind === 'list' ? owner.items.length : Infinity
    if (Number.isInteger(position) && position >= 0 && position < count) {
      // Turns -0 into 0.
      return owner.kind === 'list' ? owner.items[position]! : useItem(unknown!, Math.abs(position))
    }
    const range = count === 1 ? '0' : `a whole number from 0${count === Infinity ? '' : ` to ${count - 1}`}`
    const reason = count === Infinity ? '' : `${path === null ? 'This list' : `"${path}"`} has ${describeItemCount(count)}, so `
    const problem = count === 0 ? `${reason}there is none to read` : `${reason}${reason ? 'the' : 'The'} index has to be ${range}, not ${position}`
    reportInPass(problem, index.span)
    return null
  }

  return { checkList, checkItem }
}
