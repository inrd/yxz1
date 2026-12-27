import type { ChannelCounts } from '../../runtime/abi'
import { evaluateConstant } from '../constants'
import type { Span } from '../diagnostics'
import { combine, type IrExpression, type IrStatement } from '../ir'
import type { Block, LocalExpression, PatchBuilder, Steps } from '../patch-builder'
import type { Assignment, NamedOutput, Reference, Statement } from '../syntax'
import type { Branch, CodeChecker, Place } from './context'
import { findInputNames, findOutputs, type NamedInput } from './declarations'
import { describeScope } from './messages'
import { operations } from './operations'
import type { Reporter } from './reporter'
import type { SignalTracker } from './signals'
import type { ValueTracker } from './value-tracker'

/** As many as Web Audio guarantees for a connection. */
const maxChannels = 32

const useNamesOrNumbers = 'Use either names or numbers for all of them'

export const silence: IrExpression = { kind: 'constant', type: 'sample', value: 0 }

/** What is known about the channels of the patch, or of a machine. */
interface Channels {
  /** As many as it uses. */
  counts: ChannelCounts
  /** In the order of the channels. Null if the inputs have numbers, or if there are none. */
  inputNames: readonly string[] | null
  /**
   * Where the code first assigns each name, in the order of the channels. That is the order of the code, but with those
   * of `cv` behind the others. Null if the outputs have numbers, or if there are none.
   */
  namedOutputs: readonly NamedOutput[] | null
  /** What a machine is given. Null for the patch. */
  inputs: readonly IrExpression[] | null
  /** Only what goes into this one counts. The others are for code that is checked, but left out of the patch. */
  builder: PatchBuilder
  /** The one that all of the code is in. */
  branch: Branch | null
  /** The steps that all of the code is in. */
  steps: Steps | null
  /** The statements that those of the code itself are added to, from `start` on. */
  block: Block
  body: IrStatement[]
  start: number
  assignedOutputs: Set<number>
  /** Those that a branch or an `oversample` was the first to assign, so that they need a value from the start. */
  branchOutputs: Set<number>
  /**
   * The locals of the outputs that a statement changes, or a branch or an `oversample` assigns, by channel. The others are
   * set directly. For a machine, those of all outputs.
   */
  outputLocals: Map<number, number>
}

/** What is known about the channels of a machine at its end. */
export interface MachineChannels {
  inputCount: number
  outputs: IrExpression[]
  /** Null if the outputs have numbers, or if there are none. */
  outputNames: string[] | null
}

export type ChannelChecker = ReturnType<typeof createChannelChecker>

