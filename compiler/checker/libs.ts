import type { Diagnostic, Span } from '../diagnostics'
import { creators, libExample, paramCreators } from '../language-names'
import type { Call, Declaration, Expression, MemberDeclaration, Program, Statement } from '../syntax'
import type { CodeChecker, Place } from './context'
import { findDeclaredNames, getDeclarations } from './declarations'
import { createFailureTracker, type Failure } from './failures'
import type { NameChecker } from './names'
import type { Reporter } from './reporter'
import type { SeedTracker } from './seeds'
import { isComplete, isMemory, isNumber, type ObjectValue, type Scope, type Value, type Variable } from './values'

export interface ParsedSource {
  source: string
  /** Stands for the code: the same as that of another source if nothing but comments and spaces differ. */
  key: number
  /** Null if there are errors. */
  program: Program | null
  /** Those found so far, which the checker adds its own to. */
  diagnostics: Diagnostic[]
}

export interface ParsedLib extends ParsedSource {
  /** Null if it is not known, as for the example of a lib in the docs. */
  name: string | null
  /** Whether it comes with the app. Such a lib only gets others that do. */
  isStandard: boolean
}

/** What uses a lib or a machine. If it comes with the app, it only gets those that do too. Null for the patch. */
export type User = { readonly isStandard: boolean } | null

/** Finds a lib by its name, for the patch, or for the lib or the machine that uses it. Always the same object for the same lib. Null if there is none. */
export type FindLib = (name: string, user: User) => ParsedLib | null

export type LibChecker = ReturnType<typeof createLibChecker>

export const noParams = 'A lib has no params. Pass the value in as an argument instead'
export const noScopes = 'A lib has no scopes. Pass one in as an argument instead'
export const noMachines = 'A lib cannot use machines, only a patch can'

