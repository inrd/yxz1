import { expect, test } from 'bun:test'
import { evaluateConstant, isFixed } from './constants'
import type { IrBinaryOperation, IrExpression, IrUnaryOperation } from './ir'

const constant = (value: number): IrExpression => ({ kind: 'constant', type: 'sample', value })
const unary = (kind: IrUnaryOperation, operand: IrExpression): IrExpression => ({ kind, type: 'sample', operand })
const negate = (operand: IrExpression) => unary('negate', operand)
const operation = (kind: IrBinaryOperation, left: IrExpression, right: IrExpression): IrExpression => ({
  kind,
  type: 'sample',
  left,
  right,
})
const select = (condition: IrExpression, whenTrue: IrExpression, whenFalse: IrExpression): IrExpression => ({
  kind: 'select',
  type: 'sample',
  condition,
  whenTrue,
  whenFalse,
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
  ['min', 1, -2, -2],
  ['min', 0, -0, -0],
  ['min', -0, 0, -0],
  ['min', NaN, 1, NaN],
  ['min', -Infinity, NaN, NaN],
  ['max', 1, -2, 1],
  ['max', 0, -0, 0],
  ['max', -0, 0, 0],
  ['max', NaN, 1, NaN],
  ['max', Infinity, NaN, NaN],
  ['equal', -0, 0, 1],
  ['equal', 1, 2, 0],
  ['equal', NaN, NaN, 0],
  ['notEqual', -0, 0, 0],
  ['notEqual', 1, 2, 1],
  ['notEqual', NaN, NaN, 1],
  ['lessThan', 1, 2, 1],
  ['lessThan', -0, 0, 0],
  ['lessThan', NaN, 1, 0],
  ['lessOrEqual', 0, -0, 1],
  ['lessOrEqual', 2, 1, 0],
  ['lessOrEqual', 1, NaN, 0],
  ['greaterThan', 2, 1, 1],
  ['greaterThan', 0, -0, 0],
  ['greaterThan', Infinity, NaN, 0],
  ['greaterOrEqual', -0, 0, 1],
  ['greaterOrEqual', 1, 2, 0],
  ['greaterOrEqual', NaN, NaN, 0],
  ['and', 2, -0.5, 1],
  ['and', 2, -0, 0],
  ['and', 0, NaN, 0],
  ['and', NaN, 1, 1],
  ['or', 0, -0, 0],
  ['or', 0, 0.5, 1],
  ['or', NaN, 0, 1],
] as const)('evaluates %s of %d and %d', (kind, left, right, result) => {
  expect(evaluateConstant(operation(kind, constant(left), constant(right)))).toBe(result)
})

test.each([
  ['negate', 2, -2],
  ['negate', 0, -0],
  ['absolute', -2, 2],
  ['absolute', -0, 0],
  ['absolute', -Infinity, Infinity],
  ['absolute', NaN, NaN],
  ['squareRoot', 2, Math.SQRT2],
  ['squareRoot', -0, -0],
  ['squareRoot', Infinity, Infinity],
  ['squareRoot', -1, NaN],
  ['floor', 1.5, 1],
  ['floor', -1.5, -2],
  ['floor', -0, -0],
  ['floor', -Infinity, -Infinity],
  ['floor', NaN, NaN],
  ['powerOfTwo', 0, 1],
  ['powerOfTwo', -0, 1],
  ['powerOfTwo', 10, 1024],
  ['powerOfTwo', -1, 0.5],
  ['powerOfTwo', 1023, 2 ** 1023],
  ['powerOfTwo', -1022, 2 ** -1022],
  ['exponent', 1, 0],
  ['exponent', -1.999, 0],
  ['exponent', 0.999, -1],
  ['exponent', -10, 3],
  ['exponent', Number.MAX_VALUE, 1023],
  ['exponent', 2 ** -1022, -1022],
  ['exponent', 5e-324, -1023],
  ['exponent', -0, -1023],
  ['exponent', -Infinity, 1024],
  ['exponent', NaN, 1024],
  ['fraction', 1, 1],
  ['fraction', -10, -1.25],
  ['fraction', 0.75, 1.5],
  ['fraction', Number.MAX_VALUE, 2 - 2 ** -52],
  ['fraction', 0, 1],
  ['fraction', -0, -1],
  ['fraction', Infinity, 1],
  ['fraction', -Infinity, -1],
] as const)('evaluates %s of %d', (kind, operand, result) => {
  expect(evaluateConstant(unary(kind, constant(operand)))).toBe(result)
})

