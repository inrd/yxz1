import { findArgumentNames } from '../compiler/checker/declarations'
import { showMethod, writers } from '../compiler/checker/messages'
import { givesValue } from '../compiler/checker/returns'
import { curveName } from '../compiler/language-functions'
import { languageNames, panelName, panelOptions, paramCreators } from '../compiler/language-names'
import { tokenize, type Token } from '../compiler/lexer'
import type { Call, FunctionNode } from '../compiler/syntax'
import { standardLibs } from '../libs'
import { panelBackgrounds, panelColors } from '../runtime/panels'
import { standardSources, type CodeSources } from './code-sources'
import { countIndices, findItemStart, findPanelPlace, findPlace, findQuotes, findTypedName, isExported, listObjectNames, type Place } from './cursor-place'
import { findDeclarableMembers, findMachineBraces, findPath, findScopeAt, listMembersAfterDot } from './cursor-scope'
import type { DocName } from './doc-index'
import { findExportEntry, listValidEntries } from './lib-exports'
import { isStandardMachine, readMachine } from './machine-info'
import {
  canChange,
  canFollowElse,
  findItem,
  findMachineName,
  isAudioFile,
  isInFunction,
  isMemory,
  isParamStore,
  isStore,
  isStoreList,
  listArguments,
  listVisibleNames,
  type ParamStoreKind,
  type Scope,
  type StoreKind,
  type VisibleName,
} from './visible-names'

export interface Suggestion {
  name: string
  /** A few words about it, or the arguments of a function that the patch declares or that a lib exports. */
  detail: string
  /** Its entry in the docs. Null for what the patch or a lib of the user declares, for libs, and for machines, their inputs and their params. */
  entry: DocName | null
}

export interface Suggestions {
  /** Where the typed part of the name starts. */
  start: number
  /** Where the part ends that a suggestion replaces. In quotes, that is behind the cursor. */
  end: number
  typed: string
  /** What has to follow the name, which is the closing quote for a lib or a machine. */
  suffix: string
  /** Whether so little can stand there that all of it is worth showing before anything is typed. */
  isShort: boolean
  /** Whatever can stand there, also what does not start with the typed part. */
  items: Suggestion[]
}

/** What the code belongs to, by its name. Both are null for a patch. */
export interface CodeOwner {
  libName: string | null
  machineName: string | null
}

const patchOwner: CodeOwner = { libName: null, machineName: null }

/**
 * The names that can stand at an offset of the code of a patch, a machine or a lib: those of the language, its
 * own, and those of the libs and machines that it can use. Leaves out what would be an error there, as far as that
 * can be told, and is empty where a new name is declared. The entries are all names in the docs.
 * The result is null where no name can be, as in a comment or a number.
 */
export function findSuggestions(code: string, offset: number, entries: readonly DocName[], sources: CodeSources = standardSources, owner: CodeOwner = patchOwner): Suggestions | null {
  const typedName = findTypedName(code, offset)
  if (!typedName) return findQuotedSuggestions(code, offset, sources, owner)
  const { libs } = sources
  const isLib = owner.libName !== null
  const { start, text: typed } = typedName
  const tokens = tokenize(code.slice(0, start), []).slice(0, -1)
  const place = findPlace(tokens)
  const suggestions = { start, end: offset, typed, suffix: '', isShort: place === 'after dot' || place === 'declared member' }
  if (place === 'nothing') return { ...suggestions, items: [] }
  // The end can lie before the cursor, if only spaces are between.
  const following = tokenize(code, []).filter(({ kind, span }) => kind === 'end' || span.start >= offset)
  const scope = findScopeAt(tokens, following, start, sources)
  const controls = isLib ? null : suggestForPanel(tokens, following, scope)
  if (controls) return { ...suggestions, isShort: true, items: controls }
  const members = place === 'member' ? suggestMachineMembers(tokens, following, scope, sources) : null
  if (members) return { ...suggestions, isShort: true, items: members }
  const validEntries = listValidEntries(entries, libs)
  if (place === 'after dot') return { ...suggestions, items: suggestAfterDot(tokens, scope, validEntries) }
  if (place === 'declared member') {
    return { ...suggestions, items: suggestDeclaredMembers(tokens, following, scope, validEntries) }
  }
  return { ...suggestions, items: suggestNames(place, scope, validEntries, isLib, isExported(tokens)) }
}

