import { flushThreshold, type IrBinaryOperation, type IrExpression, type IrUnaryOperation } from './ir'

/**
 * The value of a constant expression, or null if the expression is not constant.
 * JS numbers are f64, so the result is the one that the patch would compute.
 */
export function evaluateConstant(expression: IrExpression): number | null {
  switch (expression.kind) {
    case 'constant':
      return expression.value
    case 'input':
    case 'sampleRate':
    case 'fixed':
    case 'param':
    case 'local':
    case 'state':
    case 'readDelay':
      return null
    case 'negate':
    case 'absolute':
    case 'squareRoot':
    case 'floor': {
      const operand = evaluateConstant(expression.operand)
      return operand === null ? null : unaryOperations[expression.kind](operand)
    }
    case 'flush': {
      const operand = evaluateConstant(expression.operand)
      return operand !== null && Math.abs(operand) < flushThreshold ? 0 : operand
    }
    case 'add':
    case 'subtract':
    case 'multiply':
    case 'divide':
    case 'min':
    case 'max':
    case 'equal':
    case 'notEqual':
    case 'lessThan':
    case 'lessOrEqual':
    case 'greaterThan':
    case 'greaterOrEqual':
    case 'and':
    case 'or': {
      const left = evaluateConstant(expression.left)
      const right = evaluateConstant(expression.right)
      if (left === null || right === null) return null
      return binaryOperations[expression.kind](left, right)
    }
    case 'select': {
      const condition = evaluateConstant(expression.condition)
      const whenTrue = evaluateConstant(expression.whenTrue)
      const whenFalse = evaluateConstant(expression.whenFalse)
      if (condition === null || whenTrue === null || whenFalse === null) return null
      return condition !== 0 ? whenTrue : whenFalse
    }
  }
}

/** Whether an expression keeps its value once the patch has started, so it depends at most on the sample rate. */
export function isFixed(expression: IrExpression): boolean {
  switch (expression.kind) {
    case 'constant':
    case 'sampleRate':
    case 'fixed':
      return true
    case 'input':
    case 'param':
    case 'local':
    case 'state':
    case 'readDelay':
      return false
    case 'select':
      return isFixed(expression.condition) && isFixed(expression.whenTrue) && isFixed(expression.whenFalse)
    default:
      return 'operand' in expression
        ? isFixed(expression.operand)
        : isFixed(expression.left) && isFixed(expression.right)
  }
}

const unaryOperations: Record<IrUnaryOperation, (operand: number) => number> = {
  negate: (operand) => -operand,
  absolute: Math.abs,
  squareRoot: Math.sqrt,
  floor: Math.floor,
}

const binaryOperations: Record<IrBinaryOperation, (left: number, right: number) => number> = {
  add: (left, right) => left + right,
  subtract: (left, right) => left - right,
  multiply: (left, right) => left * right,
  divide: (left, right) => left / right,
  min: Math.min,
  max: Math.max,
  equal: (left, right) => Number(left === right),
  notEqual: (left, right) => Number(left !== right),
  lessThan: (left, right) => Number(left < right),
  lessOrEqual: (left, right) => Number(left <= right),
  greaterThan: (left, right) => Number(left > right),
  greaterOrEqual: (left, right) => Number(left >= right),
  and: (left, right) => Number(left !== 0 && right !== 0),
  or: (left, right) => Number(left !== 0 || right !== 0),
}
