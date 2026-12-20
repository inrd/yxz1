import { maxDelaySamples, type ParamInfo } from '../runtime/abi'
import { translateBend, translateBentPosition, type Bend } from '../runtime/curve'
import { translateExp, translateTanh } from '../runtime/exponential'
import { translateLog } from '../runtime/logarithm'
import { translatePow } from '../runtime/power'
import { translateCos, translateSin } from '../runtime/sine'
import { evaluateConstant, isFixed } from './constants'
import { createError, createWarning, hasErrors, type Diagnostic, type Span } from './diagnostics'
import {
  choose,
  combine,
  createConstant,
  createUnary,
  type IrBinaryOperation,
  type IrDelay,
  type IrExpression,
  type IrPatch,
  type IrState,
  type IrStatement,
  type IrType,
  type IrUnaryOperation,
  type Share,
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
  /** How many values it takes, or what checks that if it can take different numbers of them. */
  count: 1 | 2 | 3 | CountCheck
  example: string
  /**
   * Translates a call with the right number of values. One that the result uses more than once has to
   * go through `share`. The amounts are for the values given as a `curve`, which only `segments` can have.
   */
  translate: (values: IrExpression[], share: Share, amounts: Amounts) => IrExpression
}

/** The amounts of the values given as a `curve`, by the index of the value. */
type Amounts = ReadonlyMap<number, IrExpression>

interface CountCheck {
  /** How messages tell what the function takes. */
  description: string
  /** What is missing from a number of values. Null if nothing is. */
  findMissing: (count: number) => string | null
}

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
  ['segments', {
    count: {
      description: 'a time, the first level, and a length and a level for each segment',
      findMissing: findMissingOfSegments,
    },
    example: 'segments(timer.read(), 0, 100, 1, 2000, 0)',
    translate: translateSegments,
  }],
  ['sin', { count: 1, example: 'sin(in[0])', translate: ([x], share) => translateSin(x!, share) }],
  ['cos', { count: 1, example: 'cos(in[0])', translate: ([x], share) => translateCos(x!, share) }],
  ['exp', { count: 1, example: 'exp(in[0])', translate: ([x], share) => translateExp(x!, share) }],
  ['log', { count: 1, example: 'log(in[0])', translate: ([x], share) => translateLog(x!, share) }],
  ['pow', { count: 2, example: 'pow(in[0], 2)', translate: ([x, y], share) => translatePow(x!, y!, share) }],
  ['tanh', { count: 1, example: 'tanh(in[0])', translate: ([x], share) => translateTanh(x!, share) }],
  ['msToSamples', createConversion('msToSamples(5)', (ms, rate) => combine('divide', combine('multiply', ms, rate), createConstant(1000)))],
  ['secToSamples', createConversion('secToSamples(2)', (sec, rate) => combine('multiply', sec, rate))],
  ['samplesToMs', createConversion('samplesToMs(100)', (samples, rate) => combine('divide', combine('multiply', samples, createConstant(1000)), rate))],
  ['samplesToSec', createConversion('samplesToSec(100)', (samples, rate) => combine('divide', samples, rate))],
  ['hzToSamples', createConversion('hzToSamples(440)', (hz, rate) => combine('divide', rate, hz))],
  ['hzToPhase', createConversion('hzToPhase(440)', (hz, rate) => combine('divide', hz, rate))],
  ['hzToRadians', createConversion('hzToRadians(440)', (hz, rate) => combine('divide', combine('multiply', createConstant(2 * Math.PI), hz), rate))],
])

/** A level with the amount that the segment before it bends by. It is no function, because it has no value of its own. */
const curveName = 'curve'
const curveExample = 'segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))'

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

type NumberContent = Extract<IrExpression, { kind: 'constant' | 'sampleRate' | 'fixed' | 'param' | 'local' }>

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

interface Variable {
  keyword: Declaration['keyword']
  /**
   * For a number, what reading it gives: its value if that is constant,
   * otherwise its fixed value, param or local. Null if the value has an error.
   */
  content: NumberContent | Store | null
}

