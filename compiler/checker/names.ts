import type { Span } from '../diagnostics'
import { languageNames } from '../language-names'
import type { Assignment, Expression, Reference } from '../syntax'
import type { Place } from './context'
import { getFileExample, describeIndex, describeKind, describePassed, describePath, describeStoreItem, describeStoreList, getCurveWriteProblem, getMatrixWriteProblem, getTableWriteProblem, getReadExample, readHints, writers } from './messages'
import type { Reporter } from './reporter'
import { type AudioFileList, isFileList, isFromFile, isMemory, isNumber, isParam, isStore, isStoreList, type Scope, type Store, type StoreList, type Value, type Variable } from './values'

/** Well below the number of locals that browsers accept in a function, which is 50000. */
const maxVariables = 10000

export type NameChecker = ReturnType<typeof createNameChecker>

/** Creates what looks up names, and checks whether they can be used as they are. */
export function createNameChecker(current: Place, { report, reportUse }: Reporter) {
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

  /** Also for one that the call of a machine sets. */
  function isAnyParam(content: Variable['content'] | undefined): boolean {
    return isParam(content) || (!!content && current.paramLocals.has(content))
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

  /** With a hint for what to do about a name of the language. */
  function checkNewName(name: string, nameSpan: Span, hint = ''): void {
    if (languageNames.has(name)) {
      report(`"${name}" is part of the language, so it cannot be declared${hint}`, nameSpan)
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
    if (index && !isStoreList(content) && !isFileList(content)) {
      // What an argument stands for can be a list as well.
      const canBeList = content?.kind === 'list' || (role === 'argument' && content !== null && !isStore(content) && isNumber(content))
      if (content?.kind === 'table') {
        const position = describeIndex(index)
        const write = content.setBy !== 'patch' ? '' : `, and written with "${name}.write(${position}, 1);"`
        const problem = isAssigned && content.setBy !== 'patch' ? getTableWriteProblem(content, name) : `"${name}" is a table, not a list. Its items are read with "${name}.read(${position})"${write}`
        reportUse(problem, span)
        return null
      }
      const kind = isStore(content) ? `a ${content.kind}` : content ? describeKind(content) : 'a variable'
      // Only a call can show that an argument is a zbuf or the like.
      if (canBeList) report('An item of a list cannot be assigned, because a list never changes', span)
      else if (content?.kind === 'object') report('A member cannot be assigned, because an object never changes', span)
      else reportUse(`"${name}" is ${kind}, not a list, so it has no items`, span)
      return null
    }
    if (isOutside && isMemory(content)) {
      reportUse(`"${name}" is ${describePassed(content)} outside of the function, which cannot use it. Pass it in as an argument instead`, span)
      return null
    }
    if (isMemory(content) && content.oversampling !== current.oversampling && !isReadable(content)) {
      const [subject, advice] = isStoreList(content) || isFileList(content) ? ['them', 'Read them'] : ['it', 'Read it']
      reportUse(
        `"${name}" is ${describePassed(content)} outside of the "oversample", which runs several times per sample and cannot use ${subject}. ${advice} above, into a variable, or create ${subject} inside`,
        span,
      )
      return null
    }
    if (isOutside && role === 'let' && content && !isAnyParam(content)) {
      const problem = isAssigned ? 'change it. Return the new value instead' : 'read it. Pass it in as an argument instead'
      report(`"${name}" is declared with let outside of the function, which cannot ${problem}`, span)
      return null
    }
    return variable
  }

  /** Whether memory from outside of an `oversample` can be used there, because its value does not depend on when that happens. */
  function isReadable(memory: Store | StoreList | AudioFileList): boolean {
    if (isFileList(memory)) return true
    const kind = isStoreList(memory) ? memory.itemKind : memory.kind
    // Of what a scope is given there, it shows the last step.
    return kind === 'scope' || kind === 'table' || kind === 'matrix' || kind === 'curve'
  }

  /** Null if there was an error. */
  function checkVariableRead(reference: Reference): Value | null {
    const variable = checkVariable(reference)
    if (!variable) return null
    variable.isUsed = true
    const { content } = variable
    if (content?.kind === 'function' && !current.callSpan) content.checked.isPassed = true
    if (isStore(content)) reportStoreValue(content.kind, reference.name, reference.span)
    else if (isStoreList(content)) reportStoreListValue(content, reference)
    else if (isFileList(content)) reportFileListValue(reference)
    else return content
    return null
  }

  /** Reports a store in the place of a value. */
  function reportStoreValue(kind: Store['kind'], path: string, span: Span): void {
    reportUse(`"${path}" is a ${kind}, not a number. ${readHints[kind]} "${getReadExample(kind, path)}"`, span)
  }

  /** Like `reportStoreValue`, for a list of stores. Its items are not read by themselves either. */
  function reportStoreListValue(list: StoreList, { name, span }: Reference): void {
    reportUse(`"${name}" is ${describeStoreList(list)}, which can only be used through its items, as in "${getReadExample(list.itemKind, describeStoreItem(list, name))}"`, span)
  }

  /** The same for a list of audio files, or for one of them. */
  function reportFileListValue({ name, index, span }: Reference): void {
    reportUse(`"${index ? `${name}[${describeIndex(index)}]` : name}" is ${index ? 'an audio file' : 'a list of audio files'}, which can only be used through its sides, as in "${getFileExample(name)}"`, span)
  }

  /**
   * Whether an expression stands for memory where that cannot be used, which is reported then. The
   * message gets how to name it, and an example of a value that is read from it.
   */
  function rejectMemory(expression: Expression, getMessage: (memory: string, example: string) => string): boolean {
    if (expression.kind !== 'reference') return false
    const { variable, isOutside } = findVariable(expression.name)
    const content = variable?.content
    // What cannot be used at all is reported when it is read.
    if (isOutside || !isMemory(content) || (isStore(content) && expression.index)) return false
    const path = describePath(expression)!
    if (content.kind === 'scope') reportUse(`"${path}" is a scope, which can only be written, or passed to a function as an argument of its own`, expression.span)
    else if (isFileList(content)) reportUse(getMessage(expression.index ? 'an audio file' : 'a list of audio files', getFileExample(expression.name)), expression.span)
    else if (isStore(content)) reportUse(getMessage(`a ${content.kind}`, getReadExample(content.kind, path)), expression.span)
    else if (expression.index) reportUse(getMessage(`a ${content.itemKind}`, getReadExample(content.itemKind, path)), expression.span)
    else reportUse(getMessage(describeStoreList(content), getReadExample(content.itemKind, describeStoreItem(content, path))), expression.span)
    return true
  }

  /** The variable that an assignment changes. Null if there was an error. */
  function checkAssignedVariable(target: Reference, operator: Assignment['operator']): Variable | null {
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
    if (isAnyParam(variable?.content)) {
      report(`"${target.name}" is a param, so it cannot be assigned`, target.span)
      return null
    }
    const content = variable?.content
    if (isFileList(content) || (isStoreList(content) && isFromFile(content))) {
      report(getTableWriteProblem({ setBy: 'file' }, target.name), target.span)
      return null
    }
    if (isStoreList(content) && !target.index) {
      const { itemKind } = content
      const { method, example } = writers[itemKind]
      report(`"${target.name}" is a list of ${itemKind}s, so it cannot be assigned. Write to one of its items, as in "${describeStoreItem(content, target.name)}.${method}(${example});"`, target.span)
      return null
    }
    if (content?.kind === 'table' && content.setBy !== 'patch') {
      report(getTableWriteProblem(content, target.name), target.span)
      return null
    }
    if (content?.kind === 'matrix') {
      report(getMatrixWriteProblem(target.name), target.span)
      return null
    }
    if (content?.kind === 'curve') {
      report(getCurveWriteProblem(target.name), target.span)
      return null
    }
    if (content?.kind === 'scope') {
      report(`"${target.name}" is a scope, so it cannot be assigned, only written, as in "${getReadExample('scope', target.name)}"`, target.span)
      return null
    }
    if (isStore(content) || isStoreList(content)) {
      const kind = isStore(content) ? content.kind : content.itemKind
      const path = describePath(target)
      const { method, done, example } = writers[kind]
      const value = operator && kind === 'zbuf' ? `${path}.read() ${operator} 1` : example
      report(`"${path}" is a ${kind}, so it cannot be assigned, only ${done}, as in "${path}.${method}(${value});"`, target.span)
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

  return { findVariable, findFunctionsAround, isFunctionAround, checkNewName, checkVariable, checkVariableRead, reportStoreValue, reportFileListValue, rejectMemory, checkAssignedVariable }
}
