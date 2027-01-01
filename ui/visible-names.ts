import { findArgumentNames, getDeclarations } from '../compiler/checker/declarations'
import { writers } from '../compiler/checker/messages'
import type { Port } from '../compiler/ports'
import type { Argument, Branch, Call, Expression, FunctionNode, IfStatement, Loop, MemberDeclaration, OversampleStatement, Program, Statement } from '../compiler/syntax'
import { binMembers, otherBinMembers, type BinMember } from './bin-members'

/** A zbuf, a delay, a timer or a table. */
export type StoreKind = keyof typeof writers

/** A list of zbufs, of delays, of tables or of audio files, each of which is a list of tables itself. */
export type StoreListKind = 'zbufs' | 'delays' | 'tables' | 'audio files'

/** What is set on the page and only read here, but has methods: a table of sliders, a matrix or a curve. */
export type ParamStoreKind = 'param table' | 'matrix' | 'curve'

/** A `bin` is an argument of a function that `spectral` calls. */
export type VisibleKind = 'let' | 'const' | 'param' | ParamStoreKind | 'scope' | StoreKind | StoreListKind | 'machine' | 'function' | 'argument' | 'bin' | 'counter'

/** A name that the patch declares, or that something in it has as a member. */
export interface VisibleName {
  name: string
  kind: VisibleKind
  /** What its declaration gives it, or for an item of a list of zbufs, delays or tables what created the list. Null if that is unknown, as for an argument. */
  value: Expression | FunctionNode | null
  /** Where this value is computed. Null if that is not known, as for what a function returns. */
  scope: Scope | null
  /** The lib that exports it. Null for anything else. */
  lib: string | null
  /** Only there for a member of a bin, also under its name as a variable. */
  binMember?: BinMember
  /** Only there for an output of a machine that is a pair. */
  isPair?: boolean
}

/** Finds what the code can use of others by their names. */
export interface Finders {
  /** What a lib exports. Empty if there is no such lib. */
  findExports: (lib: string) => readonly VisibleName[]
  /** The outputs of a machine that have names. Empty if they have numbers, or if there is no such machine. */
  findOutputs: (machine: string) => readonly Port[]
  /** Whether a machine has a scope, so that it can be called as a statement. */
  hasScope: (machine: string) => boolean
}

/** What contains a point of the code. */
export interface Scope {
  parent: Scope | null
  /** What the statements belong to. Null for those of the patch itself. */
  body: 'function' | 'loop' | 'branch' | 'oversample' | null
  names: Map<string, VisibleName>
  /** The statement right before the point, if there is one in this scope. */
  previous: Statement | null
  /** The same in all scopes of a patch. */
  finders: Finders
  /** What the calls of `spectral` are given for the bins. Also the same in all scopes. */
  binFunctions: readonly Expression[]
}

const createdKinds = new Map<string, VisibleKind>([
  ['createParam', 'param'],
  ['createButton', 'param'],
  ['createParamTable', 'param table'],
  ['createParamMatrix', 'matrix'],
  ['createParamCurve', 'curve'],
  ['createScope', 'scope'],
  ['createZbuf', 'zbuf'],
  ['createZbufs', 'zbufs'],
  ['createDelay', 'delay'],
  ['createDelays', 'delays'],
  ['createTimer', 'timer'],
  ['createTable', 'table'],
  ['createTables', 'tables'],
  ['createAudioFile', 'tables'],
  ['createAudioFiles', 'audio files'],
  ['useMachine', 'machine'],
])

const itemKinds: Record<StoreListKind, StoreKind | StoreListKind> = { zbufs: 'zbuf', delays: 'delay', tables: 'table', 'audio files': 'tables' }

/**
 * Finds the innermost scope around an offset, with what is declared before it. The program has to end there.
 * `following` is what comes after it, which only matters for how the functions are used.
 */
export function findScope({ statements }: Program, offset: number, finders: Finders = { findExports: () => [], findOutputs: () => [], hasScope: () => false }, following: Program = { statements: [] }): Scope {
  const binFunctions = [...statements, ...following.statements].flatMap(listBinFunctions)
  return enter(statements, { parent: null, body: null, names: new Map(), previous: null, finders, binFunctions }, offset)
}

/** What the calls of `spectral` in a part of the syntax tree are given for the bins. */
function listBinFunctions(node: object): Expression[] {
  const inner = Object.values(node).flatMap((child) => (typeof child === 'object' && child !== null ? listBinFunctions(child) : []))
  const change = isCall(node) && node.name === 'spectral' ? node.args[1] : undefined
  return change ? [change, ...inner] : inner
}

