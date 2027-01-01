import type { IrExpression } from '../ir'
import { describeCount } from '../language-functions'
import type { AnyCall, Expression, FunctionNode } from '../syntax'
import type { Place } from './context'
import { countRequired } from './declarations'
import {
  isNumber,
  isStore,
  valueNames,
  type FunctionValue,
  type ObjectValue,
  type PassedValue,
  type Scope,
  type Store,
  type StoreList,
  type UnknownValue,
  type Value,
  type ValueKind,
  type WritableStore,
  type Table,
} from './values'

export function describeKind(value: Value): string {
  if (value.kind === 'choice' && value.name === null) return 'a changing symbol'
  if (value.kind === 'object' && value.isMachineOutput) {
    const names = Array.from(value.members.keys(), (name) => `"${name}"`)
    return `an object with the output${names.length === 1 ? '' : 's'} ${joinNames(names, 'and')}`
  }
  return valueNames[isNumber(value) ? 'number' : value.kind]
}

/** How messages name what a call passes in. */
export function describePassed(value: PassedValue): string {
  if (value.kind === 'fileList') return 'a list of audio files'
  if (value.kind === 'storeList') return describeStoreList(value)
  return isStore(value) ? `a ${value.kind}` : describeKind(value)
}

export function describeStoreList({ itemKind }: StoreList): string {
  return `a list of ${itemKind}s`
}

/** How messages name what an argument is used as, which has to be known already. */
export function describeUse({ use, stores }: UnknownValue): string {
  return use === 'memory' ? describeStores(stores) : valueNames[use!]
}

/** How messages name any of several kinds of memory, and what else it can be. */
export function describeStores(kinds: readonly Store['kind'][], ...others: string[]): string {
  return joinNames([...kinds.map((kind) => `a ${kind}`), ...others], 'or')
}

/** How messages name the function that a scope belongs to. */
export function describeScope({ name }: Scope): string {
  return name === null ? 'the function' : `"${name}"`
}

/** How messages outside of the code name something that is created where the checker is, as in "line in echo". */
export function describePlace({ namePrefix, scope }: Place, name: string): string {
  return `${namePrefix}${name}${scope.name === null ? '' : ` in ${scope.name}`}`
}

/** How messages name what an expression gives. Null if it has no name. */
export function describePath(expression: Expression): string | null {
  switch (expression.kind) {
    case 'reference':
      if (!expression.index) return expression.name
      // A channel is no item.
      return expression.name === 'in' || expression.name === 'out' ? null : `${expression.name}[${describeIndex(expression.index)}]`
    case 'item': {
      const owner = describePath(expression.receiver)
      return owner && `${owner}[${describeIndex(expression.index)}]`
    }
    case 'call':
      return `${expression.name}(...)`
    case 'resultCall': {
      const callee = describePath(expression.callee)
      return callee && `${callee}(...)`
    }
    case 'member': {
      const owner = describePath(expression.receiver)
      return owner && `${owner}.${expression.name}`
    }
    default:
      return null
  }
}

export function describeIndex(index: Expression): string {
  if (index.kind === 'symbol') return `'${index.name}'`
  return index.kind === 'number' ? String(index.value) : (describePath(index) ?? '...')
}

/** How code writes an item of a list of stores, of which messages name the list with `path`. */
export function describeStoreItem({ names }: StoreList, path: string, position = 0): string {
  return `${path}[${names ? `'${names[position]}'` : position}]`
}

export function describeItemCount(count: number): string {
  return count === 0 ? 'no items' : count === 1 ? 'only one item' : `${count} items`
}

/** How messages start that are about what an expression gives. */
export function describeSubject(expression: Expression): string {
  if (expression.kind === 'symbol') return `'${expression.name}'`
  const path = describePath(expression)
  return path ? `"${path}"` : 'This'
}

