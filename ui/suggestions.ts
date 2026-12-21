import { findArgumentNames } from '../compiler/checker/declarations'
import { writers } from '../compiler/checker/messages'
import { givesValue } from '../compiler/checker/returns'
import type { Libs } from '../compiler/compile'
import { curveName } from '../compiler/language-functions'
import { languageNames, paramCreators } from '../compiler/language-names'
import { tokenize, type Token } from '../compiler/lexer'
import { parse } from '../compiler/parser'
import type { Argument, FunctionNode } from '../compiler/syntax'
import { standardLibs } from '../libs'
import {
  completeTokens,
  findItemStart,
  findPlace,
  findQuotes,
  findTypedName,
  splitMemberDeclaration,
  type Place,
} from './cursor-place'
import type { DocName } from './doc-index'
import { readExports } from './lib-exports'
import {
  canFollowElse,
  findItem,
  findMembers,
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
  /** A few words about it, or the arguments of a function that the patch declares or that a lib exports. */
  detail: string
  /** Its entry in the docs. Null for what the patch or a lib of the user declares, and for libs. */
  entry: DocName | null
}

export interface Suggestions {
  /** Where the typed part of the name starts. */
  start: number
  /** Where the part ends that a suggestion replaces. In quotes, that is behind the cursor. */
  end: number
  typed: string
  /** What has to follow the name, which is the closing quote for a lib. */
  suffix: string
  /** Whether so little can stand there that all of it is worth showing before anything is typed. */
  isShort: boolean
  /** Whatever can stand there, also what does not start with the typed part. */
  items: Suggestion[]
}

/**
 * The names that can stand at an offset of the code of a patch or a lib: those of the language, its
 * own, and those of the libs that a patch can use. Leaves out what would be an error there, as far as
 * that can be told, and is empty where a new name is declared. The entries are all names in the docs.
 * Null where no name can be, as in a comment or a number.
 */
export function findSuggestions(code: string, offset: number, entries: readonly DocName[], libs: Libs = new Map(), isLib = false): Suggestions | null {
  const typedName = findTypedName(code, offset)
  if (!typedName) return isLib ? null : findLibSuggestions(code, offset, libs)
  const { start, text: typed } = typedName
  const tokens = tokenize(code.slice(0, start), []).slice(0, -1)
  const place = findPlace(tokens)
  const isShort = place === 'after dot' || place === 'declared member'
  const suggestions = { start, end: offset, typed, suffix: '', isShort }
  if (place === 'nothing') return { ...suggestions, items: [] }
  // What comes after cannot be used here anyway.
  const scope = findScope(parse(completeTokens(tokens, start), []), start, (lib) => {
    const libCode = isLib ? undefined : libs.get(lib)
    return libCode === undefined ? [] : readExports(lib, libCode)
  })
  // A lib of the user can have the name of a standard one, whose entries do not describe it then.
  const validEntries = entries.filter(({ kind, group }) => kind !== 'export' || libs.get(group) === standardLibs.get(group))
  if (place === 'after dot') return { ...suggestions, items: suggestAfterDot(tokens, scope, validEntries) }
  if (place === 'declared member') {
    const following = tokenize(code, []).filter(({ span }) => span.start >= offset)
    return { ...suggestions, items: suggestDeclaredMembers(tokens, following, scope, validEntries) }
  }
  return { ...suggestions, items: suggestNames(place, scope, validEntries, isLib) }
}

/** The names of the libs, in the quotes of `useLib`. Null anywhere else. */
function findLibSuggestions(code: string, offset: number, libs: Libs): Suggestions | null {
  const quotes = findQuotes(code, offset)
  if (!quotes) return null
  const [callee, opening] = tokenize(code.slice(0, quotes.start), []).slice(-3, -1)
  if (callee?.text !== 'useLib' || opening?.text !== '(') return null
  const start = quotes.start + 1
  const items = Array.from(libs, ([name, libCode]) => ({
    name,
    detail: standardLibs.get(name) === libCode ? 'standard lib' : 'lib',
    entry: null,
  }))
  return { start, end: quotes.end, typed: code.slice(start, offset), suffix: code[quotes.start]!, isShort: true, items }
}

