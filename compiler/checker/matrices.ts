import { translateMix, translateSmoothAll, type Memory } from '../../runtime/memory'
import { evaluateConstant } from '../constants'
import type { Span } from '../diagnostics'
import { choose, combine, createConstant, type IrExpression } from '../ir'
import type { Expression, MethodCall } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describeChoices, describeItemCount, describePath, describeSymbols } from './messages'
import { findMemberExpression } from './objects'
import type { ParamChecker } from './params'
import type { Reporter } from './reporter'
import type { Candidate, Picker, ShapeChecker } from './shapes'
import { translateTableIndex } from './tables'
import type { ValueTracker } from './value-tracker'
import { isNumber, type Matrix, type MatrixSide, type Value } from './values'

/** How many expressions an amount takes if it is written by hand, as in `x * smooth(amount, time)`. */
const expressionsPerAmount = 5

export type MatrixChecker = ReturnType<typeof createMatrixChecker>

/** Creates what checks how a patch uses a matrix: `mix` with its amounts, and `read` for a single one. */
export function createMatrixChecker(
  current: Place,
  { reportUse, reportValue, reportMismatch }: Reporter,
  { requireNumber, shareValue, settleValue, describeActual }: ValueTracker,
  { findParam }: ParamChecker,
  { pickValue }: ShapeChecker,
  { checkValue, checkExpression }: CodeChecker,
) {
  /** A call of `mix` or `read`. `checkTime` reports a time that is not fixed. Null if there was an error. */
  function checkMatrixCall(matrix: Matrix, call: MethodCall, memory: Memory, checkTime: (time: IrExpression, span: Span) => boolean): Value | null {
    const { receiver, method, args, span } = call
    const path = describePath(receiver) ?? matrix.name
    matrix.isRead = true
    if (method === 'read' && args.length === 2) return checkRead(matrix, path, args as [Expression, Expression])
    if (method === 'mix' && (args.length === 1 || args.length === 2)) return checkMix(matrix, path, args as [Expression, Expression?], memory, checkTime)
    const [expected, example] =
      method === 'read'
        ? ['two values, the row and the column', `${getName(matrix.rows, 0)}, ${getName(matrix.columns, 0)}`]
        : ['the signals, and a time in samples if the amounts should change smoothly', getSignalsExample(matrix.rows)]
    reportUse(`"${path}.${method}" takes ${expected}, as in "${path}.${method}(${example})"`, span)
    args.forEach(checkValue)
    return null
  }

  /** Null if there was an error. */
  function checkRead(matrix: Matrix, path: string, [rowExpression, columnExpression]: [Expression, Expression]): IrExpression | null {
    const { rows, columns } = matrix
    const row = findPosition(path, 'row', rows, rowExpression)
    const column = findPosition(path, 'column', columns, columnExpression)
    if (!row || !column) return null
    const index = combine('add', combine('multiply', row, createConstant(columns.names.length)), column)
    return readAmount(matrix, index)
  }

  function readAmount({ table }: Matrix, index: IrExpression): IrExpression {
    const constant = evaluateConstant(index)
    return shareValue({ kind: 'readTable', type: 'sample', table, index: constant === null ? index : createConstant(constant) })
  }

  /** The number of the row or the column that a value stands for, which can change while the patch plays. Null if there was an error. */
  function findPosition(path: string, kind: 'row' | 'column', side: MatrixSide, expression: Expression): IrExpression | null {
    const value = checkValue(expression)
    if (!value) return null
    return side.isNumbered ? findNumber(path, kind, side, expression, value) : findName(path, kind, side, expression, value)
  }

  function findName(path: string, kind: string, { names }: MatrixSide, expression: Expression, value: Value): IrExpression | null {
    if (value.kind === 'symbol') {
      const position = names.indexOf(value.name)
      if (position >= 0) return createConstant(position)
      reportMismatch(`"${path}" has no ${kind} '${value.name}'. ${describeChoices(names)}`, expression.span)
      return null
    }
    if (value.kind === 'choice') {
      const { choices, number } = value
      const missing = choices.filter((choice) => !names.includes(choice))
      if (missing.length === 0) {
        // The param is always one of its choices, so the last one needs no comparison.
        return shareValue(choices.map((choice) => createConstant(names.indexOf(choice))).reduceRight((others, position, i) => choose(combine('equal', number, createConstant(i)), position, others)))
      }
      reportMismatch(
        `"${path}" needs a ${kind} for every choice of "${describePath(expression) ?? value.name}", but has none for ${describeSymbols(missing)}. ${describeChoices(names)}`,
        expression.span,
      )
      return null
    }
    reportMismatch(`The ${kind} of "${path}.read" has to be one of its names, not ${describeActual(value)}. ${describeChoices(names)}`, expression.span)
    return null
  }

  /** The rules are those for the index of a list. */
  function findNumber(path: string, kind: string, { names }: MatrixSide, expression: Expression, value: Value): IrExpression | null {
    const number = requireNumber(value, expression)
    if (!number) return null
    const count = names.length
    const start = `"${path}" has ${describeCount(kind, count)}, so`
    const constant = evaluateConstant(number)
    if (constant !== null) {
      // Turns -0 into 0.
      if (Number.isInteger(constant) && constant >= 0 && constant < count) return createConstant(Math.abs(constant))
      reportValue(`${start} the ${kind} has to be ${count === 1 ? '0' : `a whole number from 0 to ${count - 1}`}, not ${constant}`, expression.span)
      return null
    }
    const param = findParam(number)
    if (param && !(param.min >= 0 && param.max < count)) {
      const range = `"${describePath(expression) ?? param.name}", which goes from ${param.min} to ${param.max}`
      reportValue(count === 1 ? `${start} the ${kind} can only be 0, unlike ${range}` : `${start} a param as the ${kind} has to stay within 0 to ${count - 1}, unlike ${range}`, expression.span)
      return null
    }
    const index = shareValue(translateTableIndex({ length: createConstant(count), ends: 'wrap' }, number, shareValue))
    // NaN stands for the first one, and what is rounded beyond 2^53 stays within the row too.
    const positive = choose(combine('greaterThan', index, createConstant(0)), index, createConstant(0))
    return shareValue(combine('min', positive, createConstant(count - 1)))
  }

  /** Null if there was an error. */
  function checkMix(
    matrix: Matrix,
    path: string,
    [signalsExpression, timeExpression]: [Expression, Expression?],
    memory: Memory,
    checkTime: (time: IrExpression, span: Span) => boolean,
  ): Value | null {
    const { rows, columns } = matrix
    const signals = checkValue(signalsExpression)
    const checkedTime = timeExpression ? checkExpression(timeExpression) : null
    const time = checkedTime && checkTime(checkedTime, timeExpression!.span) ? checkedTime : null
    const candidates = signals && findSignals(path, rows, signals, signalsExpression)
    if (!candidates || (timeExpression && !time)) return null
    const count = rows.names.length * columns.names.length
    if (current.callSpan || current.passes.length > 0) current.insertedExpressions += count * (time ? expressionsPerAmount : 1)
    // Computed once, also for signals with several numbers.
    const read = Array.from({ length: count }, (_, i) => readAmount(matrix, createConstant(i)))
    const amounts = time ? translateSmoothAll(read, time, shareValue, memory) : read
    const picker: Omit<Picker, 'pickNumber'> = {
      start: `"${path}.mix" can only mix`,
      getResultExample: (call, position) => `${path}.mix(${rows.isNumbered ? `[${call}, ...]` : `{ ${rows.names[position]}: ${call}, ... }`})`,
    }
    const mixed: Value[] = []
    for (const column of columns.names.keys()) {
      const ownAmounts = rows.names.map((_, row) => amounts[row * columns.names.length + column]!)
      const value = pickValue({ ...picker, pickNumber: (numbers) => translateMix(numbers, ownAmounts) }, candidates)
      // The same problem would come up for every column.
      if (!value) return null
      mixed.push(isNumber(value) ? settleValue(value) : value)
    }
    if (columns.isNumbered) return { kind: 'list', items: mixed, isComplete: true }
    return { kind: 'object', members: new Map(columns.names.map((name, i) => [name, mixed[i]!])), isComplete: true }
  }

  /** The signal for each row. Null if there was an error. */
  function findSignals(path: string, rows: MatrixSide, signals: Value, expression: Expression): Candidate[] | null {
    return rows.isNumbered ? findListedSignals(path, rows, signals, expression) : findNamedSignals(path, rows, signals, expression)
  }

  function findNamedSignals(path: string, rows: MatrixSide, signals: Value, expression: Expression): Candidate[] | null {
    const { names } = rows
    if (signals.kind !== 'object') {
      reportMismatch(`"${path}.mix" takes an object with a signal for each row, as in "${path}.mix(${getSignalsExample(rows)})", not ${describeActual(signals)}`, expression.span)
      return null
    }
    const { members, privateNames } = signals
    const given = [...members.keys()].filter((name) => !privateNames?.has(name))
    const unknown = given.find((name) => !names.includes(name))
    if (unknown !== undefined) {
      const member = expression.kind === 'object' ? expression.members.find(({ name }) => name === unknown) : undefined
      reportMismatch(`"${path}" has no row '${unknown}'. ${describeChoices(names)}`, member?.nameSpan ?? expression.span)
      return null
    }
    const missing = names.filter((name) => !given.includes(name))
    if (missing.length > 0) {
      reportMismatch(`"${path}.mix" needs a signal for every row, but there is none for ${describeSymbols(missing)}`, expression.span)
      return null
    }
    return names.map((name) => {
      const literal = expression.kind === 'object' ? findMemberExpression(expression, name) : null
      const { span } = literal ?? expression
      return { value: members.get(name)!, expression: { kind: 'member', receiver: expression, name, nameSpan: span, span }, fallback: `the signal for '${name}'`, literal, span }
    })
  }

  function findListedSignals(path: string, rows: MatrixSide, signals: Value, expression: Expression): Candidate[] | null {
    const count = rows.names.length
    const start = `"${path}" has ${describeCount('row', count)}, so "${path}.mix" takes a list with ${count === 1 ? 'one signal' : `${count} signals`}`
    if (signals.kind !== 'list') {
      reportMismatch(`${start}, as in "${path}.mix(${getSignalsExample(rows)})", not ${describeActual(signals)}`, expression.span)
      return null
    }
    if (signals.items.length !== count) {
      reportMismatch(`${start}, but this one has ${describeItemCount(signals.items.length)}`, expression.span)
      return null
    }
    return signals.items.map((value, i) => {
      const literal = expression.kind === 'list' ? expression.items[i]! : null
      const { span } = literal ?? expression
      const index: Expression = { kind: 'number', value: i, span }
      return { value, expression: { kind: 'item', receiver: expression, index, span }, fallback: `the signal ${i}`, literal, span }
    })
  }

  return { checkMatrixCall }
}

/** How code writes the name of a row or a column. */
function getName({ names, isNumbered }: MatrixSide, position: number): string {
  return isNumbered ? names[position]! : `'${names[position]}'`
}

/** Signals for `mix`, for messages. */
function getSignalsExample({ names, isNumbered }: MatrixSide): string {
  const signals = names.slice(0, 2).map((name, i) => (isNumbered ? `in[${i}]` : `${name}: in[${i}]`))
  if (names.length > 2) signals.push('...')
  return isNumbered ? `[${signals.join(', ')}]` : `{ ${signals.join(', ')} }`
}

function describeCount(kind: string, count: number): string {
  return count === 1 ? `only one ${kind}` : `${count} ${kind}s`
}
