import type { Memory } from '../../runtime/memory'
import { isFixed } from '../constants'
import type { Span } from '../diagnostics'
import type { IrExpression } from '../ir'
import { curveExample, curveName, describeCount, findCountProblem, findCurveProblem } from '../language-functions'
import { creators, languageNames, panelExample, panelName, paramCreators } from '../language-names'
import type { State } from '../patch-builder'
import type { AnyCall, Call, Expression, MethodCall } from '../syntax'
import type { CodeChecker, Place } from './context'
import type { CrossfadeChecker } from './crossfades'
import type { CurveChecker } from './curves'
import { countRequired } from './declarations'
import { failedCall, type FunctionChecker } from './functions'
import { noMachines, noParams, noScopes } from './libs'
import type { MachineChecker } from './machines'
import type { MemoryArgumentChecker } from './memory-arguments'
import {
  describeArgumentCount,
  describeCallee,
  describeKind,
  describePath,
  describeScope,
  describeUse,
  getCallExample,
  getNoCallHint,
  getReadExample,
  showMethod,
  writers,
} from './messages'
import type { NameChecker } from './names'
import { getOptionInfo, type ObjectChecker } from './objects'
import type { OwnerChecker } from './owners'
import type { MakeListChecker } from './make-list'
import type { MatrixChecker } from './matrices'
import type { Reporter } from './reporter'
import type { ScopeChecker } from './scopes'
import { getBinSeed, type SeedTracker } from './seeds'
import type { SignalTracker } from './signals'
import type { SpectralChecker } from './spectral'
import type { StoreChecker } from './stores'
import type { ValueTracker } from './value-tracker'
import {
  canBeFunction,
  findLanguageFunction,
  isComplete,
  isFileList,
  isMemory,
  isStore,
  isStoreList,
  type CallResult,
  type Curve,
  type FunctionValue,
  type LanguageFunctionValue,
  type Matrix,
  type PassedValue,
  type PatchFunction,
  type Scope,
  type Store,
  type UnknownValue,
  type Value,
} from './values'

/** What a call stands for, which decides whether it has to give a value. After the arrow of a function, it can be either. */
type CallUse = 'value' | 'statement' | 'either'

/** How messages name what a scope belongs to, by itself and as a place. */
const blockNames: Record<NonNullable<Scope['block']>, [owner: string, place: string]> = {
  loop: ['A loop', 'loop'],
  branch: ['A branch of an "if"', '"if"'],
  oversample: ['An "oversample"', '"oversample"'],
}

export type CallChecker = ReturnType<typeof createCallChecker>

