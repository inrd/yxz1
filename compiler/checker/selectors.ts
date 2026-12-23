import { choose, combine, createConstant, type IrExpression } from '../ir'
import type { Expression } from '../syntax'
import type { Place } from './context'
import { describeKind, describeMembers, describePath, describeSubject, describeSymbols, describeUse } from './messages'
import { findMemberExpression, type ObjectChecker } from './objects'
import type { Reporter } from './reporter'
import type { ValueTracker } from './value-tracker'
import type { ChoiceValue, ObjectValue, Value } from './values'

export type SelectorChecker = ReturnType<typeof createSelectorChecker>

/** Creates what checks an index that picks a member of an object by its name. */
export function createSelectorChecker(
  current: Place,
  { reportMismatch }: Reporter,
  { createUnknown, findUnknown, findKind, requireNumber, useMember }: ValueTracker,
  { findMember }: ObjectChecker,
) {
  /** The member of an object, or of an unknown value that can be one, that an index stands for. Null if there was an error. */
  function selectMember(owner: Value, expression: Expression, index: Expression, name: Value): Value | null {
    const kind = findKind(name)
    if (kind !== null && kind !== 'symbol') {
      const object = findUnknown(owner) ? 'also used as an object' : 'an object'
      reportMismatch(`${describeSubject(expression)} is ${object}, so its index has to be a symbol or a param with choices, not ${describeActual(name)}`, index.span)
      return null
    }
    const unknown = findUnknown(owner)
    if (name.kind === 'choice') return selectByChoice(owner, expression, index, name)
    if (name.kind === 'symbol') return unknown ? useMember(unknown, name.name) : findMember(owner, expression, name.name, index.span)
    // Each call of the function decides which one it is.
    findUnknown(name)!.use = 'symbol'
    if (unknown) unknown.use = 'object'
    return createUnknown()
  }

  /** Null if there was an error. */
  function selectByChoice(owner: Value, expression: Expression, index: Expression, choice: ChoiceValue): IrExpression | null {
    const { choices, number } = choice
    const unknown = findUnknown(owner)
    if (!unknown && !checkChoices(owner as ObjectValue, expression, index, choice)) return null
    // As with a chain of `?:`, which would count too.
    if (current.callSpan || current.passes.length > 0) current.insertedExpressions += choices.length
    const members: IrExpression[] = []
    for (const name of choices) {
      const member = unknown ? useMember(unknown, name) : (owner as ObjectValue).members.get(name)!
      // An error in it was reported where the object is created.
      if (!member) return null
      const kind = findKind(member)
      if (kind !== null && kind !== 'number') {
        const path = describePath({ kind: 'member', receiver: expression, name, nameSpan: index.span, span: index.span })
        const subject = path === null ? `the member "${name}"` : `"${path}"`
        const verb = findUnknown(member) ? 'is also used as' : 'is'
        reportMismatch(`A param with choices can only pick numbers, but ${subject} ${verb} ${describeActual(member)}`, expression.kind === 'object' ? findMemberExpression(expression, name).span : index.span)
        return null
      }
      members.push(requireNumber(member, expression)!)
    }
    // The param is always one of its choices, so the last one needs no comparison.
    return members.reduceRight((others, member, i) => choose(combine('equal', number, createConstant(i)), member, others))
  }

  /** Whether an object has a member for every choice of a param. */
  function checkChoices({ members, privateNames }: ObjectValue, expression: Expression, index: Expression, { name, choices }: ChoiceValue): boolean {
    const names = [...members.keys()].filter((name) => !privateNames?.has(name))
    const missing = choices.filter((choice) => !names.includes(choice))
    if (missing.length === 0) return true
    const param = describePath(index) ?? name
    reportMismatch(
      `${describeSubject(expression)} needs a member for every choice of "${param}", but has none for ${describeSymbols(missing)}. ${describeMembers(names)}`,
      index.span,
    )
    return false
  }

  /** How messages name what a value is instead of what it should be. */
  function describeActual(value: Value): string {
    const unknown = findUnknown(value)
    return unknown ? describeUse(unknown) : describeKind(value)
  }

  return { selectMember, describeActual }
}