interface CheckedPatch {
  ir: IrPatch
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
  const fixedValues: IrExpression[] = []
  const locals: IrType[] = []
  const states: IrState[] = []
  const delays: IrDelay[] = []
  const delayNames: string[] = []
  /** How long the delays are together at least, each rounded up to whole samples. */
  let delaySamples = 0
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
  function checkAssignedVariable({ target, operator }: Assignment): Variable | null {
    if (languageNames.has(target.name)) {
      report(`"${target.name}" is part of the language, so it cannot be assigned`, target.span)
      return null
    }
    const variable = checkVariable(target)
    if (variable?.content?.kind === 'param') {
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
    if (value.kind === 'call' && value.name === 'createDelay') return checkDelay(name, value)
    if (value.kind === 'call' && value.name === 'createTimer') return checkTimer(name, value)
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
  function checkDelay(name: string, { args, span }: Call): Delay | null {
    const [argument] = args
    if (!argument || args.length > 1) {
      report(`"createDelay" takes one value, the maximum time in samples, as in "${creators.get('createDelay')}"`, span)
      args.forEach(checkExpression)
      return null
    }
    const checked = checkExpression(argument)
    if (!checked) return null
    const maximum = createFixed(checked)
    if (!maximum) {
      report(
        'The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers or "let" variables',
        argument.span,
      )
      return null
    }
    // One that depends on the sample rate can only be checked when the patch starts.
    const constant = evaluateConstant(maximum) ?? 1
    if (!(constant >= 1 && constant <= maxDelaySamples)) {
      report(`The maximum of a delay has to be from 1 to ${maxDelaySamples} samples, not ${constant}`, argument.span)
      return null
    }
    delaySamples += Math.ceil(constant)
    if (delaySamples > maxDelaySamples) {
      report(`The delays of a patch can be up to ${maxDelaySamples} samples long together, and with this one they are longer`, argument.span)
      return null
    }
    const delay = delays.length
    delays.push({ type: 'sample', maximum })
    delayNames.push(name)
    return { kind: 'delay', name, delay, maximum, isRead: false, isWritten: false }
  }

  /** Null if there was an error. */
  function checkTimer(name: string, { args, span }: Call): Timer | null {
    if (args.length > 0) {
      report(`"createTimer" takes no values, as in "${creators.get('createTimer')}"`, span)
      args.forEach(checkExpression)
      return null
    }
    const time = states.length
    const previous = time + 1
    // Infinity stands for "never", and stays the same when samples are added.
    states.push({ type: 'sample', initial: Infinity }, { type: 'sample', initial: 0 })
    return { kind: 'timer', name, time, previous, isRead: false, isWritten: false }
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
        `A value for "${creator}" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, the sample rate or "let" variables`,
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
    return (keyword === 'const' ? createFixed(value) : null) ?? createLocal(value)
  }

  /** The value without the work of computing it on every sample. Null if it is not fixed once the patch has started. */
  function createFixed(value: IrExpression): NumberContent | null {
    const constant = evaluateConstant(value)
    if (constant !== null) return { kind: 'constant', type: 'sample', value: constant }
    if (!isFixed(value)) return null
    if (value.kind === 'sampleRate' || value.kind === 'fixed') return value
    const fixed = fixedValues.length
    fixedValues.push(value)
    return { kind: 'fixed', type: 'sample', fixed }
  }

  /** Only for use within the current statement, because a variable or param is given as it is. */
  function shareValue(value: IrExpression): IrExpression {
    const fixed = createFixed(value)
    if (fixed) return fixed
    const isComputed = 'operand' in value || 'left' in value || 'condition' in value || 'time' in value
    return isComputed ? createLocal(value) : value
  }

  /** Computes a value at this point of the patch, for later use. */
  function createLocal(value: IrExpression): NumberContent {
    const local = locals.length
    locals.push('sample')
    body.push({ kind: 'setLocal', local, value })
    return { kind: 'local', type: 'sample', local }
  }

  function assignOutput(channel: number, value: IrExpression): void {
    const local = outputLocals.get(channel)
    body.push(local === undefined ? { kind: 'setOutput', channel, value } : { kind: 'setLocal', local, value })
    assignedOutputs.add(channel)
  }

  /**
   * What an output was assigned so far, or 0. To give that, the output is kept in a local, by the
   * assignments before this one too, and only set at the end of the sample.
   */
  function keepOutput(channel: number): IrExpression {
    let local = outputLocals.get(channel)
    if (local === undefined) {
      local = locals.length
      locals.push('sample')
      outputLocals.set(channel, local)
      for (const [i, statement] of body.entries()) {
        if (statement.kind === 'setOutput' && statement.channel === channel) {
          body[i] = { kind: 'setLocal', local, value: statement.value }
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
        const channel = checkChannel(target)
        const checkedValue = checkExpression(value)
        if (channel === null || !checkedValue) break
        channels.outputs = Math.max(channels.outputs, channel + 1)
        assignOutput(channel, operator ? combine(operations[operator], keepOutput(channel), checkedValue) : checkedValue)
        break
      }
      default: {
        const variable = checkAssignedVariable(assignment)
        if (operator) readNames.add(target.name)
        const checkedValue = checkExpression(value)
        if (checkedValue && variable?.content?.kind === 'local') {
          const { content } = variable
          const newValue = operator ? combine(operations[operator], content, checkedValue) : checkedValue
          body.push({ kind: 'setLocal', local: content.local, value: newValue })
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
        return condition && whenTrue && whenFalse && choose(condition, whenTrue, whenFalse)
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
    const problem = findCountProblem(count, args.length)
    if (problem) report(`"${name}" takes ${problem.expected}, as in "${example}"${problem.hint}`, span)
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
    return !problem && values.every((value) => value !== null) ? translate(values, shareValue, amounts) : null
  }

  /** Null if there was an error. */
  function checkCurve({ args, span }: Call): { level: IrExpression; amount: IrExpression } | null {
    if (args.length !== 2) report(`"${curveName}" takes two values, a level and an amount, as in "${curveName}(0, 5)"`, span)
    const [level, amount] = args.map(checkExpression)
    return args.length === 2 && level && amount ? { level, amount } : null
  }

  /** Reports a call of something that is not a function. */
  function reportCall({ name, span }: Call): void {
    const example = creators.get(name)
    if (name === curveName) {
      report(`"${name}" bends a segment, so it can only be a level of "segments", as in "${curveExample}"`, span)
    } else if (example) {
      report(`"${name}" has to be the whole value of a declaration, as in "${example}"`, span)
    } else {
      const known = languageNames.has(name) || declaredNames.has(name)
      report(known ? `"${name}" is not a function` : `Unknown function "${name}"`, span)
    }
  }

  /** A method call that is used as a value. Null if there was an error. */
  function checkMethodCall(call: MethodCall): IrExpression | null {
    const { method, args, span } = call
    const store = checkReceiver(call)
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
    const store = checkReceiver(call)
    if (store && method === 'read') {
      report(`"${store.name}.read" has no effect as a statement, only as a value, as in "out[0] = ${getReadExample(store)};"`, span)
    } else if (store && args.length !== 1) {
      const { expected, example } = writers[store.kind]
      report(`"${store.name}.${method}" takes ${expected}, as in "${store.name}.${method}(${example});"`, span)
    } else if (store?.isWritten) {
      // A timer restarts again and again, so "only once" would be wrong there.
      const problem =
        store.kind === 'timer'
          ? 'already has a "restart", and a timer can only have one'
          : `is already written, and a ${store.kind} can only be written once`
      report(`"${store.name}" ${problem}`, span)
    }
    const [value] = args.map(checkExpression)
    if (!store) return
    store.isWritten = true
    if (!value) return
    // Computed here, because the variables in it can change later, but not stored until the end of the sample.
    // A condition is not flushed, because tiny values hold as well.
    const written = createLocal(store.kind === 'timer' ? value : flush(value))
    switch (store.kind) {
      case 'zbuf':
        stateUpdates.push({ kind: 'setState', state: store.state, value: written })
        break
      case 'delay':
        stateUpdates.push({ kind: 'writeDelay', delay: store.delay, value: written })
        break
      case 'timer':
        stateUpdates.push(
          { kind: 'setState', state: store.time, value: translateTimerUpdate(store, written) },
          { kind: 'setState', state: store.previous, value: written },
        )
    }
  }

  /** The zbuf, delay or timer whose method is called. Null if there was an error. */
  function checkReceiver({ receiver, method, methodSpan }: MethodCall): Store | null {
    const store = receiver.kind === 'reference' ? checkStoreReference(receiver) : null
    if (receiver.kind !== 'reference' && checkExpression(receiver)) {
      report('Only a zbuf, a delay or a timer has methods', receiver.span)
    }
    if (!store) return null
    const writer = writers[store.kind].method
    if (method !== 'read' && method !== writer) {
      report(`Unknown method "${method}". A ${store.kind} has "read" and "${writer}"`, methodSpan)
      return null
    }
    return store
  }

  /** Null if there was an error. */
  function checkStoreReference(reference: Reference): Store | null {
    const { name, span } = reference
    const isLanguageName = languageNames.has(name)
    const content = isLanguageName ? null : checkVariable(reference)?.content
    if (isStore(content)) return content
    if (isLanguageName || content) report(`"${name}" is not a zbuf, a delay or a timer, so it has no methods`, span)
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
    if (!isStore(content)) return readNames.has(name) ? null : 'never read'
    const { done } = writers[content.kind]
    if (!content.isRead) return content.isWritten ? 'never read' : `never read or ${done}`
    return content.isWritten ? null : `never ${done}, so reading it always gives ${getInitialValue(content)}`
  }

  function checkRead(reference: Reference): IrExpression | null {
    readNames.add(reference.name)
    const example =
      reference.name === curveName
        ? curveExample
        : (creators.get(reference.name) ?? languageFunctions.get(reference.name)?.example)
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
    if (!isStore(content)) return content
    const { name, kind } = content
    report(`"${name}" is a ${kind}, not a number. ${readHints[kind]} "${getReadExample(content)}"`, reference.span)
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
    const local = outputLocals.get(channel)
    if (local !== undefined) body.push({ kind: 'setOutput', channel, value: { kind: 'local', type: 'sample', local } })
    else if (!assignedOutputs.has(channel)) body.push({ kind: 'setOutput', channel, value: silence })
  }
  body.push(...stateUpdates)
  return { ir: { channels, params, fixedValues, body, locals, states, delays }, delayNames }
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
function getInitialValue(store: Store): number {
  switch (store.kind) {
    case 'zbuf':
      return store.initial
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

/** What a message has to tell if a function is called with the wrong number of values, otherwise null. */
function findCountProblem(count: LanguageFunction['count'], actual: number): { expected: string; hint: string } | null {
  if (typeof count === 'number') return actual === count ? null : { expected: countNames[count], hint: '' }
  const missing = count.findMissing(actual)
  return missing === null ? null : { expected: count.description, hint: `. Here, ${missing} is missing` }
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

function findMissingOfSegments(count: number): string | null {
  if (count === 0) return 'the time'
  if (count === 1) return 'the first level'
  if (count === 2) return 'the first segment'
  return count % 2 === 0 ? null : 'the level after the last length'
}

/** What a message has to tell if a value of `segments` cannot be a `curve`, otherwise null. */
function findCurveProblem(index: number): string | null {
  if (index === 1) return `The first level cannot be a "${curveName}", because no segment leads to it`
  if (index % 2 === 1) return null
  return `${index === 0 ? 'The time' : 'A length'} cannot be a "${curveName}", only a level can, as in "${curveExample}"`
}

/**
 * Computes every segment, and chooses the last one that has started. One without a length is never
 * chosen, because the next one starts at the same time, so its division by zero does not matter.
 * No comparison holds for NaN, so that a time of NaN reaches the first segment and gives NaN.
 */
function translateSegments(values: IrExpression[], share: Share, amounts: Amounts): IrExpression {
  // The curves use the lengths too.
  const [t, first, ...rest] = amounts.size > 0 ? values.map(share) : values
  const time = share(t!)
  const bentPosition = amounts.size > 0 ? translateCurvePosition(time, rest, amounts, share) : null
  let level = share(first!)
  let start = createConstant(0)
  let result: IrExpression | null = null
  for (let i = 0; i < rest.length; i += 2) {
    const end = share(combine('add', start, combine('max', rest[i]!, createConstant(0))))
    const nextLevel = share(rest[i + 1]!)
    const position = bentPosition && amounts.has(i + 3) ? bentPosition : translatePosition(time, start, end)
    // Exact at the start, and everywhere if both levels are the same. The end belongs to what comes next.
    const value = combine('add', level, combine('multiply', combine('subtract', nextLevel, level), position))
    // Shared, so that many segments do not become a deeply nested expression.
    result = share(
      result
        ? choose(combine('greaterOrEqual', time, start), value, result)
        : choose(combine('lessThan', time, start), level, value),
    )
    start = end
    level = nextLevel
  }
  return choose(combine('greaterOrEqual', time, start), level, result!)
}

/** How far a segment has got at a time, from 0 to 1. Relative to the rounded end, so that it stays below 1 until then. */
function translatePosition(time: IrExpression, start: IrExpression, end: IrExpression): IrExpression {
  return combine('divide', combine('subtract', time, start), combine('subtract', end, start))
}

interface CurvedSegment extends Bend {
  start: IrExpression
  end: IrExpression
}

function chooseSegment(condition: IrExpression, whenTrue: CurvedSegment, whenFalse: CurvedSegment, share: Share): CurvedSegment {
  const pick = (key: keyof CurvedSegment) => share(choose(condition, whenTrue[key], whenFalse[key]))
  return { start: pick('start'), end: pick('end'), exponent: pick('exponent'), divisor: pick('divisor') }
}

/**
 * The bent position within the last curved segment that has started. Bending is most of the work, so
 * the segment is chosen first, and only one position is bent, however many curves there are.
 * Takes the lengths and levels after the first level.
 */
function translateCurvePosition(time: IrExpression, rest: IrExpression[], amounts: Amounts, share: Share): IrExpression {
  let start = createConstant(0)
  let chosen: CurvedSegment | null = null
  for (let i = 0; i < rest.length; i += 2) {
    const end = share(combine('add', start, combine('max', rest[i]!, createConstant(0))))
    const amount = amounts.get(i + 3)
    if (amount) {
      const segment = { start, end, ...translateBend(amount, share) }
      chosen = chosen ? chooseSegment(combine('greaterOrEqual', time, start), segment, chosen, share) : segment
    }
    start = end
  }
  return share(translateBentPosition(translatePosition(time, chosen!.start, chosen!.end), chosen!, share))
}

const silence: IrExpression = { kind: 'constant', type: 'sample', value: 0 }

function flush(operand: IrExpression): IrExpression {
  return { kind: 'flush', type: 'sample', operand }
}