/** The names of the libs or machines, in the quotes of `useLib` or `useMachine`, or what an option of `panel` can be. Null anywhere else. */
function findQuotedSuggestions(code: string, offset: number, sources: CodeSources, owner: CodeOwner): Suggestions | null {
  const quotes = findQuotes(code, offset)
  if (!quotes) return null
  const tokens = tokenize(code.slice(0, quotes.start), []).slice(0, -1)
  const [callee, opening] = tokens.slice(-2)
  const items = opening?.text === '(' ? suggestSources(callee?.text, sources, owner) : suggestPanelChoices(tokens)
  if (!items) return null
  const start = quotes.start + 1
  return { start, end: quotes.end, typed: code.slice(start, offset), suffix: code[quotes.start]!, isShort: true, items }
}

/** What a creator can take in quotes. Null if it takes no names of libs or machines, or if the code cannot use it. Nothing can use itself. */
function suggestSources(creator: string | undefined, { libs, machines }: CodeSources, { libName, machineName }: CodeOwner): Suggestion[] | null {
  if (creator === 'useLib') {
    const describeLib = (name: string, code: string) => (standardLibs.get(name) === code ? 'standard lib' : 'lib')
    return Array.from(libs, ([name, code]) => ({ name, detail: describeLib(name, code), entry: null })).filter(({ name }) => name !== libName)
  }
  if (creator !== 'useMachine' || libName !== null) return null
  const describeMachine = (name: string, code: string) => (isStandardMachine(name, code) ? 'standard machine' : 'machine')
  return Array.from(machines, ([name, code]) => ({ name, detail: describeMachine(name, code), entry: null })).filter(({ name }) => name !== machineName)
}

/** What the options of `panel` with a name in quotes can be. Null anywhere else. */
function suggestPanelChoices(tokens: readonly Token[]): Suggestion[] | null {
  const { option, depth } = findPanelPlace(tokens) ?? {}
  const choices = depth !== 0 ? null : option === 'color' ? panelColors : option === 'background' ? panelBackgrounds : null
  return choices && choices.map((name) => ({ name, detail: option!, entry: null }))
}

/** The options of `panel` that are not there yet, or the params that its lists do not have yet. Null outside of its braces. */
function suggestForPanel(tokens: readonly Token[], following: readonly Token[], scope: Scope): Suggestion[] | null {
  const place = findPanelPlace(tokens)
  if (!place) return null
  const { opening, option, start, depth } = place
  const all = [...tokens, ...following]
  if (option === null) {
    if (!['{', ','].includes(tokens.at(-1)!.text)) return []
    const names = listObjectNames(all, opening)
    return panelOptions.filter((name) => !names.includes(name)).map((name) => ({ name, detail: 'option', entry: null }))
  }
  const isInList = (option === 'big' && depth === 1) || (option === 'rows' && depth === 2)
  if (!isInList || !['[', ','].includes(tokens.at(-1)!.text)) return []
  const names = listNamesInList(all, start)
  return listVisibleNames(scope)
    .filter(({ name, value }) => value?.kind === 'call' && paramCreators.has(value.name) && !names.includes(name) && (option === 'rows' || canBeBig(value)))
    .map((name) => ({ name: name.name, detail: describe(name), entry: null }))
}

/** Whether a call creates a knob, a toggle or a button. With a single value, it is a menu. */
function canBeBig({ name, args }: Call): boolean {
  return name === 'createButton' || (name === 'createParam' && args.length !== 1)
}

/** The names in a list, and in those in it. Also of one that is not closed. */
function listNamesInList(tokens: readonly Token[], opening: number): string[] {
  const names: string[] = []
  let depth = 0
  for (const { kind, text } of tokens.slice(opening)) {
    if (text === '[') depth++
    if (text === ']') depth--
    if (depth === 0 || text === ';') break
    if (kind === 'name') names.push(text)
  }
  return names
}

