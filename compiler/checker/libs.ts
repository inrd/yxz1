import { positionAt, type Diagnostic, type Span } from '../diagnostics'
import { creators, libExample, paramCreators } from '../language-names'
import type { Call, Declaration, MemberDeclaration, Program, Statement } from '../syntax'
import type { CodeChecker, Place } from './context'
import { findDeclaredNames, getDeclarations } from './declarations'
import type { NameChecker } from './names'
import type { Reporter } from './reporter'
import type { SeedTracker } from './seeds'
import { isComplete, isMemory, type ObjectValue, type Scope, type Value } from './values'

export interface ParsedSource {
  source: string
  /** Null if there are errors. */
  program: Program | null
  /** Those found so far, which the checker adds its own to. */
  diagnostics: Diagnostic[]
}

/** Finds a lib by its name. Null if there is none. */
export type FindLib = (name: string) => ParsedSource | null

export const noParams = 'A lib has no params. Pass the value in as an argument instead'

/** Creates what checks libs, and gives a patch what they export. */
export function createLibChecker(
  current: Place,
  { report }: Reporter,
  { checkNewName }: NameChecker,
  { enterAlone }: SeedTracker,
  findLib: FindLib,
  { checkStatement }: CodeChecker,
) {
  /** What each lib exports that was used so far, or why it cannot be used. */
  const usedLibs = new Map<string, ObjectValue | string>()

  /** The object with what a lib exports. Null if there was an error. */
  function checkLibUse({ args, span }: Call): ObjectValue | null {
    const [name] = args
    if (args.length !== 1 || name?.kind !== 'symbol') {
      report(`"useLib" takes the name of a lib in quotes, as in "${libExample}"`, span)
      return null
    }
    const lib = usedLibs.get(name.name) ?? openLib(name.name)
    usedLibs.set(name.name, lib)
    if (typeof lib !== 'string') return lib
    report(lib, span)
    return null
  }

  function openLib(name: string): ObjectValue | string {
    const lib = findLib(name)
    if (!lib) return `There is no lib "${name}" in the Libs tab`
    const { source, program, diagnostics } = lib
    const scope = program && checkLib(program, diagnostics)
    const error = diagnostics.find(({ severity }) => severity === 'error')
    if (error) return `The lib "${name}" has an error in line ${positionAt(source, error.span.start).line}: ${error.message}`
    return createExports(program!, scope!)
  }

  /**
   * Checks the statements of a lib, in the place of the patch that uses it: its constants get into that,
   * and so do its functions with each call. Returns the scope with all that it declares.
   */
  function checkLib({ statements }: Program, diagnostics: Diagnostic[]): Scope {
    const { source, scope: outerScope } = current
    const scope: Scope = {
      parent: null,
      block: null,
      declaration: null,
      name: null,
      variables: new Map(),
      declaredNames: findDeclaredNames(statements),
    }
    const leaveSeeds = enterAlone()
    Object.assign(current, { source: { kind: 'lib', statements, diagnostics }, scope })
    statements.forEach(checkLibStatement)
    Object.assign(current, { source, scope: outerScope })
    leaveSeeds()
    return scope
  }

  function createExports({ statements }: Program, { variables }: Scope): ObjectValue {
    const members = new Map<string, Value | null>()
    const privateNames = new Set<string>()
    for (const statement of statements) {
      for (const { name } of getDeclarations(statement)) {
        const content = variables.get(name)!.content
        if (isExported(statement)) members.set(name, isMemory(content) ? null : content)
        else privateNames.add(name)
      }
    }
    return { kind: 'object', members, isComplete: [...members.values()].every(isComplete), privateNames }
  }

  function checkLibStatement(statement: Statement): void {
    switch (statement.kind) {
      case 'function':
        return checkStatement(statement)
      case 'declaration':
      case 'memberDeclaration': {
        const problem = findDeclarationProblem(statement)
        return problem ? rejectDeclaration(statement, problem) : checkConstant(statement)
      }
      case 'assignment':
        if (statement.target.name === 'out') return report('A lib has no outputs. Return the value from a function instead', statement.target.span)
    }
    report('A lib only consists of "fn" and "const". Put this into a function instead', getStart(statement))
  }

  function findDeclarationProblem({ keyword, value }: Declaration | MemberDeclaration): string | null {
    if (value.kind === 'call' && paramCreators.has(value.name)) return noParams
    if (value.kind === 'call' && value.name !== 'useLib' && creators.has(value.name)) {
      return `A lib has no memory of its own. Put "${value.name}" into a function, where each call creates its own, or pass the memory in as an argument`
    }
    return keyword === 'let' ? 'A lib has no "let" variables. Declare it with const, or inside of a function' : null
  }

  /** Declares the names nevertheless, so that their uses do not cause more errors. */
  function rejectDeclaration(statement: Declaration | MemberDeclaration, problem: string): void {
    const names = getDeclarations(statement)
    report(problem, statement.keyword === 'let' ? names[0]!.nameSpan : statement.value.span)
    for (const { name, nameSpan } of names) {
      checkNewName(name, nameSpan)
      current.scope.variables.set(name, { role: 'const', content: null, isUsed: true })
    }
  }

  /** Its value can call functions, but those cannot keep anything for the next sample then. */
  function checkConstant(statement: Declaration | MemberDeclaration): void {
    const before = countMemory()
    checkStatement(statement)
    if (countMemory() === before) return
    report('A lib has no memory of its own, which this value needs from one sample to the next. Put it into a function instead, where each call has its own', statement.value.span)
  }

  function countMemory(): number {
    const { states, delays, tables } = current.builder
    return states.length + delays.length + tables.length
  }

  return { checkLib, checkLibUse }
}

/** Whether a patch can use what a statement of a lib declares. */
export function isExported(statement: Statement): boolean {
  return 'exportSpan' in statement
}

/** The part of a statement that is enough to mark it. */
function getStart(statement: Statement): Span {
  return statement.kind === 'loop' ? statement.headerSpan : statement.kind === 'if' ? statement.condition.span : statement.span
}
