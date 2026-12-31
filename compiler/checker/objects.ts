import type { Span } from '../diagnostics'
import { languageFunctions } from '../language-functions'
import type { Expression, MemberExpression, ObjectExpression, Option } from '../syntax'
import type { CodeChecker } from './context'
import { describeKind, describeMembers, describePath, describeStoreItem, describeStores, describeSubject, describeUse, getFileExample, getReadExample, getTableWriteProblem, readHints, writers } from './messages'
import type { NameChecker } from './names'
import type { OwnerChecker } from './owners'
import type { Reporter } from './reporter'
import type { ValueTracker } from './value-tracker'
import { isComplete, isFromFile, isMemory, isStore, type AudioFileList, type ObjectValue, type PassedValue, type Store, type StoreList, type Value } from './values'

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
  { report, reportUse, reportMismatch }: Reporter,
  { createUnknown, findUnknown, findKind, useMember, useLength, narrowStores, settleValue, createPassConstant, getPairHint }: ValueTracker,
  { reportStoreValue, rejectMemory }: NameChecker,
  { checkOwner }: OwnerChecker,
  { checkValue }: CodeChecker,
) {
  function checkObject({ members }: ObjectExpression): ObjectValue {
    const values = new Map<string, Value | null>()
    for (const { name, nameSpan, value } of members) {
      if (values.has(name)) report(`The object already has a member "${name}"`, nameSpan)
      const isMemory = rejectMemory(
        value,
        (memory, example) => `An object cannot hold ${memory}, only a value that is read from it, as in "{ ${name}: ${example} }". Pass ${memory} to a function as an argument of its own`,
      )
      const checkedValue = isMemory ? null : checkValue(value)
      values.set(name, checkedValue && settleValue(checkedValue))
    }
    return { kind: 'object', members: values, isComplete: [...values.values()].every(isComplete) }
  }

  /** Null if there was an error. */
  function checkMember({ receiver, name, nameSpan }: MemberExpression): Value | null {
    const owner = checkOwner(receiver)
    return owner && findMember(owner, receiver, name, nameSpan)
  }

  /** The member of what an expression gives. Null if there was an error. */
  function findMember(owner: PassedValue, expression: Expression, name: string, span: Span): Value | null {
    if (isStore(owner)) return findStoreMember(owner, expression, name, span)
    const subject = describeSubject(expression)
    if (owner.kind === 'object') {
      const member = owner.members.get(name)
      if (owner.privateNames?.has(name)) reportMismatch(`"${name}" is private in this lib. Write "export" in front of it there to use it here`, span)
      else if (member === undefined) reportMismatch(`${subject} has no member "${name}". ${describeMembers(owner.members.keys())}`, span)
      return member ?? null
    }
    if (owner.kind === 'fileList') return findFileListMember(owner, subject, name, span)
    if (owner.kind === 'storeList') return findStoreListMember(owner, subject, name, span)
    if (owner.kind === 'list') {
      if (name === 'length') return createPassConstant(owner.items.length)
      reportMismatch(`${subject} is a list, so it has no member "${name}", only "length"`, span)
      return null
    }
    const unknown = findUnknown(owner)
    const kind = findKind(owner)
    if (unknown && name === 'length' && (kind === null || kind === 'list' || kind === 'memory')) {
      const { stores } = unknown
      if (narrowStores(unknown, ['delay', 'table']) || kind === 'list') return useLength(unknown)
      reportMismatch(`Only a delay or a table has a "length", but ${subject} is also used as ${describeStores(stores)}`, span)
      return null
    }
    if (unknown && (kind === null || kind === 'object' || kind === 'memory')) return useMember(unknown, name)
    reportMismatch(`${subject} is ${unknown ? `also used as ${describeUse(unknown)}` : describeKind(owner)}, so it has no member "${name}"${name === 'length' ? getPairHint(owner) : ''}`, span)
    return null
  }

  /** The `length` of a delay or a table, which is all that can be read without a call. Null if there was an error. */
  function findStoreMember(store: Store, expression: Expression, name: string, span: Span): Value | null {
    const { kind } = store
    const path = describePath(expression) ?? store.name
    if (name !== 'length') reportStoreValue(kind, path, expression.span)
    else if (kind === 'delay') return store.maximum
    else if (kind === 'table') return store.length
    else reportUse(`"${path}" is a ${kind}, so it has no "length", which only delays, tables and lists have. ${readHints[kind]} "${getReadExample(kind, path)}"`, span)
    return null
  }

  /** Null if there was an error. */
  function findFileListMember({ name: path, length }: AudioFileList, subject: string, name: string, span: Span): Value | null {
    if (name === 'length') return length
    reportUse(name === writers.table.method ? getTableWriteProblem({ setBy: 'file' }, path) : `${subject} is a list of audio files, so it has no "${name}"${name === 'read' ? `. Read a side of one of them, as in "${getFileExample(path)}"` : ', only "length"'}`, span)
    return null
  }

  /** Null if there was an error. */
  function findStoreListMember(list: StoreList, subject: string, name: string, span: Span): Value | null {
    const { itemKind, items } = list
    if (name === 'length') {
      if (items) return createPassConstant(items.length)
      const length = createUnknown()
      findUnknown(length)!.use = 'number'
      return length
    }
    const { method, example } = writers[itemKind]
    if (name === method && isFromFile(list)) {
      reportUse(getTableWriteProblem({ setBy: 'file' }, list.name), span)
      return null
    }
    const item = describeStoreItem(list, list.name)
    const hint = name === 'read' ? `. Read one of its items, as in "${getReadExample(itemKind, item)}"` : name === method ? `. Write to one of its items, as in "${item}.${method}(${example});"` : ', only "length"'
    reportUse(`${subject} is a list of ${itemKind}s, so it has no "${name}"${hint}`, span)
    return null
  }

  /** Whether a value that a function was given for its options is an object with the right members. */
  function checkOptions(functionName: string, options: OptionInfo[], value: PassedValue, expression: Expression): boolean {
    const { span } = expression
    if (value.kind !== 'object') {
      const unknown = isMemory(value) ? undefined : findUnknown(value)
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

export function getOptionInfo({ key, fallback }: Option): OptionInfo {
  return { name: key, isRequired: !fallback, example: getOptionExample(fallback) }
}

/** A value that fits an option, going by its default. */
function getOptionExample(fallback: Expression | null): string {
  if (fallback?.kind === 'symbol') return `'${fallback.name}'`
  if (fallback?.kind === 'functionExpression') return 'tanh'
  if (fallback?.kind === 'list') return '[1, 2]'
  return fallback?.kind === 'reference' && languageFunctions.has(fallback.name) ? fallback.name : '1'
}

/** What gives a member of an object: its own expression if that is there in braces, otherwise one that reads it. */
export function findMemberExpression(object: Expression, name: string): Expression {
  const member = object.kind === 'object' ? object.members.find((member) => member.name === name) : undefined
  return member?.value ?? { kind: 'member', receiver: object, name, nameSpan: object.span, span: object.span }
}
