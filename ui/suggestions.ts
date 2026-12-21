import { findArgumentNames } from '../compiler/checker/declarations'
import { writers } from '../compiler/checker/messages'
import { givesValue } from '../compiler/checker/returns'
import { curveName } from '../compiler/language-functions'
import { languageNames, paramCreators } from '../compiler/language-names'
import { tokenize, type Token } from '../compiler/lexer'
import { parse } from '../compiler/parser'
import type { Argument, FunctionNode } from '../compiler/syntax'
import { completeTokens, findItemStart, findPlace, findTypedName, type Place } from './cursor-place'
import type { DocName } from './doc-index'
import {
  canFollowElse,
  findItem,
  findScope,
  isInFunction,
  isMemory,
  isStore,
  isStoreList,
  listMembers,
  listVisibleNames,
  type Scope,
  type StoreKind,
  type VisibleName,
} from './visible-names'

export interface Suggestion {
  name: string
  /** A few words about it. */
  detail: string
  /** Its entry in the reference. Null for what the patch declares. */
  entry: DocName | null
}

export interface Suggestions {
  /** Where the typed part of the name starts, which a suggestion replaces. */
  start: number
  typed: string
  isAfterDot: boolean
  /** Whatever can stand there, also what does not start with the typed part. */
  items: Suggestion[]
}

/**
 * The names that can stand at an offset of the code of a patch or a lib: those of the language and
 * its own. Leaves out what would be an error there, as far as that can be told, and is empty where
 * a new name is declared.
 * Null where no name can be, as in a comment or a number.
 */
export function findSuggestions(code: string, offset: number, languageEntries: readonly DocName[], isLib = false): Suggestions | null {
  const typedName = findTypedName(code, offset)
  if (!typedName) return null
  const { start, text: typed } = typedName
  // What comes after cannot be used here anyway.
  const tokens = tokenize(code.slice(0, start), []).slice(0, -1)
  const place = findPlace(tokens)
  const isAfterDot = place === 'after dot'
  if (place === 'nothing') return { start, typed, isAfterDot, items: [] }
  const scope = findScope(parse(completeTokens(tokens, start), []), start)
  const items = isAfterDot ? suggestAfterDot(tokens, scope, languageEntries) : suggestNames(place, scope, languageEntries, isLib)
  return { start, typed, isAfterDot, items }
}

function suggestNames(place: Place, scope: Scope, languageEntries: readonly DocName[], isLib: boolean): Suggestion[] {
  // Outside of its functions, a lib only declares.
  const canUse = !isLib || place !== 'statement' || scope.body !== null
  const own = listVisibleNames(scope)
    // Declaring one that the language has is an error.
    .filter((name) => canUse && !languageNames.has(name.name) && isOwnNameFor(place, name))
    .map((name) => ({ name: name.name, detail: describe(name), entry: null }))
  const entries = languageEntries.filter((entry) => isEntryFor(place, scope, entry) && (!isLib || isEntryForLib(scope, entry)))
  if (isLib) entries.push(...languageEntries.filter((entry) => isEntryOnlyForLib(place, scope, entry)))
  return [...own, ...entries.map((entry) => ({ name: entry.name, detail: entry.description, entry }))]
}

function isOwnNameFor(place: Place, name: VisibleName): boolean {
  const { kind } = name
  switch (place) {
    case 'statement':
      // Only what a statement can change, and functions that give no value. An argument can be either.
      if (kind === 'function') return canGiveNothing(name)
      return kind === 'let' || kind === 'argument' || isStore(kind) || isStoreList(kind)
    case 'member':
      return !isMemory(kind)
    default:
      return place !== 'header' && place !== 'exported'
  }
}

/** Whether a function gives no value. In the short form, what it calls tells. */
function canGiveNothing({ value, scope }: VisibleName, callers: readonly VisibleName['value'][] = []): boolean {
  const node = value as FunctionNode
  if (!givesValue(node)) return true
  const [statement] = node.body.statements
  const call = node.body.isShort && statement?.kind === 'return' ? statement.value : null
  if (call?.kind === 'methodCall') return Object.values(writers).some(({ method }) => method === call.method)
  if (call?.kind !== 'call' || findArgumentNames(node).some(({ name }) => name === call.name)) return false
  const callee = listVisibleNames(scope).find(({ name }) => name === call.name)
  return callee?.kind === 'function' && !callers.includes(callee.value) && canGiveNothing(callee, [...callers, value])
}

