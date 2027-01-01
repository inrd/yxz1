import type { Token } from '../compiler/lexer'
import { parse } from '../compiler/parser'
import type { CodeSources } from './code-sources'
import { completeTokens, findCallBraces, findOpening, splitMemberDeclaration } from './cursor-place'
import { readExports } from './lib-exports'
import { readMachine } from './machine-info'
import { findMachineName, findMembers, findScope, listMembers, listResultMembers, type Scope, type VisibleName } from './visible-names'

/**
 * Finds the scope at an offset from the tokens before it, whatever is still open there. Those after it, up to the
 * end of the code, only tell which functions `spectral` gets. The sources are those that the code can use.
 */
export function findScopeAt(before: readonly Token[], after: readonly Token[], offset: number, sources: CodeSources): Scope {
  const findExports = (lib: string) => {
    const code = sources.libs.get(lib)
    return code === undefined ? [] : readExports(lib, code)
  }
  const findOutputs = (machine: string) => readMachine(machine, sources)?.outputPorts ?? []
  const hasScope = (machine: string) => readMachine(machine, sources)?.hasScope ?? false
  return findScope(parse(completeTokens(before, offset), []), offset, { findExports, findOutputs, hasScope }, parse(after, []))
}

/** The members of what is before the dot that ends the tokens, if it is a path or a call, as in "bin.read(1)." or "machine().". */
export function listMembersAfterDot(tokens: readonly Token[], scope: Scope): VisibleName[] {
  const found = findPath(tokens)
  if (found) return listMembers(scope, found.path)
  const opening = findOpening(tokens.slice(0, -1))
  const method = opening === null ? undefined : tokens[opening - 1]
  const owner = method?.kind === 'name' ? findPath(tokens.slice(0, opening! - 1)) : null
  return owner ? listResultMembers(scope, owner.path, method!.text) : []
}

/**
 * The names of a path like "object.member." that ends the tokens, and the position where it starts.
 * It is empty if they do not end with a dot, and null if anything else than names is in it.
 */
export function findPath(tokens: readonly Token[]): { path: string[]; position: number } | null {
  const path: string[] = []
  let position = tokens.length
  while (tokens[position - 1]?.text === '.') {
    const token = tokens[position - 2]
    if (token?.kind !== 'name') return null
    path.unshift(token.text)
    position -= 2
  }
  return { path, position }
}

/** The name of the machine that the name at a position of the tokens stands for, also as the member of an object. Null if it is anything else. */
export function findCalledMachine(tokens: readonly Token[], position: number, scope: Scope): string | null {
  const found = findPath(tokens.slice(0, position))
  return found && findMachineName(scope, [...found.path, tokens[position]!.text])
}

/** The machine whose inputs and params the braces can name that the tokens end in, and where these open. */
export interface MachineBraces {
  machine: string
  opening: number
  /** Whether they are those of `useMachine`, which tell what the knobs start at, and not those of a call. */
  isStart: boolean
}

/** Null if the tokens do not end in the braces of a machine. */
export function findMachineBraces(tokens: readonly Token[], scope: Scope): MachineBraces | null {
  const braces = findCallBraces(tokens)
  if (!braces) return null
  const { callee, opening } = braces
  const title = tokens[callee + 2]
  const isStart = tokens[callee]!.text === 'useMachine' && title?.kind === 'symbol'
  const machine = isStart ? title.text.slice(1, -1) : findCalledMachine(tokens, callee, scope)
  return machine === null ? null : { machine, opening, isStart }
}

/**
 * What the braces of a declaration like "const { name } = value;" can name, and what they do already.
 * The tokens are those before and after a point in the braces. Null if that cannot be told.
 */
export function findDeclarableMembers(before: readonly Token[], after: readonly Token[], scope: Scope): { members: VisibleName[]; names: string[] } | null {
  const split = splitMemberDeclaration(before, after)
  if (!split) return null
  const { start } = split.tokens[0]!.span
  const declaration = parse(split.tokens, []).statements.find(({ span }) => span.start === start)
  const members = declaration?.kind === 'memberDeclaration' && findMembers(declaration.value, scope)
  return members ? { members: Array.from(members.values()), names: split.names } : null
}