function suggestNames(place: Place, scope: Scope, entries: readonly DocName[], isLib: boolean): Suggestion[] {
  // Outside of its functions, a lib only declares.
  const canUse = !isLib || place !== 'statement' || scope.body !== null
  const own = listVisibleNames(scope)
    // Declaring one that the language has is an error.
    .filter((name) => canUse && !languageNames.has(name.name) && isOwnNameFor(place, name))
    .map((name) => ({ name: name.name, detail: describe(name), entry: findExportEntry(name, entries) }))
  const others = entries.filter((entry) => isEntryFor(place, scope, entry) && (!isLib || isEntryForLib(scope, entry)))
  if (isLib) others.push(...entries.filter((entry) => isEntryOnlyForLib(place, scope, entry)))
  return [...own, ...others.map((entry) => ({ name: entry.name, detail: entry.description, entry }))]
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
  if (call?.kind !== 'call' || !scope || findArgumentNames(node).some(({ name }) => name === call.name)) return false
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
    case 'export':
      return false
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
function suggestAfterDot(tokens: readonly Token[], scope: Scope, entries: readonly DocName[]): Suggestion[] {
  const find = (text: string | undefined) => listVisibleNames(scope).find(({ name }) => name === text)
  const itemStart = findItemStart(tokens.slice(0, -1))
  if (itemStart !== null) {
    const list = find(tokens[itemStart]!.text)
    if (list?.kind === 'argument') return suggestForArgument(tokens.slice(0, itemStart))
    const item = list && findItem(list)
    return item ? suggestForStore(item.kind, item.value, tokens.slice(0, itemStart), entries) : []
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
  if (owner && (isStore(owner.kind) || owner.kind === 'param table')) return suggestForStore(owner.kind, owner.value, tokens.slice(0, position), entries)
  if (owner && isStoreList(owner.kind)) return [{ name: 'length', detail: owner.kind, entry: findCreator(owner.value, entries) }]
  return listMembers(scope, path).map((member) => suggestMember(member, entries))
}

/** What the braces of a declaration can name, apart from what they do already. `following` is what comes after the cursor. */
function suggestDeclaredMembers(tokens: readonly Token[], following: readonly Token[], scope: Scope, entries: readonly DocName[]): Suggestion[] {
  const split = splitMemberDeclaration(tokens, following)
  if (!split) return []
  const { start } = split.tokens[0]!.span
  const declaration = parse(split.tokens, []).statements.find(({ span }) => span.start === start)
  const members = declaration?.kind === 'memberDeclaration' && findMembers(declaration.value, scope)
  if (!members) return []
  return Array.from(members.values())
    .filter(({ name }) => !split.names.includes(name))
    .map((member) => suggestMember(member, entries))
}

function suggestMember(member: VisibleName, entries: readonly DocName[]): Suggestion {
  // Nothing says what the member of an object is, unless it is a function.
  const detail = member.lib === null && member.kind !== 'function' ? '' : describe(member)
  return { name: member.name, detail, entry: findExportEntry(member, entries) }
}

/** The entry of what a standard lib exports. Null for anything else. */
function findExportEntry({ name, lib }: VisibleName, entries: readonly DocName[]): DocName | null {
  return entries.find((entry) => entry.kind === 'export' && entry.group === lib && entry.name === name) ?? null
}

/** The methods of a zbuf, a delay, a timer or a table, and what can be read of it. `before` is what comes before its name. */
function suggestForStore(kind: StoreKind | 'param table', value: VisibleName['value'], before: readonly Token[], entries: readonly DocName[]): Suggestion[] {
  const entry = findCreator(value, entries)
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
function findCreator(value: VisibleName['value'], entries: readonly DocName[]): DocName | null {
  return entries.find(({ name }) => value?.kind === 'call' && name === value.name) ?? null
}

function describe({ kind, value }: VisibleName): string {
  const isFunction = value?.kind === 'function' || value?.kind === 'functionExpression'
  return isFunction ? `fn(${value.args.map(describeArgument).join(', ')})` : kind
}

function describeArgument(argument: Argument): string {
  if (argument.kind === 'name') return argument.name
  return `{ ${argument.options.map(({ name }) => name).join(', ')} }`
}
