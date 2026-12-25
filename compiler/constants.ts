import { flushThreshold, type IrBinaryOperation, type IrExpression, type IrStatement, type IrUnaryOperation } from './ir'

/** The value of a local, if it is known. */
type FindLocal = (expression: Extract<IrExpression, { kind: 'local' }>) => number | null

const findNoLocal: FindLocal = () => null

/**
 * The value of a constant expression, or null if the expression is not constant. That it is not if it
 * reads a local, unless `findLocal` gives a value for it.
 * JS numbers are f64, so the result is the one that the patch would compute.
 */
export function evaluateConstant(expression: IrExpression, findLocal = findNoLocal): number | null {
  switch (expression.kind) {
    case 'constant':
      return expression.value
    case 'input':
    case 'sampleRate':
    case 'tempo':
    case 'beats':
    case 'beatStep':
    case 'fixed':
    case 'param':
    case 'state':
    case 'readDelay':
    case 'readTable':
      return null
    case 'local':
      return findLocal(expression)
    case 'negate':
    case 'absolute':
    case 'squareRoot':
    case 'floor':
    case 'powerOfTwo':
    case 'exponent':
    case 'fraction': {
      const operand = evaluateConstant(expression.operand, findLocal)
      return operand === null ? null : unaryOperations[expression.kind](operand)
    }
    case 'flush': {
      const operand = evaluateConstant(expression.operand, findLocal)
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
      const left = evaluateConstant(expression.left, findLocal)
      const right = evaluateConstant(expression.right, findLocal)
      if (left === null || right === null) return null
      return binaryOperations[expression.kind](left, right)
    }
    case 'select': {
      const condition = evaluateConstant(expression.condition, findLocal)
      const whenTrue = evaluateConstant(expression.whenTrue, findLocal)
      const whenFalse = evaluateConstant(expression.whenFalse, findLocal)
      if (condition === null || whenTrue === null || whenFalse === null) return null
      return condition !== 0 ? whenTrue : whenFalse
    }
  }
}

/**
 * Like `evaluateConstant`, for an expression that comes after statements, which it runs while
 * compiling. Null as well if it is not known which of them run, or if some are repeated. What they change besides locals is
 * ignored, because no constant can read it. `findOther` is for the locals that they do not set.
 */
export function evaluateAfter(statements: readonly IrStatement[], expression: IrExpression, findOther = findNoLocal): number | null {
  const values = new Map<number, number | null>()
  const findLocal: FindLocal = (expression) => {
    const value = values.get(expression.local)
    return value === undefined ? findOther(expression) : value
  }
  /** Whether it is known which of the statements run, and each only runs once. */
  const run = (statements: readonly IrStatement[]): boolean =>
    statements.every((statement) => {
      if (statement.kind === 'setLocal') values.set(statement.local, evaluateConstant(statement.value, findLocal))
      if (statement.kind === 'repeat') return false
      if (statement.kind !== 'if') return true
      const condition = evaluateConstant(statement.condition, findLocal)
      return condition !== null && run(condition !== 0 ? statement.whenTrue : statement.whenFalse)
    })
  return run(statements) ? evaluateConstant(expression, findLocal) : null
}

const noExpressions: ReadonlySet<IrExpression> = new Set()

/**
 * Whether an expression keeps its value once the patch has started, so it depends at most on the sample rate.
 * The `assumed` ones count as fixed, whatever they are.
 */
export function isFixed(expression: IrExpression, assumed = noExpressions): boolean {
  if (assumed.has(expression)) return true
  switch (expression.kind) {
    case 'constant':
    case 'sampleRate':
    case 'fixed':
      return true
    case 'input':
    case 'tempo':
    case 'beats':
    case 'beatStep':
    case 'param':
    case 'local':
    case 'state':
    case 'readDelay':
    case 'readTable':
      return false
    case 'select':
      return isFixed(expression.condition, assumed) && isFixed(expression.whenTrue, assumed) && isFixed(expression.whenFalse, assumed)
    default:
      return 'operand' in expression
        ? isFixed(expression.operand, assumed)
        : isFixed(expression.left, assumed) && isFixed(expression.right, assumed)
  }
}

const view = new DataView(new ArrayBuffer(8))

/** The 64 bits of an f64 as an integer. */
function toBits(value: number): bigint {
  view.setFloat64(0, value)
  return view.getBigUint64(0)
}

/** Ignores everything above the lowest 64 bits. */
function fromBits(bits: bigint): number {
  view.setBigUint64(0, BigInt.asUintN(64, bits))
  return view.getFloat64(0)
}

const unaryOperations: Record<IrUnaryOperation, (operand: number) => number> = {
  negate: (operand) => -operand,
  absolute: Math.abs,
  squareRoot: Math.sqrt,
  floor: Math.floor,
  // JS does not promise that `2 ** n` is exact. From 2^52 to 2^53, the lowest bits of an f64 are those of a whole number.
  powerOfTwo: (operand) => fromBits(toBits(operand + (2 ** 52 + 1023)) << 52n),
  exponent: (operand) => Number((toBits(operand) >> 52n) & 0x7ffn) - 1023,
  fraction: (operand) => fromBits((toBits(operand) & 0x800fffffffffffffn) | 0x3ff0000000000000n),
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
