import type { ChannelCounts } from '../../runtime/abi'
import { evaluateConstant } from '../constants'
import type { Span } from '../diagnostics'
import { combine, type IrExpression, type IrStatement } from '../ir'
import type { Block, LocalExpression, PatchBuilder, Steps } from '../patch-builder'
import type { Assignment, Expression, NamedOutput, Reference, Statement } from '../syntax'
import { countChannels, getSize, type Port } from '../ports'
import type { Branch, CodeChecker, Place } from './context'
import { findInputPorts, findOutputs, type NamedInput } from './declarations'
import { describeScope } from './messages'
import { operations } from './operations'
import { findItemExpression } from './params'
import type { Reporter } from './reporter'
import type { SignalTracker } from './signals'
import type { ValueTracker } from './value-tracker'
import type { Value } from './values'

/** As many as Web Audio guarantees for a connection. */
const maxChannels = 32

const useNamesOrNumbers = 'Use either names or numbers for all of them'

export const silence: IrExpression = { kind: 'constant', type: 'sample', value: 0 }

/** An output with a name, where the code first assigns it. */
interface NamedOutputPort {
  target: NamedOutput
  /** Null until a value tells. A list in brackets does so from the start, wherever it stands. */
  isPair: boolean | null
}

/** What is known about the channels of the patch, or of a machine. */
interface Channels {
  /** As many as it uses. */
  counts: ChannelCounts
  /** In the order of the channels. Null if the inputs have numbers, or if there are none. */
  inputPorts: readonly Port[] | null
  /**
   * In the order of the channels. That is the order of the code, but with those of `cv` behind the others. Null if the
   * outputs have numbers, or if there are none.
   */
  outputPorts: readonly NamedOutputPort[] | null
  /** How many channels without names `out` has at least, going by how the code is written. */
  writtenOutputs: number
  /** How many it had when it was given a number as a whole, which went to all of them, so that there can be no more. Null if it was not. */
  filledOutputs: number | null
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
  /**
   * These sets and the map tell the outputs apart by their numbers. For those with names, which channels they have is
   * only known at the end, so each name has two numbers, and the second one is only used for a pair, see `listOutputs`.
   */
  assignedOutputs: Set<number>
  /** Those that a branch or an `oversample` was the first to assign, so that they need a value from the start. */
  branchOutputs: Set<number>
  /**
   * The locals of the outputs that a statement changes, or a branch or an `oversample` assigns. The others are
   * set directly. For a machine, those of all outputs.
   */
  outputLocals: Map<number, number>
}

/** What is known about the channels of a machine at its end. */
export interface MachineChannels {
  inputCount: number
  outputs: IrExpression[]
  /** Null if the outputs have numbers, or if there are none. */
  outputPorts: Port[] | null
}

export type ChannelChecker = ReturnType<typeof createChannelChecker>

