import { languageNames } from '../compiler/language-names'
import { keywords } from '../compiler/lexer'

/**
 * Machines that are connected by cables. It is plain data, which can be saved as JSON and read again with
 * `parseGraph`. The functions here give a changed copy.
 */
export interface Graph {
  readonly instances: readonly Instance[]
  /**
   * In the order in which they were connected, which decides what is delayed in a loop. Each input, each param and the
   * output have at most one.
   */
  readonly cables: readonly Cable[]
  /** Where the node for the input of the patch is. */
  readonly input: Place
  /** Where the node for its output is. */
  readonly output: Place
  /** States of all values to go back to, at most `maxSnapshots`. Missing if there are none. */
  readonly snapshots?: readonly Snapshot[]
}

/**
 * The `values` that each instance had, by the names of these. As there, a param that is missing has its default. An instance that is missing
 * came later, so a snapshot says nothing about it.
 */
export type Snapshot = Readonly<Record<string, Instance['values']>>

export const maxSnapshots = 8

/**
 * A place on the canvas: how far the top left corner is from that of the canvas, to the right and down. Saved graphs have it in whole
 * steps of 8 pixels, and never below 0.
 */
export interface Place {
  readonly x: number
  readonly y: number
}

/** A use of a machine. */
export interface Instance extends Place {
  /** Unique, and the name of a variable in the code, so it only changes if somebody renames it. */
  readonly name: string
  /** The name of the machine, which need not exist any more. */
  readonly machine: string
  /** What its params are set to, by their names in the machine. Without those that have never been changed. What the values can be is up to the page. */
  readonly values: Readonly<Record<string, unknown>>
  /** Whether Randomize changes a param, by its name in the machine. Only has those for which that is not as the code of the machine says, and is missing if there are none. */
  readonly randomize?: Readonly<Record<string, boolean>>
  /** Whether a param has a control for performing, by its name in the machine. Only has those that somebody chose otherwise than the page does by itself, and is missing if there are none. */
  readonly perform?: Readonly<Record<string, boolean>>
}

export interface Cable {
  readonly from: Socket
  readonly to: Socket
  /** How far it moves the knob of a param, from -1 to 1. Missing if it has not been changed from 0, and without a meaning elsewhere. */
  readonly amount?: number
}

/** An end of a cable. */
export interface Socket {
  /** The name of an instance, `inputNode` or `outputNode`. */
  readonly instance: string
  /** The name of an output for the start of a cable, and that of an input or a param for its end. */
  readonly port: string
}

/** What stands for the nodes that every graph has. No instance can have such a name. */
export const inputNode = 'in'
export const outputNode = 'out'

/** What comes from the input of the patch, and what goes to its output. Both are in stereo. */
export const patchInput: Socket = { instance: inputNode, port: 'signal' }
export const patchOutput: Socket = { instance: outputNode, port: 'signal' }

/** The functions of `std_utils` that the code of a graph can use, by names that no instance can have. */
export const utilNames = ['modulate', 'toMono', 'toStereo'] as const

export const emptyGraph: Graph = { instances: [], cables: [], input: { x: 0, y: 0 }, output: { x: 0, y: 0 } }

/** Why an instance cannot have a name. Null if it can. `ownName` is the one that it has now. */
export function findNameProblem({ instances }: Pick<Graph, 'instances'>, name: string, ownName?: string): string | null {
  if (!/^[A-Za-z_]\w*$/.test(name)) return 'A name has only letters from a to z, digits and "_", and starts with no digit'
  if (isReserved(name)) return `"${name}" is a part of the language or of the generated code`
  if (name !== ownName && instances.some((instance) => instance.name === name)) return `There already is a machine called "${name}"`
  return null
}

/** Adds an instance with a free name that comes from that of the machine, as in "tapeDelay" and "tapeDelay2". */
export function addInstance(graph: Graph, machine: string, { x, y }: Place, values: Instance['values'] = {}): { graph: Graph; name: string } {
  const name = findFreeName(graph, machine)
  return { graph: { ...graph, instances: [...graph.instances, { name, machine, x, y, values }] }, name }
}

/** Adds an instance with the machine, the values and the toggles for Randomize and for performing of another one, but without its cables. Its name comes from that of the other one. */
export function duplicateInstance(graph: Graph, original: Instance, { x, y }: Place): { graph: Graph; name: string } {
  const name = findFreeName(graph, original.name)
  return { graph: { ...graph, instances: [...graph.instances, { ...original, name, x, y }] }, name }
}

