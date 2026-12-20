import { maxDelaySamples, type ParamInfo, type RangeParam } from '../runtime/abi'
import { countSteps, getStepValue, isOnStep } from '../runtime/params'
import { evaluateConstant, isFixed } from './constants'
import { createError, createWarning, hasErrors, type Diagnostic, type Span } from './diagnostics'
import {
  choose,
  combine,
  createConstant,
  createUnary,
  type IrBinaryOperation,
  type IrExpression,
  type IrParam,
  type IrPatch,
  type Share,
} from './ir'
import {
  curveExample,
  curveName,
  describeCount,
  findCountProblem,
  findCurveProblem,
  languageFunctions,
  translateLerp,
  type LanguageFunction,
} from './language-functions'
import { PatchBuilder, type SimpleExpression } from './patch-builder'
import type {
  Assignment,
  BinaryExpression,
  BinaryOperator,
  Call,
  ConditionalExpression,
  Declaration,
  DeclaredName,
  Expression,
  FunctionDeclaration,
  FunctionNode,
  ListExpression,
  MemberDeclaration,
  MemberExpression,
  MethodCall,
  ObjectExpression,
  Option,
  Program,
  Reference,
  ResultCall,
  ReturnStatement,
  Statement,
} from './syntax'

/** As many as Web Audio guarantees for a connection. */
const maxChannels = 32

/** Well below the number of locals that browsers accept in a function, which is 50000. */
const maxVariables = 10000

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

/** What each operator is in the IR. */
const operations: Record<BinaryOperator, IrBinaryOperation> = {
  '+': 'add',
  '-': 'subtract',
  '*': 'multiply',
  '/': 'divide',
  '==': 'equal',
  '!=': 'notEqual',
  '<': 'lessThan',
  '<=': 'lessOrEqual',
  '>': 'greaterThan',
  '>=': 'greaterOrEqual',
  '&&': 'and',
  '||': 'or',
}

/** The names that read as a number without being declared. */
const languageValues = new Map<string, IrExpression>([
  ['pi', { kind: 'constant', type: 'sample', value: Math.PI }],
  ['samplerate', { kind: 'sampleRate', type: 'sample' }],
])

/** What creates something when the patch starts, with an example of each. */
const creators = new Map([
  ['createParam', 'const gain = createParam(0, 1, 0.5);'],
  ['createZbuf', 'const z = createZbuf();'],
  ['createDelay', 'const echo = createDelay(secToSamples(1));'],
  ['createTimer', 'const timer = createTimer();'],
])

/** The names that a patch cannot declare. */
export const languageNames: ReadonlySet<string> = new Set([
  'in',
  'out',
  ...creators.keys(),
  ...languageValues.keys(),
  ...languageFunctions.keys(),
  curveName,
])

/** A one-sample delay. */
interface Zbuf {
  kind: 'zbuf'
  name: string
  /** Holds the value written on the previous sample. */
  state: number
  /** What it holds until then. Null if that depends on the call of the function that it is in. */
  initial: number | null
  isRead: boolean
  isWritten: boolean
}

/** Keeps more than one value, so it can be read at different times. */
interface Delay {
  kind: 'delay'
  name: string
  /** Its index in the IR. */
  delay: number
  /** The longest time, in samples. */
  maximum: IrExpression
  isRead: boolean
  isWritten: boolean
}

/** Counts the samples since a condition last started to hold. */
interface Timer {
  kind: 'timer'
  name: string
  /** Holds the time that `read` gives. */
  time: number
  /** Holds the condition of the previous sample. */
  previous: number
  isRead: boolean
  /** Whether it has a `restart`. */
  isWritten: boolean
}

/** What keeps values from one sample to the next, and is used through its methods. */
type Store = Zbuf | Delay | Timer

/** The method that changes each kind of store, and how messages tell that. */
const writers = {
  zbuf: { method: 'write', done: 'written', expected: 'one value', example: '1' },
  delay: { method: 'write', done: 'written', expected: 'one value', example: '1' },
  timer: { method: 'restart', done: 'restarted', expected: 'one value, the condition', example: 'in[0] > 0.5' },
} as const

/** A function that the patch contains. Every call inserts its body anew, with memory of its own. */
interface PatchFunction {
  kind: 'function'
  /**
   * How messages name it. If it is written without a name, that is the one of the variable, member or
   * argument that holds it. Null if there is none.
   */
  name: string | null
  declaration: FunctionNode
  /** Where the names are looked up that its body does not declare. */
  parent: Scope
  checked: CheckedFunction
}

/** What is known about a function from checking it once by itself, for any arguments. */
interface CheckedFunction {
  /** The scope of its body. */
  scope: Scope
  /** How deeply its expressions are nested, those of the functions that it calls included. */
  depth: number
  hasErrors: boolean
  /** Whether it contains functions that can read its arguments. */
  hasFunctions: boolean
  /** Whether it is used as a value somewhere, so that what it is called with is not up to itself. */
  isPassed: boolean
}

/** A function that is part of the language, as a value. */
interface LanguageFunctionValue {
  kind: 'languageFunction'
  name: string
  languageFunction: LanguageFunction
}

type FunctionValue = PatchFunction | LanguageFunctionValue

/**
 * A fixed set of values with names. It only exists while compiling: what uses a member uses its value
 * directly, so nothing of the object gets into the IR.
 */
interface ObjectValue {
  kind: 'object'
  /**
   * Never change once the object exists, so any number of variables can stand for the same object.
   * Null for one that has an error.
   */
  members: ReadonlyMap<string, Value | null>
  /** Whether no member has an error, those of the objects in it included. */
  isComplete: boolean
}

/** A name in quotes. Like an object, it only exists while compiling, so comparing two gives a constant. */
interface SymbolValue {
  kind: 'symbol'
  name: string
}

/** A param with choices, which takes the place of one of its symbols. */
interface ChoiceValue {
  kind: 'choice'
  /** That of the param. */
  name: string
  choices: readonly string[]
  /** Gives the number of the current choice, counted from 0. */
  number: SimpleExpression
}

/** The choices of a param, before it is created. */
interface ListValue {
  kind: 'list'
  /** Null for one that has an error. In a function that is checked by itself, they can be unknown. */
  items: (SymbolValue | IrExpression | null)[]
}

/**
 * What an expression can give, and a function can take and return. Which function a value is, is
 * always known while compiling, so that its body can be inserted.
 */
type Value = IrExpression | ObjectValue | SymbolValue | ChoiceValue | ListValue | FunctionValue

/** The kinds of values that cannot take the place of each other. */
type ValueKind = 'number' | 'object' | 'symbol' | 'list' | 'function'

/** What stands for an argument of a function that is checked by itself. Each call decides which kind of value it is. */
interface UnknownValue {
  /** What the function uses it as so far. Null if it does not matter yet. */
  use: ValueKind | null
  /** What stands for the members that the function uses. */
  members: Map<string, IrExpression>
}

interface Variable {
  role: Declaration['keyword'] | 'argument' | 'function'
  /**
   * For a number, what reading it gives: its value if that is constant,
   * otherwise its fixed value, param or local, or for an argument also an input or state.
   * Null if the value has an error.
   */
  content: Value | Store | null
  /** Whether its value is read, or its function is called or used as a value. */
  isUsed: boolean
}

/** The variables of the patch, or those of one call of a function. */
interface Scope {
  /** Where names are looked up that are not declared here. Null for the patch. */
  parent: Scope | null
  /** Null for the patch. */
  declaration: FunctionNode | null
  /** How messages name the function. Null for the patch, and if there is no name for it. */
  name: string | null
  /** Those declared so far, by name. */
  variables: Map<string, Variable>
  /** Every name that a statement declares, to tell one that comes too early from an unknown one. */
  declaredNames: ReadonlySet<string>
}

