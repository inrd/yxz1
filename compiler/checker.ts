import type { ParamInfo } from '../runtime/abi'
import { createChannelChecker } from './checker/channels'
import { createConditionChecker } from './checker/conditions'
import type { CodeChecker, Place } from './checker/context'
import {
  countRequired,
  findArgumentNames,
  findCalledNames,
  findDeclaredNames,
  getDeclarations,
} from './checker/declarations'
import {
  describeArgumentCount,
  describeCallee,
  describeKind,
  describeScope,
  getCallExample,
  getInitialValue,
  getNoCallHint,
  writers,
} from './checker/messages'
import { createNameChecker } from './checker/names'
import { createObjectChecker, getOptionInfo } from './checker/objects'
import { operations } from './checker/operations'
import { choiceExample, createParamChecker, translateParam } from './checker/params'
import { createReporter } from './checker/reporter'
import { createStoreChecker } from './checker/stores'
import { createValueTracker } from './checker/value-tracker'
import {
  canBeFunction,
  findLanguageFunction,
  isComplete,
  isFunction,
  isNumber,
  isStore,
  nameValue,
  valueNames,
  type CheckedFunction,
  type FunctionValue,
  type LanguageFunctionValue,
  type PatchFunction,
  type Scope,
  type Store,
  type UnknownValue,
  type Value,
  type Variable,
} from './checker/values'
import { createError, createWarning, hasErrors, type Diagnostic, type Span } from './diagnostics'
import { combine, createConstant, type IrExpression, type IrPatch } from './ir'
import { curveExample, curveName, describeCount, findCountProblem, findCurveProblem } from './language-functions'
import { creators, languageNames, languageValues } from './language-names'
import { PatchBuilder } from './patch-builder'
import type {
  AnyCall,
  Assignment,
  Call,
  Declaration,
  DeclaredName,
  Expression,
  FunctionDeclaration,
  FunctionNode,
  MemberDeclaration,
  MemberExpression,
  MethodCall,
  Option,
  Program,
  Reference,
  ReturnStatement,
  Statement,
} from './syntax'

/**
 * How much the calls of functions can insert together: how many expressions are translated for them,
 * also to check a function by itself, and how many locals a patch can have then. Calls inside of
 * functions can multiply without end, so this keeps compiling fast, and the patch within what browsers accept.
 */
const maxInsertedExpressions = 100_000
const maxInsertedLocals = 40_000

/**
 * How deeply expressions can be nested across the functions that call each other, which keeps the
 * stack from overflowing.
 */
const maxDepth = 500

interface CheckedPatch {
  ir: IrPatch
  /** The id of each is its index in the IR. */
  params: ParamInfo[]
  /** In the order of the delays in the IR. */
  delayNames: string[]
}

/**
 * Checks what the syntax tree means and translates it to the IR on the way. The
 * result is only valid if no errors were reported.
 */
