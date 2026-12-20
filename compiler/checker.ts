import type { ParamInfo } from '../runtime/abi'
import { translateCos, translateSin } from '../runtime/sine'
import { evaluateConstant } from './constants'
import { createError, createWarning, hasErrors, type Diagnostic, type Span } from './diagnostics'
import {
  combine,
  createConstant,
  createUnary,
  type IrBinaryOperation,
  type IrExpression,
  type IrPatch,
  type IrState,
  type IrStatement,
  type IrType,
  type IrUnaryOperation,
} from './ir'
import type {
  Assignment,
  BinaryOperator,
  Call,
  Declaration,
  Expression,
  MethodCall,
  Program,
  Reference,
  Statement,
} from './syntax'

/** As many as Web Audio guarantees for a connection. */
const maxChannels = 32

/** Well below the number of locals that browsers accept in a function, which is 50000. */
const maxVariables = 10000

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

/** What computes a value from others. */
interface LanguageFunction {
  /** How many values it takes. */
  count: 1 | 2 | 3
  example: string
  /** Translates a call with that many values. One that the result uses more than once has to go through `share`. */
  translate: (values: IrExpression[], share: Share) => IrExpression
}

/** Gives an expression for the same value that can be used any number of times, so that it is computed once. */
type Share = (value: IrExpression) => IrExpression

/** How messages tell the number of values. */
const countNames = { 1: 'one value', 2: 'two values', 3: 'three values' } as const

const languageFunctions = new Map<string, LanguageFunction>([
  ['abs', createUnaryFunction('absolute', 'abs(in[0])')],
  ['sqrt', createUnaryFunction('squareRoot', 'sqrt(in[0])')],
  ['floor', createUnaryFunction('floor', 'floor(in[0])')],
  ['min', createBinaryFunction('min', 'min(in[0], 0.5)')],
  ['max', createBinaryFunction('max', 'max(in[0], -0.5)')],
  ['clamp', { count: 3, example: 'clamp(in[0], -0.5, 0.5)', translate: translateClamp }],
  ['fract', { count: 1, example: 'fract(in[0])', translate: translateFract }],
  ['wrap', { count: 3, example: 'wrap(in[0], -0.5, 0.5)', translate: translateWrap }],
  ['lerp', { count: 3, example: 'lerp(in[0], in[1], 0.5)', translate: translateLerp }],
  ['sin', { count: 1, example: 'sin(in[0])', translate: ([x], share) => translateSin(x!, share) }],
  ['cos', { count: 1, example: 'cos(in[0])', translate: ([x], share) => translateCos(x!, share) }],
  ['msToSamples', createConversion('msToSamples(5)', (ms, rate) => combine('divide', combine('multiply', ms, rate), createConstant(1000)))],
  ['secToSamples', createConversion('secToSamples(2)', (sec, rate) => combine('multiply', sec, rate))],
  ['samplesToMs', createConversion('samplesToMs(100)', (samples, rate) => combine('divide', combine('multiply', samples, createConstant(1000)), rate))],
  ['samplesToSec', createConversion('samplesToSec(100)', (samples, rate) => combine('divide', samples, rate))],
  ['hzToSamples', createConversion('hzToSamples(440)', (hz, rate) => combine('divide', rate, hz))],
  ['hzToPhase', createConversion('hzToPhase(440)', (hz, rate) => combine('divide', hz, rate))],
  ['hzToRadians', createConversion('hzToRadians(440)', (hz, rate) => combine('divide', combine('multiply', createConstant(2 * Math.PI), hz), rate))],
])

/** What creates something when the patch starts, with an example of each. */
const creators = new Map([
  ['createParam', 'const gain = createParam(0, 1, 0.5);'],
  ['createZbuf', 'const z = createZbuf();'],
])

/** The names that a patch cannot declare. */
export const languageNames: ReadonlySet<string> = new Set([
  'in',
  'out',
  ...creators.keys(),
  ...languageValues.keys(),
  ...languageFunctions.keys(),
])

type NumberContent = Extract<IrExpression, { kind: 'constant' | 'param' | 'local' }>

/** A one-sample delay. */
interface Zbuf {
  kind: 'zbuf'
  name: string
  /** Holds the value written on the previous sample. */
  state: number
  /** What it holds until then. */
  initial: number
  isRead: boolean
  isWritten: boolean
}

