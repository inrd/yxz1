import { maxTableItems } from '../../runtime/abi'
import { evaluateAfter, evaluateConstant } from '../constants'
import type { Span } from '../diagnostics'
import { choose, combine, createConstant, createUnary, flushThreshold, type IrBinaryOperation, type IrExpression, type IrTableParams, type Share } from '../ir'
import { findCountProblem, translateLerp } from '../language-functions'
import { creators } from '../language-names'
import { PatchBuilder } from '../patch-builder'
import type { Call, Expression } from '../syntax'
import type { CallChecker } from './calls'
import type { CodeChecker, Place } from './context'
import { countRequired } from './declarations'
import type { GrowthChecker } from './growth'
import { describeKind, describePath, describePlace, describeUse } from './messages'
import { findMemberExpression, type ObjectChecker, type OptionInfo } from './objects'
import type { Reporter } from './reporter'
import { undecided, type ValueTracker } from './value-tracker'
import { canBeFunction, isFunction, valueNames, type FunctionValue, type ListValue, type Table, type Value } from './values'

export const endsOption: OptionInfo = { name: 'ends', isRequired: false, example: "'clamp'" }

/** What the function for the items takes, for messages. */
const fills = {
  createTable: { count: 1, values: 'one value, the position', example: 'const wave = createTable(256, fn(i) => sin(2 * pi * i / 256));' },
  createTables: {
    count: 2,
    values: 'two values, the number or the name of the table and the position',
    example: 'const waves = createTables(8, 256, fn(w, i) => tanh(sin(2 * pi * i / 256) * (w + 1)));',
  },
}

type Creator = keyof typeof fills

/** The number or the name of each table, in their order. `undecided` if they depend on the call of the function that the tables are in. */
export type TableKeys = readonly (number | string)[] | typeof undecided

/** What a table starts with, or several of the same length. The content is null for zeros, and otherwise has the items of one table after the other. */
export interface TableStart {
  /** That of each table. */
  length: IrExpression
  content: number[] | null
  /** Whether nothing of it is known yet, because it depends on the call of the function that the table is in. */
  isUndecided: boolean
}

export const undecidedStart: TableStart = { length: createConstant(1), content: null, isUndecided: true }

export type TableChecker = ReturnType<typeof createTableChecker>

