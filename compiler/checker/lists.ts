import type { Span } from '../diagnostics'
import { creators } from '../language-names'
import type { Expression, ListExpression } from '../syntax'
import type { CodeChecker } from './context'
import { describeKind, describePath } from './messages'
import type { NameChecker } from './names'
import type { OwnerChecker } from './owners'
import type { Reporter } from './reporter'
import { undecided, type ValueTracker } from './value-tracker'
import { isComplete, isStore, isStoreList, valueNames, type ListValue, type Store, type Value } from './values'

const storeCreators = new Map<string, Store['kind']>([
  ['createZbuf', 'zbuf'],
  ['createDelay', 'delay'],
  ['createTimer', 'timer'],
  ['createTable', 'table'],
])

/** Creates what checks lists and their items. */
export function createListChecker(
  { report, reportMismatch }: Reporter,
  { createUnknown, findUnknown, useItem, settleValue }: ValueTracker,
  { findVariable }: NameChecker,
  { evaluateIndex }: OwnerChecker,
  { checkValue, checkExpression }: CodeChecker,
) {
  function checkList({ items }: ListExpression): ListValue {
    const values = items.map((item) => {
      const store = findStoreKind(item)
      if (store) {
        const example = item.kind === 'call' && creators.get(`${item.name}s`)
        const hint = example ? `. To create several at once, write "${example}"` : ''
        report(`A list in brackets cannot hold a ${store}, only numbers, symbols, objects, functions and other lists${hint}`, item.span)
      }
      const value = store ? null : checkValue(item)
      return value && settleValue(value)
    })
    return { kind: 'list', items: values, isComplete: values.every(isComplete) }
  }

  /** The kind of store that an expression stands for or creates. Null if it is anything else. */
  function findStoreKind(expression: Expression): Store['kind'] | null {
    if (expression.kind === 'call') return storeCreators.get(expression.name) ?? null
    if (expression.kind !== 'reference') return null
    const content = findVariable(expression.name).variable?.content
    if (expression.index) return isStoreList(content) ? content.itemKind : null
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
    const position = checkedIndex && evaluateIndex(owner.kind === 'list' ? owner.items.length : null, path, index, checkedIndex)
    if (position === null) return null
    if (position === undecided) return createUnknown()
    return owner.kind === 'list' ? owner.items[position]! : useItem(unknown!, position)
  }

  return { checkList, checkItem }
}
