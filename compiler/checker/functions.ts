import type { Span } from '../diagnostics'
import { PatchBuilder } from '../patch-builder'
import type { FunctionDeclaration, FunctionNode, Option } from '../syntax'
import type { BranchChecker } from './branches'
import type { CodeChecker, Place } from './context'
import { findArgumentNames, findCalledNames, findDeclaredNames } from './declarations'
import type { GrowthChecker } from './growth'
import type { MemoryArgumentChecker } from './memory-arguments'
import type { NameChecker } from './names'
import type { Reporter } from './reporter'
import { containsReturn, givesValue, type ReturnChecker } from './returns'
import type { SeedTracker } from './seeds'
import type { ValueTracker } from './value-tracker'
import {
  isMemory,
  isNumber,
  nameValue,
  type CallResult,
  type CheckedFunction,
  type PassedValue,
  type PatchFunction,
  type UnknownValue,
  type Value,
  type Variable,
} from './values'

/**
 * How deeply expressions can be nested across the functions and machines that call each other, which keeps the
 * stack from overflowing. Most of it is needed if every level is a call, see `stack.test.ts`.
 */
export const maxDepth = 400

/** For a call with an error. */
export const failedCall: CallResult = { value: null, givesValue: null }

export type FunctionChecker = ReturnType<typeof createFunctionChecker>

