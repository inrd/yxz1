import type { Assignment, Call, DeclaredName, FunctionNode, Statement } from '../syntax'

export function findDeclaredNames(statements: Statement[]): Set<string> {
  return new Set(statements.flatMap(getDeclarations).map(({ name }) => name))
}

/** The names that a statement declares. */
export function getDeclarations(statement: Statement): DeclaredName[] {
  switch (statement.kind) {
    case 'declaration':
    case 'function':
      return [statement]
    case 'memberDeclaration':
      return statement.names
    default:
      return []
  }
}

/** What statements assign that belongs to `out` or has a name in `cv`, in the order of the code. Also in branches that never run, but not in functions, where it is an error. */
export function findOutputs(statements: readonly Statement[]): Assignment['target'][] {
  return statements.flatMap((statement) => {
    switch (statement.kind) {
      case 'assignment':
        return statement.target.kind === 'namedOutput' || statement.target.name === 'out' ? [statement.target] : []
      case 'if':
        return findOutputs([...statement.whenTrue.statements, ...(statement.whenFalse?.statements ?? [])])
      case 'loop':
        return findOutputs(statement.body)
      case 'oversample':
        return findOutputs(statement.body.statements)
      default:
        return []
    }
  })
}

/** The names of the arguments and the options of a function. */
export function findArgumentNames({ args }: FunctionNode): DeclaredName[] {
  return args.flatMap((argument) => (argument.kind === 'options' ? argument.options : [{ name: argument.name, nameSpan: argument.span }]))
}

/** How many values a call needs at least. Options at the end can be left out if all of them have a default. */
export function countRequired({ args }: FunctionNode): number {
  return args.findLastIndex((argument) => argument.kind === 'name' || argument.options.some(({ fallback }) => !fallback)) + 1
}

/** The names of all functions that are called anywhere in a part of the syntax tree. */
export function findCalledNames(node: object, names = new Set<string>()): Set<string> {
  if ('kind' in node && node.kind === 'call') names.add((node as Call).name)
  for (const child of Object.values(node)) if (typeof child === 'object' && child !== null) findCalledNames(child, names)
  return names
}