/** Creates what checks `createTable`. What is done with a table later is up to the stores. */
export function createTableChecker(
  current: Place,
  { report, reportCreation, reportCreationValue, reportMismatch }: Reporter,
  { createUnknown, findUnknown, findKind, requireNumber, isUndecided, evaluateCreatorValue, inherit, createPassConstant }: ValueTracker,
  { checkOptions }: ObjectChecker,
  { callFill }: CallChecker,
  { isFillTooLarge, countFill, reportFillGrowth }: GrowthChecker,
  { checkValue }: CodeChecker,
) {
  /** Null if there was an error. */
  function checkTable(name: string, call: Call): Table | null {
    const { args, span } = call
    const values = args.map(checkValue)
    // The options can follow any of the other values, but cannot stand alone.
    const last = values.at(-1)
    const hasOptions = values.length > 1 && !!last && findKind(last) === 'object'
    const count = hasOptions ? values.length - 1 : values.length
    if (count < 1 || count > 2 || values[0]?.kind === 'object') {
      const expected = 'the number of items or a list of them, and after a number also a function that gives each item'
      report(`"createTable" takes ${expected}, as in "${creators.get('createTable')}"`, span)
      return null
    }
    const ends = hasOptions ? checkTableOptions('createTable', last, args.at(-1)!) : 'wrap'
    const [first, fill] = values
    if (!first || !ends || (count === 2 && !fill)) return null
    const start = first.kind === 'list' && count === 1 ? checkItems('createTable', name, first, args[0]!) : checkCount(name, call, first, count === 2 ? fill! : null)
    return start && createTable(name, start, ends, span)
  }

  /** Null if there was an error. */
  function checkTableOptions(creator: Creator | 'createAudioFile', options: Value, expression: Expression): Table['ends'] | null {
    return checkOptions(creator, [endsOption], options, expression) ? checkEnds(creator, options, expression) : null
  }

  /** The `ends` that are given in the options. Null if there was an error. */
  function checkEnds(creator: string, options: Value, expression: Expression): Table['ends'] | null {
    const ends = options.kind === 'object' ? options.members.get('ends') : undefined
    // Each call of the function that it is in decides.
    if (ends === undefined) return 'wrap'
    if (ends === null) return null
    const unknown = findUnknown(ends)
    if (unknown && (unknown.use === null || unknown.use === 'symbol')) {
      unknown.use = 'symbol'
      return 'wrap'
    }
    if (ends.kind === 'symbol' && (ends.name === 'wrap' || ends.name === 'clamp')) return ends.name
    const actual = ends.kind === 'symbol' ? `'${ends.name}'` : unknown ? describeUse(unknown) : describeKind(ends)
    const hint = ends.kind === 'choice' ? '. To change it while the patch plays, limit the position yourself, with "clamp" or "wrap"' : ''
    reportMismatch(`The option "ends" of "${creator}" has to be 'wrap' or 'clamp', not ${actual}${hint}`, findMemberExpression(expression, 'ends').span)
    return null
  }

  /** Null if there was an error. */
  function checkItems(creator: Creator, name: string, { items, isComplete }: ListValue, list: Expression): TableStart | null {
    if (!isComplete) return null
    if (items.length === 0) {
      reportCreationValue(name, `"${creator}" needs a list with at least one item`, list.span)
      return null
    }
    const path = describePath(list)
    const content: number[] = []
    let isOpen = false
    for (const [i, item] of items.entries()) {
      const { span } = list
      const index: Expression = { kind: 'number', value: i, span }
      const expression: Expression = list.kind === 'list' ? list.items[i]! : { kind: 'item', receiver: list, index, span }
      const number = requireNumber(item, expression)
      const hint = list.kind === 'list' || current.callSpan ? '' : `. This happens at ${path ? `"${path}[${i}]"` : `item ${i} of the list`}`
      const value = number && evaluateCreatorValue(creator, name, number, expression.span, hint)
      if (value === null) return null
      if (value === undecided) isOpen = true
      else content.push(value)
    }
    return isOpen ? undecidedStart : { length: createPassConstant(items.length), content, isUndecided: false }
  }

  /** The start of a table that is created with the number of its items. Null if there was an error. */
  function checkCount(name: string, call: Call, first: Value, fill: Value | null): TableStart | null {
    const [countExpression, fillExpression] = call.args as [Expression, Expression]
    if (first.kind === 'list') {
      reportMismatch('A list already gives the items of a table, so no function can follow it, only options', fillExpression.span)
      return null
    }
    const use = findUnknown(first)?.use
    if (fill && !checkFill('createTable', fill, fillExpression)) return null
    if (use === null || use === 'list') return undecidedStart
    return checkLengthAndFill('createTable', name, call, null, [first, countExpression], fill && [fill, fillExpression])
  }

  /** Whether what follows the number of items can be the function that gives them. */
  function checkFill(creator: Creator, fill: Value, { span }: Expression): boolean {
    if (isFunction(fill) || canBeFunction(findUnknown(fill))) return true
    reportMismatch(`After the number of items, "${creator}" takes a function that gives each item, not ${describeKind(fill)}, as in "${fills[creator].example}"`, span)
    return false
  }

  /**
   * The start of tables that are created with the number of their items, and maybe a function for these, each
   * with its expression. `tables` is null for a single one. Null if there was an error.
   */
  function checkLengthAndFill(
    creator: Creator,
    name: string,
    call: Call,
    tables: TableKeys | null,
    [count, countExpression]: [Value, Expression],
    filling: [Value, Expression] | null,
  ): TableStart | null {
    const number = requireNumber(count, countExpression)
    if (!number) return null
    const length = checkLength(name, number, countExpression.span)
    if (!length || !filling) return length && { length, content: null, isUndecided: isUndecided(length) || tables === undecided }
    const [fill, fillExpression] = filling
    const constant = evaluateConstant(length)
    if (constant === null && !isUndecided(length)) {
      reportCreation(name, 'The number of items has to be constant if a function gives them, so it cannot depend on the sample rate', countExpression.span)
      return null
    }
    // Checks the function with one position at least.
    const content = isFunction(fill) ? computeItems(creator, name, call, fill, tables, constant ?? 1, fillExpression) : undecided
    if (content === undecided || constant === null || tables === undecided) return content && undecidedStart
    return content && { length, content, isUndecided: false }
  }

  /** The number of items, rounded up to a whole one. Null if there was an error. */
  function checkLength(name: string, number: IrExpression, span: Span): IrExpression | null {
    const rounded = inherit(number, createUnary('negate', createUnary('floor', createUnary('negate', number))))
    const fixed = isUndecided(number) ? rounded : current.builder.createFixed(rounded)
    if (!fixed) {
      reportCreation(
        name,
        'The number of items has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables',
        span,
      )
      return null
    }
    // One that depends on the sample rate can only be checked when the patch starts.
    const constant = evaluateConstant(fixed) ?? 1
    if (constant >= 1 && constant <= maxTableItems) return inherit(number, fixed)
    reportCreationValue(name, `The number of items has to be from 1 to ${maxTableItems}, not ${evaluateConstant(number)}`, span)
    return null
  }

  /**
   * Computes each item by calling a function with its position, after the number or the name of its table if there are several.
   * Nothing of that gets into the patch. `undecided` if the items depend on the call of the function that the table is in. Null if there was an error.
   */
  function computeItems(
    creator: Creator,
    name: string,
    call: Call,
    fill: FunctionValue,
    tables: TableKeys | null,
    length: number,
    expression: Expression,
  ): number[] | typeof undecided | null {
    if (findFillProblem(fill, fills[creator].count)) {
      reportMismatch(`The function for the items of a table takes ${fills[creator].values}, as in "${fills[creator].example}"`, expression.span)
      return null
    }
    if (fill.kind === 'function' && fill.checked.hasErrors) return null
    if (tables === undecided) return undecided
    const { builder } = current
    // While a function is checked by itself, and in code that never runs, one item is enough to find the errors.
    const isAlone = (current.scope.declaration !== null && !current.callSpan) || current.isLeftOut
    const count = (tables?.length ?? 1) * length
    const items: number[] = []
    for (let i = 0; i < (isAlone ? 1 : count); i++) {
      const position = i % length
      const table = tables?.[Math.floor(i / length)]
      if (isFillTooLarge()) {
        reportFillGrowth(expression.span)
        return null
      }
      // The variables from outside keep their own indices.
      const scratch = new PatchBuilder(true)
      scratch.locals.length = builder.locals.length
      current.builder = scratch
      const item = countFill(() => computeItem(call, fill, table === undefined ? [position] : [table, position], expression))
      current.builder = builder
      if (item === null) return null
      const value = evaluateItem(scratch, item)
      if (value === undecided) return undecided
      if (value === null) {
        reportCreation(
          name,
          'The items of a table are computed before the patch starts, so the function for them cannot use inputs, params, the sample rate, noise, or anything else that is not constant',
          expression.span,
        )
        return null
      }
      if (!Number.isFinite(value)) {
        reportCreationValue(name, `The items of a table have to be finite, but the function gives ${value} at the position ${position}${table === undefined ? '' : ` of the table ${typeof table === 'string' ? `'${table}'` : table}`}`, expression.span)
        return null
      }
      items.push(value)
    }
    return isAlone && count > 1 ? undecided : items
  }

  /** Null if there was an error. */
  function computeItem({ span }: Call, fill: FunctionValue, positions: readonly (number | string)[], expression: Expression): IrExpression | null {
    const { value, givesValue } = callFill(fill, positions, expression, span)
    if (givesValue === false) reportMismatch('The function for the items of a table has to return the value of each, as in "return 1;"', expression.span)
    if (!value) return null
    const kind = findKind(value)
    if (kind === null || kind === 'number') return requireNumber(value, expression)
    reportMismatch(`The function for the items of a table has to give numbers, not ${valueNames[kind]}`, expression.span)
    return null
  }

  /** The value of an item, after the statements that lead to it. Null if it is not constant. */
  function evaluateItem({ block }: PatchBuilder, item: IrExpression): number | typeof undecided | null {
    const value = evaluateAfter(block.body, item)
    if (value !== null) return value
    // Any number shows whether it only depends on what a call decides.
    const isOpen = evaluateAfter(block.body, item, (local) => (isUndecided(local) ? 1 : null)) !== null
    return isOpen ? undecided : null
  }

  /** With `params`, the items are params. Null if there was an error. */
  function createTable(name: string, { length, content, isUndecided }: TableStart, ends: Table['ends'], span: Span, params: IrTableParams | null = null): Table | null {
    const { scope, builder, oversampling } = current
    const base = { kind: 'table', name, list: null, declaration: scope.declaration, isRead: false, writes: [], isPassedOn: false, builder, block: builder.block, oversampling, pending: null, offset: null, ends, setBy: params ? 'sliders' : 'patch' } as const
    if (isUndecided) {
      const unknown = createUnknown()
      findUnknown(unknown)!.use = 'number'
      return { ...base, writes: [], table: NaN, length: unknown, hasContent: true }
    }
    builder.tableItems += evaluateConstant(length) ?? 1
    if (builder.tableItems > maxTableItems) {
      reportCreationValue(name, `The tables of a patch can have up to ${maxTableItems} items together, and with this one they have more`, span)
      return null
    }
    // Flushed like what is written, so that a table never holds a tiny value. Params stay as they are.
    const flushed = content?.map((value) => (Math.abs(value) < flushThreshold && !params ? 0 : value)) ?? null
    const table = builder.addTable(describePlace(current, name), length, flushed, params)
    return { ...base, writes: [], table, length, hasContent: content !== null }
  }

  /** One in the IR for all sides of an audio file, with the number of items that each side has. */
  function createFileTable(name: string, file: number, sides: number): { table: number; length: IrExpression } {
    const { builder } = current
    const table = builder.addFileTable(describePlace(current, name), file, sides)
    return { table, length: builder.createFixed({ kind: 'fileLength', type: 'sample', table })! }
  }

  return { checkTable, checkTableOptions, checkItems, checkFill, checkLengthAndFill, checkEnds, createTable, createFileTable }
}

