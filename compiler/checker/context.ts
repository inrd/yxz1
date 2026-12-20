import type { Span } from '../diagnostics'
import type { IrExpression } from '../ir'
import { PatchBuilder } from '../patch-builder'
import type { Expression, Statement } from '../syntax'
import type { Scope, Value } from './values'

/**
 * Where the checker is at the moment. All of its parts share this one object. Whatever changes the
 * scope, the call or the builder for a part of the code sets it back afterwards.
 */
export interface Place {
  scope: Scope
  /**
   * Where the function is called whose body is being inserted. For calls inside of functions, the
   * outermost one. Null in the code of the patch, and while a function is checked by itself.
   */
  callSpan: Span | null
  /** Replaced while a function is checked by itself, because what that gives is not needed. */
  builder: PatchBuilder
  /** How many expressions the current one is nested in, those around the calls that led to it included. */
  depth: number
  /** The greatest `depth` in the current function. */
  deepest: number
  /** How many expressions were translated for calls so far, in the whole patch. */
  insertedExpressions: number
}

/**
 * Checks any code. This is what the parts need from the checker itself, because what they check
 * contains expressions or statements, and those can contain everything again.
 */
export interface CodeChecker {
  /** Null if there was an error. */
  checkValue: (expression: Expression) => Value | null
  /** Like `checkValue`, but reports anything else than a number. */
  checkExpression: (expression: Expression) => IrExpression | null
  checkStatement: (statement: Statement) => void
}
