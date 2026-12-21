import type { Memory } from '../../runtime/memory'
import { isFixed } from '../constants'
import type { IrExpression } from '../ir'
import { curveExample, curveName, describeCount, findCountProblem, findCurveProblem } from '../language-functions'
import { creators, languageNames } from '../language-names'
import type { AnyCall, Call, MethodCall } from '../syntax'
import type { CodeChecker, Place } from './context'
import { countRequired } from './declarations'
import type { FunctionChecker } from './functions'
import {
  describeArgumentCount,
  describeCallee,
  describeKind,
  describeScope,
  getCallExample,
  getNoCallHint,
  writers,
} from './messages'
import type { NameChecker } from './names'
import { getOptionInfo, type ObjectChecker } from './objects'
import type { OwnerChecker } from './owners'
import type { Reporter } from './reporter'
import type { SeedTracker } from './seeds'
import type { StoreChecker } from './stores'
import type { ValueTracker } from './value-tracker'
import {
  canBeFunction,
  findLanguageFunction,
  isComplete,
  isFunction,
  isStore,
  isStoreList,
  valueNames,
  type FunctionValue,
  type LanguageFunctionValue,
  type PatchFunction,
  type Store,
  type Value,
} from './values'

export type CallChecker = ReturnType<typeof createCallChecker>

