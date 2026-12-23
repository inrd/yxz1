import type { ChannelCounts } from '../../runtime/abi'
import { evaluateConstant } from '../constants'
import { combine, type IrExpression } from '../ir'
import type { Assignment, Reference } from '../syntax'
import type { CodeChecker, Place } from './context'
import { describeScope } from './messages'
import { operations } from './operations'
import type { Reporter } from './reporter'
import type { ValueTracker } from './value-tracker'

/** As many as Web Audio guarantees for a connection. */
const maxChannels = 32

const silence: IrExpression = { kind: 'constant', type: 'sample', value: 0 }

/** Creates what checks the uses of `in` and `out`. */
export function createChannelChecker(current: Place, { report, reportValue }: Reporter, { isUndecided }: ValueTracker, { checkExpression }: CodeChecker) {
  /** Only what goes into this one counts. The others are for code that is checked, but left out of the patch. */
  const patchBuilder = current.builder
  const patchBody = patchBuilder.block.body
  /** As many as the patch uses. */
  const counts: ChannelCounts = { inputs: 0, outputs: 0 }
  const assignedOutputs = new Set<number>()
  /** Those that a branch was the first to assign, so that they need a value for when it does not run. */
  const branchOutputs = new Set<number>()
  /** The locals of the outputs that a statement changes or a branch assigns, by channel. The others are set directly. */
  const outputLocals = new Map<number, number>()

  /** The channel that a reference to `in` or `out` selects. Null if there was an error. */
  function checkChannel({ name, index, span }: Reference): number | null {
    if (!index) {
      report(`"${name}" needs a channel, as in "${name}[0]"`, span)
      return null
    }
    const checkedIndex = checkExpression(index)
    if (!checkedIndex) return null
    // Only in a loop without any passes, where it does not matter.
    if (isUndecided(checkedIndex)) return null
    const channel = evaluateConstant(checkedIndex)
    if (channel === null) {
      report('A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, the sample rate, the tempo or "let" variables', index.span)
      return null
    }
    if (!Number.isInteger(channel) || channel < 0 || channel >= maxChannels) {
      reportValue(`A channel has to be a whole number from 0 to ${maxChannels - 1}, not ${channel}`, index.span)
      return null
    }
    // Turns -0 into 0.
    return Math.abs(channel)
  }

  /** Null if there was an error. */
  function checkInputRead(reference: Reference): IrExpression | null {
    if (current.scope.declaration) {
      report(`A function cannot use "in". Give it an argument for the input, and pass "in[0]" in where ${describeScope(current.scope)} is called`, reference.span)
      return null
    }
    if (current.source.kind === 'lib') {
      report('A lib has no inputs. Pass the value to a function as an argument instead', reference.span)
      return null
    }
    const channel = checkChannel(reference)
    if (channel === null) return null
    counts.inputs = Math.max(counts.inputs, channel + 1)
    return { kind: 'input', type: 'sample', channel }
  }

  function checkOutputAssignment({ target, operator, value }: Assignment): void {
    const { scope } = current
    if (scope.declaration) {
      const example = scope.name === null ? '' : `, as in "out[0] = ${scope.name}(...);"`
      report(`A function cannot use "out". Return the value instead, and assign it where ${describeScope(scope)} is called${example}`, target.span)
      checkExpression(value)
      return
    }
    const channel = checkChannel(target)
    const checkedValue = checkExpression(value)
    if (channel === null || !checkedValue || current.builder !== patchBuilder) return
    counts.outputs = Math.max(counts.outputs, channel + 1)
    assignOutput(channel, operator ? combine(operations[operator], keepOutput(channel), checkedValue) : checkedValue)
  }

  function assignOutput(channel: number, value: IrExpression): void {
    if (current.branch) {
      keepOutput(channel)
      if (!assignedOutputs.has(channel)) branchOutputs.add(channel)
    }
    const local = outputLocals.get(channel)
    current.builder.block.body.push(local === undefined ? { kind: 'setOutput', channel, value } : { kind: 'setLocal', local, value })
    assignedOutputs.add(channel)
  }

  /**
   * What an output was assigned so far, or 0. To give that, the output is kept in a local, by the
   * assignments before this one too, and only set at the end of the sample.
   */
  function keepOutput(channel: number): IrExpression {
    let local = outputLocals.get(channel)
    if (local === undefined) {
      local = current.builder.addLocal()
      outputLocals.set(channel, local)
      // None of them is in a branch, because those use the local from the start.
      for (const [i, statement] of patchBody.entries()) {
        if (statement.kind === 'setOutput' && statement.channel === channel) {
          patchBody[i] = { kind: 'setLocal', local, value: statement.value }
        }
      }
    }
    return assignedOutputs.has(channel) ? { kind: 'local', type: 'sample', local } : silence
  }

  /** Sets the outputs that were kept in locals, and those that nothing was assigned to. */
  function finishOutputs(): void {
    for (let channel = 0; channel < counts.outputs; channel++) {
      const local = outputLocals.get(channel)
      if (local !== undefined) patchBody.push({ kind: 'setOutput', channel, value: { kind: 'local', type: 'sample', local } })
      else if (!assignedOutputs.has(channel)) patchBody.push({ kind: 'setOutput', channel, value: silence })
    }
    patchBody.unshift(...Array.from(branchOutputs, (channel) => ({ kind: 'setLocal', local: outputLocals.get(channel)!, value: silence }) as const))
  }

  return { counts, checkInputRead, checkOutputAssignment, finishOutputs }
}
