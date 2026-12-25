import { findArgumentNames, findDeclaredNames } from '../compiler/checker/declarations'
import type { Span } from '../compiler/diagnostics'
import type {
  Call,
  Expression,
  FunctionNode,
  IfStatement,
  Loop,
  MemberDeclaration,
  MemberExpression,
  MethodCall,
  ObjectExpression,
  OversampleStatement,
  Reference,
} from '../compiler/syntax'

/** A place in the code where a name is used that stands for something declared outside of all functions, loops, branches and `oversample` blocks. */
export interface NameUse {
  name: string
  /** Where the name stands, without what follows it. */
  span: Span
  /** Whether it stands alone in an object, where `{ name }` is short for `{ name: name }`. */
  isShorthand: boolean
  /** The members that are used of it here. Null if it is used as a whole. */
  members: readonly string[] | null
}

/** The parts of the syntax tree that matter for names. All others are only gone through. */
type NamingNode = FunctionNode | Loop | IfStatement | OversampleStatement | MemberDeclaration | MemberExpression | MethodCall | ObjectExpression | Reference | Call | { kind?: undefined }

/**
 * Finds the uses of some names in a part of the syntax tree, in the order of the code. Where an
 * argument or a variable further in has the same name, that is meant instead.
 */
export function findNameUses(node: object, names: ReadonlySet<string>): NameUse[] {
  const uses: NameUse[] = []

  function add(name: string, start: number, visible: ReadonlySet<string>, details: Partial<NameUse> = {}): void {
    if (visible.has(name)) uses.push({ name, span: { start, end: start + name.length }, isShorthand: false, members: null, ...details })
  }

  /** What a member is read from, or several. */
  function visitOwner(owner: Expression, members: readonly string[], visible: ReadonlySet<string>): void {
    if (owner.kind === 'reference' && !owner.index) add(owner.name, owner.span.start, visible, { members })
    else visit(owner, visible)
  }

  function visitAll(nodes: readonly object[], visible: ReadonlySet<string>): void {
    for (const node of nodes) visit(node, visible)
  }

  function visit(node: object, visible: ReadonlySet<string>): void {
    const naming = node as NamingNode
    switch (naming.kind) {
      case 'function':
      case 'functionExpression': {
        const declared = [...findArgumentNames(naming).map(({ name }) => name), ...findDeclaredNames(naming.body.statements)]
        const inner = hide(visible, declared)
        visitAll(naming.args, inner)
        return visitAll(naming.body.statements, inner)
      }
      case 'loop': {
        const inner = hide(visible, [naming.header.name])
        visit(naming.header, inner)
        return visitAll(naming.body, hide(inner, findDeclaredNames(naming.body)))
      }
      case 'if':
        visit(naming.condition, visible)
        for (const branch of [naming.whenTrue, naming.whenFalse]) {
          if (branch) visitAll(branch.statements, hide(visible, findDeclaredNames(branch.statements)))
        }
        return
      case 'oversample': {
        const { statements } = naming.body
        visitAll(naming.args, visible)
        return visitAll(statements, hide(visible, findDeclaredNames(statements)))
      }
      case 'memberDeclaration':
        return visitOwner(naming.value, naming.names.map(({ name }) => name), visible)
      case 'member':
        return visitOwner(naming.receiver, [naming.name], visible)
      case 'methodCall':
        visitOwner(naming.receiver, [naming.method], visible)
        return visitAll(naming.args, visible)
      case 'object':
        for (const { name, nameSpan, value } of naming.members) {
          // The value of the short form is the name itself.
          if (value.span.start === nameSpan.start) add(name, nameSpan.start, visible, { isShorthand: true })
          else visit(value, visible)
        }
        return
      case 'reference':
        add(naming.name, naming.span.start, visible)
        if (naming.index) visit(naming.index, visible)
        return
      case 'call':
        add(naming.name, naming.span.start, visible)
        return visitAll(naming.args, visible)
      default:
        visitAll(Object.values(node).filter((child) => typeof child === 'object' && child !== null), visible)
    }
  }

  visit(node, names)
  return uses
}

function hide(visible: ReadonlySet<string>, declared: Iterable<string>): ReadonlySet<string> {
  const left = new Set(visible)
  for (const name of declared) left.delete(name)
  return left
}
