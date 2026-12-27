import { createConstant, type IrExpression } from '../ir'
import { creators } from '../language-names'
import type { Call, Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describeItemCount, describeKind, describePath, describeUse } from './messages'
import { findItemExpression } from './params'
import type { Reporter } from './reporter'
import type { SelectorChecker } from './selectors'
import { maxListedStores, type StoreListChecker } from './store-lists'
import { combineConstants, translateLimitedIndex, undecidedStart, type TableChecker, type TableStart } from './tables'
import { undecided, type ValueTracker } from './value-tracker'
import type { ListValue, StoreList, Table, Value } from './values'

/** How many tables there are, and what they start with. */
interface ListStart {
  count: number | typeof undecided
  start: TableStart
}

export type TableListChecker = ReturnType<typeof createTableListChecker>

/**
 * Creates what checks `createTables`, and which of the tables an index means. All of them are a single
 * table in the IR, one after the other, so an index that changes only moves where the items start.
 */
export function createTableListChecker(
  current: Place,
  { report, reportCreationValue, reportMismatch }: Reporter,
  { findUnknown, findKind, requireNumber, shareValue, createPassConstant }: ValueTracker,
  { evaluateCount, createList }: StoreListChecker,
  { checkParamRange }: SelectorChecker,
  { checkTableOptions, checkItems, checkFill, checkLengthAndFill, createTable }: TableChecker,
  { checkValue }: CodeChecker,
) {
  /** Null if there was an error. */
  function checkTables(name: string, call: Call): StoreList | null {
    const { args, span } = call
    const values = args.map(checkValue)
    const last = values.at(-1)
    const hasOptions = values.length > 1 && !!last && findKind(last) === 'object'
    const given = hasOptions ? values.slice(0, -1) : values
    const [first] = given
    const kind = first && findKind(first)
    const isListed = kind === 'list' || (kind === null && given.length === 1)
    if (given.length < 1 || given.length > 3 || kind === 'object' || (given.length === 1 && first && !isListed)) {
      const expected = 'the number of tables, the number of their items and a function that gives each item, or only a list with a list of items for each table'
      report(`"createTables" takes ${expected}, as in "${creators.get('createTables')}"`, span)
      return null
    }
    const ends = hasOptions ? checkTableOptions('createTables', last, args.at(-1)!) : 'wrap'
    if (!ends || !given.every((value) => value !== null)) return null
    if (isListed && given.length > 1) {
      reportMismatch('A list already gives the items of the tables, so only options can follow it', args[1]!.span)
      return null
    }
    const found = isListed ? checkRows(name, first!, args[0]!) : checkCounts(name, call, given)
    return found && createItems(name, call, found, ends)
  }

  /** For the number of tables, that of their items, and maybe a function. Null if there was an error. */
  function checkCounts(name: string, call: Call, [first, length, fill]: readonly Value[]): ListStart | null {
    const [countExpression, lengthExpression, fillExpression] = call.args as [Expression, Expression, Expression]
    const number = requireNumber(first!, countExpression)
    const count = number && evaluateCount(name, 'table', number, countExpression)
    if (count === null || (fill && !checkFill('createTables', fill, fillExpression))) return null
    const start = checkLengthAndFill('createTables', name, call, count, [length!, lengthExpression], fill ? [fill, fillExpression] : null)
    return start && { count, start }
  }

  /** For a list with the items of each table. Null if there was an error. */
  function checkRows(name: string, list: Value, expression: Expression): ListStart | null {
    const unknown = findUnknown(list)
    if (unknown) unknown.use = 'list'
    if (list.kind !== 'list') return { count: undecided, start: undecidedStart }
    if (!list.isComplete) return null
    const count = list.items.length
    if (count < 1 || count > maxListedStores) {
      const problem = count === 0 ? '"createTables" needs a list with at least one item' : `The number of tables has to be a whole number from 1 to ${maxListedStores}, not ${count}`
      reportCreationValue(name, problem, expression.span)
      return null
    }
    const content: number[] = []
    let length: number | null = null
    let isOpen = false
    for (const [i, row] of list.items.entries()) {
      const rowExpression = findItemExpression(expression, i)
      const items = findRow(row!, rowExpression)
      if (!items) return null
      if (items === undecided) {
        isOpen = true
        continue
      }
      const start = checkItems('createTables', name, items, rowExpression)
      if (!start) return null
      length ??= items.items.length
      if (items.items.length !== length) {
        const path = describePath(rowExpression) ?? `the list ${i}`
        reportCreationValue(name, `The tables of a list all have the same length, but the first one has ${describeItemCount(length)}, and ${path} has ${describeItemCount(items.items.length)}`, rowExpression.span)
        return null
      }
      if (start.isUndecided) isOpen = true
      else for (const item of start.content!) content.push(item)
    }
    return { count, start: isOpen ? undecidedStart : { length: createPassConstant(length!), content, isUndecided: false } }
  }

  /** The list for one table. Null if it is something else, which is reported. */
  function findRow(row: Value, { span }: Expression): ListValue | typeof undecided | null {
    if (row.kind === 'list') return row
    const unknown = findUnknown(row)
    if (unknown && (unknown.use === null || unknown.use === 'list')) {
      unknown.use = 'list'
      return undecided
    }
    reportMismatch(`"createTables" takes a list with a list of items for each table, not a list with ${unknown ? describeUse(unknown) : describeKind(row)}`, span)
    return null
  }

  /** Null if there was an error. */
  function createItems(name: string, { span }: Call, { count, start }: ListStart, ends: Table['ends']): StoreList | null {
    if (count === undecided || start.isUndecided) return createList(name, 'table', null)
    const { length, content } = start
    const all = combineConstants('multiply', createConstant(count), length)
    const shared = createTable(name, { length: current.builder.createFixed(all) ?? all, content, isUndecided: false }, ends, span)
    if (!shared) return null
    const items = Array.from({ length: count }, (_, i): Table => {
      const offset = combineConstants('multiply', createConstant(i), length)
      return { ...shared, name: `${name}[${i}]`, writes: [], offset, length }
    })
    return createList(name, 'table', items)
  }

  /** Follows the rules for the index of a list of values. */
  function pickTable(list: StoreList, expression: Expression, index: Expression, number: IrExpression): Table | null {
    const [first, ...others] = list.items as readonly Table[]
    const count = others.length + 1
    if (!checkParamRange(`"${describePath(expression)}" has ${describeItemCount(count)}, so`, 'index', count, index, number)) return null
    const { length } = first!
    const position = translateLimitedIndex({ length: createConstant(count), ends: 'wrap' }, number, shareValue)
    // Computed at this point, because the index can change before the table is used.
    const offset = shareValue(combineConstants('multiply', position, length))
    const picked: Table = { ...first!, name: `${list.name}[...]`, isRead: false, writes: [], isPassedOn: false, offset }
    list.standIns.push(picked)
    return picked
  }

  return { checkTables, pickTable }
}
