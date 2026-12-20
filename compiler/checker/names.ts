import type { Span } from '../diagnostics'
import { languageNames } from '../language-names'
import type { Assignment, Reference } from '../syntax'
import type { Place } from './context'
import { describeKind, getReadExample, readHints, writers } from './messages'
import type { Reporter } from './reporter'
import { isNumber, isParam, isStore, type Scope, type Store, type Value, type Variable } from './values'

/** Well below the number of locals that browsers accept in a function, which is 50000. */
const maxVariables = 10000

export type NameChecker = ReturnType<typeof createNameChecker>

/** Creates what looks up names, and checks whether they can be used as they are. */
export function createNameChecker(current: Place, { report }: Reporter) {
  /** The variable that a name stands for at this point, and whether the name is declared at all. */
  function findVariable(name: string): { variable: Variable | null; isDeclared: boolean; isOutside: boolean } {
    let isOutside = false
    for (let scope: Scope | null = current.scope; scope; scope = scope.parent) {
      const variable = scope.variables.get(name) ?? null
      if (variable || scope.declaredNames.has(name)) return { variable, isDeclared: true, isOutside }
      // A loop or a branch is no border, only a function is.
      if (!scope.block) isOutside = true
    }
    return { variable: null, isDeclared: false, isOutside: false }
  }

  /** The names of the functions that contain this point. */
  function findFunctionsAround(): string[] {
    const names: string[] = []
    for (let scope: Scope | null = current.scope; scope; scope = scope.parent) if (scope.name !== null) names.push(scope.name)
    return names
  }

  /** Whether a name is that of a function around this point, which does not exist before its end. */
  function isFunctionAround(name: string): boolean {
    return findFunctionsAround().includes(name)
  }

  function checkNewName(name: string, nameSpan: Span): void {
    if (languageNames.has(name)) {
      report(`"${name}" is part of the language, so it cannot be declared`, nameSpan)
    } else if (current.scope.variables.has(name)) {
      report(`"${name}" is already declared`, nameSpan)
    } else if (current.scope.variables.size === maxVariables) {
      report(`A patch can have up to ${maxVariables} variables`, nameSpan)
    }
  }

  /** The variable that a reference stands for. Null if there was an error. */
  function checkVariable({ name, index, span }: Reference, isAssigned = false): Variable | null {
    const { variable, isDeclared, isOutside } = findVariable(name)
    if (!variable) {
      const problem = isFunctionAround(name) ? `"${name}" cannot use itself` : `"${name}" is used before its declaration`
      report(isDeclared ? problem : `Unknown name "${name}"`, span)
      return null
    }
    const { content, role } = variable
    if (index) {
      // What an argument stands for can be a list as well.
      const canBeList = content?.kind === 'list' || (role === 'argument' && content !== null && !isStore(content) && isNumber(content))
      const kind = isStore(content) ? `a ${content.kind}` : content ? describeKind(content) : 'a variable'
      report(canBeList ? 'An item of a list cannot be assigned, because a list never changes' : `"${name}" is ${kind}, not a list, so it has no items`, span)
      return null
    }
    if (isOutside && isStore(content)) {
      const { kind } = content
      report(`"${name}" is a ${kind} outside of the function, which cannot use it. Create a ${kind} inside, or pass in a value that "${name}" reads`, span)
      return null
    }
    if (isOutside && role === 'let' && content && !isParam(content)) {
      const problem = isAssigned ? 'change it. Return the new value instead' : 'read it. Pass it in as an argument instead'
      report(`"${name}" is declared with let outside of the function, which cannot ${problem}`, span)
      return null
    }
    return variable
  }

  /** Null if there was an error. */
  function checkVariableRead(reference: Reference): Value | null {
    const variable = checkVariable(reference)
    if (!variable) return null
    variable.isUsed = true
    const { content } = variable
    if (content?.kind === 'function' && !current.callSpan) content.checked.isPassed = true
    if (!isStore(content)) return content
    reportStoreValue(content, reference.name, reference.span)
    return null
  }

  /** Reports a store in the place of a value. */
  function reportStoreValue(store: Store, path: string, span: Span): void {
    const { kind } = store
    report(`"${path}" is a ${kind}, not a number. ${readHints[kind]} "${getReadExample(store, path)}"`, span)
  }

  /** The variable that an assignment changes. Null if there was an error. */
  function checkAssignedVariable({ target, operator }: Assignment): Variable | null {
    if (languageNames.has(target.name)) {
      report(`"${target.name}" is part of the language, so it cannot be assigned`, target.span)
      return null
    }
    const variable = checkVariable(target, true)
    if (variable?.role === 'argument') {
      report(`"${target.name}" is an argument, so it cannot be assigned. Declare a variable for the new value, as in "let next = ${target.name};"`, target.span)
      return null
    }
    if (variable?.role === 'counter') {
      report(`"${target.name}" counts the passes of the loop, so it cannot be changed inside of it. Declare a variable for another value, as in "let next = ${target.name};"`, target.span)
      return null
    }
    if (isParam(variable?.content)) {
      report(`"${target.name}" is a param, so it cannot be assigned`, target.span)
      return null
    }
    if (isStore(variable?.content)) {
      const { kind, name } = variable.content
      const { method, done, example } = writers[kind]
      const value = operator && kind === 'zbuf' ? `${name}.read() ${operator} 1` : example
      report(`"${name}" is a ${kind}, so it cannot be assigned, only ${done}, as in "${name}.${method}(${value});"`, target.span)
      return null
    }
    if (variable?.role === 'function') {
      report(`"${target.name}" is a function, so it cannot be assigned`, target.span)
      return null
    }
    if (variable?.role === 'const') {
      report(`"${target.name}" is declared with const, so it cannot be assigned again`, target.span)
      return null
    }
    return variable
  }

  return { findVariable, findFunctionsAround, isFunctionAround, checkNewName, checkVariable, checkVariableRead, reportStoreValue, checkAssignedVariable }
}
