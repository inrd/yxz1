import { expect, test } from 'bun:test'
import { evaluateConstant } from './constants'
import type { IrExpression, IrOperation } from './ir'

const constant = (value: number): IrExpression => ({ kind: 'constant', type: 'sample', value })
const negate = (operand: IrExpression): IrExpression => ({ kind: 'negate', type: 'sample', operand })
const operation = (kind: IrOperation, left: IrExpression, right: IrExpression): IrExpression => ({
  kind,
  type: 'sample',
  left,
  right,
})

test.each([
  ['add', 0.1, 0.2, 0.30000000000000004],
  ['subtract', 1, 3, -2],
  ['multiply', 1e200, 1e200, Infinity],
  ['multiply', -1, 0, -0],
  ['divide', 1, 3, 0.3333333333333333],
  ['divide', -1, 0, -Infinity],
  ['divide', 1, -0, -Infinity],
  ['divide', 0, 0, NaN],
] as const)('evaluates %s of %d and %d', (kind, left, right, result) => {
  expect(evaluateConstant(operation(kind, constant(left), constant(right)))).toBe(result)
})

test('negates, zero included', () => {
  expect(evaluateConstant(negate(constant(2)))).toBe(-2)
  expect(evaluateConstant(negate(constant(0)))).toBe(-0)
})

test('flushes tiny values only', () => {
  const flush = (value: number) => evaluateConstant({ kind: 'flush', type: 'sample', operand: constant(value) })
  expect([1e-31, -1e-31, 1e-30, -1e-30, 2, Infinity, NaN].map(flush)).toEqual([0, 0, 1e-30, -1e-30, 2, Infinity, NaN])
})

test('evaluates nested operations', () => {
  const sum = operation('add', constant(1), constant(2))
  expect(evaluateConstant(negate(operation('multiply', sum, operation('subtract', sum, constant(5)))))).toBe(6)
})

test.each<IrExpression>([
  { kind: 'input', type: 'sample', channel: 0 },
  { kind: 'sampleRate', type: 'sample' },
  { kind: 'param', type: 'sample', param: 0 },
  { kind: 'local', type: 'sample', local: 0 },
  { kind: 'state', type: 'sample', state: 0 },
])('finds nothing constant that reads this: $kind', (expression) => {
  expect(evaluateConstant(expression)).toBeNull()
  expect(evaluateConstant(negate(expression))).toBeNull()
  expect(evaluateConstant(operation('multiply', constant(0), expression))).toBeNull()
  expect(evaluateConstant(operation('add', expression, constant(0)))).toBeNull()
})