interface Variable {
  keyword: Declaration['keyword']
  /**
   * For a number, what reading it gives: its value if that is constant,
   * otherwise its param or local. Null if the value has an error.
   */
  content: NumberContent | Zbuf | null
}

/**
 * Checks what the syntax tree means and translates it to the IR on the way. The
 * result is only valid if no errors were reported.
 */
export function check(program: Program, diagnostics: Diagnostic[]): IrPatch {
  const channels = { inputs: 0, outputs: 0 }
  const assignedOutputs = new Set<number>()
  const params: ParamInfo[] = []
  const locals: IrType[] = []
  const states: IrState[] = []
  const body: IrStatement[] = []
  /** What ends every sample: the states take their new values once nothing reads the old ones any more. */
  const stateUpdates: IrStatement[] = []
  /** The variables declared so far, by name. */
  const variables = new Map<string, Variable>()
  /** Every name that is declared anywhere, to tell one that comes too early from an unknown one. */
  const declaredNames = new Set(
    program.statements.flatMap((statement) => (statement.kind === 'declaration' ? statement.name : [])),
  )

  const readNames = new Set<string>()

  function report(message: string, span: Span): void {
    diagnostics.push(createError(message, span))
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
      report('A channel has to be constant, so it cannot depend on inputs, params, zbufs, the sample rate or "let" variables', index.span)
      return null
    }
    if (!Number.isInteger(channel) || channel < 0 || channel >= maxChannels) {
      report(`A channel has to be a whole number from 0 to ${maxChannels - 1}, not ${channel}`, index.span)
      return null
    }
    // Turns -0 into 0.
    return Math.abs(channel)
  }

  /** The variable that a reference stands for. Null if there was an error. */
  function checkVariable({ name, index, span }: Reference): Variable | null {
    const variable = variables.get(name)
    if (!variable) {
      report(declaredNames.has(name) ? `"${name}" is used before its declaration` : `Unknown name "${name}"`, span)
      return null
    }
    if (index) {
      report(`"${name}" is a variable, so it has no channels`, span)
      return null
    }
    return variable
  }

  /** The variable that an assignment changes. Null if there was an error. */
  function checkAssignedVariable(target: Reference): Variable | null {
    if (languageNames.has(target.name)) {
      report(`"${target.name}" is part of the language, so it cannot be assigned`, target.span)
      return null
    }
    const variable = checkVariable(target)
    if (variable?.content?.kind === 'param') {
      report(`"${target.name}" is a param, so it cannot be assigned`, target.span)
      return null
    }
    if (variable?.content?.kind === 'zbuf') {
      report(`"${target.name}" is a zbuf, so it cannot be assigned, only written, as in "${target.name}.write(1);"`, target.span)
      return null
    }
    if (variable?.keyword === 'const') {
      report(`"${target.name}" is declared with const, so it cannot be assigned again`, target.span)
      return null
    }
    return variable
  }

  function checkDeclaration({ keyword, name, nameSpan, value }: Declaration): void {
    if (languageNames.has(name)) {
      report(`"${name}" is part of the language, so it cannot be declared`, nameSpan)
    } else if (variables.has(name)) {
      report(`"${name}" is already declared`, nameSpan)
    } else if (variables.size === maxVariables) {
      report(`A patch can have up to ${maxVariables} variables`, nameSpan)
    }
    // Before the variable exists, because its own value cannot use it.
    const content = checkDeclaredValue(keyword, name, value)
    variables.set(name, { keyword, content })
  }

  function checkDeclaredValue(
    keyword: Declaration['keyword'],
    name: string,
    value: Expression,
  ): Variable['content'] {
    if (value.kind === 'call' && value.name === 'createParam') return checkParam(name, value)
    if (value.kind === 'call' && value.name === 'createZbuf') return checkZbuf(name, value)
    const checkedValue = checkExpression(value)
    return checkedValue && createContent(keyword, checkedValue)
  }

  /** Null if there was an error. */
  function checkZbuf(name: string, { args, span }: Call): Zbuf | null {
    if (args.length > 1) {
      report('"createZbuf" takes at most one value, the initial one, as in "const z = createZbuf(1);"', span)
      args.forEach(checkExpression)
      return null
    }
    const value = args[0] ? checkCreatorValue('createZbuf', args[0]) : 0
    if (value === null) return null
    // Flushed like what is written, so that a zbuf never holds a tiny value.
    const initial = evaluateConstant(flush({ kind: 'constant', type: 'sample', value }))!
    const state = states.length
    states.push({ type: 'sample', initial })
    return { kind: 'zbuf', name, state, initial, isRead: false, isWritten: false }
  }

  /** Null if there was an error. */
  function checkParam(name: string, { args, span }: Call): NumberContent | null {
    const [min, max, initial] = args
    if (!min || !max || !initial || args.length > 3) {
      report(`"createParam" takes the minimum, the maximum and the default, as in "${creators.get('createParam')}"`, span)
      args.forEach(checkExpression)
      return null
    }
    const values = args.map((value) => checkCreatorValue('createParam', value))
    if (!values.every((value) => value !== null)) return null
    const [minValue, maxValue, defaultValue] = values as [number, number, number]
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
    const id = params.length
    params.push({ id, name, min: minValue, max: maxValue, default: defaultValue })
    return { kind: 'param', type: 'sample', param: id }
  }

  /** A value that a creator takes, which has to be known before the patch starts. Null if there was an error. */
  function checkCreatorValue(creator: string, expression: Expression): number | null {
    const checked = checkExpression(expression)
    if (!checked) return null
    const value = evaluateConstant(checked)
    if (value === null) {
      report(
        `A value for "${creator}" has to be constant, so it cannot depend on inputs, params, zbufs, the sample rate or "let" variables`,
        expression.span,
      )
      return null
    }
    if (!Number.isFinite(value)) {
      report(`A value for "${creator}" has to be finite, not ${value}`, expression.span)
      return null
    }
    return value
  }

  function createContent(keyword: Declaration['keyword'], value: IrExpression): NumberContent {
    const constant = keyword === 'const' ? evaluateConstant(value) : null
    return constant === null ? createLocal(value) : { kind: 'constant', type: 'sample', value: constant }
  }

  /** Only for use within the current statement, because a variable or param is given as it is. */
  function shareValue(value: IrExpression): IrExpression {
    const constant = evaluateConstant(value)
    if (constant !== null) return { kind: 'constant', type: 'sample', value: constant }
    const isComputed = 'operand' in value || 'left' in value || 'condition' in value
    return isComputed ? createLocal(value) : value
  }

  /** Computes a value at this point of the patch, for later use. */
  function createLocal(value: IrExpression): NumberContent {
    const local = locals.length
    locals.push('sample')
    body.push({ kind: 'setLocal', local, value })
    return { kind: 'local', type: 'sample', local }
  }

  function checkAssignment({ target, value }: Assignment): void {
    switch (target.name) {
      case 'in':
        report('Inputs cannot be assigned', target.span)
        checkExpression(value)
        break
      case 'out': {
        const channel = checkChannel(target)
        const checkedValue = checkExpression(value)
        if (channel === null || !checkedValue) break
        channels.outputs = Math.max(channels.outputs, channel + 1)
        assignedOutputs.add(channel)
        body.push({ kind: 'setOutput', channel, value: checkedValue })
        break
      }
      default: {
        const variable = checkAssignedVariable(target)
        const checkedValue = checkExpression(value)
        if (checkedValue && variable?.content?.kind === 'local') {
          body.push({ kind: 'setLocal', local: variable.content.local, value: checkedValue })
        }
      }
    }
  }

  /** Null if there was an error, so that what depends on the value does not cause more. */
  function checkExpression(expression: Expression): IrExpression | null {
    switch (expression.kind) {
      case 'number':
        return { kind: 'constant', type: 'sample', value: expression.value }
      case 'reference':
        return checkRead(expression)
      case 'call':
        return checkCall(expression)
      case 'methodCall':
        return checkMethodCall(expression)
      case 'negate': {
        const operand = checkExpression(expression.operand)
        return operand && { kind: 'negate', type: 'sample', operand }
      }
      case 'not': {
        const operand = checkExpression(expression.operand)
        // Also right for NaN, which holds as a condition and does not equal 0.
        return operand && combine('equal', operand, createConstant(0))
      }
      case 'binary': {
        const left = checkExpression(expression.left)
        const right = checkExpression(expression.right)
        return left && right && { kind: operations[expression.operator], type: 'sample', left, right }
      }
      case 'conditional': {
        const condition = checkExpression(expression.condition)
        const whenTrue = checkExpression(expression.whenTrue)
        const whenFalse = checkExpression(expression.whenFalse)
        return condition && whenTrue && whenFalse && { kind: 'select', type: 'sample', condition, whenTrue, whenFalse }
      }
    }
  }

  /** A call that is used as a value. Null if there was an error. */
  function checkCall(call: Call): IrExpression | null {
    const languageFunction = languageFunctions.get(call.name)
    if (languageFunction) return checkFunctionCall(call, languageFunction)
    reportCall(call)
    call.args.forEach(checkExpression)
    return null
  }

  /** Null if there was an error. */
  function checkFunctionCall({ name, args, span }: Call, { count, example, translate }: LanguageFunction): IrExpression | null {
    const hasRightCount = args.length === count
    if (!hasRightCount) report(`"${name}" takes ${countNames[count]}, as in "${example}"`, span)
    const values = args.map(checkExpression)
    return hasRightCount && values.every((value) => value !== null) ? translate(values, shareValue) : null
  }

  /** Reports a call of something that is not a function. */
  function reportCall({ name, span }: Call): void {
    const example = creators.get(name)
    if (example) {
      report(`"${name}" has to be the whole value of a declaration, as in "${example}"`, span)
    } else {
      const known = languageNames.has(name) || declaredNames.has(name)
      report(known ? `"${name}" is not a function` : `Unknown function "${name}"`, span)
    }
  }

  /** A method call that is used as a value. Null if there was an error. */
  function checkMethodCall(call: MethodCall): IrExpression | null {
    const { method, args, span } = call
    const zbuf = checkReceiver(call)
    if (zbuf && method === 'write') {
      report(`"${zbuf.name}.write" gives no value, so it has to be a statement of its own`, span)
    } else if (zbuf && args.length > 0) {
      report(`"${zbuf.name}.read" takes no values, as in "${zbuf.name}.read()"`, span)
    } else if (zbuf) {
      zbuf.isRead = true
      return { kind: 'state', type: 'sample', state: zbuf.state }
    }
    args.forEach(checkExpression)
    return null
  }

  function checkCallStatement(call: Call | MethodCall): void {
    if (call.kind === 'call') {
      const languageFunction = languageFunctions.get(call.name)
      if (languageFunction) {
        report(`"${call.name}" has no effect as a statement, only as a value, as in "out[0] = ${languageFunction.example};"`, call.span)
      } else {
        reportCall(call)
      }
      call.args.forEach(checkExpression)
      return
    }
    const { method, args, span } = call
    const zbuf = checkReceiver(call)
    if (zbuf && method === 'read') {
      report(`"${zbuf.name}.read" has no effect as a statement, only as a value, as in "out[0] = ${zbuf.name}.read();"`, span)
    } else if (zbuf && args.length !== 1) {
      report(`"${zbuf.name}.write" takes one value, as in "${zbuf.name}.write(1);"`, span)
    } else if (zbuf?.isWritten) {
      report(`"${zbuf.name}" is already written, and a zbuf can only be written once`, span)
    }
    const [value] = args.map(checkExpression)
    if (!zbuf) return
    zbuf.isWritten = true
    if (!value) return
    // Computed here, because the variables in it can change later, but not stored until the end of the sample.
    const written = createLocal(flush(value))
    stateUpdates.push({ kind: 'setState', state: zbuf.state, value: written })
  }

  /** The zbuf whose `read` or `write` is called. Null if there was an error. */
  function checkReceiver({ receiver, method, methodSpan }: MethodCall): Zbuf | null {
    const zbuf = receiver.kind === 'reference' ? checkZbufReference(receiver) : null
    if (receiver.kind !== 'reference' && checkExpression(receiver)) {
      report('Only a zbuf has methods', receiver.span)
    }
    if (zbuf && method !== 'read' && method !== 'write') {
      report(`Unknown method "${method}". A zbuf has "read" and "write"`, methodSpan)
      return null
    }
    return zbuf
  }

  /** Null if there was an error. */
  function checkZbufReference(reference: Reference): Zbuf | null {
    const { name, span } = reference
    const isLanguageName = languageNames.has(name)
    const content = isLanguageName ? null : checkVariable(reference)?.content
    if (content?.kind === 'zbuf') return content
    if (isLanguageName || content) report(`"${name}" is not a zbuf, so it has no methods`, span)
    return null
  }

  /** Only without errors, because a variable can look unused just because of one. */
  function warnAboutUnusedVariables(): void {
    if (hasErrors(diagnostics)) return
    for (const statement of program.statements) {
      if (statement.kind !== 'declaration') continue
      const problem = findMissingUse(statement.name)
      if (problem) diagnostics.push(createWarning(`"${statement.name}" is ${problem}`, statement.nameSpan))
    }
  }

  function findMissingUse(name: string): string | null {
    const content = variables.get(name)?.content
    if (content?.kind !== 'zbuf') return readNames.has(name) ? null : 'never read'
    if (!content.isRead) return content.isWritten ? 'never read' : 'never read or written'
    return content.isWritten ? null : `never written, so reading it always gives ${content.initial}`
  }

  function checkRead(reference: Reference): IrExpression | null {
    readNames.add(reference.name)
    const example = creators.get(reference.name) ?? languageFunctions.get(reference.name)?.example
    if (example) {
      report(`"${reference.name}" has to be called, as in "${example}"`, reference.span)
      return null
    }
    switch (reference.name) {
      case 'out':
        report('Outputs cannot be read', reference.span)
        return null
      case 'in': {
        const channel = checkChannel(reference)
        if (channel === null) return null
        channels.inputs = Math.max(channels.inputs, channel + 1)
        return { kind: 'input', type: 'sample', channel }
      }
      default: {
        const languageValue = languageValues.get(reference.name)
        if (!languageValue) return checkVariableRead(reference)
        if (!reference.index) return languageValue
        report(`"${reference.name}" is a number, so it has no channels`, reference.span)
        return null
      }
    }
  }

  /** Null if there was an error. */
  function checkVariableRead(reference: Reference): IrExpression | null {
    const content = checkVariable(reference)?.content ?? null
    if (content?.kind !== 'zbuf') return content
    const { name, span } = reference
    report(`"${name}" is a zbuf, not a number. Its value is "${name}.read()"`, span)
    return null
  }

  function checkStatement(statement: Statement): void {
    switch (statement.kind) {
      case 'declaration':
        return checkDeclaration(statement)
      case 'assignment':
        return checkAssignment(statement)
      case 'callStatement':
        return checkCallStatement(statement.call)
    }
  }

  program.statements.forEach(checkStatement)
  warnAboutUnusedVariables()
  for (let channel = 0; channel < channels.outputs; channel++) {
    if (!assignedOutputs.has(channel)) body.push({ kind: 'setOutput', channel, value: silence })
  }
  body.push(...stateUpdates)
  return { channels, params, body, locals, states }
}