/** Creates what checks the functions of the patch by themselves, and inserts their bodies where they are called. */
export function createFunctionChecker(
  current: Place,
  { report, reportMismatch }: Reporter,
  { createUnknown, findUnknown, useMember, findKind, shareValue, settleValue }: ValueTracker,
  { checkNewName, findFunctionsAround }: NameChecker,
  { findMisfit }: MemoryArgumentChecker,
  { isTooLarge, countCheck, reportDepth, reportCallGrowth }: GrowthChecker,
  { nameStatement, enterCall, enterAlone }: SeedTracker,
  { createReturns, rejectReturnedMemory, getResult, checkEnd }: ReturnChecker,
  { checkStatements }: BranchChecker,
  { checkValue, checkResult, checkStatement }: CodeChecker,
) {
  /** Every function, once it was checked by itself. */
  const checkedFunctions = new Map<FunctionNode, CheckedFunction>()
  const earlyReturns = new Map<FunctionNode, boolean>()
  /** The functions whose bodies are being inserted, each called by the one before. */
  const insertions: PatchFunction[] = []

  /** Null if there was an error. */
  function createFunction(declaration: FunctionNode): PatchFunction | null {
    // A body that is inserted only contains functions that were checked together with it.
    const checked = checkedFunctions.get(declaration) ?? (current.callSpan ? null : countCheck(() => checkAlone(declaration)))
    return checked && { kind: 'function', name: declaration.name, declaration, parent: current.scope, checked }
  }

  /**
   * Checks a function by itself, whether it is called or not. This finds all errors that do not
   * depend on a call. Whatever could be fixed in some call counts as `undecided` here.
   */
  function checkAlone(declaration: FunctionNode): CheckedFunction {
    const { name, args, body } = declaration
    const [errorCount, functionCount] = [current.source.diagnostics.length, checkedFunctions.size]
    const { builder, scope, depth, deepest, changesArguments } = current
    const outer = { builder, scope, depth, deepest, changesArguments }
    const leaveSeeds = enterAlone()
    current.builder = new PatchBuilder()
    current.changesArguments = false
    current.scope = {
      parent: outer.scope,
      block: null,
      declaration,
      name,
      variables: new Map(),
      declaredNames: new Set([...findArgumentNames(declaration).map(({ name }) => name), ...findDeclaredNames(body.statements)]),
    }
    // The depth goes on from that of the code around, because the stack does too.
    current.deepest = outer.depth
    for (const argument of args) {
      if (argument.kind === 'options') argument.options.forEach((option, i) => checkOption(option, argument.options.slice(0, i)))
      else declareArgument(argument.name, argument.span)
    }
    const result = checkBody(declaration)
    const checked: CheckedFunction = {
      scope: current.scope,
      depth: current.deepest - outer.depth,
      hasErrors: current.source.diagnostics.length > errorCount,
      givesValue: result.givesValue,
      changesArguments: current.changesArguments,
      hasFunctions: checkedFunctions.size > functionCount,
      isPassed: false,
    }
    checkedFunctions.set(declaration, checked)
    Object.assign(current, outer)
    leaveSeeds()
    return checked
  }

  /** Declares what stands for an argument while the function is checked by itself. */
  function declareArgument(name: string, span: Span, hint = ''): UnknownValue {
    checkNewName(name, span, hint)
    const content = createUnknown()
    current.scope.variables.set(name, { role: 'argument', content, isUsed: false })
    return findUnknown(content)!
  }

  function checkOption({ name, nameSpan, key, keySpan, fallback }: Option, before: Option[]): void {
    // If the names are equal too, that is reported for them.
    if (before.some((option) => option.key === key && option.name !== name)) report(`"${key}" is already an option`, keySpan)
    // Before the variable exists, because the default cannot use it.
    const value = fallback && checkValue(fallback)
    const option = declareArgument(name, nameSpan, name === key ? `. Give it another name inside of the function, as in "{ ${key}: value }"` : '')
    // What the function does with it has to work for the default too.
    if (value) option.use = findKind(value)
  }

  function checkBody(declaration: FunctionNode): CallResult {
    const { statements, isShort } = declaration.body
    const last = statements.at(-1)
    const { returns } = current
    current.returns = createReturns()
    let result: CallResult
    if (last?.kind === 'return' && !hasEarlyReturn(declaration)) {
      // Needs less of the stack, which matters for functions that call each other.
      for (const statement of statements) if (statement !== last) checkStatement(statement)
      nameStatement(last)
      const value = last.value && !rejectReturnedMemory(last.value) ? last.value : null
      result = isShort && value ? checkResult(value) : { value: value && checkValue(value), givesValue: givesValue(declaration) }
    } else {
      checkStatements(statements)
      checkEnd(declaration)
      result = { value: getResult(current.returns), givesValue: givesValue(declaration) }
    }
    current.returns = returns
    return result
  }

  /** Whether a function has a `return` before its last statement. */
  function hasEarlyReturn(declaration: FunctionNode): boolean {
    const known = earlyReturns.get(declaration)
    if (known !== undefined) return known
    const result = declaration.body.statements.slice(0, -1).some(containsReturn)
    earlyReturns.set(declaration, result)
    return result
  }

  /** Translates the body of a function for one call, with the right number of values. */
  function insertBody(patchFunction: PatchFunction, values: PassedValue[], span: Span): CallResult {
    const { name, declaration, parent, checked } = patchFunction
    const isTooDeep = current.depth + checked.depth > maxDepth
    if (isTooDeep || isTooLarge()) {
      if (isTooDeep) reportDepth(span, findRecursionProblem(patchFunction))
      else reportCallGrowth(span)
      return failedCall
    }
    const [outerScope, outerCallSpan] = [current.scope, current.callSpan]
    const variables = new Map<string, Variable>()
    // The defaults of options belong to the function too.
    current.scope = { parent, block: null, declaration, name, variables, declaredNames: checked.scope.declaredNames }
    current.callSpan ??= span
    const leaveSeeds = enterCall()
    insertions.push(patchFunction)
    let isFitting = true
    const declareArgument = (name: string, value: PassedValue | null) => {
      const misfit = value && findMisfit(name, findUnknown(checked.scope.variables.get(name)!.content as Value)!, value)
      if (misfit) {
        reportMismatch(misfit, span)
        isFitting = false
      }
      variables.set(name, { role: 'argument', content: value && prepareArgument(value, name, checked), isUsed: false })
    }
    for (const [i, argument] of declaration.args.entries()) {
      if (argument.kind === 'name') {
        declareArgument(argument.name, values[i]!)
        continue
      }
      for (const option of argument.options) declareArgument(option.name, findOption(option, values[i] as Value | undefined))
    }
    const { value, givesValue } = isFitting ? checkBody(declaration) : failedCall
    leaveSeeds()
    insertions.pop()
    current.scope = outerScope
    current.callSpan = outerCallSpan
    // Shared, so that functions that call others do not become a deeply nested expression.
    return { value: value && shareArgument(value), givesValue }
  }

  /** What the body of a function has under the name of an argument. Memory stays the same, so that it belongs to where it was created. */
  function prepareArgument(value: PassedValue, name: string, { hasFunctions }: CheckedFunction): PassedValue {
    if (isMemory(value)) return value
    // A function can be called once the variable that an argument stands for has changed.
    return nameValue(hasFunctions ? settleValue(value) : shareArgument(value), name)
  }

  /** The value of an option in a call. Null if there was an error. The options can be left out if all of them have a default. */
  function findOption({ key, fallback }: Option, options: Value | undefined): Value | null {
    if (options && options.kind !== 'object') return useMember(findUnknown(options)!, key)
    return options?.members.get(key) ?? (fallback && checkValue(fallback))
  }

  /** Nothing in the body of a function can change a variable outside, so what is shared stays valid until its end. */
  function shareArgument(value: Value): Value {
    return isNumber(value) ? shareValue(value) : value
  }

  /** What to report if the bodies being inserted would go on without end. Null if they are only nested too deeply. */
  function findRecursionProblem(next: PatchFunction): string | null {
    const isNext = ({ declaration, parent }: PatchFunction) => declaration === next.declaration && parent === next.parent
    const start = insertions.findLastIndex(isNext)
    if (start < 0) return null
    const names = [...insertions.slice(start), next].map(({ name }) => (name === null ? 'a function without a name' : `"${name}"`))
    const chain = names.length === 2 ? `${names[0]} calls itself` : names.slice(1).map((name, i) => `${names[i]} calls ${name}`).join(', and ')
    return `This call would go on without end, because ${chain}. A function cannot call itself, not even through one that it is given`
  }

  /** The function around this point that the one with this name calls, directly or through others. */
  function findCaller(name: string): string | undefined {
    const declarations = new Map(
      current.source.statements.flatMap((statement) => (statement.kind === 'function' ? [[statement.name, statement]] : [])),
    )
    const declaration = declarations.get(name)
    return declaration && findFunctionsAround().find((caller) => callsFunction(declaration, caller, declarations))
  }

  /** Whether a function calls another one, directly or through others. */
  function callsFunction(declaration: FunctionDeclaration, name: string, declarations: ReadonlyMap<string, FunctionDeclaration>): boolean {
    const reached = new Set([declaration])
    // Goes on with the declarations that are added on the way.
    for (const next of reached) {
      for (const called of findCalledNames(next)) {
        if (called === name) return true
        const calledDeclaration = declarations.get(called)
        if (calledDeclaration) reached.add(calledDeclaration)
      }
    }
    return false
  }

  return { checkedFunctions, createFunction, insertBody, findCaller }
}