/** How messages name what is called. Null if it has no name. */
export function describeCallee(call: AnyCall): string | null {
  if (call.kind === 'call') return call.name
  if (call.kind === 'resultCall') return describePath(call.callee)
  const owner = describePath(call.receiver)
  return owner && `${owner}.${call.method}`
}

/** How a function is called that stands for `path`, with the names of its arguments and of the options that it needs. */
export function getCallExample(callee: FunctionValue, path: string | null): string {
  const name = path ?? 'f'
  if (callee.kind === 'languageFunction') return callee.languageFunction.example.replace(callee.name, () => name)
  const { declaration } = callee
  const args = declaration.args.slice(0, countRequired(declaration)).map((argument) => {
    if (argument.kind === 'name') return argument.name
    const names = argument.options.flatMap(({ key, fallback }) => (fallback ? [] : key))
    return names.length > 0 ? `{ ${names.join(', ')} }` : '{}'
  })
  return `${name}(${args.join(', ')})`
}

export function describeArgumentCount(declaration: FunctionNode): string {
  const required = countRequired(declaration)
  const { length } = declaration.args
  return describeCount(required) + (required < length ? `, or ${describeCount(length)} with options` : '')
}

/** What to write instead of a call of something that is not a function, for the end of a message. */
export function getNoCallHint(kind: ValueKind | null, argumentCount: number, path: string): string {
  if (argumentCount === 0) return `. Without the parentheses, "${path}" is its value`
  return kind === 'number' && argumentCount === 1 ? `. To multiply, write "${path} * (...)"` : ''
}

/** How to get to a number from something else, for the end of a message. `takesList` tells whether a list would do too. */
export function getNumberHint(value: Exclude<Value, IrExpression | FunctionValue>, expression: Expression, takesList: boolean): string {
  const path = describePath(expression)
  if (value.kind === 'symbol') return `. It can be compared, as in "${path ?? 'mode'} == '${value.name}'"`
  if (value.kind === 'choice') return `. It can be compared, as in "${path ?? value.name ?? 'mode'} == '${value.choices[0]}'"`
  if (value.kind === 'machine') return `. Its output is what a call gives, as in "${path ?? value.name}()"`
  if (value.kind === 'list') return path && value.items[0] && isNumber(value.items[0]) ? `. Use one of its items, as in "${path}[0]"` : ''
  if (value.isMachineOutput) return path ? getOutputHint(value, path, takesList ? '' : '[0]') : ''
  const example = path && findNumberPath(value)
  return example ? `. Use one of its members, as in "${path}${example}"` : ''
}

/** What to write instead of an index behind what a machine gives, for the end of a message. */
export function getOutputItemHint(value: ObjectValue, path: string, index: Expression): string {
  // A pair only has the items 0 and 1.
  const side = index.kind === 'number' ? (index.value === 1 ? 1 : 0) : (describePath(index) ?? 0)
  return getOutputHint(value, path, `[${side}]`)
}

/** How to get to an output of a machine: to the sound, if it gives one under the usual name. `side` is what follows if that is a pair. */
function getOutputHint({ members }: ObjectValue, path: string, side: string): string {
  const name = members.has('signal') ? 'signal' : [...members.keys()][0]!
  const isPair = members.get(name)?.kind === 'list'
  return `. Use ${members.size === 1 ? 'that' : 'one of them'}, as in "${path}.${name}${isPair ? side : ''}"`
}

/** The members that lead to a number in an object, as in ".filter.cutoff". Null if there is none at the start. */
function findNumberPath(object: ObjectValue): string | null {
  let path = ''
  let value: Value | null = object
  while (value?.kind === 'object') {
    const members: [string, Value | null][] = [...value.members]
    const member = members.find(([, value]) => value && isNumber(value)) ?? members.find(([, value]) => !value || value.kind === 'object')
    if (!member) return null
    path += `.${member[0]}`
    value = member[1]
  }
  return path
}