/** Removes an instance, its cables and what the snapshots have of it. */
export function removeInstance(graph: Graph, name: string): Graph {
  return {
    ...graph,
    instances: graph.instances.filter((instance) => instance.name !== name),
    cables: graph.cables.filter(({ from, to }) => from.instance !== name && to.instance !== name),
    ...mapSnapshots(graph, (instance) => (instance === name ? null : instance)),
  }
}

/** Puts instances and the two nodes to other places, by their names. */
export function placeInstances(graph: Graph, places: ReadonlyMap<string, Place>): Graph {
  return {
    ...graph,
    instances: graph.instances.map((instance) => {
      const place = places.get(instance.name)
      return place ? { ...instance, x: place.x, y: place.y } : instance
    }),
    input: places.get(inputNode) ?? graph.input,
    output: places.get(outputNode) ?? graph.output,
  }
}

/** Gives an instance another name, for which there has to be no `findNameProblem`. Its cables stay. */
export function renameInstance(graph: Graph, name: string, newName: string): Graph {
  const rename = (socket: Socket) => (socket.instance === name ? { ...socket, instance: newName } : socket)
  return {
    ...graph,
    instances: graph.instances.map((instance) => (instance.name === name ? { ...instance, name: newName } : instance)),
    cables: graph.cables.map((cable) => ({ ...cable, from: rename(cable.from), to: rename(cable.to) })),
    ...mapSnapshots(graph, (instance) => (instance === name ? newName : instance)),
  }
}

/** The snapshots with other names for the instances, without those that get null. */
function mapSnapshots({ snapshots }: Graph, getName: (instance: string) => string | null): Pick<Graph, 'snapshots'> {
  if (!snapshots) return {}
  const rename = (snapshot: Snapshot): Snapshot =>
    Object.fromEntries(
      Object.entries(snapshot).flatMap(([instance, values]) => {
        const name = getName(instance)
        return name === null ? [] : [[name, values]]
      }),
    )
  return { snapshots: snapshots.map(rename) }
}

/**
 * Lets an instance use another machine. Its name, its place, its values, its toggles for Randomize and for performing and its cables stay, also those that do
 * not fit any more. `startValues` are for the params that it has no value for.
 */
export function replaceMachine(graph: Graph, name: string, machine: string, startValues: Instance['values'] = {}): Graph {
  const replace = (instance: Instance) => ({ ...instance, machine, values: { ...startValues, ...instance.values } })
  return { ...graph, instances: graph.instances.map((instance) => (instance.name === name ? replace(instance) : instance)) }
}

/** Lets all instances use their machines by other names, which stand by the old ones. The same graph if that changes nothing. */
export function renameMachines(graph: Graph, newNames: ReadonlyMap<string, string>): Graph {
  if (!graph.instances.some(({ machine }) => newNames.has(machine))) return graph
  const instances = graph.instances.map((instance) => {
    const machine = newNames.get(instance.machine)
    return machine === undefined ? instance : { ...instance, machine }
  })
  return { ...graph, instances }
}

/** Adds a cable, in place of the one that ends there. `findCableProblem` tells whether it can be connected. */
export function connect(graph: Graph, from: Socket, to: Socket): Graph {
  if (graph.cables.some((cable) => isSameSocket(cable.from, from) && isSameSocket(cable.to, to))) return graph
  return { ...graph, cables: [...disconnect(graph, to).cables, { from, to }] }
}

/** Removes the cable that ends at a place. */
export function disconnect(graph: Graph, to: Socket): Graph {
  return { ...graph, cables: graph.cables.filter((cable) => !isSameSocket(cable.to, to)) }
}

export function isSameSocket(a: Socket, b: Socket): boolean {
  return a.instance === b.instance && a.port === b.port
}

/**
 * Reads a graph from data of any kind, such as parsed JSON. Null if it is none. What makes no sense in it is left out,
 * and what is missing gets a default. An instance whose name cannot be used gets another one.
 */
