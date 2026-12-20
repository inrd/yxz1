import type { IrBinaryOperation } from '../ir'
import type { BinaryOperator } from '../syntax'

/** What each operator is in the IR. */
export const operations: Record<BinaryOperator, IrBinaryOperation> = {
  '+': 'add',
  '-': 'subtract',
  '*': 'multiply',
  '/': 'divide',
  '==': 'equal',
  '!=': 'notEqual',
  '<': 'lessThan',
  '<=': 'lessOrEqual',
  '>': 'greaterThan',
  '>=': 'greaterOrEqual',
  '&&': 'and',
  '||': 'or',
}