/** Whether the point can go on with `else`. That may belong to an `if` that ends the statement before it, such as a loop without braces. */
export function canFollowElse({ previous }: Scope): boolean {
  let statement: Statement | undefined = previous ?? undefined
  const { end } = statement?.span ?? {}
  while (statement && statement.span.end === end) {
    if (statement.kind === 'loop') statement = statement.body.at(-1)
    else if (statement.kind === 'oversample') statement = statement.body.statements.at(-1)
    else if (statement.kind !== 'if') return false
    else if (!statement.whenFalse) return true
    else statement = statement.whenFalse.statements.at(-1)
  }
  return false
}

export function isInFunction(scope: Scope): boolean {
  for (let outer: Scope | null = scope; outer; outer = outer.parent) if (outer.body === 'function') return true
  return false
}

/** The names that can be used in a scope. Inside of a function, a loop or an `oversample`, these are not all of those around it. */
export function listVisibleNames(scope: Scope): VisibleName[] {
  const names = new Map<string, VisibleName | null>()
  let isOutside = false
  let isRepeated = false
  let isOversampled = false
  for (let outer: Scope | null = scope; outer; outer = outer.parent) {
    for (const [name, declared] of outer.names) {
      // An inner name hides an outer one, even if it cannot be used itself.
      if (!names.has(name)) names.set(name, canUse(declared.kind) ? declared : null)
    }
    if (outer.body === 'function') isOutside = true
    if (outer.body === 'loop') isRepeated = true
    if (outer.body === 'oversample') isOversampled = true
  }
  return Array.from(names.values()).filter((name) => name !== null)

  function canUse(kind: VisibleKind): boolean {
    // Neither a function nor a loop can call a machine.
    if (kind === 'machine') return !isOutside && !isRepeated
    // Of the memory from outside, an `oversample` can only read what does not move on.
    if (isOversampled && !isTable(kind) && (isStore(kind) || isStoreList(kind))) return false
    return !isOutside || (kind !== 'let' && !isMemory(kind))
  }
}

/** Whether a statement can change a zbuf, a delay, a timer or a table that can be used in a scope. An `oversample` can only read a table from outside. */
export function canChange(scope: Scope, { name }: VisibleName): boolean {
  let owner: Scope | null = scope
  let isOversampled = false
  while (owner && !owner.names.has(name)) {
    if (owner.body === 'oversample') isOversampled = true
    owner = owner.parent
  }
  const { kind, value } = owner?.names.get(name) ?? {}
  // Only the page changes an audio file.
  if (isAudioFile(value)) return false
  return !kind || !isTable(kind) || !isOversampled
}

/** Whether this creates an audio file or a list of them. */
export function isAudioFile(value: VisibleName['value'] | undefined): boolean {
  return value?.kind === 'call' && (value.name === 'createAudioFile' || value.name === 'createAudioFiles')
}

function isTable(kind: VisibleKind): boolean {
  return kind === 'table' || kind === 'tables' || kind === 'audio files'
}

export function isStore(kind: VisibleKind): kind is StoreKind {
  return Object.hasOwn(writers, kind)
}

export function isStoreList(kind: VisibleKind): kind is StoreListKind {
  return Object.hasOwn(itemKinds, kind)
}

export function isParamStore(kind: VisibleKind): kind is ParamStoreKind {
  return kind === 'param table' || kind === 'matrix' || kind === 'curve'
}

/** Whether it is used through its methods or items, and not as a value. */
export function isMemory(kind: VisibleKind): boolean {
  return isStore(kind) || isStoreList(kind) || isParamStore(kind) || kind === 'scope'
}

/** What an item of a list of zbufs, delays, tables or audio files is. Undefined if the name stands for anything else. */
export function findItem({ kind, value }: Pick<VisibleName, 'kind' | 'value'>): { kind: StoreKind | StoreListKind; value: VisibleName['value'] } | undefined {
  return isStoreList(kind) ? { kind: itemKinds[kind], value } : undefined
}

/** The members that a path like `object.member` has. Empty if it is no object, or if that cannot be told. */
export function listMembers(scope: Scope, path: readonly string[]): VisibleName[] {
  const owner = findByPath(scope, path)
  const members = owner && findMembersOf(owner)
  return members ? Array.from(members.values()) : []
}

/** The members of what a call gives, as in `bin.read(index)` or `machine()`. Empty if that is no object, or if it cannot be told. */
export function listResultMembers(scope: Scope, path: readonly string[], method: string): VisibleName[] {
  const outputs = findOutputMembers(scope, [...path, method])
  if (outputs) return Array.from(outputs.values())
  const isOtherBin = method === 'read' && findByPath(scope, path)?.kind === 'bin'
  return isOtherBin ? Array.from(createBinMembers(otherBinMembers).values()) : []
}

