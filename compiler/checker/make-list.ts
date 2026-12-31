import { evaluateConstant } from '../constants'
import type { Span } from '../diagnostics'
import { createConstant } from '../ir'
import type { Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import type { GrowthChecker } from './growth'
import type { MatrixChecker } from './matrices'
import { describeKind, describePassed, describePath, describeSubject, describeUse } from './messages'
import type { OwnerChecker } from './owners'
import type { Reporter } from './reporter'
import { findFillProblem, translateTableRead } from './tables'
import { undecided, type ValueTracker } from './value-tracker'
import { canBeFunction, isComplete, isFunction, isMemory, type CallResult, type FunctionValue, type ListValue, type Matrix, type Table, type Value } from './values'

/** Calls a function with the position of an item, or with several numbers and names. */
export type CallFill = (fill: FunctionValue, positions: readonly (number | string)[], expression: Expression, span: Span) => CallResult

const example = 'makeList(8, fn(i) => i * 100)'

export type MakeListChecker = ReturnType<typeof createMakeListChecker>

/**
 * Creates what checks calls of `makeList`. It gives the same as a list in brackets with a call of the
 * function for each item, or a `read` for each item of a table or amount of a matrix.
 */
export function createMakeListChecker(
  current: Place,
  { reportMismatch, reportValue }: Reporter,
  { createUnknown, findUnknown, findKind, narrowStores, requireNumber, isUndecided, settleValue, shareValue }: ValueTracker,
  { checkOwner }: OwnerChecker,
  { readAmount }: MatrixChecker,
  { isTooLarge, reportRepetitionGrowth }: GrowthChecker,
  { checkValue }: CodeChecker,
) {
  /** Takes one or two values. Null if there was an error. */
  function checkMakeList(args: readonly Expression[], span: Span, callFill: CallFill): Value | null {
    const [first, second] = args as [Expression, Expression | undefined]
    if (!second) return checkStore(first, span)
    const count = evaluateCount(first)
    const fill = checkFill(second)
    if (count === null || !fill) return null
    // Where it never runs, there can be any number of them.
    if (count === undecided || fill === undecided || current.isLeftOut) return createUnknownList()
    return createList(count, span, (position) => {
      const { scope, callSpan } = current
      current.passes.push({ kind: 'list', span, index: position, label: describePosition(fill, position), scope, callSpan })
      const { value, givesValue } = callFill(fill, [position], second, span)
      if (givesValue === false) reportMismatch('The function for the items of a list has to return the value of each, as in "return 1;"', second.span)
      current.passes.pop()
      return isComplete(value) ? settleValue(value) : null
    })
  }

  /** The number of items, which has to be constant. Null if there was an error. */
  function evaluateCount(expression: Expression): number | typeof undecided | null {
    const value = checkValue(expression)
    if (value && findKind(value) === 'list') {
      const path = describePath(expression) ?? 'list'
      reportMismatch(`${describeSubject(expression)} is a list, not the number of items. To compute something from each of its items, write "makeList(${path}.length, fn(i) => ${path}[i] * 2)"`, expression.span)
      return null
    }
    const number = requireNumber(value, expression)
    if (!number) return null
    if (isUndecided(number)) return undecided
    const count = evaluateConstant(number)
    if (count === null) {
      reportMismatch(
        'The number of items in a list has to be known while compiling, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables',
        expression.span,
      )
      return null
    }
    if (Number.isSafeInteger(count) && count >= 0) return count
    if (current.isLeftOut) return undecided
    reportValue(`The number of items in a list has to be a whole number from 0 on, not ${count}`, expression.span)
    return null
  }

  /** The function for the items. Null if there was an error. */
  function checkFill(expression: Expression): FunctionValue | typeof undecided | null {
    const fill = checkValue(expression)
    if (!fill) return null
    const unknown = findUnknown(fill)
    if (unknown && canBeFunction(unknown)) {
      unknown.use = 'function'
      return undecided
    }
    if (!isFunction(fill)) {
      const kind = unknown ? describeUse(unknown) : describeKind(fill)
      reportMismatch(`After the number of items, "makeList" takes a function that gives each item, not ${kind}, as in "${example}"`, expression.span)
      return null
    }
    if (findFillProblem(fill)) {
      reportMismatch(`The function for the items of a list takes one value, the position, as in "${example}"`, expression.span)
      return null
    }
    return fill.kind === 'function' && fill.checked.hasErrors ? null : fill
  }

  /** The list with what a table or a matrix has at this point. Null if there was an error. */
  function checkStore(expression: Expression, span: Span): Value | null {
    const owner = checkOwner(expression)
    if (!owner) return null
    if (owner.kind === 'table') return readTable(owner, expression, span)
    if (owner.kind === 'matrix') return readMatrix(owner, span)
    const unknown = isMemory(owner) ? undefined : findUnknown(owner)
    if (unknown && (unknown.use === null || unknown.use === 'memory') && narrowStores(unknown, ['table', 'matrix'])) {
      unknown.use = 'memory'
      return createUnknownList()
    }
    const kind = unknown ? `also used as ${describeUse(unknown)}` : describePassed(owner)
    const hint = isMemory(owner) || findKind(owner) !== 'number' ? '' : `. After the number of items has to follow a function that gives each, as in "${example}"`
    reportMismatch(
      owner.kind === 'list'
        ? `${describeSubject(expression)} is already a list, so it needs no "makeList"`
        : `${describeSubject(expression)} is ${kind}, but by itself, "makeList" only takes a table or a matrix${hint}`,
      expression.span,
    )
    return null
  }

  /** Null if there was an error. */
  function readTable(table: Table, expression: Expression, span: Span): Value | null {
    table.isRead = true
    if (isUndecided(table.length)) return createUnknownList()
    const count = evaluateConstant(table.length)
    if (count === null) {
      reportMismatch(`The length of ${describePath(expression) ? `"${describePath(expression)}"` : 'the table'} depends on the sample rate, but how many items a list has needs to be known while compiling`, expression.span)
      return null
    }
    // Read at this point, because a later statement can change it in the same sample.
    return createList(count, span, (position) => current.builder.createLocal(translateTableRead(table, createConstant(position), shareValue)))
  }

  /** A list for each row, with an amount for each column. Null if there was an error. */
  function readMatrix(matrix: Matrix, span: Span): Value | null {
    matrix.isRead = true
    const { rows, columns } = matrix
    const width = columns.names.length
    return createList(rows.names.length, span, (row) => createList(width, span, (column) => readAmount(matrix, createConstant(row * width + column))))
  }

  /** Stops at the first item with an error, and gives null then. */
  function createList(count: number, span: Span, createItem: (position: number) => Value | null): ListValue | null {
    const items: Value[] = []
    while (items.length < count) {
      if (isTooLarge()) {
        reportRepetitionGrowth({ kind: 'list', span })
        return null
      }
      current.translatedExpressions++
      const item = createItem(items.length)
      if (!item) return null
      items.push(item)
    }
    return { kind: 'list', items, isComplete: true }
  }

  /** What stands for a list whose items are not known yet. */
  function createUnknownList(): Value {
    const list = createUnknown()
    findUnknown(list)!.use = 'list'
    return list
  }

  return { checkMakeList }
}

/** How messages tell the call for an item from the others. */
function describePosition(fill: FunctionValue, position: number): string {
  const argument = fill.kind === 'function' ? fill.declaration.args[0] : undefined
  return argument?.kind === 'name' ? `${argument.name} = ${position}` : `the item ${position}`
}