/** Creates what checks libs, and gives a patch or another lib what they export. */
export function createLibChecker(
  current: Place,
  reporter: Reporter,
  { checkNewName }: NameChecker,
  { enterAlone }: SeedTracker,
  findLib: FindLib,
  { checkStatement }: CodeChecker,
) {
  const { report } = reporter
  const { createFailure, createCircle, reportFailure } = createFailureTracker('lib', reporter)
  /** What each lib exports that was used so far, or why it cannot be used. */
  let usedLibs = new Map<ParsedLib, ObjectValue | Failure>()
  /** The libs that are being checked, each used by the one before. */
  const openLibs: ParsedLib[] = []
  /** The machine that is being checked. Null for the patch. */
  let openMachine: User = null

  /**
   * Lets the libs of a machine be checked anew. What a constant of a lib is computed from stands where the lib was
   * first used, and in a branch, that only runs in some samples. Returns what goes back to those from before.
   */
  function enterMachine(machine: User): () => void {
    const outer = { usedLibs, openMachine }
    usedLibs = new Map()
    openMachine = machine
    return () => void ({ usedLibs, openMachine } = outer)
  }

  /** What stands for the code of the libs that the patch or the current machine has used so far. */
  function listLibKeys(): number[] {
    return Array.from(usedLibs.keys(), ({ key }) => key)
  }

  /** The object with what a lib exports. Null if there was an error. */
  function checkLibUse({ args, span }: Call): ObjectValue | null {
    const [name] = args
    if (args.length !== 1 || name?.kind !== 'symbol') {
      report(`"useLib" takes the name of a lib in quotes, as in "${libExample}"`, span)
      return null
    }
    const lib = findLib(name.name, openLibs.at(-1) ?? openMachine)
    if (!lib) {
      report(`There is no lib "${name.name}" in the Libs tab`, span)
      return null
    }
    const result = usedLibs.get(lib) ?? openLib(lib, name.name)
    if (!('path' in result)) return result
    reportFailure(result, span)
    return null
  }

  function openLib(lib: ParsedLib, name: string): ObjectValue | Failure {
    const start = openLibs.findIndex((open) => open.name === name && open.isStandard === lib.isStandard)
    // Not kept, because the lib is still being checked.
    if (start >= 0) return createCircle(name, openLibs.slice(start).map(({ name }) => name!))
    const { source, program, diagnostics } = lib
    const scope = program && checkLib(lib, program)
    const error = diagnostics.find(({ severity }) => severity === 'error')
    const result = error ? createFailure(name, source, error) : createExports(program!, scope!)
    usedLibs.set(lib, result)
    return result
  }

  /**
   * Checks the statements of a lib, in the place of what uses it: its constants get into the patch,
   * and so do its functions with each call. Returns the scope with all that it declares.
   */
  function checkLib(lib: ParsedLib, { statements }: Program): Scope {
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
    Object.assign(current, { source: { kind: 'lib', statements, diagnostics: lib.diagnostics }, scope })
    openLibs.push(lib)
    statements.forEach(checkLibStatement)
    openLibs.pop()
    Object.assign(current, { source, scope: outerScope })
    leaveSeeds()
    return scope
  }

  function createExports({ statements }: Program, scope: Scope): ObjectValue {
    const members = new Map<string, Value | null>()
    const privateNames = new Set<string>()
    for (const statement of statements) {
      const isConstant = statement.kind === 'declaration' || statement.kind === 'memberDeclaration'
      // Not there at all, because it cannot be exported either.
      if (isConstant && isFromOtherLib(statement, statements, scope)) continue
      for (const { name } of getDeclarations(statement)) {
        const content = scope.variables.get(name)!.content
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
        if (problem) return rejectDeclaration(statement, problem)
        // The other lib is checked by itself, also whether it has memory.
        if (isLibCall(statement.value)) checkStatement(statement)
        else checkConstant(statement)
        return checkExport(statement)
      }
      case 'assignment':
        if (statement.target.kind === 'namedOutput' || statement.target.name === 'out' || statement.target.name === 'cv') return report('A lib has no outputs. Return the value from a function instead', statement.target.span)
    }
    report('A lib only consists of "fn" and "const". Put this into a function instead', getStart(statement))
  }

  function findDeclarationProblem({ keyword, value }: Declaration | MemberDeclaration): string | null {
    if (value.kind === 'call' && value.name === 'useMachine') return noMachines
    if (value.kind === 'call' && paramCreators.has(value.name)) return value.name === 'createScope' ? noScopes : noParams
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

  function checkExport(statement: Declaration | MemberDeclaration): void {
    const { source, scope } = current
    if (!isExported(statement) || !isFromOtherLib(statement, source.statements, scope)) return
    report('A lib cannot export what it gets from another lib. Export a function or a constant of its own that uses it instead', statement.value.span)
  }

  function countMemory(): number {
    const { states, delays, tables } = current.builder
    return states.length + delays.length + tables.filter(({ isConstant }) => !isConstant).length
  }

  return { checkLib, checkLibUse, listLibKeys, enterMachine }
}

/**
 * Whether a statement of a lib only gives a name to what the lib gets from another one, which stays
 * private to it. Numbers are only values, so a variable of its own can have one. Also false after an error.
 */
function isFromOtherLib(statement: Declaration | MemberDeclaration, statements: readonly Statement[], { variables }: Scope): boolean {
  const contents = getDeclarations(statement).map(({ name }) => variables.get(name)!.content)
  if (contents.includes(null)) return false
  if (contents.some(containsLib)) return true
  const isOwnNumber = statement.kind === 'declaration' && isNumber(contents[0] as Value)
  return !isOwnNumber && isPartOfLib(statement.value, statements)
}

/** Whether a value is a lib or a part of one as it is written, as in "filters.lowpass", also through variables. */
function isPartOfLib(value: Expression, statements: readonly Statement[]): boolean {
  if (value.kind === 'member' || value.kind === 'item') return isPartOfLib(value.receiver, statements)
  if (value.kind !== 'reference') return isLibCall(value)
  const owner = statements.find((statement) => getDeclarations(statement).some(({ name }) => name === value.name))
  return (owner?.kind === 'declaration' || owner?.kind === 'memberDeclaration') && isPartOfLib(owner.value, statements)
}

function isLibCall(value: Expression): value is Call {
  return value.kind === 'call' && value.name === 'useLib'
}

/** Whether something is the object with all exports of a lib, or has one in it. */
function containsLib(content: Variable['content']): boolean {
  if (content?.kind === 'list') return content.items.some(containsLib)
  return content?.kind === 'object' && (content.privateNames !== undefined || [...content.members.values()].some(containsLib))
}

/** Whether a patch or another lib can use what a statement of a lib declares. */
export function isExported(statement: Statement): boolean {
  return 'exportSpan' in statement
}

/** The part of a statement that is enough to mark it. */
function getStart(statement: Statement): Span {
  return statement.kind === 'loop' ? statement.headerSpan : statement.kind === 'if' ? statement.condition.span : statement.span
}
