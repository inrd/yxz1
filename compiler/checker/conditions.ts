import { evaluateConstant } from '../constants'
import { choose, combine, createConstant, type IrExpression } from '../ir'
import { PatchBuilder } from '../patch-builder'
import type { BinaryExpression, BinaryOperator, ConditionalExpression, Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describeChoices, describeKind, describePath, describeSubject, describeUse } from './messages'
import { operations } from './operations'
import type { NameChecker } from './names'
import type { Reporter } from './reporter'
import type { Picker, ShapeChecker } from './shapes'
import type { ValueTracker } from './value-tracker'
import { isNumber, type ChoiceValue, type SymbolValue, type Value } from './values'

/** What can be on a side of a comparison of symbols. A number stands for an unknown symbol. */
type Comparable = SymbolValue | ChoiceValue | IrExpression

/** Creates what checks comparisons and conditionals, including those that are decided while compiling. */
export function createConditionChecker(
  current: Place,
  { reportMismatch }: Reporter,
  { symbolConditions, passConstants, createUnknown, findUnknown, findKind, requireNumber, shareValue, isUndecided, combinePassConstants }: ValueTracker,
  { rejectMemory }: NameChecker,
  { pickValue }: ShapeChecker,
  { checkValue, checkExpression }: CodeChecker,
) {
  /** `==` or `!=`, which can also compare symbols. Null if there was an error. */
  function checkEquality(expression: BinaryExpression): IrExpression | null {
    const { operator, left, right } = expression
    const [a, b] = [checkValue(left), checkValue(right)]
    if (!a || !b) return null
    const kinds = [findKind(a), findKind(b)]
    if (kinds.includes('function')) {
      reportMismatch(`Functions cannot be compared. To tell them apart, pass a symbol along and compare that, as in "mode == 'soft'"`, expression.span)
      return null
    }
    if (kinds.includes('symbol')) {
      const [first, second] = [requireSymbol(a, left, b, right), requireSymbol(b, right, a, left)]
      return first && second && compareSymbols(expression, first, second)
    }
    if (kinds[0] === 'list' && kinds[1] === 'list') {
      const [first, second] = [describePath(left) ?? 'a', describePath(right) ?? 'b']
      reportMismatch(`Lists cannot be compared. Compare their items instead, as in "${first}[0] == ${second}[0]"`, expression.span)
      return null
    }
    // Two unknown ones can still be symbols in a call.
    const areUnknown = kinds[0] === null && kinds[1] === null
    const first = areUnknown && isNumber(a) ? a : requireNumber(a, left)
    const second = areUnknown && isNumber(b) ? b : requireNumber(b, right)
    return first && second && combinePassConstants(combine(operations[operator], first, second), first, second)
  }

  /** Null if there was an error. */
  function compareSymbols({ operator, left, right, span }: BinaryExpression, a: Comparable, b: Comparable): IrExpression | null {
    if (a.kind === 'choice' && b.kind === 'choice') {
      reportMismatch(`Two symbols that can both change while the patch plays cannot be compared with each other, only with a fixed one, as in "${describePath(left) ?? a.name ?? 'mode'} == '${a.choices[0]}'"`, span)
      return null
    }
    if (a.kind === 'choice' && b.kind === 'symbol') return compareChoice(operator, a, left, b, right)
    if (a.kind === 'symbol' && b.kind === 'choice') return compareChoice(operator, b, right, a, left)
    if (a.kind === 'symbol' && b.kind === 'symbol') {
      const result = createConstant(Number((a.name === b.name) === (operator === '==')))
      symbolConditions.add(result)
      return result
    }
    // The result of every call depends on what it passes in. Until then, any comparison with that will do.
    return combine(operations[operator], isNumber(a) ? a : createConstant(0), isNumber(b) ? b : createConstant(0))
  }

  /** Null if the symbol is none of the choices, which is an error, because it is most likely misspelled. */
  function compareChoice(operator: BinaryOperator, { name, choices, number }: ChoiceValue, param: Expression, symbol: SymbolValue, expression: Expression): IrExpression | null {
    const index = choices.indexOf(symbol.name)
    if (index >= 0) return combine(operations[operator], number, createConstant(index))
    const path = describePath(param) ?? name
    reportMismatch(`${path === null ? 'This' : `"${path}"`} has no choice '${symbol.name}'. ${describeChoices(choices)}`, expression.span)
    return null
  }

  /** Reports what cannot be compared with another value, which is a symbol or can be one. Null if there was an error. */
  function requireSymbol(value: Value, expression: Expression, other: Value, otherExpression: Expression): Comparable | null {
    if (value.kind === 'symbol' || value.kind === 'choice') return value
    const unknown = findUnknown(value)
    if (unknown) unknown.use ??= 'symbol'
    if (unknown?.use === 'symbol' && isNumber(value)) return value
    const path = describePath(otherExpression) ?? (other.kind === 'choice' ? other.name : null)
    const otherName =
      other.kind === 'choice' && path !== null ? `"${path}", only a symbol can, as in "${path} == '${other.choices[0]}'"` : 'a symbol'
    reportMismatch(`${describeSubject(expression)} is ${unknown ? `also used as ${describeUse(unknown)}` : describeKind(value)}, so it cannot be compared with ${otherName}`, expression.span)
    return null
  }

  /** Null if there was an error. */
  function checkConditional({ condition, whenTrue, whenFalse }: ConditionalExpression): Value | null {
    const checkedCondition = checkExpression(condition)
    const known = checkedCondition && evaluateConstant(checkedCondition)
    const dependsOnPass = checkedCondition !== null && passConstants.has(checkedCondition)
    const isLeftOut = dependsOnPass || (checkedCondition !== null && symbolConditions.has(checkedCondition))
    const [isMemory, isOtherMemory] = [rejectChosenMemory(whenTrue), rejectChosenMemory(whenFalse)]
    const a = isMemory ? null : isLeftOut && known === 0 ? checkLeftOut(whenTrue, dependsOnPass) : checkValue(whenTrue)
    const b = isOtherMemory ? null : isLeftOut && known !== 0 ? checkLeftOut(whenFalse, dependsOnPass) : checkValue(whenFalse)
    if (!checkedCondition || !a || !b) return null
    const kinds = [findKind(a), findKind(b)]
    if (!kinds.includes('number')) {
      if (known !== null) return known !== 0 ? a : b
      if (isUndecided(checkedCondition)) return createUnknown()
      if (kinds.includes('function')) {
        const [first, second] = [describePath(whenTrue) ?? 'a', describePath(whenFalse) ?? 'b']
        reportMismatch(
          `Which function is meant has to be known while compiling, but this condition is not. Choose between the results instead, as in "... ? ${first}(x) : ${second}(x)"`,
          condition.span,
        )
        return null
      }
      // Each number in an object or a list uses it.
      const sharedCondition = shareValue(checkedCondition)
      const picker: Picker = {
        start: 'This condition can change while the patch plays, so it can only choose between',
        getResultExample: (call, i) => (i === 0 ? `... ? ${call} : ...` : `... ? ... : ${call}`),
        canPickSymbols: true,
        pickNumber: ([first, second]) => choose(sharedCondition, first!, second!),
      }
      const base = { literal: null, span: condition.span }
      return pickValue(picker, [
        { value: a, expression: whenTrue, fallback: 'the first value', ...base },
        { value: b, expression: whenFalse, fallback: 'the second value', ...base },
      ])
    }
    const first = requireNumber(a, whenTrue)
    const second = requireNumber(b, whenFalse)
    if (!first || !second) return null
    if (isLeftOut) return known === 0 ? second : first
    return choose(checkedCondition, first, second)
  }

  function rejectChosenMemory(expression: Expression): boolean {
    return rejectMemory(expression, (memory, example) => `"?" cannot choose ${memory}, only a value that is read from it, as in "${example}"`)
  }

  /** Finds the errors in what a patch never uses, but leaves out all that computing it would take. */
  function checkLeftOut(expression: Expression, dependsOnPass: boolean): Value | null {
    const { builder, isLeftOut } = current
    current.builder = new PatchBuilder()
    current.isLeftOut ||= dependsOnPass
    // Without a value, there can be an error that is not reported, so something has to stand for it.
    const value = checkValue(expression) ?? (current.isLeftOut ? createUnknown() : null)
    Object.assign(current, { builder, isLeftOut })
    return value
  }

  return { checkEquality, checkConditional }
}
