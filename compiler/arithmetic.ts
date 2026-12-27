import type { IrBinaryOperation, IrUnaryOperation } from './ir'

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

/** What the operations of the IR give for numbers. JS numbers are f64, so the results are those that a patch would compute. */
export const unaryOperations: Record<IrUnaryOperation, (operand: number) => number> = {
  negate: (operand) => -operand,
  absolute: Math.abs,
  squareRoot: Math.sqrt,
  floor: Math.floor,
  // JS does not promise that `2 ** n` is exact. From 2^52 to 2^53, the lowest bits of an f64 are those of a whole number.
  powerOfTwo: (operand) => fromBits(toBits(operand + (2 ** 52 + 1023)) << 52n),
  exponent: (operand) => Number((toBits(operand) >> 52n) & 0x7ffn) - 1023,
  fraction: (operand) => fromBits((toBits(operand) & 0x800fffffffffffffn) | 0x3ff0000000000000n),
}

export const binaryOperations: Record<IrBinaryOperation, (left: number, right: number) => number> = {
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
