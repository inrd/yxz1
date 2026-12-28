import { getDeclarations } from '../compiler/checker/declarations'
import { getInputExample, getNamedInputExample } from '../compiler/checker/machines'
import { tokenize } from '../compiler/lexer'
import { parse } from '../compiler/parser'
import { splitByPort, type Port } from '../compiler/ports'
import type { Program } from '../compiler/syntax'
import { isLabel } from '../machines/groups'
import type { ChannelCounts, ParamInfo } from '../runtime/abi'
import { compileCode, standardSources, type CodeSources } from './code-sources'
import type { Description } from './name-description'
import { findCommentText } from './statement-comments'

/** A param or a button that the call of a machine can set. */
export interface MachineParam {
  name: string
  /** Its range or its choices, or that it is a button. */
  values: string
  /** The comment right above it. Empty if there is none. */
  comment: string
}

export interface MachineInfo {
  /** Null if the machine has errors. Its params are not known then either. */
  channels: ChannelCounts | null
  /** Null if the inputs have numbers, or if they are not known. */
  inputPorts: readonly Port[] | null
  /** Null if the outputs have numbers, or if they are not known. */
  outputPorts: readonly Port[] | null
  /** Without those that can only be set on the page: tables, matrices, curves, and what belongs to the machines that it uses. */
  params: readonly MachineParam[]
  /** The first sentence of the comment at the top of its code, apart from its group and its search words. Empty if there is none. */
  summary: string
}

/** What was read of each machine, so that typing in a patch does not compile it again until its code changes. */
const readMachines = new Map<string, { code: string; info: MachineInfo }>()

/** What can be said about a machine, going by its name. Null if there is none. The sources are those that the code with its name can use. */
export function readMachine(name: string, sources: CodeSources): MachineInfo | null {
  const code = sources.machines.get(name)
  if (code === undefined) return null
  const known = readMachines.get(name)
  if (known?.code === code) return known.info
  const info = createInfo(code, isStandardMachine(name, code) ? standardSources : sources)
  // An error can come from a lib or another machine, so it can go away without a change to this one.
  if (info.channels) readMachines.set(name, { code, info })
  return info
}

/** Whether it comes with the app. A machine of the user can have the name of one that does. */
export function isStandardMachine(name: string, code: string): boolean {
  return standardSources.machines.get(name) === code
}

/** Describes a machine by the name of the variable that stands for it. Null if there is none. */
export function describeMachine(name: string, variable: string, sources: CodeSources): Description | null {
  const info = readMachine(name, sources)
  if (!info) return null
  const { channels, inputPorts, outputPorts, params, summary } = info
  const usage = channels ? describeCall(variable, channels, inputPorts, params.length > 0) : variable
  const about = channels ? describeChannels(channels, inputPorts, outputPorts) : 'errors'
  return { id: null, name: variable, usages: [usage], description: `${name}, a machine with ${about}. ${summary}`.trim() }
}

export function describeMachineInput({ name, isPair }: Port): Description {
  const about = isPair ? 'An input for a stereo sound, as in "[left, right]". A single number goes to both sides, and it is silent if it is not set.' : 'An input, which takes any number and is silent if it is not set.'
  return { id: null, name, usages: [name], description: about }
}

export function describeMachineParam({ name, values, comment }: MachineParam): Description {
  const about = values.charAt(0).toUpperCase() + values.slice(1)
  return { id: null, name, usages: [name], description: comment === '' ? about : `${about}. ${comment}` }
}

function createInfo(code: string, sources: CodeSources): MachineInfo {
  const { patch } = compileCode(code, sources)
  const program = parse(tokenize(code, []), [])
  const params = (patch?.params ?? []).flatMap((param) => {
    const { name } = param
    const values = describeValues(param)
    return values === null || name.includes('.') ? [] : [{ name, values, comment: findParamComment(name, code, program) }]
  })
  return { channels: patch?.channels ?? null, inputPorts: patch?.inputPorts ?? null, outputPorts: patch?.outputPorts ?? null, params, summary: findSummary(code) }
}

/** What a param can be set to. Null for those that a call cannot set. */
function describeValues(param: ParamInfo): string | null {
  if (param.items || param.points || param.isScope) return null
  if (param.isButton) return 'button'
  if (param.choices) return param.choices.map((choice) => `'${choice}'`).join(', ')
  const { min, max, step } = param
  const range = `${formatValue(min)} to ${formatValue(max)}`
  return step === undefined ? range : `${range}, step ${formatValue(step)}`
}

/** Without the rounding errors of what was computed. */
function formatValue(value: number): string {
  return `${Number(value.toPrecision(12))}`
}

function findParamComment(name: string, code: string, { statements }: Program): string {
  const index = statements.findIndex((statement) => getDeclarations(statement).some((declared) => declared.name === name))
  return index < 0 ? '' : findCommentText(code, statements, index)
}

function findSummary(code: string): string {
  const [comment] = code.match(/^\s*\/\/.*(\n[ \t]*\/\/.*)*/) ?? ['']
  const text = comment.trim().split('\n').filter((line) => !isLabel(line)).map((line) => line.trim().replace(/^\/\/+ ?/, '')).join(' ').trim()
  return text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text
}

function describeCall(variable: string, { inputs }: ChannelCounts, inputPorts: readonly Port[] | null, hasParams: boolean): string {
  if (inputPorts) return getNamedInputExample(variable, inputPorts, hasParams)
  if (inputs === 0) return `${variable}(${hasParams ? '{ ... }' : ''})`
  return getInputExample(variable, inputs, hasParams ? ', { ... }' : '')
}

function describeChannels({ inputs, outputs, cv = 0 }: ChannelCounts, inputPorts: readonly Port[] | null, outputPorts: readonly Port[] | null): string {
  const describePorts = (count: number, name: string, ports: readonly Port[] | null) => (ports ? `${describeCount(ports.length, name)} (${ports.map(describePort).join(', ')})` : describeCount(count, name))
  // Those of `cv` come last.
  const isHeard = splitByPort(outputPorts ?? [], Array.from({ length: outputs + cv }, (_, channel) => channel < outputs))
  const [heard, silent] = [true, false].map((side) => outputPorts?.filter((_, i) => isHeard[i]![0] === side) ?? null)
  const parts = [
    describePorts(inputs, 'input', inputPorts),
    ...(outputs > 0 || cv === 0 ? [describePorts(outputs, 'output', heard!)] : []),
    ...(cv > 0 ? [describePorts(cv, 'cv output', silent!)] : []),
  ]
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

function describePort({ name, isPair }: Port): string {
  return isPair ? `${name} in stereo` : name
}

function describeCount(count: number, name: string): string {
  return `${count === 0 ? 'no' : count} ${name}${count === 1 ? '' : 's'}`
}
