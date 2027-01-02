import type { CompiledPatch } from '../compiler/compile'
import { countChannels, type Port } from '../compiler/ports'
import type { ButtonParam, ParamInfo, RangeParam } from '../runtime/abi'
import { isToggle } from '../runtime/params'
import { inputNode, outputNode, patchInput, type Cable, type Graph, type Instance, type Socket } from './graph'

/** What a graph has to know about a machine. Its panel is only for the page. */
export type GraphMachine = Pick<CompiledPatch, 'channels' | 'inputPorts' | 'outputPorts' | 'params' | 'panel'>

/** Finds a machine by its name, as `compile` gives it: without a patch if it has errors. Null if there is none. */
export type FindMachine = (name: string) => { readonly patch: GraphMachine | null } | null

/** What a cable carries: a sound, a gate that opens and closes, or any other control signal. Only for how it looks, since each fits everywhere. */
export type SignalKind = 'sound' | 'control' | 'gate'

export interface OutputPort extends Port {
  kind: SignalKind
}

/** An instance that is in the code. */
export interface Part {
  instance: Instance
  machine: GraphMachine
}

/** Where a cable ends. */
export type Target = { kind: 'input'; port: Port } | { kind: 'param'; param: RangeParam | ButtonParam }

/** A cable that is in the code. */
export interface Connection {
  cable: Cable
  source: OutputPort
  target: Target
  /** Whether it arrives one sample later, because it closes a loop. */
  isDelayed: boolean
}

/** Something that is not in the code, and why. */
export type GraphProblem = { message: string } & ({ instance: string; cable?: undefined } | { cable: Cable; instance?: undefined })

/** Whether a control signal is a gate, by its name. A machine with several has names such as "gateA". */
export const isGateName = (name: string) => /^(gate([A-Z].*)?|clock|reset|end)$/.test(name)

/** The single port for a sound that has numbers in the code of its machine. */
const soundName = 'signal'

/** The inputs of a machine. */
export function listInputs({ channels, inputPorts }: GraphMachine): readonly Port[] {
  return inputPorts ?? nameChannels(channels.inputs)
}

/** The outputs of a machine. */
export function listOutputs({ channels, outputPorts }: GraphMachine): OutputPort[] {
  const ports = outputPorts ?? nameChannels(channels.outputs)
  // Those of `cv` come last.
  return ports.map((port, i) => ({ ...port, kind: countChannels(ports.slice(0, i)) < channels.outputs ? 'sound' : isGateName(port.name) ? 'gate' : 'control' }))
}

/** Whether a machine has a scope, its own or that of a machine that it uses, so that the code can call it as a statement. */
export function hasScope({ params }: GraphMachine): boolean {
  return params.some(({ isScope }) => isScope)
}

/** Ports for inputs or outputs with numbers. Up to two are a sound, and more of them have a port each. */
function nameChannels(count: number): Port[] {
  if (count === 0) return []
  if (count <= 2) return [{ name: soundName, isPair: count === 2 }]
  return Array.from({ length: count }, (_, i) => ({ name: String(i), isPair: false }))
}

/** Why two places cannot be connected. Null if they can. */
export function findCableProblem(graph: Graph, from: Socket, to: Socket, findMachine: FindMachine): string | null {
  const parts = findParts(graph, findMachine)
  const ends = [findSource(from, parts), findTarget(to, parts)]
  return ends.find((end) => typeof end === 'string') ?? null
}

/** Sorts out what can be in the code. There is a problem for each instance and each cable that cannot. */
export function findConnections(graph: Graph, findMachine: FindMachine): { parts: ReadonlyMap<string, Part>; connections: Connection[]; problems: GraphProblem[] } {
  const parts = findParts(graph, findMachine)
  const problems: GraphProblem[] = []
  for (const [instance, part] of parts) if (typeof part === 'string') problems.push({ message: part, instance })
  const connections: Connection[] = []
  for (const cable of graph.cables) {
    const source = findSource(cable.from, parts)
    const target = findTarget(cable.to, parts)
    if (typeof source === 'string') problems.push({ message: source, cable })
    else if (typeof target === 'string') problems.push({ message: target, cable })
    else connections.push({ cable, source, target, isDelayed: closesLoop(cable, connections) })
  }
  return { parts: new Map([...parts].filter((entry): entry is [string, Part] => typeof entry[1] !== 'string')), connections, problems }
}

