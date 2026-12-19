import { flushThreshold, type IrExpression, type IrOperation } from './ir'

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
    case 'param':
    case 'local':
    case 'state':
      return null
    case 'negate': {
      const operand = evaluateConstant(expression.operand)
      return operand === null ? null : -operand
    }
    case 'flush': {
      const operand = evaluateConstant(expression.operand)
      return operand !== null && Math.abs(operand) < flushThreshold ? 0 : operand
    }
    case 'add':
    case 'subtract':
    case 'multiply':
    case 'divide': {
      const left = evaluateConstant(expression.left)
      const right = evaluateConstant(expression.right)
      if (left === null || right === null) return null
      return operations[expression.kind](left, right)
    }
  }
}

const operations: Record<IrOperation, (left: number, right: number) => number> = {
  add: (left, right) => left + right,
  subtract: (left, right) => left - right,
  multiply: (left, right) => left * right,
  divide: (left, right) => left / right,
}