/** Creates what checks the uses of `in`, `out` and `cv`, in the patch and in its machines, which each have channels of their own. */
export function createChannelChecker(current: Place, { report, reportValue }: Reporter, { isUndecided }: ValueTracker, { getTarget }: SignalTracker, { checkExpression }: CodeChecker) {
  const patchBody = current.builder.block.body
  /** Those of the patch, or of the machine whose code is being checked. */
  let channels = createChannels(current.source.statements, null)
  const { counts, inputNames } = channels
  const outputNames = listNames(channels)

  /** For these statements, which are those of a machine if there are inputs. */
  function createChannels(statements: readonly Statement[], inputs: readonly IrExpression[] | null): Channels {
    const { builder, branch } = current
    const { block } = builder
    const { steps, body } = block
    const inputNames = findInputNames(statements)
    const namedOutputs = findNamedOutputs(statements)
    const cv = namedOutputs?.filter(({ owner }) => owner === 'cv').length ?? 0
    const counts = { inputs: inputNames?.length ?? 0, outputs: (namedOutputs?.length ?? 0) - cv, ...(cv > 0 && { cv }) }
    return { counts, inputNames, namedOutputs, inputs, builder, branch, steps, block, body, start: body.length, assignedOutputs: new Set(), branchOutputs: new Set(), outputLocals: new Map() }
  }

  /**
   * Goes on with the channels of a machine with these statements, which is given these inputs. They have to keep their values until
   * its end. Returns what goes back to those from before, and gives the values of its outputs. The number of
   * inputs is how many it reads, whatever it is given. Those with names are given in the order of their channels.
   */
  function enterMachine(statements: readonly Statement[], inputs: readonly IrExpression[]): () => MachineChannels {
    const outer = channels
    const own = createChannels(statements, inputs)
    channels = own
    return () => {
      channels = outer
      own.body.splice(own.start, 0, ...silenceBranchOutputs(own))
      const outputs = Array.from({ length: countOutputs(own.counts) }, (_, channel) => readOutput(own, channel))
      return { inputCount: own.counts.inputs, outputs, outputNames: listNames(own) }
    }
  }

  /** The channel that a reference to `in` or `out` selects. Null if there was an error. */
  function checkChannel({ name, index, span }: Reference): number | null {
    if (!index) {
      report(`"${name}" needs a channel, as in "${name}[0]", or a name, as in "${name}.${name === 'in' ? 'signal' : 'level'}"`, span)
      return null
    }
    const checkedIndex = checkExpression(index)
    if (!checkedIndex) return null
    // Only in a loop without any passes, where it does not matter.
    if (isUndecided(checkedIndex)) return null
    const channel = evaluateConstant(checkedIndex)
    if (channel === null) {
      report('A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables', index.span)
      return null
    }
    if (!Number.isInteger(channel) || channel < 0 || channel >= maxChannels) {
      reportValue(`A channel has to be a whole number from 0 to ${maxChannels - 1}, not ${channel}`, index.span)
      return null
    }
    // Turns -0 into 0.
    return Math.abs(channel)
  }

  /** The channel that an assignment to `out` or `cv` selects. Null if there was an error. */
  function checkOutput(target: Reference | NamedOutput): number | null {
    const { namedOutputs, counts } = channels
    if (target.kind === 'reference') {
      if (!namedOutputs || !target.index) return checkChannel(target)
      if (counts.cv) report('Next to "cv", the outputs of "out" need names too, as in "out.level"', target.span)
      else report(`The outputs above have names, so this one cannot have a number. ${useNamesOrNumbers}`, target.span)
      return null
    }
    if (!namedOutputs) {
      report(`The outputs above have numbers, so this one cannot have a name. ${useNamesOrNumbers}`, target.span)
      return null
    }
    const { owner, name } = target
    const channel = namedOutputs.findIndex((output) => output.name === name)
    const other = namedOutputs[channel]!.owner
    if (other !== owner) {
      report(`"${name}" is an output of "${other}" already, so "${owner}" needs another name for this one`, target.span)
      return null
    }
    if (channel < maxChannels) return channel
    report(`There can be at most ${maxChannels} outputs in all, and "${owner}.${name}" is one more`, target.span)
    return null
  }

  /** The channel that a use of `in` selects. Null if there was an error. */
  function checkInput(expression: Reference | NamedInput): number | null {
    const { inputNames } = channels
    if (expression.kind === 'reference') {
      if (!inputNames || !expression.index) return checkChannel(expression)
      report(`The inputs above have names, so this one cannot have a number. ${useNamesOrNumbers}`, expression.span)
      return null
    }
    const { name, span } = expression
    if (!inputNames) {
      report(`The inputs above have numbers, so this one cannot have a name. ${useNamesOrNumbers}`, span)
      return null
    }
    const channel = inputNames.indexOf(name)
    if (channel < maxChannels) return channel
    report(`There can be at most ${maxChannels} inputs, and "in.${name}" is one more`, span)
    return null
  }

  /** Reports a param with the name of an input, because the call of a machine sets both in the same braces. */
  function checkParamName(name: string, nameSpan: Span): void {
    if (channels.inputNames?.includes(name)) report(`"${name}" is also an input, as "in.${name}". The call of a machine sets both by their names, so one of them needs another name`, nameSpan)
  }

  /** Null if there was an error. */
  function checkInputRead(expression: Reference | NamedInput): IrExpression | null {
    const { span } = expression
    if (current.scope.declaration) {
      report(`A function cannot use "in". Give it an argument for the input, and pass "${expression.kind === 'member' ? `in.${expression.name}` : 'in[0]'}" in where ${describeScope(current.scope)} is called`, span)
      return null
    }
    if (current.source.kind === 'lib') {
      report('A lib has no inputs. Pass the value to a function as an argument instead', span)
      return null
    }
    const channel = checkInput(expression)
    if (channel === null) return null
    const { counts, inputs } = channels
    counts.inputs = Math.max(counts.inputs, channel + 1)
    // Too few inputs are an error of the call, once it is known how many the machine reads.
    return inputs ? (inputs[channel] ?? silence) : { kind: 'input', type: 'sample', channel }
  }

  function checkOutputAssignment({ target, operator, value }: Assignment): void {
    const { scope } = current
    if (scope.declaration) {
      const example = scope.name === null ? '' : `, as in "${target.kind === 'namedOutput' ? `${target.owner}.${target.name}` : 'out[0]'} = ${scope.name}(...);"`
      report(`A function cannot use "${target.kind === 'namedOutput' ? target.owner : 'out'}". Return the value instead, and assign it where ${describeScope(scope)} is called${example}`, target.span)
      checkExpression(value)
      return
    }
    const channel = checkOutput(target)
    const checkedValue = checkExpression(value)
    if (channel === null || !checkedValue || current.builder !== channels.builder) return
    // Those with names are counted already.
    if (!channels.namedOutputs) channels.counts.outputs = Math.max(channels.counts.outputs, channel + 1)
    if (current.builder.block.steps !== channels.steps) return assignFromSteps(channel, operator, checkedValue)
    assignOutput(channel, operator ? combine(operations[operator], keepOutput(channel), checkedValue) : checkedValue)
  }

  /** In an `oversample`, an output is like a variable from outside. */
  function assignFromSteps(channel: number, operator: Assignment['operator'], value: IrExpression): void {
    const { assignedOutputs, branchOutputs } = channels
    keepOutput(channel)
    if (!assignedOutputs.has(channel)) branchOutputs.add(channel)
    assignedOutputs.add(channel)
    const target = getTarget(readOutput(channels, channel) as LocalExpression)
    current.builder.setLocal(target.local, operator ? combine(operations[operator], target, value) : value)
  }

  function assignOutput(channel: number, value: IrExpression): void {
    const { inputs, branch, assignedOutputs, branchOutputs, outputLocals } = channels
    if (inputs) keepOutput(channel)
    if (current.branch !== branch) {
      keepOutput(channel)
      if (!assignedOutputs.has(channel)) branchOutputs.add(channel)
    }
    const local = outputLocals.get(channel)
    if (local === undefined) current.builder.block.body.push({ kind: 'setOutput', channel, value })
    else current.builder.setLocal(local, value)
    assignedOutputs.add(channel)
  }

  /**
   * What an output was assigned so far, or 0. To give that, the output is kept in a local, by the
   * assignments before this one too, and only set at the end of the sample.
   */
  function keepOutput(channel: number): IrExpression {
    const { inputs, outputLocals, block } = channels
    if (!outputLocals.has(channel)) {
      const local = current.builder.addLocal(block)
      outputLocals.set(channel, local)
      // None of them is in a branch, because those use the local from the start, as all of those in a machine do.
      for (const [i, statement] of inputs ? [] : patchBody.entries()) {
        if (statement.kind === 'setOutput' && statement.channel === channel) {
          patchBody[i] = { kind: 'setLocal', local, value: statement.value }
          current.builder.noteValue(local, statement.value, block)
        }
      }
    }
    return readOutput(channels, channel)
  }

  /** Sets the outputs that were kept in locals, and those that nothing was assigned to. */
  function finishOutputs(): void {
    for (let channel = 0; channel < countOutputs(counts); channel++) {
      if (channels.outputLocals.has(channel) || !channels.assignedOutputs.has(channel)) {
        patchBody.push({ kind: 'setOutput', channel, value: readOutput(channels, channel) })
      }
    }
    patchBody.unshift(...silenceBranchOutputs(channels))
  }

  return { counts, inputNames, outputNames, checkParamName, checkInputRead, checkOutputAssignment, enterMachine, finishOutputs }
}