/** Creates what checks calls, of functions as well as of methods. */
export function createCallChecker(
  current: Place,
  { report, reportUse, reportMismatch, reportInCall }: Reporter,
  { createUnknown, findUnknown, useMember, findKind, shareValue, combinePassConstants, createPassConstant, isUndecided }: ValueTracker,
  { findVariable, isFunctionAround }: NameChecker,
  { checkOwner }: OwnerChecker,
  { findMember, checkOptions }: ObjectChecker,
  { checkStoreRead, checkStoreStatement }: StoreChecker,
  { checkMethod }: MemoryArgumentChecker,
  { getSampleRate }: SignalTracker,
  { getSeed }: SeedTracker,
  { insertBody, findCaller }: FunctionChecker,
  { checkCrossfade }: CrossfadeChecker,
  { checkMakeList }: MakeListChecker,
  { checkSpectral }: SpectralChecker,
  { checkMatrixCall }: MatrixChecker,
  { checkCurveRead }: CurveChecker,
  { checkScopeWrite, rejectValue, checkShow }: ScopeChecker,
  { checkMachineCall }: MachineChecker,
  { checkValue, checkExpression, showFile }: CodeChecker,
) {
  /** A call that is used as a value. Null if there was an error. */
  function checkCall(call: Call): Value | null {
    const callee = findCallee(call)
    if (callee) return checkValueCall(callee, call).value
    checkArguments(call)
    return null
  }

  /** A call of the member of an object that is used as a value. Null if there was an error, such as in the member. */
  function checkMemberCall(member: Value | null, call: MethodCall): Value | null {
    if (member) return checkValueCall(member, call).value
    checkMethodArguments(call)
    return null
  }

  /** Finds the errors in what a method is called with if it is not known what it belongs to. */
  function checkMethodArguments({ method, args }: MethodCall): void {
    // Only those of a matrix can take something else than numbers.
    const isMatrixMethod = method === 'mix' || (method === 'read' && args.length === 2)
    args.forEach((arg) => void (isMatrixMethod ? checkValue(arg) : checkExpression(arg)))
  }

  function checkCallStatement(call: AnyCall): void {
    if (showFile(call)) return
    const callee = call.kind === 'call' ? findCallee(call) : call.kind === 'resultCall' ? checkValue(call.callee) : checkReceiver(call, true)
    if (call.kind === 'methodCall' && isStore(callee)) {
      if (callee.kind === 'scope') return checkScopeWrite(callee, call)
      if (call.method === showMethod && (callee.kind === 'table' || callee.kind === 'curve')) return checkShow(callee, call)
      return callee.kind === 'matrix' || callee.kind === 'curve' ? rejectReadStatement(callee, call) : checkStoreStatement(callee, call)
    }
    if (call.kind === 'methodCall' && !callee) return checkMethodArguments(call)
    if (callee && !isStore(callee) && callee.kind !== 'languageFunction') return void checkValueCall(callee, call, 'statement')
    if (callee?.kind === 'languageFunction') reportNoEffect(callee, call)
    checkArguments(call)
  }

  /** A call after the arrow of a function, which can also change memory, or call a function that gives no value. */
  function checkCallResult(call: AnyCall): CallResult {
    if (showFile(call)) return { value: null, givesValue: false }
    const isWrite = call.kind === 'methodCall' && (call.method === showMethod || Object.values(writers).some(({ method }) => method === call.method))
    const callee = call.kind === 'call' ? findCallee(call) : call.kind === 'resultCall' ? checkValue(call.callee) : checkReceiver(call, isWrite)
    if (call.kind === 'methodCall' && isStore(callee)) {
      if (!isWrite || callee.kind === 'matrix') return { value: checkStoreCall(callee, call), givesValue: true }
      if (callee.kind === 'scope') checkScopeWrite(callee, call)
      else if (callee.kind === 'curve' || (callee.kind === 'table' && call.method === showMethod)) checkShow(callee, call)
      else checkStoreStatement(callee, call)
      return { value: null, givesValue: false }
    }
    if (callee && !isStore(callee)) return checkValueCall(callee, call, 'either')
    if (call.kind === 'methodCall') checkMethodArguments(call)
    else checkArguments(call)
    return failedCall
  }

  /** A call of a method that gives a value. Null if there was an error. */
  function checkStoreCall(store: Store, call: MethodCall): Value | null {
    if (store.kind === 'scope' || (store.kind === 'curve' && call.method === showMethod)) return rejectValue(store, call)
    if (store.kind === 'curve') return checkCurveRead(store, call)
    if (store.kind !== 'matrix') return checkStoreRead(store, call)
    return checkMatrixCall(store, call, memory, (time, span) => checkTiming('The time of "mix"', time, span))
  }

  /** For what the patch can only read. */
  function rejectReadStatement(store: Matrix | Curve, { receiver, method, args, span }: MethodCall): void {
    const path = describePath(receiver) ?? store.name
    const example = store.kind === 'curve' ? `out[0] = ${getReadExample('curve', path)};` : method === 'mix' ? `const mixed = ${getReadExample('matrix', path)};` : `const amount = ${path}.${method}(row, column);`
    reportUse(`"${path}.${method}" has no effect as a statement, only as a value, as in "${example}"`, span)
    args.forEach(checkValue)
  }

  function reportNoEffect(callee: FunctionValue, call: AnyCall): void {
    const path = describeCallee(call)
    reportUse(`${path === null ? 'This call' : `"${path}"`} has no effect as a statement, only as a value, as in "out[0] = ${getCallExample(callee, path)};"`, call.span)
  }

  /** What a name stands for that is called. Null if there was an error. */
  function findCallee(call: Call): Value | null {
    const languageFunction = findLanguageFunction(call.name)
    if (languageFunction) return languageFunction
    const { variable } = findVariable(call.name)
    if (!variable || isMemory(variable.content)) {
      reportCall(call)
      return null
    }
    variable.isUsed = true
    return variable.content
  }

  /** The zbuf, delay, timer, table or matrix whose method is called, or the member of an object. Null if there was an error. */
  function checkReceiver(call: MethodCall, isStatement = false): Store | Value | null {
    const { receiver, method, methodSpan } = call
    const name = receiver.kind === 'reference' ? receiver.name : null
    const noMethods = name === null ? 'Only a zbuf, a delay, a timer, a table, a matrix, a curve or a scope has methods' : `"${name}" is not a zbuf, a delay, a timer, a table, a matrix, a curve or a scope, so it has no methods`
    if (receiver.kind === 'reference' && languageNames.has(receiver.name)) {
      report(noMethods, receiver.span)
      return null
    }
    const owner = checkOwner(receiver)
    if (!owner) return null
    if (isStore(owner) && owner.kind === 'scope') {
      if (method === 'write') return owner
      if (method === 'length') return findMember(owner, receiver, method, methodSpan)
      reportUse(`Unknown method "${method}". A scope only has "write"`, methodSpan)
      return null
    }
    if (isStore(owner)) {
      const writer = owner.kind === 'matrix' ? 'mix' : owner.kind === 'curve' ? 'read' : writers[owner.kind].method
      if (method === 'read' || method === writer || (method === showMethod && canShow(owner))) return owner
      if (method === 'length') return findMember(owner, receiver, method, methodSpan)
      const methods = owner.kind === 'table' && owner.setBy === 'file' ? 'table from an audio file has "read"' : canShow(owner) ? `${owner.kind === 'curve' ? 'curve' : 'param table'} has "read" and "show"` : `${owner.kind} has "read" and "${writer}"`
      reportUse(`Unknown method "${method}". A ${methods}`, methodSpan)
      return null
    }
    if (isStoreList(owner) || isFileList(owner)) return findMember(owner, receiver, method, methodSpan)
    const unknown = findUnknown(owner)
    if (unknown && !checkMethod(unknown, call, isStatement)) return null
    if (unknown?.use === 'memory') return useMethod(unknown, method)
    // What an argument turns out to be can only be wrong in a call.
    if (current.callSpan || owner.kind === 'object' || owner.kind === 'list' || unknown) return findMember(owner, receiver, method, methodSpan)
    report(noMethods, receiver.span)
    return null
  }

  /** What stands for a method of an argument, or for a function with that name if it turns out to be an object. */
  function useMethod(unknown: UnknownValue, method: string): Value {
    const member = useMember(unknown, method)
    unknown.use = 'memory'
    return member
  }

  /** What a call passes in, whatever it calls. Null in the place of each value with an error. */
  function checkArguments({ args }: AnyCall): (PassedValue | null)[] {
    return args.map(checkOwner)
  }

  function checkValueCall(callee: Value, call: AnyCall, use: CallUse = 'value'): CallResult {
    if (callee.kind === 'languageFunction') return { value: checkLanguageFunctionCall(callee, call), givesValue: true }
    if (callee.kind === 'function') return checkPatchFunctionCall(callee, call, use)
    if (callee.kind === 'machine') return { value: checkMachineCall(callee, call, describeCallee(call) ?? callee.name, use === 'statement'), givesValue: true }
    const unknown = findUnknown(callee)
    if (unknown && canBeFunction(unknown)) {
      unknown.use = 'function'
      for (const value of checkArguments(call)) {
        if (isMemory(value)) value.isPassedOn = true
        else if (value && findUnknown(value)) current.changesArguments = true
      }
      return { value: createUnknown(), givesValue: null }
    }
    const path = describeCallee(call)
    const subject = path === null ? 'This' : `"${path}"`
    const hint = path === null || current.callSpan ? '' : getNoCallHint(findKind(callee), call.args.length, path)
    reportMismatch(`${subject} is ${unknown ? `also used as ${describeUse(unknown)}` : describeKind(callee)}, so it cannot be called${hint}`, call.span)
    checkArguments(call)
    return failedCall
  }

  /** Calls a function with the position of an item, or with several numbers and names. They have to fit. */
  function callFill(fill: FunctionValue, positions: readonly (number | string)[], expression: Expression, span: Span): CallResult {
    if (fill.kind === 'function') return insertBody(fill, positions.map((value) => (typeof value === 'string' ? { kind: 'symbol', name: value } : createPassConstant(value))), span)
    const args = positions.map((value): Expression => (typeof value === 'string' ? { kind: 'symbol', name: value, span } : { kind: 'number', value, span }))
    return checkValueCall(fill, { kind: 'resultCall', callee: expression, args, span })
  }

  function checkPatchFunctionCall(callee: PatchFunction, call: AnyCall, use: CallUse): CallResult {
    const { declaration, checked } = callee
    const { args, span } = call
    const isCountRight = args.length >= countRequired(declaration) && args.length <= declaration.args.length
    if (!isCountRight) reportCount(callee, call, describeArgumentCount(declaration))
    const values = checkArguments(call)
    if (!isCountRight) return failedCall
    const path = describeCallee(call)
    const hasEffect = checked.changesArguments && values.some((value) => value === null || isMemory(value) || findUnknown(value))
    if (!checkUse(callee, call, use, checked.givesValue, hasEffect)) return failedCall
    const areOptionsRight = args.map((arg, i) => {
      const argument = declaration.args[i]!
      const value = values[i]
      if (argument.kind === 'name' || !value) return true
      return checkOptions(path ?? 'the function', argument.options.map(getOptionInfo), value, arg)
    })
    if (checked.hasErrors || !values.every(isComplete) || areOptionsRight.includes(false)) return failedCall
    const result = insertBody(callee, values, span)
    // Only now is it known for some.
    if (checked.givesValue === null) checkUse(callee, call, use, result.givesValue, hasEffect)
    return result
  }

  /** Whether a call can stand where it does. Also if it is not known whether it gives a value. */
  function checkUse(callee: PatchFunction, call: AnyCall, use: CallUse, givesValue: boolean | null, hasEffect: boolean): boolean {
    if (use === 'statement' && givesValue && !hasEffect) {
      reportNoEffect(callee, call)
      return false
    }
    if (use === 'value' && givesValue === false) {
      const path = describeCallee(call)
      const subject = path === null ? 'This function' : `"${path}"`
      const example = getCallExample(callee, path)
      reportMismatch(`${subject} gives no value. To give one, it has to end with "return", as in "return 1;". Otherwise, call it as a statement of its own, as in "${example};"`, call.span)
      return false
    }
    return true
  }

  /** Null if there was an error. */
  function checkLanguageFunctionCall(callee: LanguageFunctionValue, call: AnyCall): Value | null {
    const { name, languageFunction } = callee
    const { args } = call
    const problem = findCountProblem(languageFunction.count, args.length)
    if (problem) reportCount(callee, call, problem.expected, problem.hint)
    const { translate } = languageFunction
    if (callee.apply) {
      const [value] = args.map(checkExpression)
      return !problem && value ? callee.apply(value) : null
    }
    if (!translate) {
      if (!problem && name === 'makeList') return checkMakeList(args, call.span, callFill)
      if (!problem && name === 'spectral') return checkSpectral(args, call.span)
      if (!problem) return checkCrossfade(args, memory, (time) => checkTiming(languageFunction.fixed!.name, time, args[2]!.span))
      args.forEach(checkValue)
      return null
    }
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
    if (fixed && !checkTiming(fixed.name, values[fixed.index]!, args[fixed.index]!.span)) return null
    return combinePassConstants(translate(values, shareValue, amounts, memory, getSampleRate()), ...values)
  }

  /** Whether a value that has to be fixed is that. The name is how messages start. */
  function checkTiming(name: string, timing: IrExpression, span: Span): boolean {
    if (isFixed(timing) || isUndecided(timing)) return true
    const reason = 'so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'
    reportInCall('does not fit', `${name} has to be fixed once the patch starts, ${reason}`, span)
    return false
  }

  function addWrites({ read, write }: State): ReturnType<Memory['createState']> {
    const { builder } = current
    return { read, write: (value) => void builder.block.body.push(write(value)) }
  }

  /** What a call of a function with memory keeps, in the block where it stands, so that it stands still while that does not run. */
  const memory: Memory = {
    createState: (initial) => addWrites(current.builder.createState(initial)),
    createSeed() {
      const seed = getSeed()
      return addWrites(current.builder.createState(seed, (bin) => getBinSeed(seed, bin)))
    },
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
    const param = paramCreators.get(name)
    const caller = variable ? undefined : findCaller(name)
    if (name === curveName) {
      report(`"${name}" bends a segment, so it can only be a level of "segments", as in "${curveExample}"`, span)
    } else if (name === panelName) {
      report(`"${name}" gives no value, so it has to be a statement of its own, as in "${panelExample}"`, span)
    } else if (name === 'useMachine' && current.source.kind === 'lib') {
      report(noMachines, span)
    } else if ((name === 'useLib' || name === 'useMachine') && (isInFunction || current.scope.block)) {
      const [owner, place] = isInFunction ? ['A function', 'function'] : blockNames[current.scope.block!]
      const advice = name === 'useLib' ? `above the ${place}, which can then use it` : `outside of the ${place}`
      report(`${owner} cannot use "${name}". Write "${example}" ${advice}`, span)
    } else if (param && current.source.kind === 'lib') {
      report(name === 'createScope' ? noScopes : noParams, span)
    } else if (param && isInFunction) {
      const advice = name === 'createParam' || name === 'createButton' ? 'which can then read it, or' : 'and'
      report(`A function cannot create ${param}. Create it above ${describeScope(current.scope)}, ${advice} pass it in as an argument`, span)
    } else if (param && current.scope.block) {
      const [owner, place] = blockNames[current.scope.block]
      report(`${owner} cannot create ${param}. Create it above the ${place}, which can then ${name === 'createScope' ? 'write' : 'read'} it`, span)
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

  return { checkCall, checkStoreCall, checkMemberCall, checkCallStatement, checkCallResult, checkReceiver, checkValueCall, callFill, checkArguments }
}

/** Whether the page can mark a position in it. */
function canShow(store: Store): boolean {
  return store.kind === 'curve' || (store.kind === 'table' && store.setBy === 'sliders')
}
