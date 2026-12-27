import { evaluateConstant } from '../constants'
import type { IrExpression } from '../ir'
import { creators } from '../language-names'
import type { Call, Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describePath } from './messages'
import type { Reporter } from './reporter'
import type { StoreChecker } from './stores'
import { undecided, type ValueTracker } from './value-tracker'
import type { Delay, ListValue, StoreList, Zbuf } from './values'

/** More zbufs than that take a delay, which is also faster, because it does not move its values. */
export const maxListedStores = 1000

export type StoreListChecker = ReturnType<typeof createStoreListChecker>

/**
 * Creates what checks `createZbufs` and `createDelays`. They create ordinary zbufs and delays, one
 * after the other, so that nothing of the list gets into the IR.
 */
export function createStoreListChecker(
  current: Place,
  { report, reportCreation, reportCreationValue, reportMismatch }: Reporter,
  { findUnknown, requireNumber, isUndecided, evaluateCreatorValue }: ValueTracker,
  { createZbuf, createDelay }: StoreChecker,
  { checkValue }: CodeChecker,
) {
  /** Null if there was an error. */
  function checkZbufs(name: string, call: Call): StoreList | null {
    const argument = requireArgument(call, 'the number of zbufs or a list of their initial values')
    const checked = argument && checkValue(argument)
    if (!argument || !checked) return null
    if (checked.kind === 'list') {
      return createItems(call, name, checked, argument, (itemName, value, expression, hint) => {
        const initial = evaluateCreatorValue('createZbufs', itemName, value, expression.span, hint)
        return initial === null ? null : createZbuf(itemName, initial)
      })
    }
    // A call decides whether it is a number or a list.
    const use = findUnknown(checked)?.use
    if (use === null || use === 'list') return createList(name, 'zbuf', null)
    const number = requireNumber(checked, argument)
    const count = number && evaluateCount(name, 'zbuf', number, argument)
    if (count === null) return null
    if (count === undecided) return createList(name, 'zbuf', null)
    return createList(name, 'zbuf', Array.from({ length: count }, (_, i) => createZbuf(`${name}[${i}]`, 0)))
  }

  /** Null if there was an error. */
  function checkDelays(name: string, call: Call): StoreList | null {
    const argument = requireArgument(call, 'a list with the maximum time of each delay in samples')
    const checked = argument && checkValue(argument)
    if (!argument || !checked) return null
    if (checked.kind === 'list') {
      return createItems(call, name, checked, argument, (itemName, value, expression, hint) => createDelay(itemName, value, expression.span, hint))
    }
    const unknown = findUnknown(checked)
    if (unknown && (unknown.use === null || unknown.use === 'list')) {
      unknown.use = 'list'
      return createList(name, 'delay', null)
    }
    reportMismatch(`"createDelays" takes a list with the maximum time of each delay in samples, as in "${creators.get('createDelays')}"`, argument.span)
    return null
  }

  /** The only value of a call. Null if there are none or more, which is reported. */
  function requireArgument({ name, args, span }: Call, expected: string): Expression | null {
    if (args.length === 1) return args[0]!
    report(`"${name}" takes one value, ${expected}, as in "${creators.get(name)}"`, span)
    args.forEach(checkValue)
    return null
  }

  /** The number of zbufs or tables. Null if there was an error. */
  function evaluateCount(name: string, kind: 'zbuf' | 'table', checked: IrExpression, { span }: Expression): number | typeof undecided | null {
    if (isUndecided(checked)) return undecided
    const count = evaluateConstant(checked)
    if (count === null) {
      reportCreation(
        name,
        `The number of ${kind}s has to be known while compiling, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables`,
        span,
      )
      return null
    }
    if (Number.isInteger(count) && count >= 1 && count <= maxListedStores) return count
    const hint = kind === 'zbuf' && count > maxListedStores ? '. A delay can keep more values' : ''
    reportCreationValue(name, `The number of ${kind}s has to be a whole number from 1 to ${maxListedStores}, not ${count}${hint}`, span)
    return null
  }

  /** Creates something for every item of a list of numbers. Stops at the first error, and gives null then. */
  function createItems<Item extends Zbuf | Delay>(
    call: Call,
    name: string,
    { items, isComplete }: ListValue,
    list: Expression,
    create: (name: string, value: IrExpression, expression: Expression, hint: string) => Item | null,
  ): StoreList | null {
    if (!isComplete) return null
    if (items.length === 0) {
      reportCreationValue(name, `"${call.name}" needs a list with at least one item`, list.span)
      return null
    }
    const path = describePath(list)
    const created: Item[] = []
    for (const [i, item] of items.entries()) {
      const { span } = list
      const index: Expression = { kind: 'number', value: i, span }
      const expression: Expression = list.kind === 'list' ? list.items[i]! : { kind: 'item', receiver: list, index, span }
      const value = requireNumber(item, expression)
      // Otherwise, the mark in the code or the message about the call tells which item it is.
      const hint = list.kind === 'list' || current.callSpan ? '' : `. This happens at ${path ? `"${path}[${i}]"` : `item ${i} of the list`}`
      const store = value && create(`${name}[${i}]`, value, expression, hint)
      if (!store) return null
      created.push(store)
    }
    return createList(name, created[0]!.kind, created)
  }

  function createList(name: string, itemKind: StoreList['itemKind'], items: StoreList['items'], names: StoreList['names'] = null): StoreList {
    const { scope, builder, callSpan, passes, oversampling } = current
    if (callSpan || passes.length > 0) current.insertedExpressions += items?.length ?? 0
    for (const item of items ?? []) item.list = name
    return { kind: 'storeList', name, itemKind, names, declaration: scope.declaration, items, standIns: [], isPassedOn: false, builder, block: builder.block, oversampling }
  }

  return { checkZbufs, checkDelays, evaluateCount, createList }
}