function createUnaryFunction(kind: IrUnaryOperation, example: string): LanguageFunction {
  return { count: 1, example, translate: ([operand]) => createUnary(kind, operand!) }
}

function createBinaryFunction(kind: IrBinaryOperation, example: string): LanguageFunction {
  return { count: 2, example, translate: ([left, right]) => combine(kind, left!, right!) }
}

/** The order of the operations is that of the formula in the docs, so that writing it by hand gives the same bits. */
function createConversion(example: string, convert: (value: IrExpression, sampleRate: IrExpression) => IrExpression): LanguageFunction {
  return { count: 1, example, translate: ([value]) => convert(value!, { kind: 'sampleRate', type: 'sample' }) }
}

/** With limits in the wrong order, the maximum wins. */
function translateClamp([value, minimum, maximum]: IrExpression[]): IrExpression {
  return combine('min', combine('max', value!, minimum!), maximum!)
}

/** What is left above the next lower whole number, also for negative values. */
function translateFract([value]: IrExpression[], share: Share): IrExpression {
  const shared = share(value!)
  return combine('subtract', shared, createUnary('floor', shared))
}

/** Subtracts as many whole ranges as needed, so that a value within the range stays exactly as it is. */
function translateWrap([value, minimum, maximum]: IrExpression[], share: Share): IrExpression {
  const shared = share(value!)
  const start = share(minimum!)
  const range = share(combine('subtract', maximum!, start))
  const position = combine('divide', combine('subtract', shared, start), range)
  return combine('subtract', shared, combine('multiply', range, createUnary('floor', position)))
}

/** Unlike `a + (b - a) * t`, this gives exactly `b` at the end. */
function translateLerp([a, b, t]: IrExpression[], share: Share): IrExpression {
  const position = share(t!)
  const rest = combine('subtract', createConstant(1), position)
  return combine('add', combine('multiply', a!, rest), combine('multiply', b!, position))
}

const silence: IrExpression = { kind: 'constant', type: 'sample', value: 0 }

function flush(operand: IrExpression): IrExpression {
  return { kind: 'flush', type: 'sample', operand }
}