/** By the names of the instances. A text tells why one cannot be in the code. */
type Parts = ReadonlyMap<string, Part | string>

function findParts({ instances }: Graph, findMachine: FindMachine): Parts {
  return new Map(instances.map((instance) => [instance.name, findPart(instance, findMachine)]))
}

function findPart(instance: Instance, findMachine: FindMachine): Part | string {
  const { machine: title } = instance
  const found = findMachine(title)
  if (!found) return `There is no machine "${title}"`
  const { patch: machine } = found
  if (!machine) return `The machine "${title}" has errors`
  // The language has no use for one either.
  return listOutputs(machine).length === 0 && !hasScope(machine) ? `The machine "${title}" has neither outputs nor a scope` : { instance, machine }
}

/** A text tells why there is none. */
function findSource({ instance, port }: Socket, parts: Parts): OutputPort | string {
  if (instance === inputNode && port === patchInput.port) return { name: port, isPair: true, kind: 'sound' }
  const part = parts.get(instance)
  if (typeof part === 'string') return part
  return (part && listOutputs(part.machine).find(({ name }) => name === port)) ?? `"${instance}" has no output "${port}"`
}

/** A text tells why there is none. */
function findTarget({ instance, port }: Socket, parts: Parts): Target | string {
  if (instance === outputNode && port === soundName) return { kind: 'input', port: { name: port, isPair: true } }
  const part = parts.get(instance)
  if (typeof part === 'string') return part
  const input = part && listInputs(part.machine).find(({ name }) => name === port)
  if (input) return { kind: 'input', port: input }
  const param = part?.machine.params.find(({ name }) => name === port)
  if (!param) return `"${instance}" has no input or param "${port}"`
  if (port.includes('.')) return `"${port}" belongs to a machine inside of "${instance}", so it takes no cable`
  return takesCable(param) ? { kind: 'param', param } : `"${port}" of "${instance}" is ${describeKind(param)}, which takes no cable`
}

/** Whether a cable does nothing, because its amount is still 0. */
export function isIdle({ cable, target }: Connection): boolean {
  return target.kind === 'param' && hasAmount(target.param) && !cable.amount
}

/** Whether a cable to a param has an amount: only to a knob, but not to a `note`, which it sets itself. */
export function hasAmount(param: ParamInfo): boolean {
  return takesCable(param) && !param.isButton && !isToggle(param) && param.name !== 'note'
}

/** Whether a param of a machine is a number or a button, and not one of a machine inside of it. */
export function takesCable(param: ParamInfo): param is RangeParam | ButtonParam {
  return !param.isScope && !param.isFile && !param.items && !param.points && !param.choices && !param.name.includes('.')
}

function describeKind(param: ParamInfo): string {
  if (param.isScope) return 'a scope'
  if (param.isFile) return param.count === undefined ? 'an audio file' : 'a list of audio files'
  if (param.choices) return 'a menu'
  return param.points ? 'a curve' : param.rows ? 'a matrix' : 'a table'
}

/**
 * Whether a cable leads back to where it comes from, over any of the older ones. So the newest cable of each loop is the one that is
 * delayed. A change elsewhere in the graph never moves that to another cable, because all that counts are the older ones.
 */
function closesLoop({ from, to }: Cable, older: readonly Connection[]): boolean {
  const reached = new Set([to.instance])
  // A set also goes through what is added on the way.
  for (const instance of reached) {
    for (const { cable } of older) if (cable.from.instance === instance) reached.add(cable.to.instance)
  }
  return reached.has(from.instance)
}
