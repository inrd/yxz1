import type { Assignment, Call, DeclaredName, FunctionNode, MemberExpression, Reference, Statement } from '../syntax'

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

/** `in.name`, which is written like the member of an object. */
export interface NamedInput extends MemberExpression {
  receiver: Reference
}

export function isNamedInput(node: object): node is NamedInput {
  if (!('kind' in node) || node.kind !== 'member') return false
  const { receiver } = node as MemberExpression
  return receiver.kind === 'reference' && receiver.name === 'in' && !receiver.index
}

/**
 * The names of the inputs that statements read, in the order of the channels, which is that of the code. The first
 * input tells whether they have names. Null if they have numbers, or if there are none. As with the outputs, those in
 * branches that never run count, but not those in functions.
 */
export function findInputNames(statements: readonly Statement[]): string[] | null {
  const inputs = findInputs(statements).sort((a, b) => a.span.start - b.span.start)
  if (inputs[0]?.kind !== 'member') return null
  return [...new Set(inputs.flatMap((input) => (input.kind === 'member' ? input.name : [])))]
}

/** In no particular order. Without recursion, because the stack of a browser is too small for how deep expressions can be nested. */
function findInputs(statements: readonly Statement[]): (Reference | NamedInput)[] {
  const inputs: (Reference | NamedInput)[] = []
  const nodes: object[] = [...statements]
  // Also goes through those that are added on the way.
  for (const node of nodes) {
    if (isNamedInput(node)) {
      inputs.push(node)
      continue
    }
    if (isNumberedInput(node)) inputs.push(node)
    if (!isFunctionNode(node)) for (const child of Object.values(node)) if (typeof child === 'object' && child !== null) nodes.push(child)
  }
  return inputs
}

function isNumberedInput(node: object): node is Reference {
  return 'kind' in node && node.kind === 'reference' && (node as Reference).name === 'in' && (node as Reference).index !== null
}

function isFunctionNode(node: object): boolean {
  return 'kind' in node && (node.kind === 'function' || node.kind === 'functionExpression')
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