/** Finds the `namedOutputs`. The first output tells whether they have names, unless there are any of `cv`. */
function findNamedOutputs(statements: readonly Statement[]): NamedOutput[] | null {
  const outputs = findOutputs(statements)
  const named = outputs.filter((output) => output.kind === 'namedOutput')
  if (outputs[0]?.kind !== 'namedOutput' && !named.some(({ owner }) => owner === 'cv')) return null
  const firsts = named.filter(({ name }, i) => named.findIndex((output) => output.name === name) === i)
  return [...firsts.filter(({ owner }) => owner === 'out'), ...firsts.filter(({ owner }) => owner === 'cv')]
}

function listNames({ namedOutputs }: Channels): string[] | null {
  return namedOutputs?.map(({ name }) => name) ?? null
}

/** Also those that cannot be heard. */
function countOutputs({ outputs, cv = 0 }: ChannelCounts): number {
  return outputs + cv
}

/** What an output that is kept in a local was assigned so far, or 0. */
function readOutput({ assignedOutputs, outputLocals }: Channels, channel: number): IrExpression {
  return assignedOutputs.has(channel) ? { kind: 'local', type: 'sample', local: outputLocals.get(channel)! } : silence
}

/** The statements for the start of the code, for the samples in which no branch assigns an output. */
function silenceBranchOutputs({ branchOutputs, outputLocals }: Channels): IrStatement[] {
  return Array.from(branchOutputs, (channel) => ({ kind: 'setLocal', local: outputLocals.get(channel)!, value: silence }))
}
