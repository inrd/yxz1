import type { IrExpression } from './ir'

/**
 * Why the steps of an `oversample` take a value from outside as it is. Everything else is a signal,
 * which is upsampled for them.
 */
export const Trait = {
  none: 0,
  /** Only depends on params and what is fixed, so it does not change from sample to sample. */
  steady: 1,
  /** Says whether something holds, so that nothing between 0 and 1 would make sense. */
  condition: 2,
  all: 3,
} as const

/** Any of them combined, as bits. */
export type Trait = number

export function findConstantTraits(value: number): Trait {
  return value === 0 || value === 1 ? Trait.all : Trait.steady
}

/**
 * Finds what is known about a value from how it is computed. The other two tell what is known about a
 * local, and what all items of a table have in common.
 */
export function findTraits(expression: IrExpression, findLocal: (local: number) => Trait, findItems: (table: number) => Trait): Trait {
  /** For one of several values, by what they have in common and what picks one. */
  const pick = (values: Trait, picker: IrExpression): Trait => (find(picker) & Trait.steady ? values : values & Trait.condition)
  const find = (expression: IrExpression): Trait => {
    switch (expression.kind) {
      case 'constant':
        return findConstantTraits(expression.value)
      case 'sampleRate':
      case 'fileLength':
      case 'fixed':
      case 'tempo':
      case 'beatStep':
      case 'param':
        return Trait.steady
      case 'input':
      case 'beats':
      case 'state':
      case 'readDelay':
        return Trait.none
      case 'local':
        return findLocal(expression.local)
      case 'readTable':
        return pick(findItems(expression.table), expression.index)
      case 'select':
        return pick(find(expression.whenTrue) & find(expression.whenFalse), expression.condition)
      case 'equal':
      case 'notEqual':
      case 'lessThan':
      case 'lessOrEqual':
      case 'greaterThan':
      case 'greaterOrEqual':
      case 'and':
      case 'or':
        return Trait.condition | (find(expression.left) & find(expression.right))
      default:
        return ('operand' in expression ? find(expression.operand) : find(expression.left) & find(expression.right)) & Trait.steady
    }
  }
  return find(expression)
}
