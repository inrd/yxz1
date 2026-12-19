import { createError, createWarning, hasErrors, type Diagnostic, type Span } from './diagnostics'
import type { IrExpression, IrPatch, IrStatement, IrType } from './ir'
import type { Assignment, Declaration, Expression, Program, Reference } from './syntax'

/** As many as Web Audio guarantees for a connection. */
const maxChannels = 32

/** Well below the number of locals that browsers accept in a function, which is 50000. */
const maxVariables = 10000

/** What each operator is in the IR. */
const operations = { '+': 'add', '-': 'subtract', '*': 'multiply', '/': 'divide' } as const

/**
 * Checks what the syntax tree means and translates it to the IR on the way. The
 * result is only valid if no errors were reported.
 */
export function check(program: Program, diagnostics: Diagnostic[]): IrPatch {
  const channels = { inputs: 0, outputs: 0 }
  const assignedOutputs = new Set<number>()
  const locals: IrType[] = []
  /** The local of each variable declared so far. */
  const variables = new Map<string, number>()
  /** Every name that is declared anywhere, to tell one that comes too early from an unknown one. */
  const declaredNames = new Set(
    program.statements.flatMap((statement) => (statement.kind === 'declaration' ? statement.name : [])),
  )

  const readNames = new Set<string>()

  function report(message: string, span: Span): void {
    diagnostics.push(createError(message, span))
  }

  /** The channel that a reference to `in` or `out` selects. */
  function checkChannel({ name, index, span }: Reference): number {
    if (!index) {
      report(`"${name}" needs a channel, as in "${name}[0]"`, span)
      return 0
    }
    if (index.value >= maxChannels) {
      report(`The highest channel is ${maxChannels - 1}`, index.span)
      return 0
    }
    return index.value
  }

  /** The variable that a reference stands for. */
  function checkVariable({ name, index, span }: Reference): number {
    const local = variables.get(name)
    if (local === undefined) {
      report(declaredNames.has(name) ? `"${name}" is used before its declaration` : `Unknown name "${name}"`, span)
      return 0
    }
    if (index) report(`"${name}" is a variable, so it has no channels`, span)
    return local
  }

  function checkDeclaration({ name, nameSpan, value }: Declaration): IrStatement {
    if (name === 'in' || name === 'out') {
      report(`"${name}" is part of the language, so it cannot be declared`, nameSpan)
    } else if (variables.has(name)) {
      report(`"${name}" is already declared`, nameSpan)
    }
    if (locals.length === maxVariables) report(`A patch can have up to ${maxVariables} variables`, nameSpan)
    // Before the variable exists, because its own value cannot use it.
    const checkedValue = checkExpression(value)
    const local = locals.length
    locals.push('sample')
    variables.set(name, local)
    return { kind: 'setLocal', local, value: checkedValue }
  }

  function checkAssignment({ target, value }: Assignment): IrStatement {
    switch (target.name) {
      case 'in':
        report('Inputs cannot be assigned', target.span)
        return { kind: 'setOutput', channel: 0, value: checkExpression(value) }
      case 'out': {
        const channel = checkChannel(target)
        channels.outputs = Math.max(channels.outputs, channel + 1)
        assignedOutputs.add(channel)
        return { kind: 'setOutput', channel, value: checkExpression(value) }
      }
      default:
        return { kind: 'setLocal', local: checkVariable(target), value: checkExpression(value) }
    }
  }

  function checkExpression(expression: Expression): IrExpression {
    switch (expression.kind) {
      case 'number':
        return { kind: 'constant', type: 'sample', value: expression.value }
      case 'reference':
        return checkRead(expression)
      case 'negate':
        return { kind: 'negate', type: 'sample', operand: checkExpression(expression.operand) }
      case 'binary': {
        const left = checkExpression(expression.left)
        const right = checkExpression(expression.right)
        return { kind: operations[expression.operator], type: 'sample', left, right }
      }
    }
  }

  /** Only without errors, because a variable can look unread just because of one. */
  function warnAboutUnreadVariables(): void {
    if (hasErrors(diagnostics)) return
    for (const statement of program.statements) {
      if (statement.kind !== 'declaration' || readNames.has(statement.name)) continue
      diagnostics.push(createWarning(`"${statement.name}" is never read`, statement.nameSpan))
    }
  }

  function checkRead(reference: Reference): IrExpression {
    readNames.add(reference.name)
    switch (reference.name) {
      case 'out':
        report('Outputs cannot be read', reference.span)
        return silence
      case 'in': {
        const channel = checkChannel(reference)
        channels.inputs = Math.max(channels.inputs, channel + 1)
        return { kind: 'input', type: 'sample', channel }
      }
      default:
        return { kind: 'local', type: 'sample', local: checkVariable(reference) }
    }
  }

  const body = program.statements.map((statement) =>
    statement.kind === 'declaration' ? checkDeclaration(statement) : checkAssignment(statement),
  )
  warnAboutUnreadVariables()
  for (let channel = 0; channel < channels.outputs; channel++) {
    if (!assignedOutputs.has(channel)) body.push({ kind: 'setOutput', channel, value: silence })
  }
  return { channels, body, locals }
}

const silence: IrExpression = { kind: 'constant', type: 'sample', value: 0 }