/** Creates what checks calls, of functions as well as of methods. */
export function createCallChecker(
  current: Place,
  { report, reportMismatch, reportInCall }: Reporter,
  { createUnknown, findUnknown, findKind, shareValue, combinePassConstants, isUndecided }: ValueTracker,
  { findVariable, isFunctionAround }: NameChecker,
  { checkOwner }: OwnerChecker,
  { findMember, checkOptions }: ObjectChecker,
  { checkStoreStatement }: StoreChecker,
  { getSeed }: SeedTracker,
  { insertBody, findCaller }: FunctionChecker,
  { checkValue, checkExpression }: CodeChecker,
) {
  /** A call that is used as a value. Null if there was an error. */
  function checkCall(call: Call): Value | null {
    const callee = findCallee(call)
    return callee ? checkValueCall(callee, call) : checkArguments(call)
  }

  /** A call of the member of an object that is used as a value. Null if there was an error, such as in the member. */
  function checkMemberCall(member: Value | null, call: MethodCall): Value | null {
    if (member) return checkValueCall(member, call)
    call.args.forEach(checkExpression)
    return null
  }

  function checkCallStatement(call: AnyCall): void {
    const callee = call.kind === 'call' ? findCallee(call) : call.kind === 'resultCall' ? checkValue(call.callee) : checkReceiver(call)
    if (call.kind === 'methodCall' && isStore(callee)) return checkStoreStatement(callee, call)
    if (call.kind === 'methodCall' && !callee) return call.args.forEach((arg) => void checkExpression(arg))
    if (callee && !isStore(callee)) {
      if (!isFunction(callee) && !canBeFunction(findUnknown(callee))) return void checkValueCall(callee, call)
      const path = describeCallee(call)
      const example = isFunction(callee) ? getCallExample(callee, path) : `${path}(...)`
      report(`${path === null ? 'This call' : `"${path}"`} has no effect as a statement, only as a value, as in "out[0] = ${example};"`, call.span)
    }
    checkArguments(call)
  }

  /** What a name stands for that is called. Null if there was an error. */
  function findCallee(call: Call): Value | null {
    const languageFunction = findLanguageFunction(call.name)
    if (languageFunction) return languageFunction
    const { variable } = findVariable(call.name)
    if (!variable || isStore(variable.content) || isStoreList(variable.content)) {
      reportCall(call)
      return null
    }
    variable.isUsed = true
    return variable.content
  }

  /** The zbuf, delay, timer or table whose method is called, or the member of an object. Null if there was an error. */
  function checkReceiver({ receiver, method, methodSpan }: MethodCall): Store | Value | null {
    const name = receiver.kind === 'reference' ? receiver.name : null
    const noMethods = name === null ? 'Only a zbuf, a delay, a timer or a table has methods' : `"${name}" is not a zbuf, a delay, a timer or a table, so it has no methods`
    if (receiver.kind === 'reference' && languageNames.has(receiver.name)) {
      report(noMethods, receiver.span)
      return null
    }
    const owner = checkOwner(receiver)
    if (!owner) return null
    if (isStore(owner)) {
      const writer = writers[owner.kind].method
      if (method === 'read' || method === writer) return owner
      if (method === 'length') return findMember(owner, receiver, method, methodSpan)
      report(`Unknown method "${method}". A ${owner.kind} has "read" and "${writer}"`, methodSpan)
      return null
    }
    if (isStoreList(owner)) return findMember(owner, receiver, method, methodSpan)
    // What an argument turns out to be can only be wrong in a call.
    if (current.callSpan || owner.kind === 'object' || owner.kind === 'list' || findUnknown(owner)) return findMember(owner, receiver, method, methodSpan)
    report(noMethods, receiver.span)
    return null
  }

  /** For a call that has an error already. */
  function checkArguments({ args }: AnyCall): null {
    args.forEach(checkValue)
    return null
  }

  /** Null if there was an error. */
  function checkValueCall(callee: Value, call: AnyCall): Value | null {
    if (callee.kind === 'languageFunction') return checkLanguageFunctionCall(callee, call)
    if (callee.kind === 'function') return checkPatchFunctionCall(callee, call)
    const unknown = findUnknown(callee)
    if (unknown && canBeFunction(unknown)) {
      unknown.use = 'function'
      checkArguments(call)
      return createUnknown()
    }
    const path = describeCallee(call)
    const subject = path === null ? 'This' : `"${path}"`
    const hint = path === null || current.callSpan ? '' : getNoCallHint(findKind(callee), call.args.length, path)
    reportMismatch(`${subject} is ${unknown ? `also used as ${valueNames[unknown.use!]}` : describeKind(callee)}, so it cannot be called${hint}`, call.span)
    return checkArguments(call)
  }

  /** Null if there was an error. */
  function checkPatchFunctionCall(callee: PatchFunction, call: AnyCall): Value | null {
    const { declaration, checked } = callee
    const { args, span } = call
    const isCountRight = args.length >= countRequired(declaration) && args.length <= declaration.args.length
    if (!isCountRight) reportCount(callee, call, describeArgumentCount(declaration))
    const values = args.map(checkValue)
    if (!isCountRight) return null
    const path = describeCallee(call)
    const areOptionsRight = args.map((arg, i) => {
      const argument = declaration.args[i]!
      const value = values[i]
      if (argument.kind === 'name' || !value) return true
      return checkOptions(path ?? 'the function', argument.options.map(getOptionInfo), value, arg)
    })
    if (checked.hasErrors || !values.every(isComplete) || areOptionsRight.includes(false)) return null
    return insertBody(callee, values, span)
  }

  /** Null if there was an error. */
  function checkLanguageFunctionCall(callee: LanguageFunctionValue, call: AnyCall): IrExpression | null {
    const { name, languageFunction } = callee
    const { args } = call
    const problem = findCountProblem(languageFunction.count, args.length)
    if (problem) reportCount(callee, call, problem.expected, problem.hint)
    const amounts = new Map<number, IrExpression>()
    const values = args.map((arg, i) => {
      if (name !== 'segments' || arg.kind !== 'call' || arg.name !== curveName) return checkExpression(arg)
      // With values missing, what this one was meant to be is unknown.
      const misplaced = problem ? null : findCurveProblem(i)
      if (misplaced) report(misplaced, arg.span)
      const curve = checkCurve(arg)
      if (curve) amounts.set(i, curve.amount)
      return curve && !misplaced ? curve.level : null
    })
    if (problem || !values.every((value) => value !== null)) return null
    const { fixed } = languageFunction
    const timing = fixed && values[fixed.index]!
    if (timing && !isFixed(timing) && !isUndecided(timing)) {
      const reason = 'so it cannot depend on inputs, params, zbufs, delays, timers, tables or "let" variables'
      reportInCall('does not fit', `${fixed.name} has to be fixed once the patch starts, ${reason}`, args[fixed.index]!.span)
      return null
    }
    return combinePassConstants(languageFunction.translate(values, shareValue, amounts, memory), ...values)
  }

  /** What a call of a function with memory keeps, in the block where it stands, so that it stands still while that does not run. */
  const memory: Memory = {
    createState(initial) {
      const { builder } = current
      const state = builder.addState(initial)
      return {
        read: { kind: 'state', type: 'sample', state },
        write: (value) => void builder.block.body.push({ kind: 'setState', state, value }),
      }
    },
    getSeed,
  }

  /** Null if there was an error. */
  function checkCurve({ args, span }: Call): { level: IrExpression; amount: IrExpression } | null {
    if (args.length !== 2) report(`"${curveName}" takes two values, a level and an amount, as in "${curveName}(0, 5)"`, span)
    const [level, amount] = args.map(checkExpression)
    return args.length === 2 && level && amount ? { level, amount } : null
  }

  /** Reports a call with the wrong number of values. If the function was passed in, where that happened. */
  function reportCount(callee: FunctionValue, call: AnyCall, expected: string, hint = ''): void {
    const path = describeCallee(call)
    const subject = path === null ? 'This function' : `"${path}"`
    if (!current.callSpan) return report(`${subject} takes ${expected}, as in "${getCallExample(callee, path)}"${hint}`, call.span)
    const name = callee.name === null || callee.name === path ? 'the function' : `"${callee.name}"`
    reportMismatch(`${subject} is called with ${describeCount(call.args.length)}, but ${name} takes ${expected}, as in "${getCallExample(callee, callee.name)}"${hint}`, call.span)
  }

  /** Reports a call of something that is not a function. */
  function reportCall({ name, span }: Call): void {
    const example = creators.get(name)
    const { variable, isDeclared } = findVariable(name)
    const isInFunction = current.scope.declaration !== null
    const caller = variable ? undefined : findCaller(name)
    if (name === curveName) {
      report(`"${name}" bends a segment, so it can only be a level of "segments", as in "${curveExample}"`, span)
    } else if (name === 'createParam' && isInFunction) {
      report(`A function cannot create a param. Create it above ${describeScope(current.scope)}, which can then read it, or pass it in as an argument`, span)
    } else if (name === 'createParam' && current.scope.block) {
      const [owner, place] = current.scope.block === 'loop' ? ['A loop', 'loop'] : ['A branch of an "if"', '"if"']
      report(`${owner} cannot create a param. Create it above the ${place}, which can then read it`, span)
    } else if (example) {
      report(`"${name}" has to be the whole value of a declaration, as in "${example}"`, span)
    } else if (isDeclared && !variable && isFunctionAround(name)) {
      report(`"${name}" cannot call itself`, span)
    } else if (caller) {
      report(`"${caller}" cannot call "${name}", because "${name}" calls "${caller}", and a function cannot call itself, not even through others`, span)
    } else if (isDeclared && !variable) {
      report(`"${name}" is called before its declaration. Declare it further up`, span)
    } else {
      const known = languageNames.has(name) || isDeclared
      report(known ? `"${name}" is not a function` : `Unknown function "${name}"`, span)
    }
  }

  return { checkCall, checkMemberCall, checkCallStatement, checkReceiver, checkValueCall, checkArguments }
}