/** The inputs with names and the params that the call of a machine does not set yet, in its braces, or the params that can start at a value in those of `useMachine`. Null anywhere else. */
function suggestMachineMembers(tokens: readonly Token[], following: readonly Token[], scope: Scope, sources: CodeSources): Suggestion[] | null {
  const braces = findMachineBraces(tokens, scope)
  if (!braces) return null
  const { machine, isStart } = braces
  const names = listObjectNames([...tokens, ...following], braces.opening)
  const { inputPorts, params = [], startParams = [] } = readMachine(machine, sources) ?? {}
  const inputs = isStart ? [] : (inputPorts ?? []).map(({ name, isPair }) => ({ name, detail: isPair ? 'stereo input' : 'input' }))
  const members = [...inputs, ...(isStart ? startParams : params).map(({ name, values }) => ({ name, detail: values }))]
  return members.filter(({ name }) => !names.includes(name)).map((member) => ({ ...member, entry: null }))
}

function suggestNames(place: Place, scope: Scope, entries: readonly DocName[], isLib: boolean, isExported: boolean): Suggestion[] {
  // Outside of its functions, a lib only declares.
  const canUse = !isLib || place !== 'statement' || scope.body !== null
  const own = listVisibleNames(scope)
    // Declaring one that the language has is an error. A statement can show the place in an audio file, but not change it.
    .filter((name) => canUse && !languageNames.has(name.name) && isOwnNameFor(place, name, scope) && (place !== 'statement' || canChange(scope, name) || (isAudioFile(name.value) && isStoreList(name.kind))))
    .map((name) => ({ name: name.name, detail: describe(name), entry: findExportEntry(name, entries) }))
  const others = entries.filter((entry) => isEntryFor(place, scope, entry) && (!isLib || isEntryForLib(scope, entry, isExported)))
  if (isLib) others.push(...entries.filter((entry) => isEntryOnlyForLib(place, scope, entry)))
  return [...own, ...others.map((entry) => ({ name: entry.name, detail: entry.description, entry }))]
}

function isOwnNameFor(place: Place, name: VisibleName, scope: Scope): boolean {
  const { kind } = name
  switch (place) {
    case 'statement':
      if (kind === 'machine') {
        const machine = findMachineName(scope, [name.name])
        return machine !== null && scope.finders.hasScope(machine)
      }
      // Only what a statement can change, and functions that give no value. An argument can be either.
      if (kind === 'function') return canGiveNothing(name)
      return kind === 'let' || kind === 'argument' || kind === 'scope' || kind === 'param table' || kind === 'curve' || isStore(kind) || isStoreList(kind)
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
  if (call?.kind === 'methodCall') return call.method === showMethod || Object.values(writers).some(({ method }) => method === call.method)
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
      return !isInFunction(scope) && (name === 'in' ? isValue(place) : place === 'statement')
    case 'creator':
      if (name === 'useMachine') return place === 'declared value' && scope.body === null
      if (name === 'useLib') return (place === 'declared value' || place === 'object value') && scope.body === null
      return place === 'declared value' && (!paramCreators.has(name) || scope.body === null)
    case 'export':
    case 'machine':
      return false
    default:
      if (name === panelName) return place === 'statement' && scope.body === null
      return name === curveName ? place === 'level' : isValue(place)
  }
}

/** Whether a lib can use what a patch could at the same place. `isExported` is about the declaration there. */
function isEntryForLib(scope: Scope, { name, kind }: DocName, isExported: boolean): boolean {
  if (paramCreators.has(name) || name === 'useMachine' || name === panelName) return false
  if (name === 'useLib') return !isExported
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
    // An index of a list of audio files gives a file, and another one its side.
    let item: Pick<VisibleName, 'kind' | 'value'> | undefined = list
    for (let i = countIndices(tokens.slice(0, -1)); i > 0; i--) item = item && findItem(item)
    const isStatement = findPlace(tokens.slice(0, itemStart)) === 'statement'
    if (!list || !item || (isStatement && (isStoreList(item.kind) || !canChange(scope, list)))) return []
    if (isStoreList(item.kind)) return suggestForList(item, tokens.slice(0, itemStart), entries)
    return isStore(item.kind) ? suggestForStore(item.kind, item.value, tokens.slice(0, itemStart), entries) : []
  }
  const found = findPath(tokens)
  if (!found) return listMembersAfterDot(tokens, scope).map((member) => suggestMember(member, entries))
  const { path, position } = found
  const owner = path.length === 1 ? find(path[0]) : undefined
  if (owner?.kind === 'argument') return suggestForArgument(tokens.slice(0, position))
  const isStatement = findPlace(tokens.slice(0, position)) === 'statement'
  if (owner && isStoreList(owner.kind)) return suggestForList(owner, tokens.slice(0, position), entries)
  if (owner && isStatement && !canChange(scope, owner)) return []
  if (owner && (isStore(owner.kind) || isParamStore(owner.kind) || owner.kind === 'scope')) return suggestForStore(owner.kind, owner.value, tokens.slice(0, position), entries)
  // Nothing changes a bin.
  if (owner?.kind === 'bin' && isStatement) return []
  return listMembersAfterDot(tokens, scope).map((member) => suggestMember(member, entries))
}

