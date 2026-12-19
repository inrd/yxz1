import type { Span } from './diagnostics'

/**
 * The syntax tree. Says how the source is written, not whether it makes sense.
 * Parentheses only show in its shape. The span of what they enclose excludes them.
 */
export interface Program {
  statements: Statement[]
}

export type Statement = Declaration | Assignment

export interface Declaration {
  kind: 'declaration'
  keyword: 'let' | 'const'
  name: string
  nameSpan: Span
  value: Expression
  span: Span
}

export interface Assignment {
  kind: 'assignment'
  target: Reference
  value: Expression
  span: Span
}

export type Expression = NumberLiteral | Reference | Call | NegateExpression | BinaryExpression

export interface NumberLiteral {
  kind: 'number'
  value: number
  span: Span
}

/** A name, with the index in brackets if there is one. */
export interface Reference {
  kind: 'reference'
  name: string
  index: Expression | null
  span: Span
}

/** A name followed by values in parentheses, separated by commas. */
export interface Call {
  kind: 'call'
  name: string
  args: Expression[]
  span: Span
}

export interface NegateExpression {
  kind: 'negate'
  operand: Expression
  span: Span
}

export type BinaryOperator = '+' | '-' | '*' | '/'

export interface BinaryExpression {
  kind: 'binary'
  operator: BinaryOperator
  left: Expression
  right: Expression
  span: Span
}