export function check(program: Program, diagnostics: Diagnostic[]): CheckedPatch {
  const patchScope: Scope = {
    parent: null,
    declaration: null,
    name: null,
    variables: new Map(),
    declaredNames: findDeclaredNames(program.statements),
  }
  const current: Place = {
    scope: patchScope,
    callSpan: null,
    builder: new PatchBuilder(),
    depth: 0,
    deepest: 0,
    insertedExpressions: 0,
  }
  // Each part is given the ones before it that it uses.
  const reporter = createReporter(diagnostics, current)
  const tracker = createValueTracker(current, reporter)
  const names = createNameChecker(current, reporter)
  const code: CodeChecker = { checkValue, checkExpression }
  const channels = createChannelChecker(current, reporter, code)
  const objects = createObjectChecker(reporter, tracker, code)
  const conditions = createConditionChecker(current, reporter, tracker, code)
  const params = createParamChecker(reporter, tracker, objects, code)
  const stores = createStoreChecker(current, reporter, tracker, code)
  const { report, reportMismatch } = reporter
  const { createUnknown, findUnknown, useMember, findKind, requireNumber } = tracker
  const { createContent, shareValue, settleValue, combineConditions } = tracker
  const { findVariable, findFunctionsAround, isFunctionAround } = names
  const { checkNewName, checkVariable, checkVariableRead, checkAssignedVariable } = names
  const { findMember, checkOptions } = objects
  const functionDeclarations = new Map(
    program.statements.flatMap((statement) => (statement.kind === 'function' ? [[statement.name, statement]] : [])),
  )
  /** Every function, once it was checked by itself. */
  const checkedFunctions = new Map<FunctionNode, CheckedFunction>()
  /** The functions whose bodies are being inserted, each called by the one before. */
  const insertions: PatchFunction[] = []
  let isTooLarge = false

  function checkDeclaration({ keyword, name, nameSpan, value }: Declaration): void {
    checkNewName(name, nameSpan)
    // Before the variable exists, because its own value cannot use it.
    const content = checkDeclaredValue(keyword, name, value)
    current.scope.variables.set(name, { role: keyword, content, isUsed: false })
  }

  /** Declares a variable for each of the members, and computes the object only once. */
  function checkMemberDeclaration({ keyword, names, value }: MemberDeclaration): void {
    const owner = checkValue(value)
    for (const { name, nameSpan } of names) {
      checkNewName(name, nameSpan)
      const member = owner && findMember(owner, value, name, nameSpan)
      const expression: MemberExpression = { kind: 'member', receiver: value, name, nameSpan, span: nameSpan }
      // A member cannot change either, so a const is only another name for it.
      const content = keyword === 'const' ? member : createVariableContent(keyword, name, member, expression)
      current.scope.variables.set(name, { role: keyword, content, isUsed: false })
    }
  }

  function checkFunction(declaration: FunctionDeclaration): void {
    checkNewName(declaration.name, declaration.nameSpan)
    current.scope.variables.set(declaration.name, { role: 'function', content: createFunction(declaration), isUsed: false })
  }

  /** Null if there was an error. */
  function createFunction(declaration: FunctionNode): PatchFunction | null {
    // A body that is inserted only contains functions that were checked together with it.
    const checked = checkedFunctions.get(declaration) ?? (current.callSpan ? null : checkAlone(declaration))
    return checked && { kind: 'function', name: declaration.name, declaration, parent: current.scope, checked }
  }

  /**
   * Checks a function by itself, whether it is called or not. This finds all errors that do not
   * depend on a call. Whatever could be fixed in some call counts as `undecided` here.
   */
  function checkAlone(declaration: FunctionNode): CheckedFunction {
    const { name, args, body } = declaration
    const [errorCount, functionCount] = [diagnostics.length, checkedFunctions.size]
    const outer = { builder: current.builder, scope: current.scope, depth: current.depth, deepest: current.deepest }
    current.builder = new PatchBuilder()
    current.scope = {
      parent: outer.scope,
      declaration,
      name,
      variables: new Map(),
      declaredNames: new Set([...findArgumentNames(declaration).map(({ name }) => name), ...findDeclaredNames(body.statements)]),
    }
    current.depth = 0
    current.deepest = 0
    for (const argument of args) {
      if (argument.kind === 'options') argument.options.forEach(checkOption)
      else declareArgument(argument.name, argument.span)
    }
    checkBody(declaration)
    const checked: CheckedFunction = {
      scope: current.scope,
      depth: current.deepest,
      hasErrors: diagnostics.length > errorCount,
      hasFunctions: checkedFunctions.size > functionCount,
      isPassed: false,
    }
    checkedFunctions.set(declaration, checked)
    Object.assign(current, outer)
    return checked
  }

  /** Declares what stands for an argument while the function is checked by itself. */
  function declareArgument(name: string, span: Span): UnknownValue {
    checkNewName(name, span)
    const content = createUnknown()
    current.scope.variables.set(name, { role: 'argument', content, isUsed: false })
    return findUnknown(content)!
  }

  function checkOption({ name, nameSpan, fallback }: Option): void {
    // Before the variable exists, because the default cannot use it.
    const value = fallback && checkValue(fallback)
    const option = declareArgument(name, nameSpan)
    // What the function does with it has to work for the default too.
    if (value) option.use = findKind(value)
  }

  /** The value that the function returns. Null if there was an error. */
  function checkBody({ name, body }: FunctionNode): Value | null {
    const last = body.statements.at(-1)
    for (const statement of body.statements) if (statement !== last) checkStatement(statement)
    if (last?.kind === 'return') return checkValue(last.value)
    if (last) checkStatement(last)
    report(`${name === null ? 'A function' : `"${name}"`} has to end with the value that it returns, as in "return 1;"`, body.endSpan)
    return null
  }

  /** For a `return` anywhere else than at the end of a function. */
  function checkMisplacedReturn({ value, span }: ReturnStatement): void {
    report(`"return" can only be the last statement of a function${current.scope.declaration ? ', so nothing can follow it' : ''}`, span)
    checkValue(value)
  }

  function checkDeclaredValue(
    keyword: Declaration['keyword'],
    name: string,
    value: Expression,
  ): Variable['content'] {
    if (value.kind === 'call' && value.name === 'createParam' && !current.scope.declaration) return params.checkParam(name, value)
    if (value.kind === 'call' && value.name === 'createZbuf') return stores.checkZbuf(name, value)
    if (value.kind === 'call' && value.name === 'createDelay') return stores.checkDelay(name, value)
    if (value.kind === 'call' && value.name === 'createTimer') return stores.checkTimer(name, value)
    const content = createVariableContent(keyword, name, checkValue(value), value)
    // Only another way to declare a function.
    if (value.kind === 'functionExpression' && content?.kind === 'function' && !current.callSpan) content.checked.isPassed = false
    return content
  }

  /** What a variable holds that is declared with the value of an expression. Null if there was an error. */
  function createVariableContent(keyword: Declaration['keyword'], name: string, value: Value | null, expression: Expression): Value | null {
    // Neither can change, so the variable is only another name for it.
    if (keyword === 'const' && value && (!isNumber(value) || findUnknown(value))) return nameValue(value, name)
    if (value && !isNumber(value)) {
      const reason = value.kind === 'choice' ? '' : ', which never changes'
      reportMismatch(`"${name}" is declared with let, so it cannot be ${valueNames[value.kind]}${reason}. Use const instead`, expression.span)
      return null
    }
    const number = requireNumber(value, expression)
    return number && createContent(keyword, number)
  }

  function checkAssignment(assignment: Assignment): void {
    const { target, operator, value } = assignment
    switch (target.name) {
      case 'in':
        report('Inputs cannot be assigned', target.span)
        checkExpression(value)
        break
      case 'out':
        channels.checkOutputAssignment(assignment)
        break
      default: {
        const variable = checkAssignedVariable(assignment)
        if (!variable) {
          checkValue(value)
          break
        }
        if (operator) variable.isUsed = true
        const checkedValue = checkExpression(value)
        if (checkedValue && variable.content?.kind === 'local') {
          const { content } = variable
          const newValue = operator ? combine(operations[operator], content, checkedValue) : checkedValue
          current.builder.body.push({ kind: 'setLocal', local: content.local, value: newValue })
        }
      }
    }
  }

  /** The number that an expression gives. Null if there was an error, so that what depends on the value does not cause more. */
  function checkExpression(expression: Expression): IrExpression | null {
    return requireNumber(checkValue(expression), expression)
  }

  /** Like `checkExpression`, but the value can also be something else than a number. */
  function checkValue(expression: Expression): Value | null {
    if (current.callSpan) current.insertedExpressions++
    current.depth++
    if (current.depth > current.deepest) current.deepest = current.depth
    const value = translateExpression(expression)
    current.depth--
    return value
  }

  function translateExpression(expression: Expression): Value | null {
    switch (expression.kind) {
      case 'number':
        return { kind: 'constant', type: 'sample', value: expression.value }
      case 'symbol':
        return { kind: 'symbol', name: expression.name }
      case 'reference':
        return expression.name === 'in' ? channels.checkInputRead(expression) : checkRead(expression)
      case 'call':
        return checkCall(expression)
      case 'methodCall':
        return checkMethodCall(expression)
      case 'resultCall': {
        const callee = checkValue(expression.callee)
        return callee ? checkValueCall(callee, expression) : checkArguments(expression)
      }
      case 'functionExpression': {
        const value = createFunction(expression)
        if (value && !current.callSpan) value.checked.isPassed = true
        return value
      }
      case 'object':
        return objects.checkObject(expression)
      case 'list':
        report(`A list can only give the "choices" of a param, as in "${choiceExample}"`, expression.span)
        expression.items.forEach(checkValue)
        return null
      case 'member':
        return objects.checkMember(expression)
      case 'negate': {
        const operand = checkExpression(expression.operand)
        return operand && { kind: 'negate', type: 'sample', operand }
      }
      case 'not': {
        const operand = checkExpression(expression.operand)
        // Also right for NaN, which holds as a condition and does not equal 0.
        return operand && combineConditions(combine('equal', operand, createConstant(0)), operand)
      }
      case 'binary': {
        if (expression.operator === '==' || expression.operator === '!=') return conditions.checkEquality(expression)
        const left = checkExpression(expression.left)
        const right = checkExpression(expression.right)
        return left && right && combineConditions(combine(operations[expression.operator], left, right), left, right)
      }
      case 'conditional':
        return conditions.checkConditional(expression)
    }
  }

  /** A call that is used as a value. Null if there was an error. */
  function checkCall(call: Call): Value | null {
    const callee = findCallee(call)
    return callee ? checkValueCall(callee, call) : checkArguments(call)
  }

  /** What a name stands for that is called. Null if there was an error. */
  function findCallee(call: Call): Value | null {
    const languageFunction = findLanguageFunction(call.name)
    if (languageFunction) return languageFunction
    const { variable } = findVariable(call.name)
    if (!variable || isStore(variable.content)) {
      reportCall(call)
      return null
    }
    variable.isUsed = true
    return variable.content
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

  /** Reports a call with the wrong number of values. If the function was passed in, where that happened. */
  function reportCount(callee: FunctionValue, call: AnyCall, expected: string, hint = ''): void {
    const path = describeCallee(call)
    const subject = path === null ? 'This function' : `"${path}"`
    if (!current.callSpan) return report(`${subject} takes ${expected}, as in "${getCallExample(callee, path)}"${hint}`, call.span)
    const name = callee.name === null || callee.name === path ? 'the function' : `"${callee.name}"`
    reportMismatch(`${subject} is called with ${describeCount(call.args.length)}, but ${name} takes ${expected}, as in "${getCallExample(callee, callee.name)}"${hint}`, call.span)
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
    return !problem && values.every((value) => value !== null) ? languageFunction.translate(values, shareValue, amounts) : null
  }

  /** Null if there was an error. */
  function checkCurve({ args, span }: Call): { level: IrExpression; amount: IrExpression } | null {
    if (args.length !== 2) report(`"${curveName}" takes two values, a level and an amount, as in "${curveName}(0, 5)"`, span)
    const [level, amount] = args.map(checkExpression)
    return args.length === 2 && level && amount ? { level, amount } : null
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

  /** The value of an option in a call. Null if there was an error. The options can be left out if all of them have a default. */
  function findOption({ name, fallback }: Option, options: Value | undefined): Value | null {
    if (options && options.kind !== 'object') return useMember(findUnknown(options)!, name)
    return options?.members.get(name) ?? (fallback && checkValue(fallback))
  }

  /** Nothing in the body of a function can change a variable outside, so what is shared stays valid until its end. */
  function shareArgument(value: Value): Value {
    return isNumber(value) ? shareValue(value) : value
  }

  /** Translates the body of a function for one call, with the right values. Null if there was an error. */
  function insertBody(patchFunction: PatchFunction, values: Value[], span: Span): Value | null {
    const { name, declaration, parent, checked } = patchFunction
    const isTooDeep = current.depth + checked.depth > maxDepth
    if (current.insertedExpressions > maxInsertedExpressions || current.builder.locals.length > maxInsertedLocals || isTooDeep) {
      if (!isTooLarge) {
        const message =
          (isTooDeep && findRecursionProblem(patchFunction)) ||
          'The patch gets too large with this call. Each call inserts the whole body of the function, and of all functions that it calls in turn'
        diagnostics.push(createError(message, current.callSpan ?? span))
      }
      isTooLarge = true
      return null
    }
    const [outerScope, outerCallSpan] = [current.scope, current.callSpan]
    const variables = new Map<string, Variable>()
    // The defaults of options belong to the function too.
    current.scope = { parent, declaration, name, variables, declaredNames: checked.scope.declaredNames }
    current.callSpan ??= span
    insertions.push(patchFunction)
    const declareArgument = (name: string, value: Value | null) => {
      // A function can be called once the variable that an argument stands for has changed.
      const content = value && (checked.hasFunctions ? settleValue(value) : shareArgument(value))
      variables.set(name, { role: 'argument', content: content && nameValue(content, name), isUsed: false })
    }
    for (const [i, argument] of declaration.args.entries()) {
      if (argument.kind === 'name') {
        declareArgument(argument.name, values[i]!)
        continue
      }
      for (const option of argument.options) declareArgument(option.name, findOption(option, values[i]))
    }
    const result = checkBody(declaration)
    insertions.pop()
    current.scope = outerScope
    current.callSpan = outerCallSpan
    // Shared, so that functions that call others do not become a deeply nested expression.
    return result && shareArgument(result)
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

  /** Reports a call of something that is not a function. */
  function reportCall({ name, span }: Call): void {
    const example = creators.get(name)
    const { variable, isDeclared } = findVariable(name)
    const declaration = variable ? undefined : functionDeclarations.get(name)
    const isInFunction = current.scope.declaration !== null
    const caller = declaration && findFunctionsAround().find((caller) => callsFunction(declaration, caller))
    if (name === curveName) {
      report(`"${name}" bends a segment, so it can only be a level of "segments", as in "${curveExample}"`, span)
    } else if (name === 'createParam' && isInFunction) {
      report(`A function cannot create a param. Create it above ${describeScope(current.scope)}, which can then read it, or pass it in as an argument`, span)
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

  /** Whether a function calls another one, directly or through others. */
  function callsFunction(declaration: FunctionDeclaration, name: string): boolean {
    const reached = new Set([declaration])
    // Goes on with the declarations that are added on the way.
    for (const next of reached) {
      for (const called of findCalledNames(next)) {
        if (called === name) return true
        const calledDeclaration = functionDeclarations.get(called)
        if (calledDeclaration) reached.add(calledDeclaration)
      }
    }
    return false
  }

  /** A call with a dot that is used as a value, of a method or of a member. Null if there was an error. */
  function checkMethodCall(call: MethodCall): Value | null {
    const receiver = checkReceiver(call)
    if (isStore(receiver)) return stores.checkStoreRead(receiver, call)
    if (receiver) return checkValueCall(receiver, call)
    call.args.forEach(checkExpression)
    return null
  }

  function checkCallStatement(call: AnyCall): void {
    const callee = call.kind === 'call' ? findCallee(call) : call.kind === 'resultCall' ? checkValue(call.callee) : checkReceiver(call)
    if (call.kind === 'methodCall' && isStore(callee)) return stores.checkStoreStatement(callee, call)
    if (call.kind === 'methodCall' && !callee) return call.args.forEach((arg) => void checkExpression(arg))
    if (callee && !isStore(callee)) {
      if (!isFunction(callee) && !canBeFunction(findUnknown(callee))) return void checkValueCall(callee, call)
      const path = describeCallee(call)
      const example = isFunction(callee) ? getCallExample(callee, path) : `${path}(...)`
      report(`${path === null ? 'This call' : `"${path}"`} has no effect as a statement, only as a value, as in "out[0] = ${example};"`, call.span)
    }
    checkArguments(call)
  }

  /** The zbuf, delay or timer whose method is called, or the member of an object. Null if there was an error. */
  function checkReceiver({ receiver, method, methodSpan }: MethodCall): Store | Value | null {
    const name = receiver.kind === 'reference' ? receiver.name : null
    const noMethods = name === null ? 'Only a zbuf, a delay or a timer has methods' : `"${name}" is not a zbuf, a delay or a timer, so it has no methods`
    if (receiver.kind === 'reference' && languageNames.has(receiver.name)) {
      report(noMethods, receiver.span)
      return null
    }
    if (receiver.kind === 'reference' && isStore(findVariable(receiver.name).variable?.content)) {
      const store = checkVariable(receiver)?.content
      if (!isStore(store)) return null
      const writer = writers[store.kind].method
      if (method === 'read' || method === writer) return store
      report(`Unknown method "${method}". A ${store.kind} has "read" and "${writer}"`, methodSpan)
      return null
    }
    const owner = checkValue(receiver)
    if (!owner) return null
    // What an argument turns out to be can only be wrong in a call.
    if (current.callSpan || owner.kind === 'object' || findUnknown(owner)) return findMember(owner, receiver, method, methodSpan)
    report(noMethods, receiver.span)
    return null
  }

  function warnAboutUnusedNames(): void {
    const warnings: Diagnostic[] = []
    const warnAbout = (names: DeclaredName[], { variables }: Scope) => {
      for (const { name, nameSpan } of names) {
        const problem = findMissingUse(variables.get(name)!)
        if (problem) warnings.push(createWarning(`"${name}" is ${problem}`, nameSpan))
      }
    }
    warnAbout(program.statements.flatMap(getDeclarations), patchScope)
    // Those of a call are not looked at, so that each warning comes once.
    for (const [declaration, { scope, isPassed }] of checkedFunctions) {
      // What is passed around has to take what it is called with, whether it needs that or not.
      if (!isPassed) warnAbout(findArgumentNames(declaration), scope)
      warnAbout(declaration.body.statements.flatMap(getDeclarations), scope)
    }
    diagnostics.push(...warnings.sort((a, b) => a.span.start - b.span.start))
  }

  function findMissingUse({ content, isUsed }: Variable): string | null {
    if (!isStore(content)) return isUsed ? null : isFunction(content) ? 'never called' : 'never read'
    const { done } = writers[content.kind]
    if (!content.isRead) return content.isWritten ? 'never read' : `never read or ${done}`
    return content.isWritten ? null : `never ${done}, so reading it always gives ${getInitialValue(content)}`
  }

  /** The value of a name other than `in`. Null if there was an error. */
  function checkRead(reference: Reference): Value | null {
    const example = reference.name === curveName ? curveExample : creators.get(reference.name)
    if (example) {
      report(`"${reference.name}" has to be called, as in "${example}"`, reference.span)
      return null
    }
    if (reference.name === 'out') {
      report('Outputs cannot be read', reference.span)
      return null
    }
    const languageValue = languageValues.get(reference.name) ?? findLanguageFunction(reference.name)
    if (!languageValue) return checkVariableRead(reference)
    if (!reference.index) return languageValue
    report(`"${reference.name}" is ${describeKind(languageValue)}, so it has no channels`, reference.span)
    return null
  }

  function checkStatement(statement: Statement): void {
    switch (statement.kind) {
      case 'declaration':
        return checkDeclaration(statement)
      case 'memberDeclaration':
        return checkMemberDeclaration(statement)
      case 'function':
        return checkFunction(statement)
      case 'return':
        return checkMisplacedReturn(statement)
      case 'assignment':
        return checkAssignment(statement)
      case 'callStatement':
        return checkCallStatement(statement.call)
    }
  }

  program.statements.forEach(checkStatement)
  // Only without errors, because a variable can look unused just because of one.
  if (!hasErrors(diagnostics)) warnAboutUnusedNames()
  channels.finishOutputs()
  const { builder } = current
  return { ir: builder.build(channels.counts, params.infos.map(translateParam)), params: params.infos, delayNames: builder.delayNames }
}