/** What the braces of a declaration can name, apart from what they do already. `following` is what comes after the cursor. */
function suggestDeclaredMembers(tokens: readonly Token[], following: readonly Token[], scope: Scope, entries: readonly DocName[]): Suggestion[] {
  const { members, names } = findDeclarableMembers(tokens, following, scope) ?? { members: [], names: [] }
  return members.filter(({ name }) => !names.includes(name)).map((member) => suggestMember(member, entries))
}

function suggestMember(member: VisibleName, entries: readonly DocName[]): Suggestion {
  if (member.binMember) return { name: member.name, detail: member.binMember.description, entry: entries.find(({ name }) => name === 'spectral') ?? null }
  // Nothing says what the member of an object is, unless it is a function or a pair.
  const detail = member.lib === null && member.kind !== 'function' && !member.isPair ? '' : describe(member)
  return { name: member.name, detail, entry: findExportEntry(member, entries) }
}

/** The methods of a zbuf, a delay, a timer, a table, a matrix, a curve or a scope, and what can be read of it. `before` is what comes before its name. */
function suggestForStore(kind: StoreKind | ParamStoreKind | 'scope', value: VisibleName['value'], before: readonly Token[], entries: readonly DocName[]): Suggestion[] {
  const entry = findCreator(value, entries)
  return listMethods(kind, before).map((name) => ({ name, detail: kind, entry }))
}

/** What a list has itself. An audio file, which is a list of its sides, can show where it plays. */
function suggestForList({ kind, value }: Pick<VisibleName, 'kind' | 'value'>, before: readonly Token[], entries: readonly DocName[]): Suggestion[] {
  const isStatement = findPlace(before) === 'statement'
  if (isStatement && !isAudioFile(value)) return []
  return [{ name: isStatement ? showMethod : 'length', detail: isAudioFile(value) && kind === 'tables' ? 'audio file' : kind, entry: findCreator(value, entries) }]
}

/** The same for an argument, which can be any of them. */
function suggestForArgument(before: readonly Token[]): Suggestion[] {
  const kinds = [...(Object.keys(writers) as StoreKind[]), 'param table' as const, 'matrix' as const, 'curve' as const]
  const names = new Set(kinds.flatMap((kind) => listMethods(kind, before)))
  return Array.from(names, (name) => ({ name, detail: 'argument', entry: null }))
}

function listMethods(kind: StoreKind | ParamStoreKind | 'scope', before: readonly Token[]): string[] {
  if (kind === 'scope') return findPlace(before) === 'statement' ? ['write'] : []
  // What changes it gives no value, and reading it does nothing as a statement.
  if (findPlace(before) === 'statement') return kind === 'matrix' ? [] : [isParamStore(kind) ? showMethod : writers[kind].method]
  if (kind === 'matrix') return ['mix', 'read']
  return kind === 'delay' || kind === 'table' || kind === 'param table' ? ['read', 'length'] : ['read']
}

/** The entry of what created something. */
function findCreator(value: VisibleName['value'], entries: readonly DocName[]): DocName | null {
  return entries.find(({ name }) => value?.kind === 'call' && name === value.name) ?? null
}

function describe(name: VisibleName): string {
  const args = listArguments(name)
  if (name.isPair) return 'stereo output'
  return args === null ? name.kind : `fn(${args})`
}