/** The name of the machine that a path like `name` or `object.member` stands for. Null if it is anything else. */
export function findMachineName(scope: Scope, path: readonly string[]): string | null {
  const found = findByPath(scope, path)
  return found?.value && found.scope ? findUsed('useMachine', found.value, found.scope) : null
}

/** The outputs with names that the call of a machine gives, by the path to the machine. Null if it is none, or if it has no such outputs. */
function findOutputMembers(scope: Scope, path: readonly string[]): Map<string, VisibleName> | null {
  const machine = findMachineName(scope, path)
  const ports = machine === null ? [] : scope.finders.findOutputs(machine)
  return ports.length === 0 ? null : new Map(ports.map(({ name, isPair }) => [name, { name, kind: 'const', value: null, scope: null, lib: null, ...(isPair && { isPair }) }]))
}

function findByPath(scope: Scope, [first, ...path]: readonly string[]): VisibleName | undefined {
  let found = listVisibleNames(scope).find(({ name }) => name === first)
  for (const name of path) found = found && findMembersOf(found)?.get(name)
  return found
}

function findMembersOf({ kind, value, scope }: VisibleName): ReadonlyMap<string, VisibleName> | null {
  if (kind === 'bin') return createBinMembers(binMembers)
  return value && findMembers(value, scope)
}

function createBinMembers(members: ReadonlyMap<string, BinMember>): Map<string, VisibleName> {
  return new Map(Array.from(members, ([name, binMember]) => [name, { name, kind: 'const', value: null, scope: null, lib: null, binMember }]))
}

/** Whether an expression is a bin that the function of `spectral` gets, by the name of the argument. */
function isBin(value: Expression | FunctionNode, scope: Scope): boolean {
  return value.kind === 'reference' && !value.index && listVisibleNames(scope).some(({ name, kind }) => name === value.name && kind === 'bin')
}

/**
 * Only for what is an object as it is written, for calls of functions that return one like that, for
 * libs, also under another name, for machines whose outputs have names, and for bins and what their `read` gives. The scope is where the value is computed.
 */
export function findMembers(value: Expression | FunctionNode, scope: Scope | null): ReadonlyMap<string, VisibleName> | null {
  if (value.kind === 'object') {
    return new Map(value.members.map(({ name, value }) => [name, { name, kind: findKind(value, 'const'), value, scope, lib: null }]))
  }
  if (!scope) return null
  const lib = findUsed('useLib', value, scope)
  if (lib !== null) return new Map(scope.finders.findExports(lib).map((name) => [name.name, name]))
  if (isBin(value, scope)) return createBinMembers(binMembers)
  if (value.kind === 'methodCall' && value.method === 'read' && isBin(value.receiver, scope)) return createBinMembers(otherBinMembers)
  if (value.kind !== 'call') return null
  const outputs = findOutputMembers(scope, [value.name])
  if (outputs) return outputs
  const callee = listVisibleNames(scope).find(({ name }) => name === value.name)?.value
  if (callee?.kind !== 'function' && callee?.kind !== 'functionExpression') return null
  const last = callee.body.statements.at(-1)
  return last?.kind === 'return' && last.value?.kind === 'object' ? findMembers(last.value, null) : null
}

/** The name of the lib or the machine that a value stands for, as in "useLib('Name')" or a variable with that. Null if it is anything else. */
function findUsed(creator: 'useLib' | 'useMachine', value: Expression | FunctionNode, scope: Scope): string | null {
  // Code with errors can have variables that stand for each other.
  const seen = new Set<Expression | FunctionNode>()
  while (value.kind === 'reference' && !value.index && !seen.has(value)) {
    seen.add(value)
    const { name } = value
    const variable = listVisibleNames(scope).find((visible) => visible.name === name)
    if (!variable?.value || !variable.scope) return null
    value = variable.value
    scope = variable.scope
  }
  const title = value.kind === 'call' && value.name === creator ? value.args[0] : undefined
  return title?.kind === 'symbol' ? title.name : null
}

/** The arguments of a function as they are written, without the defaults of options. Null for anything else. */
export function listArguments({ value }: VisibleName): string | null {
  const isFunction = value?.kind === 'function' || value?.kind === 'functionExpression'
  return isFunction ? value.args.map(describeArgument).join(', ') : null
}

function describeArgument(argument: Argument): string {
  if (argument.kind === 'name') return argument.name
  return `{ ${argument.options.map(({ key }) => key).join(', ')} }`
}

function createScope(parent: Scope, body: Scope['body']): Scope {
  return { parent, body, names: new Map(), previous: null, finders: parent.finders, binFunctions: parent.binFunctions }
}

function enter(statements: readonly Statement[], scope: Scope, offset: number): Scope {
  for (const statement of statements) {
    // It only declares its names once it is over.
    if (statement.span.end > offset) return enterNode(statement, scope, offset)
    declare(statement, scope)
    scope.previous = statement
  }
  return scope
}