export function parseGraph(data: unknown): Graph | null {
  if (!isRecord(data) || !Array.isArray(data.instances)) return null
  const instances: Instance[] = []
  /** What the instances are called now, by their names in the data. If two have the same name, it is that of the first one. */
  const names = new Map([[inputNode, inputNode], [outputNode, outputNode]])
  for (const entry of data.instances) {
    if (!isRecord(entry) || typeof entry.machine !== 'string') continue
    const { machine } = entry
    const given = typeof entry.name === 'string' ? entry.name : ''
    const name = findNameProblem({ instances }, given) === null ? given : findFreeName({ instances }, given === '' ? machine : given)
    if (!names.has(given)) names.set(given, name)
    instances.push({ name, machine, ...parsePlace(entry), values: isRecord(entry.values) ? entry.values : {}, ...parseToggles('randomize', entry), ...parseToggles('perform', entry) })
  }
  const cables = Array.isArray(data.cables) ? data.cables.map((entry) => parseCable(entry, names)).filter((cable) => cable !== null) : []
  return {
    instances,
    // The last one counts, as when it replaces the others.
    cables: cables.filter(({ to }, i) => !cables.slice(i + 1).some((cable) => isSameSocket(cable.to, to))),
    input: parsePlace(data.input),
    output: parsePlace(data.output),
    ...parseSnapshots(data.snapshots, names),
  }
}

/** With what the instances are called now. */
function parseSnapshots(data: unknown, names: ReadonlyMap<string, string>): Pick<Graph, 'snapshots'> {
  const snapshots = (Array.isArray(data) ? data : []).filter(isRecord).slice(0, maxSnapshots).map((snapshot): Snapshot =>
    Object.fromEntries(
      Object.entries(snapshot).flatMap(([given, values]) => {
        const name = names.get(given)
        return name === undefined || name === inputNode || name === outputNode || !isRecord(values) ? [] : [[name, values]]
      }),
    ),
  )
  return snapshots.length === 0 ? {} : { snapshots }
}

function parseToggles(key: 'randomize' | 'perform', { [key]: data }: Record<string, unknown>): Pick<Instance, 'randomize' | 'perform'> {
  const toggles = Object.entries(isRecord(data) ? data : {}).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')
  return toggles.length === 0 ? {} : { [key]: Object.fromEntries(toggles) }
}

function parseCable(data: unknown, names: ReadonlyMap<string, string>): Cable | null {
  if (!isRecord(data)) return null
  const [from, to] = [parseSocket(data.from, names), parseSocket(data.to, names)]
  if (!from || !to || from.instance === outputNode || to.instance === inputNode) return null
  const { amount } = data
  return { from, to, ...(isFiniteNumber(amount) && { amount: Math.min(Math.max(amount, -1), 1) }) }
}

/** Null if there is no such instance. Its machine need not have the port. */
function parseSocket(data: unknown, names: ReadonlyMap<string, string>): Socket | null {
  if (!isRecord(data) || typeof data.instance !== 'string' || typeof data.port !== 'string') return null
  const instance = names.get(data.instance)
  return instance === undefined ? null : { instance, port: data.port }
}

function parsePlace(data: unknown): Place {
  const { x, y } = isRecord(data) ? data : {}
  return { x: isFiniteNumber(x) ? x : 0, y: isFiniteNumber(y) ? y : 0 }
}

function isRecord(data: unknown): data is Record<string, unknown> {
  return typeof data === 'object' && data !== null && !Array.isArray(data)
}

function isFiniteNumber(data: unknown): data is number {
  return Number.isFinite(data)
}

function isReserved(name: string): boolean {
  return keywords.has(name) || languageNames.has(name) || utilNames.some((util) => util === name)
}

/** A name for an instance that comes from any text. */
export function findFreeName({ instances }: Pick<Graph, 'instances'>, text: string): string {
  const name = toVariableName(text)
  if (findNameProblem({ instances }, name) === null) return name
  const [, base = name, number = isReserved(name) ? '0' : '1'] = /^(.*\D)(\d{1,9})$/.exec(name) ?? []
  for (let next = Number(number) + 1; ; next++) {
    if (findNameProblem({ instances }, `${base}${next}`) === null) return `${base}${next}`
  }
}

/** The words of a text as the name of a variable, as in "pingPongDelay" and "fm". */
export function toVariableName(text: string): string {
  // Splits off the accents, which are then left out.
  const words = text.normalize('NFD').replace(/\p{M}/gu, '').split(/[^A-Za-z0-9_]+/).filter((word) => word !== '')
  const [first = '', ...others] = words
  const start = first === first.toUpperCase() ? first.toLowerCase() : first.charAt(0).toLowerCase() + first.slice(1)
  const name = [start, ...others.map(capitalize)].join('')
  return name === '' ? 'machine' : /^\d/.test(name) ? `_${name}` : name
}

export function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}
