import type { Expression } from '../syntax'
import type { CodeChecker } from './context'
import type { NameChecker } from './names'
import { isStore, type Store, type Value } from './values'

export type OwnerChecker = ReturnType<typeof createOwnerChecker>

/** Creates what looks up whose member or method is meant. Unlike a value, that can also be a zbuf, a delay or a timer. */
export function createOwnerChecker({ findVariable, checkVariable }: NameChecker, { checkValue }: CodeChecker) {
  /** What an expression stands for in front of a dot. Null if there was an error. */
  function checkOwner(expression: Expression): Value | Store | null {
    const isOfStore = expression.kind === 'reference' && isStore(findVariable(expression.name).variable?.content)
    return isOfStore ? (checkVariable(expression)?.content ?? null) : checkValue(expression)
  }

  return { checkOwner }
}
