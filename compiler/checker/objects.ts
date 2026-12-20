import type { Span } from '../diagnostics'
import { languageFunctions } from '../language-functions'
import type { Expression, ListExpression, MemberExpression, ObjectExpression, Option } from '../syntax'
import type { CodeChecker } from './context'
import { describeKind, describeMembers, describeSubject } from './messages'
import type { Reporter } from './reporter'
import type { ValueTracker } from './value-tracker'
import { isComplete, isNumber, valueNames, type ListValue, type ObjectValue, type Value } from './values'

/** An option that a function takes. */
export interface OptionInfo {
  name: string
  isRequired: boolean
  /** A value for messages. */
  example: string
}

export type ObjectChecker = ReturnType<typeof createObjectChecker>

/** Creates what checks objects, their members, and the options that functions take. */
export function createObjectChecker(
  { report, reportMismatch }: Reporter,
  { findUnknown, findKind, useMember, settleValue }: ValueTracker,
  { checkValue }: CodeChecker,
) {
  function checkObject({ members }: ObjectExpression): ObjectValue {
    const values = new Map<string, Value | null>()
    for (const { name, nameSpan, value } of members) {
      if (values.has(name)) report(`The object already has a member "${name}"`, nameSpan)
      const checkedValue = name === 'choices' && value.kind === 'list' ? checkList(value) : checkValue(value)
      values.set(name, checkedValue && settleValue(checkedValue))
    }
    return { kind: 'object', members: values, isComplete: [...values.values()].every(isComplete) }
  }

  function checkList({ items }: ListExpression): ListValue {
    return {
      kind: 'list',
      items: items.map((item) => {
        const value = checkValue(item)
        if (!value || value.kind === 'symbol') return value
        const unknown = findUnknown(value)
        if (unknown) unknown.use ??= 'symbol'
        if (isNumber(value) && unknown?.use === 'symbol') return value
        reportMismatch(`A choice has to be a symbol, which is a name in quotes, not ${describeKind(value)}`, item.span)
        return null
      }),
    }
  }

  /** Null if there was an error. */
  function checkMember({ receiver, name, nameSpan }: MemberExpression): Value | null {
    const owner = checkValue(receiver)
    return owner && findMember(owner, receiver, name, nameSpan)
  }

  /** The member of what an expression gives. Null if there was an error. */
  function findMember(owner: Value, expression: Expression, name: string, span: Span): Value | null {
    const subject = describeSubject(expression)
    if (owner.kind === 'object') {
      const member = owner.members.get(name)
      if (member === undefined) reportMismatch(`${subject} has no member "${name}". ${describeMembers(owner.members.keys())}`, span)
      return member ?? null
    }
    const unknown = findUnknown(owner)
    const kind = findKind(owner)
    if (unknown && (kind === null || kind === 'object')) return useMember(unknown, name)
    reportMismatch(`${subject} is ${unknown ? `also used as ${valueNames[kind!]}` : describeKind(owner)}, so it has no member "${name}"`, span)
    return null
  }

  /** Whether a value that a function was given for its options is an object with the right members. */
  function checkOptions(functionName: string, options: OptionInfo[], value: Value, expression: Expression): boolean {
    const { span } = expression
    if (value.kind !== 'object') {
      const unknown = findUnknown(value)
      if (unknown && (unknown.use === null || unknown.use === 'object')) {
        unknown.use = 'object'
        return true
      }
      reportMismatch(`The options of "${functionName}" have to be in braces, as in "{ ${options[0]!.name}: ${options[0]!.example} }"`, span)
      return false
    }
    const names = options.map(({ name }) => name)
    const unknownNames = [...value.members.keys()].filter((name) => !names.includes(name))
    for (const name of unknownNames) {
      const member = expression.kind === 'object' ? expression.members.find((member) => member.name === name) : undefined
      reportMismatch(`"${functionName}" has no option "${name}". ${describeMembers(names)}`, member?.nameSpan ?? span)
    }
    // With an unknown one, it is most likely only misspelled.
    const missing = unknownNames.length > 0 ? undefined : options.find(({ name, isRequired }) => isRequired && !value.members.has(name))
    if (missing) reportMismatch(`"${functionName}" needs the option "${missing.name}"`, span)
    return unknownNames.length === 0 && !missing
  }

  return { checkObject, checkMember, findMember, checkOptions }
}

export function getOptionInfo({ name, fallback }: Option): OptionInfo {
  return { name, isRequired: !fallback, example: getOptionExample(fallback) }
}

/** A value that fits an option, going by its default. */
function getOptionExample(fallback: Expression | null): string {
  if (fallback?.kind === 'symbol') return `'${fallback.name}'`
  if (fallback?.kind === 'functionExpression') return 'tanh'
  return fallback?.kind === 'reference' && languageFunctions.has(fallback.name) ? fallback.name : '1'
}

/** What gives a member of an object: its own expression if that is there in braces, otherwise one that reads it. */
export function findMemberExpression(object: Expression, name: string): Expression {
  const member = object.kind === 'object' ? object.members.find((member) => member.name === name) : undefined
  return member?.value ?? { kind: 'member', receiver: object, name, nameSpan: object.span, span: object.span }
}