/** Creates what checks the uses of `in`, `out` and `cv`, in the patch and in its machines, which each have channels of their own. */
export function createChannelChecker(current: Place, { report, reportValue, reportMismatch }: Reporter, { isUndecided, findUnknown, requireNumber, shareValue, nameInput }: ValueTracker, { getTarget }: SignalTracker, { checkExpression, checkValue }: CodeChecker) {
  const patchBody = current.builder.block.body
  /** Those of the patch, or of the machine whose code is being checked. */
  let channels = createChannels(current.source.statements, null)
  const { counts, inputPorts } = channels

  /** For these statements, which are those of a machine if there are inputs. */
  function createChannels(statements: readonly Statement[], inputs: readonly IrExpression[] | null): Channels {
    const { builder, branch } = current
    const { block } = builder
    const { steps, body } = block
    const inputPorts = findInputPorts(statements)
    const counts = { inputs: countChannels(inputPorts ?? []), outputs: 0 }
    return { counts, inputPorts, outputPorts: findOutputPorts(statements), writtenOutputs: countWrittenOutputs(statements), filledOutputs: null, inputs, builder, branch, steps, block, body, start: body.length, assignedOutputs: new Set(), branchOutputs: new Set(), outputLocals: new Map() }
  }

  /**
   * Goes on with the channels of a machine with these statements, which is given these inputs, one for each channel. They
   * have to keep their values until its end. What it returns is called there, while the code of the machine is still
   * the current one. That goes back to the channels from before, and gives the values of the outputs. The number of
   * inputs is how many the machine reads, whatever it is given.
   */
  function enterMachine(statements: readonly Statement[], inputs: readonly IrExpression[]): () => MachineChannels {
    const outer = channels
    const own = createChannels(statements, inputs)
    channels = own
    return () => {
      countNamedOutputs(own)
      channels = outer
      own.body.splice(own.start, 0, ...silenceBranchOutputs(own))
      const outputs = listOutputs(own).map((output) => readOutput(own, output))
      return { inputCount: own.counts.inputs, outputs, outputPorts: listPorts(own) }
    }
  }

  /** The channel that a reference to `in` or `out` selects. Null if there was an error. */
  function checkChannel({ name, index, span }: Reference): number | null {
    if (!index) {
      report(`"${name}" needs a channel, as in "${name}[0]", or a name, as in "${name}.signal"`, span)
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

  /** The output with a name that an assignment to `out` or `cv` selects, by its position. Null if there was an error. */
  function findNamedOutput(ports: readonly NamedOutputPort[], target: Reference | NamedOutput): number | null {
    if (target.kind === 'reference') {
      if (ports.some((port) => port.target.owner === 'cv')) report('Next to "cv", the outputs of "out" need names too, as in "out.level"', target.span)
      else if (!target.index) report('The outputs above have names, so "out" cannot be assigned as a whole. Give this one a name too, as in "out.signal"', target.span)
      else report(`The outputs above have names, so this one cannot have a number. ${useNamesOrNumbers}`, target.span)
      return null
    }
    const { owner, name } = target
    const position = ports.findIndex((port) => port.target.name === name)
    const other = ports[position]!.target.owner
    if (other === owner) return position
    report(`"${name}" is an output of "${other}" already, so "${owner}" needs another name for this one`, target.span)
    return null
  }

  /** The channels that a use of `in` selects: one, or two for a pair. Null if there was an error. */
  function checkInput(expression: Reference | NamedInput): number[] | null {
    const { inputPorts } = channels
    if (expression.kind === 'reference') {
      if (!inputPorts || !expression.index) {
        const channel = checkChannel(expression)
        return channel === null ? null : [channel]
      }
      report(`The inputs above have names, so this one cannot have a number. ${useNamesOrNumbers}`, expression.span)
      return null
    }
    const { name, span } = expression
    if (!inputPorts) {
      report(`The inputs above have numbers, so this one cannot have a name. ${useNamesOrNumbers}`, span)
      return null
    }
    const position = inputPorts.findIndex((port) => port.name === name)
    const first = countChannels(inputPorts.slice(0, position))
    const selected = Array.from({ length: getSize(inputPorts[position]!) }, (_, side) => first + side)
    if (selected.at(-1)! < maxChannels) return selected
    report(`There can be at most ${maxChannels} inputs${describePairs(inputPorts)}, and "in.${name}" is one more`, span)
    return null
  }

  /** Reports a param with the name of an input, because the call of a machine sets both in the same braces. */
  function checkParamName(name: string, nameSpan: Span): void {
    if (channels.inputPorts?.some((port) => port.name === name)) report(`"${name}" is also an input, as "in.${name}". The call of a machine sets both by their names, so one of them needs another name`, nameSpan)
  }

  /** A pair is a list of its two sides. Null if there was an error. */
  function checkInputRead(expression: Reference | NamedInput): Value | null {
    const { span } = expression
    if (current.scope.declaration) {
      report(`A function cannot use "in". Give it an argument for the input, and pass "${expression.kind === 'member' ? `in.${expression.name}` : 'in[0]'}" in where ${describeScope(current.scope)} is called`, span)
      return null
    }
    if (current.source.kind === 'lib') {
      report('A lib has no inputs. Pass the value to a function as an argument instead', span)
      return null
    }
    const selected = checkInput(expression)
    if (!selected) return null
    const { counts, inputs } = channels
    counts.inputs = Math.max(counts.inputs, selected.at(-1)! + 1)
    // Too few inputs are an error of the call, once it is known how many the machine reads.
    const values = selected.map((channel): IrExpression => (inputs ? (inputs[channel] ?? silence) : { kind: 'input', type: 'sample', channel }))
    if (values.length > 1) return { kind: 'list', items: values, isComplete: true }
    if (expression.kind === 'member') nameInput(values[0]!, `in.${expression.name}`)
    return values[0]!
  }

  function checkOutputAssignment({ target, operator, value }: Assignment): void {
    const { scope } = current
    if (scope.declaration) {
      const example = scope.name === null ? '' : `, as in "${target.kind === 'namedOutput' ? `${target.owner}.${target.name}` : target.index ? 'out[0]' : 'out'} = ${scope.name}(...);"`
      report(`A function cannot use "${target.kind === 'namedOutput' ? target.owner : 'out'}". Return the value instead, and assign it where ${describeScope(scope)} is called${example}`, target.span)
      checkExpression(value)
      return
    }
    const { outputPorts } = channels
    if (outputPorts) return assignNamedOutput(outputPorts, target, operator, value)
    if (target.kind === 'namedOutput') {
      report(`The outputs above have no names, so this one cannot have one. ${useNamesOrNumbers}`, target.span)
      checkExpression(value)
      return
    }
    if (!target.index) return assignAllOutputs(operator, value)
    const channel = checkChannel(target)
    const checkedValue = checkExpression(value)
    if (channel !== null && checkedValue) assignNumberedOutput(channel, operator, checkedValue, target.span)
  }

  /** An assignment to `out` as a whole: of a list with an item for each channel, or of a number for all that there are. */
  function assignAllOutputs(operator: Assignment['operator'], expression: Expression): void {
    const sound = checkSound(checkValue(expression), expression)
    if (!sound) return
    if (Array.isArray(sound)) {
      if (sound.length > 0 && sound.length <= maxChannels) for (const [channel, value] of sound.entries()) assignNumberedOutput(channel, operator, value, expression.span)
      else reportMismatch(`"out" takes a number, or a list with an item for each channel, from 1 to ${maxChannels}, not a list of ${sound.length}`, expression.span)
      return
    }
    if (current.builder !== channels.builder) return
    const count = channels.filledOutputs ?? Math.max(channels.counts.outputs, channels.writtenOutputs, 1)
    channels.filledOutputs = count
    // Computed only once, however many there are.
    const shared = count > 1 ? shareValue(sound) : sound
    for (let channel = 0; channel < count; channel++) assignNumberedOutput(channel, operator, shared, expression.span)
  }

  function assignNumberedOutput(channel: number, operator: Assignment['operator'], value: IrExpression, span: Span): void {
    const { builder, counts, filledOutputs } = channels
    if (current.builder !== builder) return
    if (filledOutputs !== null && channel >= filledOutputs) {
      reportMismatch(`A number above went to all channels of "out", which ${filledOutputs === 1 ? 'was only one' : `were only ${filledOutputs}`} there, so there cannot be another one here. Give "out" a list there, as in "out = [0, 0];"`, span)
      return
    }
    counts.outputs = Math.max(counts.outputs, channel + 1)
    changeOutput(channel, operator, value)
  }

  function assignNamedOutput(ports: readonly NamedOutputPort[], target: Reference | NamedOutput, operator: Assignment['operator'], expression: Expression): void {
    const position = findNamedOutput(ports, target)
    const sound = checkSound(checkValue(expression), expression)
    if (position === null || !sound) return
    const port = ports[position]!
    const name = `${port.target.owner}.${port.target.name}`
    const isList = Array.isArray(sound)
    if (isList && sound.length !== 2) {
      reportMismatch(`"${name}" takes a number, or a list of two for the left and the right side, as in "${name} = [left, right];", not a list of ${sound.length}`, expression.span)
      return
    }
    // The pass of a loop without any does not tell what the value is.
    if (isList || !isUndecided(sound)) port.isPair ??= isList
    if (isList && !port.isPair) {
      reportMismatch(`"${name}" is a single number above, so it cannot be a pair here. Give it both sides there too, as in "${name} = [0, 0];"`, expression.span)
      return
    }
    if (current.builder !== channels.builder) return
    // Computed only once if it goes to both sides.
    const shared = isList || !port.isPair ? sound : shareValue(sound)
    const values = Array.isArray(shared) ? shared : port.isPair ? [shared, shared] : [shared]
    for (const [side, value] of values.entries()) changeOutput(position * 2 + side, operator, value)
  }

  /** The number that an output is assigned, or the numbers of a list. Null if there was an error. */
  function checkSound(value: Value | null, expression: Expression): IrExpression | IrExpression[] | null {
    // Stands for a list in a loop without any passes, where it does not matter.
    if (value && findUnknown(value)?.use === 'list') return null
    if (value?.kind !== 'list') return requireNumber(value, expression, true)
    const numbers = value.items.map((item, i) => requireNumber(item, findItemExpression(expression, i)))
    return numbers.every((number) => number !== null) ? numbers : null
  }

  function changeOutput(output: number, operator: Assignment['operator'], value: IrExpression): void {
    if (current.builder.block.steps !== channels.steps) assignFromSteps(output, operator, value)
    else assignOutput(output, operator ? combine(operations[operator], keepOutput(output), value) : value)
  }

  /** In an `oversample`, an output is like a variable from outside. */
  function assignFromSteps(output: number, operator: Assignment['operator'], value: IrExpression): void {
    const { assignedOutputs, branchOutputs } = channels
    keepOutput(output)
    if (!assignedOutputs.has(output)) branchOutputs.add(output)
    assignedOutputs.add(output)
    const target = getTarget(readOutput(channels, output) as LocalExpression)
    current.builder.setLocal(target.local, operator ? combine(operations[operator], target, value) : value)
  }

  function assignOutput(output: number, value: IrExpression): void {
    const { inputs, branch, assignedOutputs, branchOutputs, outputLocals } = channels
    if (inputs) keepOutput(output)
    if (current.branch !== branch) {
      keepOutput(output)
      if (!assignedOutputs.has(output)) branchOutputs.add(output)
    }
    const local = outputLocals.get(output)
    if (local === undefined) current.builder.block.body.push({ kind: 'setOutput', channel: output, value })
    else current.builder.setLocal(local, value)
    assignedOutputs.add(output)
  }

  /**
   * What an output was assigned so far, or 0. To give that, the output is kept in a local, by the
   * assignments before this one too, and only set at the end of the sample.
   */
  function keepOutput(output: number): IrExpression {
    const { inputs, outputLocals, block } = channels
    if (!outputLocals.has(output)) {
      const local = current.builder.addLocal(block)
      outputLocals.set(output, local)
      // None of them is in a branch, because those use the local from the start, as all of those in a machine do.
      for (const [i, statement] of inputs ? [] : patchBody.entries()) {
        if (statement.kind === 'setOutput' && statement.channel === output) {
          patchBody[i] = { kind: 'setLocal', local, value: statement.value }
          current.builder.noteValue(local, statement.value, block)
        }
      }
    }
    return readOutput(channels, output)
  }

  /** Sets the outputs that were kept in locals, and those that nothing was assigned to. Returns those with names, or null if there are none. */
  function finishOutputs(): Port[] | null {
    countNamedOutputs(channels)
    const outputs = listOutputs(channels)
    for (const [i, statement] of patchBody.entries()) if (statement.kind === 'setOutput') patchBody[i] = { ...statement, channel: outputs.indexOf(statement.channel) }
    for (const [channel, output] of outputs.entries()) {
      if (channels.outputLocals.has(output) || !channels.assignedOutputs.has(output)) {
        patchBody.push({ kind: 'setOutput', channel, value: readOutput(channels, output) })
      }
    }
    patchBody.unshift(...silenceBranchOutputs(channels))
    return listPorts(channels)
  }

  /** Counts the channels of the outputs with names, once it is known which of them are pairs, and reports those that are too many. */
  function countNamedOutputs(own: Channels): void {
    const { counts, outputPorts } = own
    if (!outputPorts) return
    const ports = listPorts(own)!
    const cv = countChannels(ports.filter((_, i) => outputPorts[i]!.target.owner === 'cv'))
    const total = countChannels(ports)
    counts.outputs = total - cv
    if (cv > 0) counts.cv = cv
    if (total <= maxChannels) return
    for (const [i, { target }] of outputPorts.entries()) {
      if (countChannels(ports.slice(0, i + 1)) > maxChannels) report(`There can be at most ${maxChannels} outputs in all${describePairs(ports)}, and "${target.owner}.${target.name}" is one more`, target.span)
    }
  }

  return { counts, inputPorts, checkParamName, checkInputRead, checkOutputAssignment, enterMachine, finishOutputs }
}

/** Finds the `outputPorts`. The first output tells whether they have names, unless there are any of `cv`. */
function findOutputPorts(statements: readonly Statement[]): NamedOutputPort[] | null {
  const assignments = findOutputs(statements)
  const ports = new Map<string, NamedOutputPort>()
  for (const { target, value } of assignments) {
    if (target.kind !== 'namedOutput') continue
    const port = ports.get(target.name) ?? { target, isPair: null }
    if (value.kind === 'list') port.isPair = true
    ports.set(target.name, port)
  }
  const [out, cv] = ['out', 'cv'].map((owner) => [...ports.values()].filter(({ target }) => target.owner === owner))
  const hasCv = assignments.some(({ target }) => target.kind === 'namedOutput' && target.owner === 'cv')
  return assignments[0]?.target.kind === 'namedOutput' || hasCv ? [...out!, ...cv!] : null
}

/** Finds the `writtenOutputs`: as many as a list in brackets has items, or as a number in brackets after `out` needs. */
function countWrittenOutputs(statements: readonly Statement[]): number {
  const written = findOutputs(statements).map(({ target, value }) => {
    if (target.kind === 'namedOutput') return 0
    if (!target.index) return value.kind === 'list' ? value.items.length : 0
    return target.index.kind === 'number' ? target.index.value + 1 : 0
  })
  return Math.min(Math.max(0, ...written), maxChannels)
}

function listPorts({ outputPorts }: Channels): Port[] | null {
  return outputPorts?.map(({ target, isPair }) => ({ name: target.name, isPair: isPair ?? false })) ?? null
}

/** The numbers of the outputs by which `Channels` tells them apart, in the order of the channels. */
function listOutputs({ outputPorts, counts }: Channels): number[] {
  if (outputPorts) return outputPorts.flatMap(({ isPair }, i) => (isPair ? [i * 2, i * 2 + 1] : [i * 2]))
  return Array.from({ length: counts.outputs }, (_, channel) => channel)
}

/** Tells in messages about too many channels how pairs count, if there are any. */
function describePairs(ports: readonly Port[]): string {
  return ports.some(({ isPair }) => isPair) ? ', where a pair counts as two' : ''
}

/** What an output that is kept in a local was assigned so far, or 0. */
function readOutput({ assignedOutputs, outputLocals }: Channels, output: number): IrExpression {
  return assignedOutputs.has(output) ? { kind: 'local', type: 'sample', local: outputLocals.get(output)! } : silence
}

/** The statements for the start of the code, for the samples in which no branch assigns an output. */
function silenceBranchOutputs({ branchOutputs, outputLocals }: Channels): IrStatement[] {
  return Array.from(branchOutputs, (output) => ({ kind: 'setLocal', local: outputLocals.get(output)!, value: silence }))
}