/** The method that changes each kind of store, and how messages tell that. */
export const writers = {
  zbuf: { method: 'write', done: 'written', expected: 'one value', example: '1' },
  delay: { method: 'write', done: 'written', expected: 'one value', example: '1' },
  timer: { method: 'restart', done: 'restarted', expected: 'one value, the condition', example: 'in[0] > 0.5' },
  table: { method: 'write', done: 'written', expected: 'two values, the position and the value', example: '0, 1' },
} as const satisfies Record<WritableStore['kind'], unknown>

/** How code reads a file of a list, of which messages name the list with `path`. */
export const getFileExample = (path: string) => `${path}[0][0].read(0)`

/** What messages say about a statement that writes a table which the patch can only read. */
export function getTableWriteProblem({ setBy }: Pick<Table, 'setBy'>, path: string): string {
  if (setBy === 'file') return `"${path}" is from an audio file, which can only be picked on the page, so a patch cannot write to it`
  return `"${path}" is a param table, which only its sliders can change, so a patch cannot write to it`
}

/** The same for a matrix. */
export function getMatrixWriteProblem(path: string): string {
  return `"${path}" is a matrix, whose amounts can only be changed on the page, so a patch cannot write to it`
}

/** The same for a curve. */
export function getCurveWriteProblem(path: string): string {
  return `"${path}" is a curve, whose points can only be changed on the page, so a patch cannot write to it`
}

/** The method that tells the page which item of a param table plays, or where a curve is read. */
export const showMethod = 'show'

/** How messages introduce the example of a read, or for a scope, which has none, of a write. */
export const readHints = {
  zbuf: 'Its value is',
  delay: 'Read it at a time in samples, as in',
  timer: 'Its time in samples is',
  table: 'Read it at a position, as in',
  matrix: 'Mix signals with it, as in',
  curve: 'Read its height at a position from 0 to 1, as in',
  scope: 'It only shows what is written to it, as in',
} as const

/** How to read what messages name with `path`, or how to write to it if it is a scope. */
export function getReadExample(kind: Store['kind'], path: string): string {
  if (kind === 'matrix') return `${path}.mix(signals)`
  if (kind === 'curve') return `${path}.read(0.5)`
  if (kind === 'scope') return `${path}.write(in[0]);`
  return kind === 'delay' ? `${path}.read(100)` : kind === 'table' ? `${path}.read(0)` : `${path}.read()`
}

/** What reading a store gives as long as nothing has changed it. */
export function getInitialValue(store: WritableStore): number | string {
  switch (store.kind) {
    case 'zbuf':
      return store.initial ?? 'its initial value'
    case 'delay':
      return 0
    case 'timer':
      return Infinity
    case 'table':
      return store.hasContent ? 'what it started with' : 0
  }
}

/** The same for all items of a list, as far as it is the same for each. */
export function getInitialValues(items: readonly WritableStore[]): number | string {
  const [first, ...others] = new Set(items.map(getInitialValue))
  return first === undefined || typeof first === 'string' || others.length > 0 ? 'their initial values' : first
}

export function describeMembers(names: Iterable<string>): string {
  return describeNames(Array.from(names, (name) => `"${name}"`))
}

export function describeChoices(choices: readonly string[]): string {
  return describeNames(choices.map((name) => `'${name}'`))
}

/** How messages name some symbols, of which there is at least one. */
export function describeSymbols(names: readonly string[]): string {
  return joinNames(names.map((name) => `'${name}'`), 'and')
}

/** How many names a message lists at most. */
const maxNames = 30

function describeNames(quoted: string[]): string {
  if (quoted.length === 0) return 'It has none'
  if (quoted.length <= maxNames) return `It has ${joinNames(quoted, 'and')}`
  return `It has ${quoted.length} others, such as ${joinNames(quoted.slice(0, 3), 'and')}`
}

function joinNames(names: readonly string[], conjunction: 'and' | 'or'): string {
  return names.length < 2 ? names.join() : `${names.slice(0, -1).join(', ')} ${conjunction} ${names.at(-1)}`
}
