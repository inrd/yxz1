import type { Libs } from '../compiler/compile'
import type { Token } from '../compiler/lexer'
import { parse } from '../compiler/parser'
import { completeTokens, splitMemberDeclaration } from './cursor-place'
import { readExports } from './lib-exports'
import { findMachineName, findMembers, findScope, type Scope, type VisibleName } from './visible-names'

/** Finds the scope at an offset from the tokens before it, whatever is still open there. The libs are those that the code can use. */
export function findScopeAt(tokens: readonly Token[], offset: number, libs: Libs): Scope {
  return findScope(parse(completeTokens(tokens, offset), []), offset, (lib) => {
    const code = libs.get(lib)
    return code === undefined ? [] : readExports(lib, code)
  })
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