function isEntryFor(place: Place, scope: Scope, { name, kind }: DocName): boolean {
  switch (kind) {
    case 'keyword':
      if (place === 'header') return name === 'let' || name === 'const'
      if (place !== 'statement') return name === 'fn' && isValue(place)
      if (name === 'else') return canFollowElse(scope)
      // `isEntryOnlyForLib` is for this.
      if (name === 'export') return false
      if (name === 'return') return canReturn(scope)
      return name !== 'fn' || scope.body === null
    case 'channel':
      return !isInFunction(scope) && (name === 'out' ? place === 'statement' : isValue(place))
    case 'creator':
      if (name === 'useLib') return (place === 'declared value' || place === 'object value') && scope.body === null
      return place === 'declared value' && (!paramCreators.has(name) || scope.body === null)
    default:
      return name === curveName ? place === 'level' : isValue(place)
  }
}

/** Whether a lib can use what a patch could at the same place. */
function isEntryForLib(scope: Scope, { name, kind }: DocName): boolean {
  if (name === 'useLib' || paramCreators.has(name)) return false
  if (isInFunction(scope)) return true
  // Outside of its functions, it only has constants and no memory, which `noise` needs too.
  if (kind === 'keyword') return name === 'fn' || name === 'const'
  return kind !== 'channel' && kind !== 'creator' && name !== 'noise'
}

function isEntryOnlyForLib(place: Place, scope: Scope, { name }: DocName): boolean {
  if (scope.body !== null) return false
  return place === 'exported' ? name === 'fn' || name === 'const' : place === 'statement' && name === 'export'
}

/** Whether only branches are between a place and the function around it. */
function canReturn(scope: Scope): boolean {
  return scope.body === 'function' || (scope.body === 'branch' && canReturn(scope.parent!))
}

function isValue(place: Place): boolean {
  return place === 'value' || place === 'declared value' || place === 'object value' || place === 'level'
}

/** The methods or members of what is before the dot, which has to be a name, or one with members or an index. */
function suggestAfterDot(tokens: readonly Token[], scope: Scope, languageEntries: readonly DocName[]): Suggestion[] {
  const find = (text: string | undefined) => listVisibleNames(scope).find(({ name }) => name === text)
  const itemStart = findItemStart(tokens.slice(0, -1))
  if (itemStart !== null) {
    const list = find(tokens[itemStart]!.text)
    if (list?.kind === 'argument') return suggestForArgument(tokens.slice(0, itemStart))
    const item = list && findItem(list)
    return item ? suggestForStore(item.kind, item.value, tokens.slice(0, itemStart), languageEntries) : []
  }
  const path: string[] = []
  let position = tokens.length
  while (tokens[position - 1]?.text === '.') {
    const token = tokens[position - 2]
    if (token?.kind !== 'name') return []
    path.unshift(token.text)
    position -= 2
  }
  const owner = path.length === 1 ? find(path[0]) : undefined
  if (owner?.kind === 'argument') return suggestForArgument(tokens.slice(0, position))
  if (owner && (isStore(owner.kind) || owner.kind === 'param table')) return suggestForStore(owner.kind, owner.value, tokens.slice(0, position), languageEntries)
  if (owner && isStoreList(owner.kind)) return [{ name: 'length', detail: owner.kind, entry: findCreator(owner.value, languageEntries) }]
  return listMembers(scope, path).map((name) => ({ name, detail: '', entry: null }))
}

/** The methods of a zbuf, a delay, a timer or a table, and what can be read of it. `before` is what comes before its name. */
function suggestForStore(kind: StoreKind | 'param table', value: VisibleName['value'], before: readonly Token[], languageEntries: readonly DocName[]): Suggestion[] {
  const entry = findCreator(value, languageEntries)
  return listMethods(kind, before).map((name) => ({ name, detail: kind, entry }))
}

/** The same for an argument, which can be any of them. */
function suggestForArgument(before: readonly Token[]): Suggestion[] {
  const kinds = Object.keys(writers) as StoreKind[]
  const names = new Set(kinds.flatMap((kind) => listMethods(kind, before)))
  return Array.from(names, (name) => ({ name, detail: 'argument', entry: null }))
}

function listMethods(kind: StoreKind | 'param table', before: readonly Token[]): string[] {
  // What changes it gives no value, and reading it does nothing as a statement.
  if (findPlace(before) === 'statement') return kind === 'param table' ? [] : [writers[kind].method]
  return kind === 'delay' || kind === 'table' || kind === 'param table' ? ['read', 'length'] : ['read']
}

/** The entry of what created something. */
function findCreator(value: VisibleName['value'], languageEntries: readonly DocName[]): DocName | null {
  return languageEntries.find(({ name }) => value?.kind === 'call' && name === value.name) ?? null
}

function describe({ kind, value }: VisibleName): string {
  const isFunction = value?.kind === 'function' || value?.kind === 'functionExpression'
  return isFunction ? `fn(${value.args.map(describeArgument).join(', ')})` : kind
}

function describeArgument(argument: Argument): string {
  if (argument.kind === 'name') return argument.name
  return `{ ${argument.options.map(({ name }) => name).join(', ')} }`
}
