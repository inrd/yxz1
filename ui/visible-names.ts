import { findArgumentNames, getDeclarations } from '../compiler/checker/declarations'
import { writers } from '../compiler/checker/messages'
import type { Argument, Branch, Expression, FunctionNode, IfStatement, Loop, Program, Statement } from '../compiler/syntax'

/** A zbuf, a delay, a timer or a table. */
export type StoreKind = keyof typeof writers

/** A list of zbufs or of delays. */
export type StoreListKind = 'zbufs' | 'delays'

/** A table that only its sliders write is a `param table`. */
export type VisibleKind = 'let' | 'const' | 'param' | 'param table' | StoreKind | StoreListKind | 'function' | 'argument' | 'counter'

/** A name that the patch declares. */
export interface VisibleName {
  name: string
  kind: VisibleKind
  /** What its declaration gives it, or for an item of a list of zbufs or delays what created the list. Null if that is unknown, as for an argument. */
  value: Expression | FunctionNode | null
  /** Where this value is computed. */
  scope: Scope
}

/** What contains a point of the code. */
export interface Scope {
  parent: Scope | null
  /** What the statements belong to. Null for those of the patch itself. */
  body: 'function' | 'loop' | 'branch' | null
  names: Map<string, VisibleName>
  /** The statement right before the point, if there is one in this scope. */
  previous: Statement | null
}

const createdKinds = new Map<string, VisibleKind>([
  ['createParam', 'param'],
  ['createParamTable', 'param table'],
  ['createZbuf', 'zbuf'],
  ['createZbufs', 'zbufs'],
  ['createDelay', 'delay'],
  ['createDelays', 'delays'],
  ['createTimer', 'timer'],
  ['createTable', 'table'],
])

const itemKinds: Record<StoreListKind, StoreKind> = { zbufs: 'zbuf', delays: 'delay' }

/** Finds the innermost scope around an offset, with what is declared before it. The program has to end there. */
export function findScope({ statements }: Program, offset: number): Scope {
  return enter(statements, createScope(null, null), offset)
}

/** Whether the point can go on with `else`. That may belong to an `if` that ends the statement before it, such as a loop without braces. */
export function canFollowElse({ previous }: Scope): boolean {
  let statement: Statement | undefined = previous ?? undefined
  const { end } = statement?.span ?? {}
  while (statement && statement.span.end === end) {
    if (statement.kind === 'loop') statement = statement.body.at(-1)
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

/** The names that can be used in a scope. Inside of a function, these are not all of those around it. */
export function listVisibleNames(scope: Scope): VisibleName[] {
  const names = new Map<string, VisibleName | null>()
  let isOutside = false
  for (let outer: Scope | null = scope; outer; outer = outer.parent) {
    for (const [name, declared] of outer.names) {
      // An inner name hides an outer one, even if it cannot be used itself.
      if (!names.has(name)) names.set(name, isOutside && (declared.kind === 'let' || isMemory(declared.kind)) ? null : declared)
    }
    if (outer.body === 'function') isOutside = true
  }
  return Array.from(names.values()).filter((name) => name !== null)
}

export function isStore(kind: VisibleKind): kind is StoreKind {
  return Object.hasOwn(writers, kind)
}

export function isStoreList(kind: VisibleKind): kind is StoreListKind {
  return Object.hasOwn(itemKinds, kind)
}

/** Whether it is used through its methods or items, and not as a value. */
export function isMemory(kind: VisibleKind): boolean {
  return isStore(kind) || isStoreList(kind) || kind === 'param table'
}

/** What an item of a list of zbufs or delays is. Undefined if the name stands for anything else. */
export function findItem({ kind, value }: VisibleName): { kind: StoreKind; value: VisibleName['value'] } | undefined {
  return isStoreList(kind) ? { kind: itemKinds[kind], value } : undefined
}

/** The names of the members that a path like `object.member` has. Empty if it is no object, or if that cannot be told. */
export function listMembers(scope: Scope, [first, ...path]: readonly string[]): string[] {
  const start = listVisibleNames(scope).find(({ name }) => name === first)
  let members = start?.value && findMembers(start.value, start.scope)
  for (const name of path) {
    const value = members?.values.get(name)
    members = value && findMembers(value, members!.scope)
  }
  return members ? Array.from(members.values.keys()) : []
}

interface Members {
  values: ReadonlyMap<string, Expression>
  /** Where the values are computed. Null if that is not known here, as for what a function returns. */
  scope: Scope | null
}

/** Only for what is an object as it is written, and for calls of functions that return one like that. */
function findMembers(value: Expression | FunctionNode, scope: Scope | null): Members | null {
  if (value.kind === 'object') return { values: new Map(value.members.map(({ name, value }) => [name, value])), scope }
  if (value.kind !== 'call' || !scope) return null
  const callee = listVisibleNames(scope).find(({ name }) => name === value.name)?.value
  if (callee?.kind !== 'function' && callee?.kind !== 'functionExpression') return null
  const last = callee.body.statements.at(-1)
  return last?.kind === 'return' && last.value?.kind === 'object' ? findMembers(last.value, null) : null
}

function createScope(parent: Scope | null, body: Scope['body']): Scope {
  return { parent, body, names: new Map(), previous: null }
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

/** Goes into the functions, loops and branches that contain the offset, from the outermost one on. */
function enterNode(node: object, scope: Scope, offset: number): Scope {
  if (isFunction(node)) return enterFunction(node, scope, offset)
  if (isLoop(node)) return enterLoop(node, scope, offset)
  if (isIf(node)) return enterIf(node, scope, offset)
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
        add(scope, name, statement.keyword, null)
    }
  }
}

function findKind(value: Expression, keyword: 'let' | 'const'): VisibleKind {
  if (value.kind === 'functionExpression') return 'function'
  return (value.kind === 'call' && createdKinds.get(value.name)) || keyword
}

function add(scope: Scope, name: string, kind: VisibleKind, value: VisibleName['value']): void {
  scope.names.set(name, { name, kind, value, scope })
}

function isFunction(node: object): node is FunctionNode {
  return 'kind' in node && (node.kind === 'function' || node.kind === 'functionExpression')
}

function isIf(node: object): node is IfStatement {
  return 'kind' in node && node.kind === 'if'
}

function isLoop(node: object): node is Loop {
  return 'kind' in node && node.kind === 'loop'
}