/** Whether a function cannot be called with the position alone, or with as many numbers as `count` tells. */
export function findFillProblem(fill: FunctionValue, count = 1): boolean {
  if (fill.kind === 'languageFunction') return findCountProblem(fill.languageFunction.count, count) !== null
  const { args } = fill.declaration
  return countRequired(fill.declaration) > count || args.length < count || args.slice(0, count).some(({ kind }) => kind !== 'name')
}

/**
 * The value at a position: that of an item at a whole number, and a blend of the two around it in
 * between. NaN has a NaN as its fraction, and so gives the first item, as does an infinity if the ends wrap.
 */
export function translateTableRead({ table, offset, length, ends }: Table, position: IrExpression, share: Share): IrExpression {
  const readAt = (index: IrExpression): IrExpression => ({ kind: 'readTable', type: 'sample', table, index: offset ? combineConstants('add', offset, index) : index })
  const last = combine('subtract', length, createConstant(1))
  const limited = share(ends === 'clamp' ? combine('min', combine('max', position, createConstant(0)), share(last)) : position)
  const whole = share(createUnary('floor', limited))
  const fraction = share(combine('subtract', limited, whole))
  const unlimited = share(ends === 'clamp' ? whole : wrapIndex(whole, length))
  // The IR only limits it to all of the tables that share one.
  const index = offset ? limitIndex(unlimited, length, share) : unlimited
  const constantFraction = evaluateConstant(fraction)
  if (constantFraction !== null && !(constantFraction > 0)) return readAt(index)
  const value = share(readAt(index))
  const next = share(combine('add', index, createConstant(1)))
  // With ends that do not wrap, there is no fraction at the last item.
  const nextIndex = ends === 'clamp' ? next : chooseBelow(next, length)
  const blend = translateLerp([value, readAt(nextIndex), fraction], share)
  return { kind: 'select', type: 'sample', condition: combine('greaterThan', fraction, createConstant(0)), whenTrue: blend, whenFalse: value }
}

