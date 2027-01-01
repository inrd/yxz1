import { maxMatrixNames, type RangeParam } from '../../runtime/abi'
import { createConstant } from '../ir'
import { creators } from '../language-names'
import { keywords } from '../lexer'
import type { Call, Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describeItemCount, describeKind } from './messages'
import { describeRandomize, findItemExpression, noOptions, type ParamChecker, type ParamNumber } from './params'
import type { Reporter } from './reporter'
import type { SettingChecker } from './settings'
import type { TableChecker } from './tables'
import { isNumber, type Matrix, type MatrixSide, type Value } from './values'

const creator = 'createParamMatrix'

/**
 * Creates what checks `createParamMatrix`. In the IR, it is a table with params, like that of
 * `createParamTable`. How a patch reads it is up to `matrices.ts`.
 */
export function createParamMatrixChecker(
  current: Place,
  { report }: Reporter,
  { infos, getFullName, evaluateNumber, evaluateNumbers, checkNames, checkRangeOptions, checkRange, takeIds }: ParamChecker,
  { createTable }: TableChecker,
  { findNumberStarts }: SettingChecker,
  { checkValue }: CodeChecker,
) {
  /** Null if there was an error. */
  function checkParamMatrix(name: string, { args, span }: Call): Matrix | null {
    const values = args.map(checkValue)
    const [rowNames, columnNames, min, max, initial, options] = args
    if (!rowNames || !columnNames || !min || !max || !initial || args.length > 6) {
      const hint = args.length > 6 ? '. Options can follow in braces, as in "{ step: 1 }"' : ''
      report(`"${creator}" takes the rows, the columns, the minimum, the maximum and the default, as in "${creators.get(creator)}"${hint}`, span)
      return null
    }
    const rows = checkSide(name, 'row', values[0]!, rowNames)
    const columns = checkSide(name, 'column', values[1]!, columnNames)
    const [minValue, maxValue] = [min, max].map((expression, i) => evaluateNumber(creator, name, values[i + 2]!, expression))
    const defaults = checkDefaults(name, rows, columns, values[4]!, initial)
    const optionValues = options ? checkRangeOptions(creator, name, values[5]!, options) : noOptions
    if (!rows || !columns || !minValue || !maxValue || !defaults) return null
    const range = checkRange('matrix', minValue, maxValue, defaults, optionValues)
    if (!range) return null
    const { min: low, max: high, ...curve } = range
    const pairs = rows.names.flatMap((row) => columns.names.map((column) => `${row} ${column}`))
    const starts = findNumberStarts(name, range, (value, expression) => checkDefaults(name, rows, columns, value, expression, 'useMachine')) ?? defaults.map(({ value }) => value)
    const numbers = pairs.map((_, i) => starts[starts.length === 1 ? 0 : i]!)
    const firstId = takeIds(pairs.length)
    current.settings?.fixedNames.set(name, 'a matrix, whose amounts')
    const fullName = getFullName(name)
    const items = pairs.map((pair, i): RangeParam => ({ id: firstId + i, name: `${fullName} ${pair}`, min: low, max: high, default: numbers[i]!, ...curve }))
    infos.push({ name: fullName, rows: rows.names, columns: columns.names, items, ...describeRandomize(optionValues) })
    const start = { length: createConstant(pairs.length), content: numbers, isUndecided: false }
    const table = createTable(name, start, 'clamp', span, { firstId, min: low, max: high })
    return table && { ...table, kind: 'matrix', rows, columns }
  }

  /** The rows or the columns, as a list of names or their number. Null if there was an error. */
  function checkSide(name: string, kind: 'row' | 'column', checked: Value | null, expression: Expression): MatrixSide | null {
    if (!checked) return null
    if (isNumber(checked)) {
      const count = evaluateNumber(creator, name, checked, expression)?.value ?? null
      if (count === null) return null
      if (Number.isInteger(count) && count >= 1 && count <= maxMatrixNames) return { names: Array.from({ length: count }, (_, i) => String(i)), isNumbered: true }
      report(`The number of ${kind}s has to be a whole number from 1 to ${maxMatrixNames}, not ${count}`, expression.span)
      return null
    }
    if (checked.kind !== 'list') {
      report(`The ${kind}s of a matrix have to be a list of names, as in "['a', 'b']", or their number, not ${describeKind(checked)}`, expression.span)
      return null
    }
    const names = checkNames(kind, checked, expression)
    if (!names) return null
    if (names.length < 1 || names.length > maxMatrixNames) {
      report(`A matrix can have from 1 to ${maxMatrixNames} ${kind}s, not ${names.length}`, expression.span)
      return null
    }
    // Otherwise, no object could have a member for it.
    const misfit = names.findIndex((name) => !/^[A-Za-z_]\w*$/.test(name) || keywords.has(name))
    if (misfit >= 0) {
      const reason = keywords.has(names[misfit]!) ? 'is part of the language' : 'does not only consist of letters, digits and "_", with no digit at the start'
      report(`The name of a ${kind} has to be one that a member of an object can have, but '${names[misfit]}' ${reason}`, findItemExpression(expression, misfit).span)
      return null
    }
    return { names, isNumbered: false }
  }

  /**
   * The default of each amount, one row after the other, or a single one for all of them. A side is null
   * if it is not known because of an error. `giver` is what messages name as the one that is given it. Null if there was an error here.
   */
  function checkDefaults(name: string, rows: MatrixSide | null, columns: MatrixSide | null, checked: Value | null, expression: Expression, giver = creator): ParamNumber[] | null {
    if (!checked) return null
    if (isNumber(checked)) {
      const number = evaluateNumber(giver, name, checked, expression)
      return number && [number]
    }
    if (checked.kind !== 'list') {
      reportDefault(checked, expression)
      return null
    }
    const { items } = checked
    if (rows && items.length !== rows.names.length) {
      report(`The list has to have a list of defaults for each row, but it has ${describeItemCount(items.length)} for ${describeSide('row', rows)}`, expression.span)
      return null
    }
    const defaults: ParamNumber[] = []
    for (const [i, row] of items.entries()) {
      if (!row) return null
      const rowExpression = findItemExpression(expression, i)
      if (row.kind !== 'list') {
        reportDefault(row, rowExpression, 'a list with ')
        return null
      }
      if (columns && row.items.length !== columns.names.length) {
        const subject = rows ? `The list for the row ${rows.isNumbered ? i : `'${rows.names[i]}'`}` : 'The list for a row'
        report(`${subject} has to have one default for each column, but it has ${describeItemCount(row.items.length)} for ${describeSide('column', columns)}`, rowExpression.span)
        return null
      }
      const numbers = evaluateNumbers(giver, name, row, rowExpression)
      if (!numbers) return null
      defaults.push(...numbers)
    }
    return defaults
  }

  function reportDefault(actual: Value, { span }: Expression, outer = ''): void {
    report(`The default of a matrix has to be a number for all amounts, or a list with a list for each row, not ${outer}${describeKind(actual)}`, span)
  }

  return { checkParamMatrix }
}

function describeSide(kind: 'row' | 'column', { names }: MatrixSide): string {
  return names.length === 1 ? `1 ${kind}` : `${names.length} ${kind}s`
}
