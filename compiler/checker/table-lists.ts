import { evaluateConstant } from '../constants'
import { createConstant, type IrExpression } from '../ir'
import { creators } from '../language-names'
import type { Call, Expression, Reference } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describeChoices, describeItemCount, describeKind, describePath, describeUse } from './messages'
import { findItemExpression } from './params'
import type { OwnerChecker } from './owners'
import type { Reporter } from './reporter'
import { chooseByChoice, type SelectorChecker } from './selectors'
import { maxListedStores, type StoreListChecker } from './store-lists'
import { combineConstants, translateLimitedIndex, undecidedStart, type TableChecker, type TableKeys, type TableStart } from './tables'
import { undecided, type ValueTracker } from './value-tracker'
import type { ListValue, Store, StoreList, Table, Value } from './values'

/** Which tables there are, and what they start with. */
interface ListStart {
  keys: TableKeys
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
  { findUnknown, findKind, requireNumber, isUndecided, describeActual, shareValue, createPassConstant }: ValueTracker,
  { createStandIn, checkPosition }: OwnerChecker,
  { evaluateCount, createList }: StoreListChecker,
  { checkParamRange, checkChoices }: SelectorChecker,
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
    const isListed = given.length === 1 && (kind === 'list' || kind === null)
    if (given.length < 1 || given.length > 3 || kind === 'object' || (given.length === 1 && first && !isListed)) {
      const expected = 'the number of tables or a list of their names, the number of their items and a function that gives each item, or only a list with a list of items for each table'
      report(`"createTables" takes ${expected}, as in "${creators.get('createTables')}"`, span)
      return null
    }
    const ends = hasOptions ? checkTableOptions('createTables', last, args.at(-1)!) : 'wrap'
    if (!ends || !given.every((value) => value !== null)) return null
    if (!isListed && first!.kind === 'list' && first!.items.some((item) => item && findKind(item) === 'list')) {
      reportMismatch('A list already gives the items of the tables, so only options can follow it', args[1]!.span)
      return null
    }
    const found = isListed ? checkRows(name, first!, args[0]!) : checkCounts(name, call, given)
    return found && createItems(name, call, found, ends)
  }

  /** For the number or the names of the tables, the number of their items, and maybe a function. Null if there was an error. */
  function checkCounts(name: string, call: Call, [first, length, fill]: readonly Value[]): ListStart | null {
    const [countExpression, lengthExpression, fillExpression] = call.args as [Expression, Expression, Expression]
    const keys = checkKeys(name, first!, countExpression)
    if (!keys || (fill && !checkFill('createTables', fill, fillExpression))) return null
    const start = checkLengthAndFill('createTables', name, call, keys, [length!, lengthExpression], fill ? [fill, fillExpression] : null)
    return start && { keys, start }
  }

  /** What the tables are picked by, going by their number or a list of names. Null if there was an error. */
  function checkKeys(name: string, value: Value, expression: Expression): TableKeys | null {
    if (value.kind === 'list') return checkNames(name, value, expression)
    // A call decides whether it is a number or a list.
    const use = findUnknown(value)?.use
    if (use === null || use === 'list') return undecided
    const number = requireNumber(value, expression)
    const count = number && evaluateCount(name, 'table', number, expression)
    return typeof count === 'number' ? listNumbers(count) : count
  }

  /** Null if there was an error. */
  function checkNames(name: string, { items, isComplete }: ListValue, expression: Expression): TableKeys | null {
    if (!isComplete) return null
    if (!checkCount(name, items.length, expression)) return null
    const names: string[] = []
    let isOpen = false
    for (const [i, item] of items.entries()) {
      const { span } = findItemExpression(expression, i)
      const unknown = findUnknown(item!)
      if (unknown && (unknown.use === null || unknown.use === 'symbol')) {
        unknown.use = 'symbol'
        isOpen = true
      } else if (item!.kind !== 'symbol') {
        reportMismatch(`The name of a table has to be a symbol, which is a name in quotes, not ${unknown ? describeUse(unknown) : describeKind(item!)}`, span)
        return null
      } else if (names.includes(item!.name)) {
        reportMismatch(`There already is a table '${item!.name}'`, span)
        return null
      } else {
        names.push(item!.name)
      }
    }
    return isOpen ? undecided : names
  }

  /** Whether a list can stand for as many tables. */
  function checkCount(name: string, count: number, { span }: Expression): boolean {
    if (count >= 1 && count <= maxListedStores) return true
    const problem = count === 0 ? '"createTables" needs a list with at least one item' : `The number of tables has to be a whole number from 1 to ${maxListedStores}, not ${count}`
    reportCreationValue(name, problem, span)
    return false
  }

  /** For a list with the items of each table. Null if there was an error. */
  function checkRows(name: string, list: Value, expression: Expression): ListStart | null {
    const unknown = findUnknown(list)
    if (unknown) unknown.use = 'list'
    if (list.kind !== 'list') return { keys: undecided, start: undecidedStart }
    if (!list.isComplete) return null
    if (!checkCount(name, list.items.length, expression)) return null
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
    return { keys: listNumbers(list.items.length), start: isOpen ? undecidedStart : { length: createPassConstant(length!), content, isUndecided: false } }
  }

  /** The list for one table. Null if it is something else, which is reported. */
  function findRow(row: Value, { span }: Expression): ListValue | typeof undecided | null {
    if (row.kind === 'list') return row
    const unknown = findUnknown(row)
    if (unknown && (unknown.use === null || unknown.use === 'list')) {
      unknown.use = 'list'
      return undecided
    }
    const hint = row.kind === 'symbol' ? '. After a list of names has to follow the number of items in each table' : ''
    reportMismatch(`"createTables" takes a list with a list of items for each table, not a list with ${unknown ? describeUse(unknown) : describeKind(row)}${hint}`, span)
    return null
  }

  /** Null if there was an error. */
  function createItems(name: string, { span }: Call, { keys, start }: ListStart, ends: Table['ends']): StoreList | null {
    if (keys === undecided) return createList(name, 'table', null)
    const names = keys.every((key) => typeof key === 'string') ? keys : null
    if (start.isUndecided) return createList(name, 'table', null, names)
    const { length, content } = start
    const all = combineConstants('multiply', createConstant(keys.length), length)
    const shared = createTable(name, { length: current.builder.createFixed(all) ?? all, content, isUndecided: false }, ends, span)
    if (!shared) return null
    const items = Array.from(keys, (key, i): Table => {
      const offset = combineConstants('multiply', createConstant(i), length)
      return { ...shared, name: `${name}[${typeof key === 'string' ? `'${key}'` : key}]`, writes: [], offset, length }
    })
    return createList(name, 'table', items, names)
  }

  /** The table that an index with a value stands for. Null if there was an error. */
  function pickTable(list: StoreList, expression: Reference, index: Expression, value: Value): Store | null {
    if (list.names) return pickByName(list, list.names, expression, index, value)
    const kind = findKind(value)
    // Each call decides whether the tables have names.
    if (!list.items && (kind === null || kind === 'symbol')) return createStandIn(list)
    const number = requireNumber(value, index)
    return number && pickByNumber(list, expression, index, number)
  }

  function pickByName(list: StoreList, names: readonly string[], expression: Reference, index: Expression, value: Value): Store | null {
    const subject = `"${expression.name}"`
    const unknown = findUnknown(value)
    if (unknown && (unknown.use === null || unknown.use === 'symbol')) {
      unknown.use = 'symbol'
      return createStandIn(list)
    }
    if (value.kind === 'choice') {
      if (!checkChoices(subject, 'table', names, index, value, describeChoices(names))) return null
      return createPicked(list, chooseByChoice(value.number, value.choices.map((choice) => createConstant(names.indexOf(choice)))))
    }
    if (value.kind !== 'symbol') {
      reportMismatch(`The tables of ${subject} have names, so its index has to be one of them, not ${describeActual(value)}. ${describeChoices(names)}`, index.span)
      return null
    }
    const position = names.indexOf(value.name)
    if (position >= 0) return list.items ? list.items[position]! : createStandIn(list)
    reportMismatch(`${subject} has no table '${value.name}'. ${describeChoices(names)}`, index.span)
    return null
  }

  /** Follows the rules for the index of a list of values. */
  function pickByNumber(list: StoreList, expression: Reference, index: Expression, number: IrExpression): Store | null {
    if (isUndecided(number)) return createStandIn(list)
    const count = list.items?.length ?? null
    const constant = evaluateConstant(number)
    if (constant !== null) {
      const position = checkPosition(count, expression.name, index, constant)
      return position === null ? null : list.items ? list.items[position]! : createStandIn(list)
    }
    if (count === null) return createStandIn(list)
    if (!checkParamRange(`"${expression.name}" has ${describeItemCount(count)}, so`, 'index', count, index, number)) return null
    return createPicked(list, translateLimitedIndex({ length: createConstant(count), ends: 'wrap' }, number, shareValue))
  }

  /** The table at a position that can change, which is always that of one of them. */
  function createPicked(list: StoreList, position: IrExpression): Store {
    if (!list.items) return createStandIn(list)
    const [first] = list.items as readonly Table[]
    // Computed at this point, because the index can change before the table is used.
    const offset = shareValue(combineConstants('multiply', position, first!.length))
    const picked: Table = { ...first!, name: `${list.name}[...]`, isRead: false, writes: [], isPassedOn: false, offset }
    list.standIns.push(picked)
    return picked
  }

  return { checkTables, pickTable }
}

function listNumbers(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i)
}