/** An option that a function takes. */
interface OptionInfo {
  name: string
  isRequired: boolean
  /** A value for messages. */
  example: string
}

/** What `createParam` can take in braces after its other values. */
const rangeOptions: OptionInfo[] = [
  { name: 'mid', isRequired: false, example: '1' },
  { name: 'step', isRequired: false, example: '1' },
]

/** What `createParam` can take in braces instead of its other values. */
const choiceOptions: OptionInfo[] = [
  { name: 'choices', isRequired: true, example: "['sine', 'saw']" },
  { name: 'default', isRequired: false, example: "'saw'" },
]

const choiceExample = "const wave = createParam({ choices: ['sine', 'saw'] });"

/** The value of an option that has to be a constant number. */
interface OptionValue {
  value: number
  span: Span
}

const noOptions: ReadonlyMap<string, OptionValue> = new Map()

/** For a value that depends on the arguments of a function, when that is checked by itself. */
const undecided = Symbol('undecided')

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
  const channels = { inputs: 0, outputs: 0 }
  const assignedOutputs = new Set<number>()
  /** The locals of the outputs that a statement changes, by channel. The others are set directly. */
  const outputLocals = new Map<number, number>()
  const params: ParamInfo[] = []
  /** Replaced while a function is checked by itself, because what that gives is not needed. */
  let builder = new PatchBuilder()
  const patchScope: Scope = {
    parent: null,
    declaration: null,
    name: null,
    variables: new Map(),
    declaredNames: findDeclaredNames(program.statements),
  }
  let scope = patchScope
  /**
   * Where the function is called whose body is being inserted. For calls inside of functions, the
   * outermost one. Null in the code of the patch, and while a function is checked by itself.
   */
  let callSpan: Span | null = null
  /** What stands for the arguments of functions that are checked by themselves, and the variables that depend on nothing else that can change. */
  const assumedFixed = new Set<IrExpression>()
  /** Those of the `assumedFixed` that can be anything in a call. */
  const unknowns = new Map<IrExpression, UnknownValue>()
  /**
   * Constants that follow from comparing symbols alone, such as whether a function was called with a
   * certain option. As a condition, they leave out the side that is not chosen.
   */
  const symbolConditions = new Set<IrExpression>()
  /** What reads the variables that can be assigned again. */
  const changing = new Set<IrExpression>()
  const functionDeclarations = new Map(
    program.statements.flatMap((statement) => (statement.kind === 'function' ? [[statement.name, statement]] : [])),
  )
  /** Every function, once it was checked by itself. */
  const checkedFunctions = new Map<FunctionNode, CheckedFunction>()
  /** The functions whose bodies are being inserted, each called by the one before. */
  const insertions: PatchFunction[] = []
  let insertedExpressions = 0
  /** How many expressions the current one is nested in, those around the calls that led to it included. */
  let depth = 0
  /** The greatest `depth` in the current function. */
  let deepest = 0
  let isTooLarge = false

  /** A body that is inserted has been checked before, so only `reportInCall` finds anything new there. */
  function report(message: string, span: Span): void {
    if (!callSpan) diagnostics.push(createError(message, span))
  }

  /** Reports why a zbuf, delay or timer cannot be created. */
  function reportCreation(name: string, message: string, span: Span): void {
    reportInCall(`cannot create "${name}" in`, message, span)
  }

  /**
   * Reports that something is not the kind of value that it has to be. Only once per call,
   * because a single wrong value can be used in many places of a function.
   */
  function reportMismatch(message: string, span: Span): void {
    const problem = 'does not fit'
    const isKnown = diagnostics.some(({ message, span }) => span.start === callSpan?.start && message.startsWith(`This call ${problem}`))
    if (!isKnown) reportInCall(problem, message, span)
  }

  /** Reports what can depend on a call. If it does, the error belongs there, and `problem` relates the call to the function. */
  function reportInCall(problem: string, message: string, span: Span): void {
    if (!callSpan) return report(message, span)
    const { start, end } = callSpan
    const callMessage = `This call ${problem} ${describeScope()}. ${message}`
    const isKnown = diagnostics.some(({ message, span }) => message === callMessage && span.start === start && span.end === end)
    if (!isKnown) diagnostics.push(createError(callMessage, callSpan))
  }

  /** How messages name the current function. */
  function describeScope(): string {
    return scope.name === null ? 'the function' : `"${scope.name}"`
  }

  /** The channel that a reference to `in` or `out` selects. Null if there was an error. */
  function checkChannel({ name, index, span }: Reference): number | null {
    if (!index) {
      report(`"${name}" needs a channel, as in "${name}[0]"`, span)
      return null
    }
    const checkedIndex = checkExpression(index)
    if (!checkedIndex) return null
    const channel = evaluateConstant(checkedIndex)
    if (channel === null) {
      report('A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, the sample rate or "let" variables', index.span)
      return null
    }
    if (!Number.isInteger(channel) || channel < 0 || channel >= maxChannels) {
      report(`A channel has to be a whole number from 0 to ${maxChannels - 1}, not ${channel}`, index.span)
      return null
    }
    // Turns -0 into 0.
    return Math.abs(channel)
  }

  /** The variable that a name stands for at this point, and whether the name is declared at all. */
  function findVariable(name: string): { variable: Variable | null; isDeclared: boolean; isOutside: boolean } {
    for (let current: Scope | null = scope; current; current = current.parent) {
      const variable = current.variables.get(name) ?? null
      if (variable || current.declaredNames.has(name)) return { variable, isDeclared: true, isOutside: current !== scope }
    }
    return { variable: null, isDeclared: false, isOutside: false }
  }

  /** Whether a name is that of a function around this point, which does not exist before its end. */
  function isFunctionAround(name: string): boolean {
    return findFunctionsAround().includes(name)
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
      report(`"${name}" is a ${isFunction(content) ? 'function' : 'variable'}, so it has no channels`, span)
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

  function checkNewName(name: string, nameSpan: Span): void {
    if (languageNames.has(name)) {
      report(`"${name}" is part of the language, so it cannot be declared`, nameSpan)
    } else if (scope.variables.has(name)) {
      report(`"${name}" is already declared`, nameSpan)
    } else if (scope.variables.size === maxVariables) {
      report(`A patch can have up to ${maxVariables} variables`, nameSpan)
    }
  }

  function checkDeclaration({ keyword, name, nameSpan, value }: Declaration): void {
    checkNewName(name, nameSpan)
    // Before the variable exists, because its own value cannot use it.
    const content = checkDeclaredValue(keyword, name, value)
    scope.variables.set(name, { role: keyword, content, isUsed: false })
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
      scope.variables.set(name, { role: keyword, content, isUsed: false })
    }
  }

  function checkFunction(declaration: FunctionDeclaration): void {
    checkNewName(declaration.name, declaration.nameSpan)
    scope.variables.set(declaration.name, { role: 'function', content: createFunction(declaration), isUsed: false })
  }

  /** Null if there was an error. */
  function createFunction(declaration: FunctionNode): PatchFunction | null {
    // A body that is inserted only contains functions that were checked together with it.
    const checked = checkedFunctions.get(declaration) ?? (callSpan ? null : checkAlone(declaration))
    return checked && { kind: 'function', name: declaration.name, declaration, parent: scope, checked }
  }

  /**
   * Checks a function by itself, whether it is called or not. This finds all errors that do not
   * depend on a call. Whatever could be fixed in some call counts as `undecided` here.
   */
  function checkAlone(declaration: FunctionNode): CheckedFunction {
    const { name, args, body } = declaration
    const [errorCount, functionCount] = [diagnostics.length, checkedFunctions.size]
    const outer = { builder, scope, depth, deepest }
    builder = new PatchBuilder()
    scope = {
      parent: outer.scope,
      declaration,
      name,
      variables: new Map(),
      declaredNames: new Set([...findArgumentNames(declaration).map(({ name }) => name), ...findDeclaredNames(body.statements)]),
    }
    depth = 0
    deepest = 0
    for (const argument of args) {
      if (argument.kind === 'options') argument.options.forEach(checkOption)
      else declareArgument(argument.name, argument.span)
    }
    checkBody(declaration)
    const checked: CheckedFunction = {
      scope,
      depth: deepest,
      hasErrors: diagnostics.length > errorCount,
      hasFunctions: checkedFunctions.size > functionCount,
      isPassed: false,
    }
    checkedFunctions.set(declaration, checked)
    ;({ builder, scope, depth, deepest } = outer)
    return checked
  }

  /** Declares what stands for an argument while the function is checked by itself. */
  function declareArgument(name: string, span: Span): UnknownValue {
    checkNewName(name, span)
    const content = createUnknown()
    scope.variables.set(name, { role: 'argument', content, isUsed: false })
    return unknowns.get(content)!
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
    report(`"return" can only be the last statement of a function${scope.declaration ? ', so nothing can follow it' : ''}`, span)
    checkValue(value)
  }

  function checkDeclaredValue(
    keyword: Declaration['keyword'],
    name: string,
    value: Expression,
  ): Variable['content'] {
    if (value.kind === 'call' && value.name === 'createParam' && !scope.declaration) return checkParam(name, value)
    if (value.kind === 'call' && value.name === 'createZbuf') return checkZbuf(name, value)
    if (value.kind === 'call' && value.name === 'createDelay') return checkDelay(name, value)
    if (value.kind === 'call' && value.name === 'createTimer') return checkTimer(name, value)
    const content = createVariableContent(keyword, name, checkValue(value), value)
    // Only another way to declare a function.
    if (value.kind === 'functionExpression' && content?.kind === 'function' && !callSpan) content.checked.isPassed = false
    return content
  }

  /** What a variable holds that is declared with the value of an expression. Null if there was an error. */
  function createVariableContent(keyword: Declaration['keyword'], name: string, value: Value | null, expression: Expression): Value | null {
    // Neither can change, so the variable is only another name for it.
    if (keyword === 'const' && value && (!isNumber(value) || unknowns.has(value))) return nameValue(value, name)
    if (value && !isNumber(value)) {
      const reason = value.kind === 'choice' ? '' : ', which never changes'
      reportMismatch(`"${name}" is declared with let, so it cannot be ${valueNames[value.kind]}${reason}. Use const instead`, expression.span)
      return null
    }
    const number = requireNumber(value, expression)
    return number && createContent(keyword, number)
  }

  /** Null if there was an error. */
  function checkZbuf(name: string, { args, span }: Call): Zbuf | null {
    if (args.length > 1) {
      report('"createZbuf" takes at most one value, the initial one, as in "const z = createZbuf(1);"', span)
      args.forEach(checkExpression)
      return null
    }
    const value = args[0] ? checkCreatorValue('createZbuf', name, args[0]) : 0
    if (value === null) return null
    if (value === undecided) return { kind: 'zbuf', name, state: builder.addState(0), initial: null, isRead: false, isWritten: false }
    // Flushed like what is written, so that a zbuf never holds a tiny value.
    const initial = evaluateConstant(flush({ kind: 'constant', type: 'sample', value }))!
    const state = builder.addState(initial)
    return { kind: 'zbuf', name, state, initial, isRead: false, isWritten: false }
  }

  /** Null if there was an error. */
  function checkDelay(name: string, { args, span }: Call): Delay | null {
    const [argument] = args
    if (!argument || args.length > 1) {
      report(`"createDelay" takes one value, the maximum time in samples, as in "${creators.get('createDelay')}"`, span)
      args.forEach(checkExpression)
      return null
    }
    const checked = checkExpression(argument)
    if (!checked) return null
    const maximum = isUndecided(checked) ? checked : builder.createFixed(checked)
    if (!maximum) {
      reportCreation(
        name,
        'The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers or "let" variables',
        argument.span,
      )
      return null
    }
    // One that depends on the sample rate can only be checked when the patch starts.
    const constant = evaluateConstant(maximum) ?? 1
    if (!(constant >= 1 && constant <= maxDelaySamples)) {
      reportCreation(name, `The maximum of a delay has to be from 1 to ${maxDelaySamples} samples, not ${constant}`, argument.span)
      return null
    }
    builder.delaySamples += Math.ceil(constant)
    if (builder.delaySamples > maxDelaySamples) {
      reportCreation(name, `The delays of a patch can be up to ${maxDelaySamples} samples long together, and with this one they are longer`, argument.span)
      return null
    }
    const delay = builder.addDelay(scope.name === null ? name : `${name} in ${scope.name}`, maximum)
    return { kind: 'delay', name, delay, maximum, isRead: false, isWritten: false }
  }

  /** Null if there was an error. */
  function checkTimer(name: string, { args, span }: Call): Timer | null {
    if (args.length > 0) {
      report(`"createTimer" takes no values, as in "${creators.get('createTimer')}"`, span)
      args.forEach(checkExpression)
      return null
    }
    // Infinity stands for "never", and stays the same when samples are added.
    const time = builder.addState(Infinity)
    const previous = builder.addState(0)
    return { kind: 'timer', name, time, previous, isRead: false, isWritten: false }
  }

  /** Null if there was an error. */
  function checkParam(name: string, { args, span }: Call): SimpleExpression | ChoiceValue | null {
    const values = args.map(checkValue)
    const hasChoices = values.map((value) => value?.kind === 'object' && value.members.has('choices'))
    if (values[0]?.kind === 'object' && args.length === 1) {
      if (hasChoices[0]) return checkChoiceParam(name, values[0], args[0]!)
      report(`"createParam" takes either a range of numbers, as in "${creators.get('createParam')}", or choices, as in "${choiceExample}"`, span)
      return null
    }
    if (hasChoices.includes(true)) {
      report(`A param has either a range of numbers or choices. With choices, the braces are all that "createParam" takes, as in "${choiceExample}"`, span)
      return null
    }
    return checkRangeParam(name, args, values, span)
  }

  /** Null if there was an error. */
  function checkRangeParam(name: string, args: Expression[], values: (Value | null)[], span: Span): SimpleExpression | null {
    const [min, max, initial, options] = args
    if (!min || !max || !initial || args.length > 4) {
      // That has its own message.
      if (args.some(({ kind }) => kind === 'list')) return null
      const hint = args.length > 4 ? '. Options can follow in braces, as in "{ mid: 0.1 }"' : ''
      report(`"createParam" takes the minimum, the maximum and the default, as in "${creators.get('createParam')}"${hint}`, span)
      return null
    }
    const numbers = [min, max, initial].map((expression, i) => {
      const number = requireNumber(values[i]!, expression)
      return number && evaluateCreatorValue('createParam', name, number, expression.span)
    })
    const optionValues = options ? checkRangeOptions(name, values[3]!, options) : noOptions
    if (!numbers.every((value) => typeof value === 'number')) return null
    const [minValue, maxValue, defaultValue] = numbers as [number, number, number]
    if (minValue >= maxValue) {
      report(
        `The minimum of a param has to be less than its maximum, but ${minValue} is not less than ${maxValue}`,
        { start: min.span.start, end: max.span.end },
      )
      return null
    }
    if (defaultValue < minValue || defaultValue > maxValue) {
      report(`The default of a param has to be from ${minValue} to ${maxValue}, not ${defaultValue}`, initial.span)
      return null
    }
    if (!optionValues) return null
    const id = params.length
    const param: RangeParam = { id, name, min: minValue, max: maxValue, default: defaultValue }
    const mid = optionValues.get('mid')
    const midProblem = mid && findMidProblem(param, mid.value)
    if (midProblem) report(midProblem, mid.span)
    const step = optionValues.get('step')
    const stepProblem = step && findStepProblem(param, step.value)
    if (stepProblem) report(stepProblem, step.span)
    if (midProblem || stepProblem) return null
    if (mid) param.mid = mid.value
    if (step) param.step = step.value
    params.push(param)
    return { kind: 'param', type: 'sample', param: id }
  }

  /** Null if there was an error. */
  function checkChoiceParam(name: string, options: ObjectValue, expression: Expression): ChoiceValue | null {
    const misplaced = rangeOptions.find(({ name }) => options.members.has(name))
    if (misplaced) {
      report(`"${misplaced.name}" is only for params with a range of numbers, not for choices`, findMemberExpression(expression, misplaced.name).span)
      return null
    }
    if (!checkOptions('createParam', choiceOptions, options, expression) || !options.isComplete) return null
    const list = options.members.get('choices')!
    const listExpression = findMemberExpression(expression, 'choices')
    if (list.kind !== 'list') {
      report('The choices of a param have to be a list of symbols, as in "[\'sine\', \'saw\']"', listExpression.span)
      return null
    }
    const choices: string[] = []
    for (const [i, item] of list.items.entries()) {
      // Every other item has been reported with the list.
      if (item?.kind !== 'symbol') return null
      const { span } = (listExpression.kind === 'list' && listExpression.items[i]) || listExpression
      if (choices.includes(item.name)) {
        report(`There already is a choice '${item.name}'`, span)
        return null
      }
      choices.push(item.name)
    }
    if (choices.length < 2) {
      report('A param needs at least two choices', listExpression.span)
      return null
    }
    const initial = options.members.get('default') ?? { kind: 'symbol', name: choices[0]! }
    const number = initial.kind === 'symbol' ? choices.indexOf(initial.name) : -1
    if (number < 0) {
      const { span } = findMemberExpression(expression, 'default')
      const actual = initial.kind === 'symbol' ? `'${initial.name}'` : describeKind(initial)
      report(`The default of a param with choices has to be one of them, not ${actual}. ${describeChoices(choices)}`, span)
      return null
    }
    const id = params.length
    params.push({ id, name, choices, default: number })
    return { kind: 'choice', name, choices, number: { kind: 'param', type: 'sample', param: id } }
  }

  /** The values of the options of a param that are given, and where. Null if there was an error. */
  function checkRangeOptions(name: string, options: Value | null, expression: Expression): ReadonlyMap<string, OptionValue> | null {
    if (!options || !checkOptions('createParam', rangeOptions, options, expression) || options.kind !== 'object') return null
    const values = new Map<string, OptionValue>()
    for (const [option, member] of options.members) {
      const memberExpression = findMemberExpression(expression, option)
      const number = requireNumber(member, memberExpression)
      const value = number && evaluateCreatorValue('createParam', name, number, memberExpression.span)
      if (typeof value === 'number') values.set(option, { value, span: memberExpression.span })
    }
    return values.size === options.members.size ? values : null
  }

  /** A value that a creator takes, which has to be known before the patch starts. Null if there was an error. */
  function checkCreatorValue(creator: string, name: string, expression: Expression): number | typeof undecided | null {
    const checked = checkExpression(expression)
    return checked && evaluateCreatorValue(creator, name, checked, expression.span)
  }

  function evaluateCreatorValue(creator: string, name: string, checked: IrExpression, span: Span): number | typeof undecided | null {
    if (isUndecided(checked)) return undecided
    const value = evaluateConstant(checked)
    if (value === null) {
      reportCreation(
        name,
        `A value for "${creator}" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, the sample rate or "let" variables`,
        span,
      )
      return null
    }
    if (!Number.isFinite(value)) {
      reportCreation(name, `A value for "${creator}" has to be finite, not ${value}`, span)
      return null
    }
    return value
  }

  /** Whether a value depends on the arguments of a function that is checked by itself, and could be fixed in a call. */
  function isUndecided(value: IrExpression): boolean {
    return !isFixed(value) && isFixed(value, assumedFixed)
  }

  function createContent(keyword: Declaration['keyword'], value: IrExpression): SimpleExpression {
    if (keyword === 'let') {
      const content = builder.createLocal(value)
      changing.add(content)
      return content
    }
    return inherit(value, builder.createFixed(value) ?? builder.createLocal(value))
  }

  function shareValue(value: IrExpression): IrExpression {
    return inherit(value, builder.share(value))
  }

  /** Passes on what is known about a value to another expression for it, which it returns. */
  function inherit<Expression extends IrExpression>(value: IrExpression, expression: Expression): Expression {
    if (isUndecided(value)) assumedFixed.add(expression)
    if (symbolConditions.has(value)) symbolConditions.add(expression)
    return expression
  }

  /** Marks what is computed from operands as a `symbolCondition` if all of them are. */
  function combineConditions(result: IrExpression, ...operands: IrExpression[]): IrExpression {
    if (operands.every((operand) => symbolConditions.has(operand))) symbolConditions.add(result)
    return result
  }

  /** A value that stays the same until the end of the sample, whatever is assigned until then. */
  function settleValue(value: Value): Value {
    if (!isNumber(value)) return value
    return changing.has(value) ? builder.createLocal(value) : shareValue(value)
  }

  /** What stands for a value that each call of the function decides about. */
  function createUnknown(): IrExpression {
    const value: IrExpression = { kind: 'local', type: 'sample', local: builder.addLocal() }
    assumedFixed.add(value)
    unknowns.set(value, { use: null, members: new Map() })
    return value
  }

  function assignOutput(channel: number, value: IrExpression): void {
    const local = outputLocals.get(channel)
    builder.body.push(local === undefined ? { kind: 'setOutput', channel, value } : { kind: 'setLocal', local, value })
    assignedOutputs.add(channel)
  }

  /**
   * What an output was assigned so far, or 0. To give that, the output is kept in a local, by the
   * assignments before this one too, and only set at the end of the sample.
   */
  function keepOutput(channel: number): IrExpression {
    let local = outputLocals.get(channel)
    if (local === undefined) {
      local = builder.addLocal()
      outputLocals.set(channel, local)
      for (const [i, statement] of builder.body.entries()) {
        if (statement.kind === 'setOutput' && statement.channel === channel) {
          builder.body[i] = { kind: 'setLocal', local, value: statement.value }
        }
      }
    }
    return assignedOutputs.has(channel) ? { kind: 'local', type: 'sample', local } : silence
  }

  function checkAssignment(assignment: Assignment): void {
    const { target, operator, value } = assignment
    switch (target.name) {
      case 'in':
        report('Inputs cannot be assigned', target.span)
        checkExpression(value)
        break
      case 'out': {
        if (scope.declaration) {
          const example = scope.name === null ? '' : `, as in "out[0] = ${scope.name}(...);"`
          report(`A function cannot use "out". Return the value instead, and assign it where ${describeScope()} is called${example}`, target.span)
          checkExpression(value)
          break
        }
        const channel = checkChannel(target)
        const checkedValue = checkExpression(value)
        if (channel === null || !checkedValue) break
        channels.outputs = Math.max(channels.outputs, channel + 1)
        assignOutput(channel, operator ? combine(operations[operator], keepOutput(channel), checkedValue) : checkedValue)
        break
      }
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
          builder.body.push({ kind: 'setLocal', local: content.local, value: newValue })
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
    if (callSpan) insertedExpressions++
    deepest = Math.max(deepest, ++depth)
    const value = translateExpression(expression)
    depth--
    return value
  }

  function translateExpression(expression: Expression): Value | null {
    switch (expression.kind) {
      case 'number':
        return { kind: 'constant', type: 'sample', value: expression.value }
      case 'symbol':
        return { kind: 'symbol', name: expression.name }
      case 'reference':
        return checkRead(expression)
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
        if (value && !callSpan) value.checked.isPassed = true
        return value
      }
      case 'object':
        return checkObject(expression)
      case 'list':
        report(`A list can only give the "choices" of a param, as in "${choiceExample}"`, expression.span)
        expression.items.forEach(checkValue)
        return null
      case 'member':
        return checkMember(expression)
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
        if (expression.operator === '==' || expression.operator === '!=') return checkEquality(expression)
        const left = checkExpression(expression.left)
        const right = checkExpression(expression.right)
        return left && right && combineConditions(combine(operations[expression.operator], left, right), left, right)
      }
      case 'conditional':
        return checkConditional(expression)
    }
  }

  /** `==` or `!=`, which can also compare symbols. Null if there was an error. */
  function checkEquality(expression: BinaryExpression): IrExpression | null {
    const { operator, left, right } = expression
    const [a, b] = [checkValue(left), checkValue(right)]
    if (!a || !b) return null
    const kinds = [findKind(a), findKind(b)]
    if (kinds.includes('function')) {
      reportMismatch(`Functions cannot be compared. To tell them apart, pass a symbol along and compare that, as in "mode == 'soft'"`, expression.span)
      return null
    }
    if (kinds.includes('symbol')) {
      const [first, second] = [requireSymbol(a, left, b, right), requireSymbol(b, right, a, left)]
      return first && second && compareSymbols(expression, first, second)
    }
    // Two unknown ones can still be symbols in a call.
    const areUnknown = kinds[0] === null && kinds[1] === null
    const first = areUnknown && isNumber(a) ? a : requireNumber(a, left)
    const second = areUnknown && isNumber(b) ? b : requireNumber(b, right)
    return first && second && combine(operations[operator], first, second)
  }

  /** Null if there was an error. */
  function compareSymbols({ operator, left, right, span }: BinaryExpression, a: Comparable, b: Comparable): IrExpression | null {
    if (a.kind === 'choice' && b.kind === 'choice') {
      reportMismatch(`Two params with choices cannot be compared with each other, only with a symbol, as in "${describePath(left) ?? a.name} == '${a.choices[0]}'"`, span)
      return null
    }
    if (a.kind === 'choice' && b.kind === 'symbol') return compareChoice(operator, a, left, b, right)
    if (a.kind === 'symbol' && b.kind === 'choice') return compareChoice(operator, b, right, a, left)
    if (a.kind === 'symbol' && b.kind === 'symbol') {
      const result = createConstant(Number((a.name === b.name) === (operator === '==')))
      symbolConditions.add(result)
      return result
    }
    // The result of every call depends on what it passes in. Until then, any comparison with that will do.
    return combine(operations[operator], isNumber(a) ? a : createConstant(0), isNumber(b) ? b : createConstant(0))
  }

  /** Null if the symbol is none of the choices, which is an error, because it is most likely misspelled. */
  function compareChoice(operator: BinaryOperator, { name, choices, number }: ChoiceValue, param: Expression, symbol: SymbolValue, expression: Expression): IrExpression | null {
    const index = choices.indexOf(symbol.name)
    if (index >= 0) return combine(operations[operator], number, createConstant(index))
    reportMismatch(`"${describePath(param) ?? name}" has no choice '${symbol.name}'. ${describeChoices(choices)}`, expression.span)
    return null
  }

  /** Reports what cannot be compared with another value, which is a symbol or can be one. Null if there was an error. */
  function requireSymbol(value: Value, expression: Expression, other: Value, otherExpression: Expression): Comparable | null {
    if (value.kind === 'symbol' || value.kind === 'choice') return value
    const unknown = findUnknown(value)
    if (unknown) unknown.use ??= 'symbol'
    if (unknown?.use === 'symbol' && isNumber(value)) return value
    const path = describePath(otherExpression)
    const otherName =
      other.kind === 'choice' ? `"${path ?? other.name}", only a symbol can, as in "${path ?? other.name} == '${other.choices[0]}'"` : 'a symbol'
    reportMismatch(`${describeSubject(expression)} is ${unknown ? `also used as ${valueNames[unknown.use!]}` : describeKind(value)}, so it cannot be compared with ${otherName}`, expression.span)
    return null
  }

  /** Null if there was an error. */
  function checkConditional({ condition, whenTrue, whenFalse }: ConditionalExpression): Value | null {
    const checkedCondition = checkExpression(condition)
    const known = checkedCondition && evaluateConstant(checkedCondition)
    const isLeftOut = checkedCondition !== null && symbolConditions.has(checkedCondition)
    const a = isLeftOut && known === 0 ? checkLeftOut(whenTrue) : checkValue(whenTrue)
    const b = isLeftOut && known !== 0 ? checkLeftOut(whenFalse) : checkValue(whenFalse)
    if (!checkedCondition || !a || !b) return null
    const kinds = [findKind(a), findKind(b)]
    if (!kinds.includes('number')) {
      if (known !== null) return known !== 0 ? a : b
      if (isUndecided(checkedCondition)) return createUnknown()
      if (kinds.includes('function')) {
        const [first, second] = [describePath(whenTrue) ?? 'a', describePath(whenFalse) ?? 'b']
        reportMismatch(
          `Which function is meant has to be known while compiling, but this condition is not. Choose between the results instead, as in "... ? ${first}(x) : ${second}(x)"`,
          condition.span,
        )
        return null
      }
      if (kinds.includes('symbol')) {
        reportMismatch('This condition can change while the patch plays, so it can only choose between numbers, not symbols', condition.span)
        return null
      }
    }
    const first = requireNumber(a, whenTrue)
    const second = requireNumber(b, whenFalse)
    if (!first || !second) return null
    if (isLeftOut) return known === 0 ? second : first
    return choose(checkedCondition, first, second)
  }

  /** Finds the errors in what a patch never uses, but leaves out all that computing it would take. */
  function checkLeftOut(expression: Expression): Value | null {
    const outerBuilder = builder
    builder = new PatchBuilder()
    const value = checkValue(expression)
    builder = outerBuilder
    return value
  }

  /** What stands for a value that is not known, because a function is checked by itself. */
  function findUnknown(value: Value): UnknownValue | undefined {
    return isNumber(value) ? unknowns.get(value) : undefined
  }

  /** Null if it is not known yet. */
  function findKind(value: Value): ValueKind | null {
    if (isFunction(value)) return 'function'
    if (!isNumber(value)) return value.kind === 'choice' ? 'symbol' : value.kind
    const unknown = unknowns.get(value)
    return unknown ? unknown.use : 'number'
  }

  /** Reports anything else where only a number can be. */
  function requireNumber(value: Value | null, expression: Expression): IrExpression | null {
    if (!value) return null
    if (isFunction(value)) {
      const path = describePath(expression)
      const hint = path ? `, as in "${getCallExample(value, path)}"` : '. Give it a name first, as in "const double = fn(x) { return x * 2; };"'
      reportMismatch(`${describeSubject(expression)} is a function, so it has to be called${hint}`, expression.span)
      return null
    }
    if (!isNumber(value)) {
      reportMismatch(`${describeSubject(expression)} is ${valueNames[value.kind]}, not a number${getNumberHint(value, expression)}`, expression.span)
      return null
    }
    const unknown = unknowns.get(value)
    if (unknown) unknown.use ??= 'number'
    if (!unknown || unknown.use === 'number') return value
    reportMismatch(`${describeSubject(expression)} is also used as ${valueNames[unknown.use!]}, so it cannot be a number`, expression.span)
    return null
  }

  function checkObject({ members }: ObjectExpression): ObjectValue {
    const values = new Map<string, Value | null>()
    for (const { name, nameSpan, value } of members) {
      if (values.has(name)) report(`The object already has a member "${name}"`, nameSpan)
      const checkedValue = name === 'choices' && value.kind === 'list' ? checkList(value) : checkValue(value)
      values.set(name, checkedValue && settleValue(checkedValue))
    }
    return { kind: 'object', members: values, isComplete: [...values.values()].every(isComplete) }
  }

  function checkList({ items }: ListExpression): ListValue {
    return {
      kind: 'list',
      items: items.map((item) => {
        const value = checkValue(item)
        if (!value || value.kind === 'symbol') return value
        const unknown = findUnknown(value)
        if (unknown) unknown.use ??= 'symbol'
        if (isNumber(value) && unknown?.use === 'symbol') return value
        reportMismatch(`A choice has to be a symbol, which is a name in quotes, not ${describeKind(value)}`, item.span)
        return null
      }),
    }
  }

  /** Null if there was an error. */
  function checkMember({ receiver, name, nameSpan }: MemberExpression): Value | null {
    const owner = checkValue(receiver)
    return owner && findMember(owner, receiver, name, nameSpan)
  }

  /** The member of what an expression gives. Null if there was an error. */
  function findMember(owner: Value, expression: Expression, name: string, span: Span): Value | null {
    const subject = describeSubject(expression)
    if (owner.kind === 'object') {
      const member = owner.members.get(name)
      if (member === undefined) reportMismatch(`${subject} has no member "${name}". ${describeMembers(owner.members.keys())}`, span)
      return member ?? null
    }
    const unknown = findUnknown(owner)
    const kind = findKind(owner)
    if (unknown && (kind === null || kind === 'object')) return useMember(unknown, name)
    reportMismatch(`${subject} is ${unknown ? `also used as ${valueNames[kind!]}` : describeKind(owner)}, so it has no member "${name}"`, span)
    return null
  }

  function useMember(unknown: UnknownValue, name: string): IrExpression {
    unknown.use = 'object'
    const member = unknown.members.get(name) ?? createUnknown()
    unknown.members.set(name, member)
    return member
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
    const hint = path === null || callSpan ? '' : getNoCallHint(findKind(callee), call.args.length, path)
    reportMismatch(`${subject} is ${unknown ? `also used as ${valueNames[unknown.use!]}` : describeKind(callee)}, so it cannot be called${hint}`, call.span)
    return checkArguments(call)
  }

  /** Reports a call with the wrong number of values. If the function was passed in, where that happened. */
  function reportCount(callee: FunctionValue, call: AnyCall, expected: string, hint = ''): void {
    const path = describeCallee(call)
    const subject = path === null ? 'This function' : `"${path}"`
    if (!callSpan) return report(`${subject} takes ${expected}, as in "${getCallExample(callee, path)}"${hint}`, call.span)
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

  /** Whether a value that a function was given for its options is an object with the right members. */
  function checkOptions(functionName: string, options: OptionInfo[], value: Value, expression: Expression): boolean {
    const { span } = expression
    if (value.kind !== 'object') {
      const unknown = findUnknown(value)
      if (unknown && (unknown.use === null || unknown.use === 'object')) {
        unknown.use = 'object'
        return true
      }
      reportMismatch(`The options of "${functionName}" have to be in braces, as in "{ ${options[0]!.name}: ${options[0]!.example} }"`, span)
      return false
    }
    const names = options.map(({ name }) => name)
    const unknownNames = [...value.members.keys()].filter((name) => !names.includes(name))
    for (const name of unknownNames) {
      const member = expression.kind === 'object' ? expression.members.find((member) => member.name === name) : undefined
      reportMismatch(`"${functionName}" has no option "${name}". ${describeMembers(names)}`, member?.nameSpan ?? span)
    }
    // With an unknown one, it is most likely only misspelled.
    const missing = unknownNames.length > 0 ? undefined : options.find(({ name, isRequired }) => isRequired && !value.members.has(name))
    if (missing) reportMismatch(`"${functionName}" needs the option "${missing.name}"`, span)
    return unknownNames.length === 0 && !missing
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
    const isTooDeep = depth + checked.depth > maxDepth
    if (insertedExpressions > maxInsertedExpressions || builder.locals.length > maxInsertedLocals || isTooDeep) {
      if (!isTooLarge) {
        const message =
          (isTooDeep && findRecursionProblem(patchFunction)) ||
          'The patch gets too large with this call. Each call inserts the whole body of the function, and of all functions that it calls in turn'
        diagnostics.push(createError(message, callSpan ?? span))
      }
      isTooLarge = true
      return null
    }
    const [outerScope, outerCallSpan] = [scope, callSpan]
    const variables = new Map<string, Variable>()
    // The defaults of options belong to the function too.
    scope = { parent, declaration, name, variables, declaredNames: checked.scope.declaredNames }
    callSpan ??= span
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
    scope = outerScope
    callSpan = outerCallSpan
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
    const isInFunction = scope.declaration !== null
    const caller = declaration && findFunctionsAround().find((caller) => callsFunction(declaration, caller))
    if (name === curveName) {
      report(`"${name}" bends a segment, so it can only be a level of "segments", as in "${curveExample}"`, span)
    } else if (name === 'createParam' && isInFunction) {
      report(`A function cannot create a param. Create it above ${describeScope()}, which can then read it, or pass it in as an argument`, span)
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

  /** The names of the functions that contain this point. */
  function findFunctionsAround(): string[] {
    const names: string[] = []
    for (let current: Scope | null = scope; current; current = current.parent) if (current.name !== null) names.push(current.name)
    return names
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
    const { method, args, span } = call
    const store = checkReceiver(call)
    if (store && !isStore(store)) return checkValueCall(store, call)
    const count = store?.kind === 'delay' ? 1 : 0
    if (store && method !== 'read') {
      report(`"${store.name}.${method}" gives no value, so it has to be a statement of its own`, span)
    } else if (store && args.length !== count) {
      const expected = count === 1 ? 'one value, the time in samples' : 'no values'
      report(`"${store.name}.read" takes ${expected}, as in "${getReadExample(store)}"`, span)
    } else if (store) {
      store.isRead = true
      if (store.kind === 'zbuf') return createStateRead(store.state)
      if (store.kind === 'timer') return createStateRead(store.time)
      const time = checkExpression(args[0]!)
      return time && translateDelayRead(store, time, shareValue)
    }
    args.forEach(checkExpression)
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

  /** A call of a method as a statement, which can only be the one that changes the zbuf, delay or timer. */
  function checkStoreStatement(store: Store, { method, args, span }: MethodCall): void {
    if (method === 'read') {
      report(`"${store.name}.read" has no effect as a statement, only as a value, as in "out[0] = ${getReadExample(store)};"`, span)
    } else if (args.length !== 1) {
      const { expected, example } = writers[store.kind]
      report(`"${store.name}.${method}" takes ${expected}, as in "${store.name}.${method}(${example});"`, span)
    } else if (store.isWritten) {
      // A timer restarts again and again, so "only once" would be wrong there.
      const problem =
        store.kind === 'timer'
          ? 'already has a "restart", and a timer can only have one'
          : `is already written, and a ${store.kind} can only be written once`
      report(`"${store.name}" ${problem}`, span)
    }
    const [value] = args.map(checkExpression)
    store.isWritten = true
    if (!value) return
    // Computed here, because the variables in it can change later, but not stored until the end of the sample.
    // A condition is not flushed, because tiny values hold as well.
    const written = builder.createLocal(store.kind === 'timer' ? value : flush(value))
    switch (store.kind) {
      case 'zbuf':
        builder.stateUpdates.push({ kind: 'setState', state: store.state, value: written })
        break
      case 'delay':
        builder.stateUpdates.push({ kind: 'writeDelay', delay: store.delay, value: written })
        break
      case 'timer':
        builder.stateUpdates.push(
          { kind: 'setState', state: store.time, value: translateTimerUpdate(store, written) },
          { kind: 'setState', state: store.previous, value: written },
        )
    }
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
    if (callSpan || owner.kind === 'object' || findUnknown(owner)) return findMember(owner, receiver, method, methodSpan)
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

  function checkRead(reference: Reference): Value | null {
    const example = reference.name === curveName ? curveExample : creators.get(reference.name)
    if (example) {
      report(`"${reference.name}" has to be called, as in "${example}"`, reference.span)
      return null
    }
    switch (reference.name) {
      case 'out':
        report('Outputs cannot be read', reference.span)
        return null
      case 'in': {
        if (scope.declaration) {
          report(`A function cannot use "in". Give it an argument for the input, and pass "in[0]" in where ${describeScope()} is called`, reference.span)
          return null
        }
        const channel = checkChannel(reference)
        if (channel === null) return null
        channels.inputs = Math.max(channels.inputs, channel + 1)
        return { kind: 'input', type: 'sample', channel }
      }
      default: {
        const languageValue = languageValues.get(reference.name) ?? findLanguageFunction(reference.name)
        if (!languageValue) return checkVariableRead(reference)
        if (!reference.index) return languageValue
        report(`"${reference.name}" is ${describeKind(languageValue)}, so it has no channels`, reference.span)
        return null
      }
    }
  }

  /** Null if there was an error. */
  function checkVariableRead(reference: Reference): Value | null {
    const variable = checkVariable(reference)
    if (!variable) return null
    variable.isUsed = true
    const { content } = variable
    if (content?.kind === 'function' && !callSpan) content.checked.isPassed = true
    if (!isStore(content)) return content
    const { name, kind } = content
    report(`"${name}" is a ${kind}, not a number. ${readHints[kind]} "${getReadExample(content)}"`, reference.span)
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
  for (let channel = 0; channel < channels.outputs; channel++) {
    const local = outputLocals.get(channel)
    if (local !== undefined) builder.body.push({ kind: 'setOutput', channel, value: { kind: 'local', type: 'sample', local } })
    else if (!assignedOutputs.has(channel)) builder.body.push({ kind: 'setOutput', channel, value: silence })
  }
  return { ir: builder.build(channels, params.map(translateParam)), params, delayNames: builder.delayNames }
}

function translateParam(param: ParamInfo): IrParam {
  return param.choices
    ? { min: 0, max: param.choices.length - 1, default: param.default }
    : { min: param.min, max: param.max, default: param.default }
}

function findDeclaredNames(statements: Statement[]): Set<string> {
  return new Set(statements.flatMap(getDeclarations).map(({ name }) => name))
}

/** The names that a statement declares. */
function getDeclarations(statement: Statement): DeclaredName[] {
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

/** The names of the arguments and the options of a function. */
function findArgumentNames({ args }: FunctionNode): DeclaredName[] {
  return args.flatMap((argument) => (argument.kind === 'options' ? argument.options : [{ name: argument.name, nameSpan: argument.span }]))
}

/** How many values a call needs at least. Options at the end can be left out if all of them have a default. */
function countRequired({ args }: FunctionNode): number {
  return args.findLastIndex((argument) => argument.kind === 'name' || argument.options.some(({ fallback }) => !fallback)) + 1
}

function getOptionInfo({ name, fallback }: Option): OptionInfo {
  return { name, isRequired: !fallback, example: getOptionExample(fallback) }
}

/** A value that fits an option, going by its default. */
function getOptionExample(fallback: Expression | null): string {
  if (fallback?.kind === 'symbol') return `'${fallback.name}'`
  if (fallback?.kind === 'functionExpression') return 'tanh'
  return fallback?.kind === 'reference' && languageFunctions.has(fallback.name) ? fallback.name : '1'
}

function describeArgumentCount(declaration: FunctionNode): string {
  const required = countRequired(declaration)
  const { length } = declaration.args
  return describeCount(required) + (required < length ? `, or ${describeCount(length)} with options` : '')
}

/** The names of all functions that are called anywhere in a part of the syntax tree. */
function findCalledNames(node: object, names = new Set<string>()): Set<string> {
  if ('kind' in node && node.kind === 'call') names.add((node as Call).name)
  for (const child of Object.values(node)) if (typeof child === 'object' && child !== null) findCalledNames(child, names)
  return names
}

/** How a function is called that stands for `path`, with the names of its arguments and of the options that it needs. */
function getCallExample(callee: FunctionValue, path: string | null): string {
  const name = path ?? 'f'
  if (callee.kind === 'languageFunction') return callee.languageFunction.example.replace(callee.name, () => name)
  const { declaration } = callee
  const args = declaration.args.slice(0, countRequired(declaration)).map((argument) => {
    if (argument.kind === 'name') return argument.name
    const names = argument.options.flatMap(({ name, fallback }) => (fallback ? [] : name))
    return names.length > 0 ? `{ ${names.join(', ')} }` : '{}'
  })
  return `${name}(${args.join(', ')})`
}

/** Whether an argument of a function that is checked by itself can be a function, going by what is known so far. */
function canBeFunction(unknown: UnknownValue | undefined): boolean {
  return unknown?.use === null || unknown?.use === 'function'
}

type AnyCall = Call | MethodCall | ResultCall

/** How messages name what is called. Null if it has no name. */
function describeCallee(call: AnyCall): string | null {
  if (call.kind === 'call') return call.name
  if (call.kind === 'resultCall') return describePath(call.callee)
  const owner = describePath(call.receiver)
  return owner && `${owner}.${call.method}`
}

/** What to write instead of a call of something that is not a function, for the end of a message. */
function getNoCallHint(kind: ValueKind | null, argumentCount: number, path: string): string {
  if (argumentCount === 0) return `. Without the parentheses, "${path}" is its value`
  return kind === 'number' && argumentCount === 1 ? `. To multiply, write "${path} * (...)"` : ''
}

function findLanguageFunction(name: string): LanguageFunctionValue | null {
  const languageFunction = languageFunctions.get(name)
  return languageFunction ? { kind: 'languageFunction', name, languageFunction } : null
}

/** Lets messages about a function without a name use that of what holds it. */
function nameValue(value: Value, name: string): Value {
  return value.kind === 'function' && value.name === null ? { ...value, name } : value
}

/** How messages name the kinds of values. */
const valueNames: Record<Exclude<Value, IrExpression>['kind'] | 'number', string> = {
  number: 'a number',
  object: 'an object',
  symbol: 'a symbol',
  choice: 'a param with choices',
  list: 'a list',
  function: 'a function',
  languageFunction: 'a function',
}

/** What can be on a side of a comparison of symbols. A number stands for an unknown symbol. */
type Comparable = SymbolValue | ChoiceValue | IrExpression

function describeKind(value: Value): string {
  return valueNames[isNumber(value) ? 'number' : value.kind]
}

/** Whether a value is in the IR. That includes what stands for an unknown value, which can turn out to be something else. */
function isNumber(value: Value): value is IrExpression {
  return !Object.hasOwn(valueNames, value.kind)
}

/** Whether a value has no error anywhere in it. */
function isComplete(value: Value | null): value is Value {
  if (value?.kind === 'list') return !value.items.includes(null)
  return value !== null && (value.kind !== 'object' || value.isComplete)
}

/** How messages name what an expression gives. Null if it has no name. */
function describePath(expression: Expression): string | null {
  switch (expression.kind) {
    case 'reference':
      return expression.index ? null : expression.name
    case 'call':
      return `${expression.name}(...)`
    case 'resultCall': {
      const callee = describePath(expression.callee)
      return callee && `${callee}(...)`
    }
    case 'member': {
      const owner = describePath(expression.receiver)
      return owner && `${owner}.${expression.name}`
    }
    default:
      return null
  }
}

/** How messages start that are about what an expression gives. */
function describeSubject(expression: Expression): string {
  if (expression.kind === 'symbol') return `'${expression.name}'`
  const path = describePath(expression)
  return path ? `"${path}"` : 'This'
}

/** How to get to a number from something else, for the end of a message. */
function getNumberHint(value: Exclude<Value, IrExpression | FunctionValue>, expression: Expression): string {
  const path = describePath(expression)
  if (value.kind === 'symbol') return `. It can only be compared, as in "${path ?? 'mode'} == '${value.name}'"`
  if (value.kind === 'choice') return `. It can only be compared, as in "${path ?? value.name} == '${value.choices[0]}'"`
  const example = path && value.kind === 'object' && findNumberPath(value)
  return example ? `. Use one of its members, as in "${path}${example}"` : ''
}

/** What is wrong with the `mid` of a param. Null if it is right. */
function findMidProblem({ min, max }: RangeParam, mid: number): string | null {
  if (mid > min && mid < max) return null
  return `The mid of a param has to be between its minimum and its maximum, so above ${min} and below ${max}, not ${mid}`
}

/** What is wrong with the `step` of a param. Null if it is right. */
function findStepProblem({ min, max, default: initial }: RangeParam, step: number): string | null {
  const range = max - min
  // Both can have rounding errors.
  if (!(step > 0 && step <= range * (1 + 1e-9))) {
    return `The step of a param has to be above 0 and at most ${Number(range.toPrecision(12))}, the distance from its minimum to its maximum, not ${step}`
  }
  if (range / step > Number.MAX_SAFE_INTEGER) return `A step of ${step} is too small for a range from ${min} to ${max}`
  for (const [name, value] of [['maximum', max], ['default', initial]] as const) {
    if (isOnStep(min, max, step, value)) continue
    const index = Math.floor(countSteps(min, step, value))
    const [below, above] = [getStepValue(min, step, index), getStepValue(min, step, index + 1)]
    return `With a step of ${step}, the ${name} of the param has to be ${below} or ${above}, not ${value}`
  }
  return null
}

/** What gives a member of an object: its own expression if that is there in braces, otherwise one that reads it. */
function findMemberExpression(object: Expression, name: string): Expression {
  const member = object.kind === 'object' ? object.members.find((member) => member.name === name) : undefined
  return member?.value ?? { kind: 'member', receiver: object, name, nameSpan: object.span, span: object.span }
}

/** The members that lead to a number in an object, as in ".filter.cutoff". Null if there is none at the start. */
function findNumberPath(object: ObjectValue): string | null {
  let path = ''
  let value: Value | null = object
  while (value?.kind === 'object') {
    const members: [string, Value | null][] = [...value.members]
    const member = members.find(([, value]) => value && isNumber(value)) ?? members.find(([, value]) => !value || value.kind === 'object')
    if (!member) return null
    path += `.${member[0]}`
    value = member[1]
  }
  return path
}

function describeMembers(names: Iterable<string>): string {
  return describeNames(Array.from(names, (name) => `"${name}"`))
}

function describeChoices(choices: readonly string[]): string {
  return describeNames(choices.map((name) => `'${name}'`))
}

function describeNames(quoted: string[]): string {
  const last = quoted.pop()
  if (last === undefined) return 'It has none'
  return `It has ${quoted.length > 0 ? `${quoted.join(', ')} and ` : ''}${last}`
}

function isParam(content: Variable['content'] | undefined): boolean {
  return content?.kind === 'param' || content?.kind === 'choice'
}

function isFunction(content: Variable['content'] | undefined): content is FunctionValue {
  return content?.kind === 'function' || content?.kind === 'languageFunction'
}

function isStore(content: Variable['content'] | undefined): content is Store {
  return content?.kind === 'zbuf' || content?.kind === 'delay' || content?.kind === 'timer'
}

/** How messages introduce the example of a read. */
const readHints = {
  zbuf: 'Its value is',
  delay: 'Read it at a time in samples, as in',
  timer: 'Its time in samples is',
} as const

function getReadExample({ kind, name }: Store): string {
  return kind === 'delay' ? `${name}.read(100)` : `${name}.read()`
}

/** What reading a store gives as long as nothing has changed it. */
function getInitialValue(store: Store): number | string {
  switch (store.kind) {
    case 'zbuf':
      return store.initial ?? 'its initial value'
    case 'delay':
      return 0
    case 'timer':
      return Infinity
  }
}

function createStateRead(state: number): IrExpression {
  return { kind: 'state', type: 'sample', state }
}

/** The time on the next sample: 0 if the condition holds now and did not on the previous sample, otherwise one more. */
function translateTimerUpdate({ time, previous }: Timer, condition: IrExpression): IrExpression {
  const didNotHold = combine('equal', createStateRead(previous), createConstant(0))
  return choose(
    combine('and', condition, didNotHold),
    createConstant(0),
    combine('add', createStateRead(time), createConstant(1)),
  )
}

/**
 * Limits the time to what the delay holds, and interpolates between two samples. Without a fraction
 * the result is the value itself, whatever the next one is. NaN as the time has a NaN as its
 * fraction, and so gives NaN.
 */
function translateDelayRead({ delay, maximum }: Delay, time: IrExpression, share: Share): IrExpression {
  const readAt = (time: IrExpression): IrExpression => ({ kind: 'readDelay', type: 'sample', delay, time })
  const limited = share(combine('min', combine('max', time, createConstant(1)), maximum))
  const whole = share(createUnary('floor', limited))
  const fraction = share(combine('subtract', limited, whole))
  if (evaluateConstant(fraction) === 0) return readAt(whole)
  const value = share(readAt(whole))
  const next = readAt(combine('add', whole, createConstant(1)))
  return choose(combine('equal', fraction, createConstant(0)), value, translateLerp([value, next, fraction], share))
}

const silence: IrExpression = { kind: 'constant', type: 'sample', value: 0 }

function flush(operand: IrExpression): IrExpression {
  return { kind: 'flush', type: 'sample', operand }
}