test.each([
  [1, 2],
  [0, 3],
  [-0, 3],
  [-0.5, 2],
  [5e-324, 2],
  [Infinity, 2],
  [NaN, 2],
])('selects by the condition %d', (condition, result) => {
  expect(evaluateConstant(select(constant(condition), constant(2), constant(3)))).toBe(result)
})

test('flushes tiny values only', () => {
  const flush = (value: number) => evaluateConstant({ kind: 'flush', type: 'sample', operand: constant(value) })
  expect([1e-31, -1e-31, 1e-30, -1e-30, 2, Infinity, NaN].map(flush)).toEqual([0, 0, 1e-30, -1e-30, 2, Infinity, NaN])
})

test('takes numbers apart and puts them together again', () => {
  const evaluate = (kind: IrUnaryOperation, value: number) => evaluateConstant(unary(kind, constant(value)))!
  for (let exponent = -1022; exponent <= 1023; exponent++) {
    expect(evaluate('powerOfTwo', exponent)).toBe(2 ** exponent)
    const value = -1.1 * 2 ** exponent
    expect(evaluate('exponent', value)).toBe(exponent)
    expect(evaluate('fraction', value)).toBe(-1.1)
  }
})

test('evaluates nested operations', () => {
  const sum = operation('add', constant(1), constant(2))
  expect(evaluateConstant(negate(operation('multiply', sum, operation('subtract', sum, constant(5)))))).toBe(6)
})

test.each<IrExpression>([
  { kind: 'input', type: 'sample', channel: 0 },
  { kind: 'sampleRate', type: 'sample' },
  { kind: 'fixed', type: 'sample', fixed: 0 },
  { kind: 'param', type: 'sample', param: 0 },
  { kind: 'local', type: 'sample', local: 0 },
  { kind: 'state', type: 'sample', state: 0 },
  { kind: 'readDelay', type: 'sample', delay: 0, time: constant(1) },
])('finds nothing constant that reads this: $kind', (expression) => {
  expect(evaluateConstant(expression)).toBeNull()
  expect(evaluateConstant(negate(expression))).toBeNull()
  expect(evaluateConstant(unary('floor', expression))).toBeNull()
  expect(evaluateConstant(operation('multiply', constant(0), expression))).toBeNull()
  expect(evaluateConstant(operation('add', expression, constant(0)))).toBeNull()
  expect(evaluateConstant(select(expression, constant(1), constant(1)))).toBeNull()
  expect(evaluateConstant(select(constant(1), constant(1), expression))).toBeNull()
  expect(evaluateConstant(select(constant(0), expression, constant(1)))).toBeNull()
})

test('finds fixed what depends at most on the sample rate', () => {
  const rate: IrExpression = { kind: 'sampleRate', type: 'sample' }
  const input: IrExpression = { kind: 'input', type: 'sample', channel: 0 }
  for (const value of [constant(1), rate, { kind: 'fixed', type: 'sample', fixed: 0 } as const]) {
    expect(isFixed(value)).toBe(true)
    expect(isFixed(select(negate(value), operation('min', value, constant(1)), value))).toBe(true)
    expect(isFixed(negate(operation('add', value, input)))).toBe(false)
    expect(isFixed(operation('add', input, value))).toBe(false)
    expect(isFixed(select(input, value, value))).toBe(false)
    expect(isFixed(select(value, input, value))).toBe(false)
    expect(isFixed(select(value, value, input))).toBe(false)
  }
})