/** Exact up to 2^53. */
function wrapIndex(whole: IrExpression, length: IrExpression): IrExpression {
  return combine('subtract', whole, combine('multiply', length, createUnary('floor', combine('divide', whole, length))))
}

/** Leaves nothing to compute if both are constant. */
export function combineConstants(kind: IrBinaryOperation, left: IrExpression, right: IrExpression): IrExpression {
  const result = combine(kind, left, right)
  const constant = evaluateConstant(result)
  return constant === null ? result : createConstant(constant)
}

/** Limits a whole number to the items that there are, with the first one for NaN. Wrapping can leave that range beyond 2^53. */
function limitIndex(index: IrExpression, length: IrExpression, share: Share): IrExpression {
  const positive = choose(combine('greaterThan', index, createConstant(0)), index, createConstant(0))
  return share(combine('min', positive, combineConstants('subtract', length, createConstant(1))))
}

/** Like `translateTableIndex`, but always one of the whole numbers below the length. */
export function translateLimitedIndex({ length, ends }: Pick<Table, 'length' | 'ends'>, position: IrExpression, share: Share): IrExpression {
  const index = ends === 'clamp' ? createUnary('floor', position) : translateTableIndex({ length, ends }, position, share)
  return limitIndex(share(index), length, share)
}

/** The index in the IR of the item that a statement writes. It never leaves the table, also if that shares one with others. */
export function translateWriteIndex(table: Table, position: IrExpression, share: Share): IrExpression {
  const { offset } = table
  return offset ? combineConstants('add', offset, translateLimitedIndex(table, position, share)) : translateTableIndex(table, position, share)
}

/** 0 in the place of the length. */
function chooseBelow(index: IrExpression, length: IrExpression): IrExpression {
  return { kind: 'select', type: 'sample', condition: combine('equal', index, length), whenTrue: createConstant(0), whenFalse: index }
}

/**
 * The index of the item at or below a position. The IR limits it to those that the table has, and
 * turns NaN into 0.
 */
export function translateTableIndex({ length, ends }: Pick<Table, 'length' | 'ends'>, position: IrExpression, share: Share): IrExpression {
  return ends === 'clamp' ? position : wrapIndex(share(createUnary('floor', position)), length)
}
