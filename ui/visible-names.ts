import { findArgumentNames, getDeclarations } from '../compiler/checker/declarations'
import { writers } from '../compiler/checker/messages'
import type { Argument, Branch, Expression, FunctionNode, IfStatement, Loop, MemberDeclaration, OversampleStatement, Program, Statement } from '../compiler/syntax'

/** A zbuf, a delay, a timer or a table. */
export type StoreKind = keyof typeof writers

/** A list of zbufs or of delays. */
export type StoreListKind = 'zbufs' | 'delays'

/** What is set on the page and only read here, but has methods: a table of sliders, a matrix or a curve. */
export type ParamStoreKind = 'param table' | 'matrix' | 'curve'

export type VisibleKind = 'let' | 'const' | 'param' | ParamStoreKind | StoreKind | StoreListKind | 'machine' | 'function' | 'argument' | 'counter'

/** A name that the patch declares, or that something in it has as a member. */
export interface VisibleName {
  name: string
  kind: VisibleKind
  /** What its declaration gives it, or for an item of a list of zbufs or delays what created the list. Null if that is unknown, as for an argument. */
  value: Expression | FunctionNode | null
  /** Where this value is computed. Null if that is not known, as for what a function returns. */
  scope: Scope | null
  /** The lib that exports it. Null for anything else. */
  lib: string | null
}

/** Finds what a lib exports by the name of the lib. Empty if there is none. */
export type FindExports = (lib: string) => readonly VisibleName[]

/** What contains a point of the code. */
export interface Scope {
  parent: Scope | null
  /** What the statements belong to. Null for those of the patch itself. */
  body: 'function' | 'loop' | 'branch' | 'oversample' | null
  names: Map<string, VisibleName>
  /** The statement right before the point, if there is one in this scope. */
  previous: Statement | null
  /** The same in all scopes of a patch. */
  findExports: FindExports
}

const createdKinds = new Map<string, VisibleKind>([
  ['createParam', 'param'],
  ['createButton', 'param'],
  ['createParamTable', 'param table'],
  ['createParamMatrix', 'matrix'],
  ['createParamCurve', 'curve'],
  ['createZbuf', 'zbuf'],
  ['createZbufs', 'zbufs'],
  ['createDelay', 'delay'],
  ['createDelays', 'delays'],
  ['createTimer', 'timer'],
  ['createTable', 'table'],
  ['useMachine', 'machine'],
])

const itemKinds: Record<StoreListKind, StoreKind> = { zbufs: 'zbuf', delays: 'delay' }

/** Finds the innermost scope around an offset, with what is declared before it. The program has to end there. */
export function findScope({ statements }: Program, offset: number, findExports: FindExports = () => []): Scope {
  return enter(statements, { parent: null, body: null, names: new Map(), previous: null, findExports }, offset)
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
    if (isOversampled && kind !== 'table' && (isStore(kind) || isStoreList(kind))) return false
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
  return owner?.names.get(name)?.kind !== 'table' || !isOversampled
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
  return isStore(kind) || isStoreList(kind) || isParamStore(kind)
}

/** What an item of a list of zbufs or delays is. Undefined if the name stands for anything else. */
export function findItem({ kind, value }: VisibleName): { kind: StoreKind; value: VisibleName['value'] } | undefined {
  return isStoreList(kind) ? { kind: itemKinds[kind], value } : undefined
}

/** The members that a path like `object.member` has. Empty if it is no object, or if that cannot be told. */
export function listMembers(scope: Scope, path: readonly string[]): VisibleName[] {
  const owner = findByPath(scope, path)
  const members = owner?.value && findMembers(owner.value, owner.scope)
  return members ? Array.from(members.values()) : []
}

/** The name of the machine that a path like `name` or `object.member` stands for. Null if it is anything else. */
export function findMachineName(scope: Scope, path: readonly string[]): string | null {
  const found = findByPath(scope, path)
  return found?.value && found.scope ? findUsed('useMachine', found.value, found.scope) : null
}

function findByPath(scope: Scope, [first, ...path]: readonly string[]): VisibleName | undefined {
  let found = listVisibleNames(scope).find(({ name }) => name === first)
  for (const name of path) found = found?.value ? findMembers(found.value, found.scope)?.get(name) : undefined
  return found
}

/**
 * Only for what is an object as it is written, for calls of functions that return one like that, and
 * for libs, also under another name. The scope is where the value is computed.
 */
export function findMembers(value: Expression | FunctionNode, scope: Scope | null): ReadonlyMap<string, VisibleName> | null {
  if (value.kind === 'object') {
    return new Map(value.members.map(({ name, value }) => [name, { name, kind: findKind(value, 'const'), value, scope, lib: null }]))
  }
  if (!scope) return null
  const lib = findUsed('useLib', value, scope)
  if (lib !== null) return new Map(scope.findExports(lib).map((name) => [name.name, name]))
  if (value.kind !== 'call') return null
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
  return `{ ${argument.options.map(({ name }) => name).join(', ')} }`
}

function createScope(parent: Scope, body: Scope['body']): Scope {
  return { parent, body, names: new Map(), previous: null, findExports: parent.findExports }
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
  for (const { name, nameSpan } of findArgumentNames(node)) {
    if (!isDefaultOf(node.args, name, offset)) add(scope, name, 'argument', null)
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

function isIf(node: object): node is IfStatement {
  return 'kind' in node && node.kind === 'if'
}

function isOversample(node: object): node is OversampleStatement {
  return 'kind' in node && node.kind === 'oversample'
}

function isLoop(node: object): node is Loop {
  return 'kind' in node && node.kind === 'loop'
}
