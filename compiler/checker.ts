import { createError, type Diagnostic, type Span } from './diagnostics'
import type { IrExpression, IrPatch, IrStatement } from './ir'
import type { Expression, Program, Reference } from './syntax'

/** As many as Web Audio guarantees for a connection. */
const maxChannels = 32

/** What each operator is in the IR. */
const operations = { '+': 'add', '-': 'subtract', '*': 'multiply', '/': 'divide' } as const

/**
 * Checks what the syntax tree means and translates it to the IR on the way. The
 * result is only valid if no errors were reported.
 */
export function check(program: Program, diagnostics: Diagnostic[]): IrPatch {
  const channels = { inputs: 0, outputs: 0 }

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

  function checkTarget(target: Reference): number {
    if (target.name !== 'out') {
      const message = target.name === 'in' ? 'Inputs cannot be assigned' : `Unknown name "${target.name}"`
      report(message, target.span)
      return 0
    }
    const channel = checkChannel(target)
    channels.outputs = Math.max(channels.outputs, channel + 1)
    return channel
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

  function checkRead(reference: Reference): IrExpression {
    if (reference.name !== 'in') {
      const message = reference.name === 'out' ? 'Outputs cannot be read' : `Unknown name "${reference.name}"`
      report(message, reference.span)
      return silence
    }
    const channel = checkChannel(reference)
    channels.inputs = Math.max(channels.inputs, channel + 1)
    return { kind: 'input', type: 'sample', channel }
  }

  const body = program.statements.map(({ target, value }): IrStatement => {
    const channel = checkTarget(target)
    return { kind: 'setOutput', channel, value: checkExpression(value) }
  })

  const assigned = new Set(body.map(({ channel }) => channel))
  for (let channel = 0; channel < channels.outputs; channel++) {
    if (!assigned.has(channel)) body.push({ kind: 'setOutput', channel, value: silence })
  }
  return { channels, body }
}

const silence: IrExpression = { kind: 'constant', type: 'sample', value: 0 }
