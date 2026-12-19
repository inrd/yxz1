import { evaluateConstant } from './constants'
import { createError, createWarning, hasErrors, type Diagnostic, type Span } from './diagnostics'
import type { IrExpression, IrPatch, IrStatement, IrType } from './ir'
import type { Assignment, Call, Declaration, Expression, Program, Reference } from './syntax'

/** As many as Web Audio guarantees for a connection. */
const maxChannels = 32

/** Well below the number of locals that browsers accept in a function, which is 50000. */
const maxVariables = 10000

/** What each operator is in the IR. */
const operations = { '+': 'add', '-': 'subtract', '*': 'multiply', '/': 'divide' } as const

/** The names that read as a number without being declared. */
const languageValues = new Map<string, IrExpression>([
  ['pi', { kind: 'constant', type: 'sample', value: Math.PI }],
  ['samplerate', { kind: 'sampleRate', type: 'sample' }],
])

const languageNames = new Set(['in', 'out', ...languageValues.keys()])

type VariableContent = Extract<IrExpression, { kind: 'constant' | 'local' }>

interface Variable {
  keyword: Declaration['keyword']
  /** What reading it gives: its value if that is constant, otherwise its local. Null if the value has an error. */
  content: VariableContent | null
}

/**
 * Checks what the syntax tree means and translates it to the IR on the way. The
 * result is only valid if no errors were reported.
 */
export function check(program: Program, diagnostics: Diagnostic[]): IrPatch {
  const channels = { inputs: 0, outputs: 0 }
  const assignedOutputs = new Set<number>()
  const locals: IrType[] = []
  const body: IrStatement[] = []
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
      report('A channel has to be constant, so it cannot depend on inputs, "samplerate" or "let" variables', index.span)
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
    const checkedValue = checkExpression(value)
    variables.set(name, { keyword, content: checkedValue && createContent(keyword, checkedValue) })
  }

  function createContent(keyword: Declaration['keyword'], value: IrExpression): VariableContent {
    const constant = keyword === 'const' ? evaluateConstant(value) : null
    if (constant !== null) return { kind: 'constant', type: 'sample', value: constant }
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
      case 'negate': {
        const operand = checkExpression(expression.operand)
        return operand && { kind: 'negate', type: 'sample', operand }
      }
      case 'binary': {
        const left = checkExpression(expression.left)
        const right = checkExpression(expression.right)
        return left && right && { kind: operations[expression.operator], type: 'sample', left, right }
      }
    }
  }

  function checkCall({ name, args, span }: Call): null {
    const known = languageNames.has(name) || declaredNames.has(name)
    report(known ? `"${name}" is not a function` : `Unknown function "${name}"`, span)
    args.forEach(checkExpression)
    return null
  }

  /** Only without errors, because a variable can look unread just because of one. */
  function warnAboutUnreadVariables(): void {
    if (hasErrors(diagnostics)) return
    for (const statement of program.statements) {
      if (statement.kind !== 'declaration' || readNames.has(statement.name)) continue
      diagnostics.push(createWarning(`"${statement.name}" is never read`, statement.nameSpan))
    }
  }

  function checkRead(reference: Reference): IrExpression | null {
    readNames.add(reference.name)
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
        if (!languageValue) return checkVariable(reference)?.content ?? null
        if (!reference.index) return languageValue
        report(`"${reference.name}" is a number, so it has no channels`, reference.span)
        return null
      }
    }
  }

  for (const statement of program.statements) {
    if (statement.kind === 'declaration') checkDeclaration(statement)
    else checkAssignment(statement)
  }
  warnAboutUnreadVariables()
  for (let channel = 0; channel < channels.outputs; channel++) {
    if (!assignedOutputs.has(channel)) body.push({ kind: 'setOutput', channel, value: silence })
  }
  return { channels, body, locals }
}

const silence: IrExpression = { kind: 'constant', type: 'sample', value: 0 }