/** Goes into the functions, loops, branches and `oversample` blocks that contain the offset, from the outermost one on. */
function enterNode(node: object, scope: Scope, offset: number): Scope {
  if (isFunction(node)) return enterFunction(node, scope, offset)
  if (isLoop(node)) return enterLoop(node, scope, offset)
  if (isIf(node)) return enterIf(node, scope, offset)
  if (isOversample(node)) return enterOversample(node, scope, offset)
  for (const child of Object.values(node)) {
    if (typeof child !== 'object' || child === null) continue
    const inner = enterNode(child, scope, offset)
    if (inner !== scope) return inner
  }
  return scope
}

function enterFunction(node: FunctionNode, outer: Scope, offset: number): Scope {
  if (node.span.start > offset || node.span.end <= offset) return outer
  const scope = createScope(outer, 'function')
  const getsBins = outer.binFunctions.some((change) => change === node || (change.kind === 'reference' && !change.index && change.name === node.name))
  for (const { name, nameSpan } of findArgumentNames(node)) {
    const isOption = !node.args.some((argument) => argument.kind === 'name' && argument.name === name)
    if (!isDefaultOf(node.args, name, offset)) add(scope, name, getsBins && !isOption ? 'bin' : 'argument', null)
    if (nameSpan.end > offset) break
  }
  return enter(node.body.statements, scope, offset)
}

/** Whether the offset is in the default of an option, which cannot use the option itself. */
function isDefaultOf(args: readonly Argument[], name: string, offset: number): boolean {
  const options = args.flatMap((argument) => (argument.kind === 'options' ? argument.options : []))
  const fallback = options.find((option) => option.name === name)?.fallback
  return !!fallback && fallback.span.end > offset
}

function enterLoop({ header, headerSpan, body, span }: Loop, outer: Scope, offset: number): Scope {
  if (span.start > offset || headerSpan.end > offset || span.end <= offset) return outer
  const scope = createScope(outer, 'loop')
  const list = header.kind === 'list' && header.list.kind === 'reference' && !header.list.index ? header.list.name : null
  const owner = listVisibleNames(outer).find(({ name }) => name === list)
  const item = owner && findItem(owner)
  add(scope, header.name, item?.kind ?? (header.kind === 'count' ? 'counter' : 'const'), item?.value ?? null)
  return enter(body, scope, offset)
}

function enterIf({ condition, whenTrue, whenFalse }: IfStatement, outer: Scope, offset: number): Scope {
  const branch = [whenTrue, whenFalse].find((branch): branch is Branch => !!branch && branch.span.start <= offset && branch.span.end > offset)
  return branch ? enter(branch.statements, createScope(outer, 'branch'), offset) : enterNode(condition, outer, offset)
}

function enterOversample({ args, body }: OversampleStatement, outer: Scope, offset: number): Scope {
  const isInside = body.span.start <= offset && body.span.end > offset
  return isInside ? enter(body.statements, createScope(outer, 'oversample'), offset) : enterNode(args, outer, offset)
}

function declare(statement: Statement, scope: Scope): void {
  for (const { name } of getDeclarations(statement)) {
    switch (statement.kind) {
      case 'function':
        add(scope, name, 'function', statement)
        break
      case 'declaration':
        add(scope, name, findKind(statement.value, statement.keyword), statement.value)
        break
      case 'memberDeclaration':
        declareMember(name, statement, scope)
    }
  }
}

function declareMember(name: string, { keyword, value }: MemberDeclaration, scope: Scope): void {
  const member = findMembers(value, scope)?.get(name)
  if (!member) add(scope, name, keyword, null)
  else scope.names.set(name, member.kind === 'const' ? { ...member, kind: keyword } : member)
}

function findKind(value: Expression, keyword: 'let' | 'const'): VisibleKind {
  if (value.kind === 'functionExpression') return 'function'
  return (value.kind === 'call' && createdKinds.get(value.name)) || keyword
}

function add(scope: Scope, name: string, kind: VisibleKind, value: VisibleName['value']): void {
  scope.names.set(name, { name, kind, value, scope, lib: null })
}

function isFunction(node: object): node is FunctionNode {
  return 'kind' in node && (node.kind === 'function' || node.kind === 'functionExpression')
}

function isCall(node: object): node is Call {
  return 'kind' in node && node.kind === 'call'
}

function isIf(node: object): node is IfStatement {
  return 'kind' in node && node.kind === 'if'
}

function isOversample(node: object): node is OversampleStatement {
  return 'kind' in node && node.kind === 'oversample'
}

function isLoop(node: object): node is Loop {
  return 'kind' in node && node.kind === 'loop'
}
