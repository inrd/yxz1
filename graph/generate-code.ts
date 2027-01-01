import type { RangeParam } from '../runtime/abi'
import { isToggle } from '../runtime/params'
import { findConnections, hasScope, listInputs, listOutputs, type Connection, type FindMachine, type GraphProblem, type Part } from './connections'
import { capitalize, inputNode, outputNode, utilNames, type Cable, type Graph } from './graph'

export interface GeneratedPatch {
  /** The source text of an ordinary patch. The values and the amounts are not in it, so turning a knob does not change it. */
  code: string
  /** The params of machines that have another name in the patch, because a cable moves them. All others are called as in "clock.width". */
  knobs: Knob[]
  /** The cables that arrive one sample later, because each is the newest one of a loop. */
  delayedCables: Cable[]
  /** What is not in the code. */
  problems: GraphProblem[]
}

/** A param of the patch for one of a machine, or for the amount of the cable that moves it. */
export interface Knob {
  /** Its name in the patch. */
  name: string
  instance: string
  param: string
  isAmount: boolean
}

/** The longest line, unless there is nothing to break. */
const maxLineLength = 100

/** Turns a graph into the code of a patch. Never throws because of what the machines are. */
export function generateCode(graph: Graph, findMachine: FindMachine): GeneratedPatch {
  const { parts, connections, problems } = findConnections(graph, findMachine)
  // Names of instances always stay as they are, also those that are left out, so all others have to give way.
  const takenNames = new Set(graph.instances.map(({ name }) => name))
  const nameVariable = (...words: string[]) => {
    const [first, ...others] = words as [string, ...string[]]
    const base = [first, ...others.map(capitalize)].join('')
    let name = base
    for (let next = 2; takenNames.has(name); next++) name = `${base}${next}`
    takenNames.add(name)
    return name
  }
  const resultNames = new Map(Array.from(parts.keys(), (name) => [name, nameVariable(name, 'out')]))

  const usedUtils = new Set<(typeof utilNames)[number]>()
  const useUtil = (name: (typeof utilNames)[number], value: string) => {
    usedUtils.add(name)
    return `${name}(${value})`
  }
  /** Whether anything gets a signal from a machine. */
  const leadsSomewhere = (name: string) => connections.some(({ cable }) => cable.from.instance === name)
  const knobs: Knob[] = []
  const [params, zbufs, writes]: [string[], string[], string[]] = [[], [], []]

  /** Declares a param of the patch for one of a machine. */
  function addKnob(instance: string, param: string, creator: string, isAmount = false): string {
    const name = nameVariable(instance, param, ...(isAmount ? ['amount'] : []))
    knobs.push({ name, instance, param, isAmount })
    params.push(`const ${name} = ${creator};`)
    return name
  }

  /** What an output gives, before any delay. */
  function readOutput({ cable: { from }, source }: Connection): string {
    if (from.instance === inputNode) return '[in[0], in[1]]'
    return getOutput(parts.get(from.instance)!, resultNames.get(from.instance)!, source.name)
  }

  /** What arrives at the end of a cable: always a single number where a pair does not fit. */
  function readCable(connection: Connection): string {
    const { cable: { to }, source, target, isDelayed } = connection
    const isPair = source.isPair && target.kind === 'input' && target.port.isPair
    const output = readOutput(connection)
    const value = source.isPair && !isPair ? useUtil('toMono', output) : output
    if (!isDelayed) return value
    const name = nameVariable(to.instance, to.port, 'loop')
    if (!isPair) {
      zbufs.push(`const ${name} = createZbuf();`)
      writes.push(`${name}.write(${value});`)
      return `${name}.read()`
    }
    zbufs.push(`const ${name} = createZbufs(2);`)
    writes.push(...[0, 1].map((side) => `${name}[${side}].write(${value}[${side}]);`))
    return `[${name}[0].read(), ${name}[1].read()]`
  }

  /** What the call sets a param to that has a cable. */
  function moveParam(instance: string, param: RangeParam | { name: string; isButton: true }, signal: string): string {
    const { name } = param
    if (param.isButton) return `${addKnob(instance, name, 'createButton()')} || ${signal} > 0`
    // A note number has to arrive exactly.
    if (name === 'note') return signal
    const { min, max, default: initial, mid, step } = param
    const knob = addKnob(instance, name, `createParam(${[min, max, initial, ...formatOptions({ mid, step })].join(', ')})`)
    if (isToggle(param)) return `${knob} || ${signal} > 0`
    const amount = addKnob(instance, name, 'createParam(-1, 1, 0)', true)
    // The machine itself moves the result to the nearest step.
    return useUtil('modulate', [knob, `${amount} * ${signal}`, ...formatOptions({ min, max, mid })].join(', '))
  }

  /** The statement that calls a machine. */
  function writeCall({ instance: { name }, machine }: Part): string {
    const incoming = connections.filter(({ cable }) => cable.to.instance === name)
    const settings = machine.params.flatMap((param) => {
      const connection = incoming.find(({ target }) => target.kind === 'param' && target.param === param)
      if (connection?.target.kind !== 'param') return []
      return [`${param.name}: ${moveParam(name, connection.target.param, readCable(connection))}`]
    })
    const inputs = listInputs(machine).map((port) => {
      const connection = incoming.find(({ target }) => target.kind === 'input' && target.port.name === port.name)
      return { port, connection, value: connection ? readCable(connection) : null }
    })
    // With a scope, the call alone keeps it running.
    const start = leadsSomewhere(name) || !hasScope(machine) ? `const ${resultNames.get(name)} = ${name}` : name
    if (machine.inputPorts) return formatCall(start, null, [...inputs.flatMap(({ port, value }) => (value === null ? [] : [`${port.name}: ${value}`])), ...settings])
    // The inputs have numbers, so all of them are needed.
    const values = inputs.map(({ port, connection, value }) => {
      if (value === null) return port.isPair ? '[0, 0]' : '0'
      return port.isPair && !connection!.source.isPair ? useUtil('toStereo', value) : value
    })
    return formatCall(start, values.length > 1 ? `[${values.join(', ')}]` : (values[0] ?? null), settings)
  }

  const order = sortParts(parts, connections)
  const calls = order.map(writeCall)
  const heard = connections.find(({ cable }) => cable.to.instance === outputNode)
  const unheard = order
    .filter(({ instance, machine }) => !leadsSomewhere(instance.name) && !hasScope(machine))
    .map(({ instance: { name }, machine }) => {
      const [port] = listOutputs(machine)
      return getOutput({ machine }, resultNames.get(name)!, port!.name) + (port!.isPair ? '[0]' : '')
    })
  // Next to `cv`, the output needs a name.
  const output = heard ? [`${unheard.length > 0 ? 'out.signal' : 'out'} = ${readCable(heard)};`] : []
  const sections = [
    order.map(({ instance: { name, machine } }) => `const ${name} = useMachine('${machine}');`),
    withComment('The knobs that a cable moves, and how far it does.', params),
    withComment('What closes a loop arrives one sample later.', zbufs),
    calls,
    writes,
    output,
    withComment('Keeps the machines running that lead nowhere.', unheard.length > 0 ? [`cv.unheard = ${unheard.join(' + ')};`] : []),
  ]
  const utils = utilNames.filter((name) => usedUtils.has(name))
  if (utils.length > 0) sections.unshift([`const { ${utils.join(', ')} } = useLib('std_utils');`])
  const code = sections.filter((lines) => lines.length > 0).map((lines) => `${lines.join('\n')}\n`).join('\n')
  return { code, knobs, delayedCables: connections.filter(({ isDelayed }) => isDelayed).map(({ cable }) => cable), problems }
}

/** What the params of the patch are set to, by their names there. Those that the code does not have do no harm. */
export function listPatchValues({ instances, cables }: Graph, knobs: readonly Knob[]): Map<string, unknown> {
  const findName = (instance: string, param: string) => knobs.find((knob) => knob.instance === instance && knob.param === param && !knob.isAmount)?.name
  const values = instances.flatMap(({ name, values }) => Object.entries(values).map(([param, value]): [string, unknown] => [findName(name, param) ?? `${name}.${param}`, value]))
  const amounts = knobs
    .filter(({ isAmount }) => isAmount)
    .map(({ name, instance, param }): [string, unknown] => [name, cables.find(({ to }) => to.instance === instance && to.port === param)?.amount ?? 0])
  return new Map([...values, ...amounts])
}

/**
 * The machines in the order of their calls, each after those that it gets something from. It starts with what the output needs, one input after
 * the other, so that the machines of a voice stand together.
 */
function sortParts(parts: ReadonlyMap<string, Part>, connections: readonly Connection[]): Part[] {
  const sorted = new Set<Part>()
  const visit = (name: string) => {
    const part = parts.get(name)
    if (part && sorted.has(part)) return
    const incoming = connections.filter(({ cable, isDelayed }) => cable.to.instance === name && !isDelayed)
    const ports = part ? [...listInputs(part.machine), ...part.machine.params].map((port) => port.name) : []
    for (const { cable } of incoming.toSorted((a, b) => ports.indexOf(a.cable.to.port) - ports.indexOf(b.cable.to.port))) visit(cable.from.instance)
    if (part) sorted.add(part)
  }
  visit(outputNode)
  for (const name of parts.keys()) visit(name)
  return [...sorted]
}

/** An output of the result of a call. */
function getOutput({ machine }: Pick<Part, 'machine'>, result: string, name: string): string {
  if (machine.outputPorts) return `${result}.${name}`
  // Up to two channels are a single port, which is all that the call gives.
  return listOutputs(machine).length === 1 ? result : `${result}[${name}]`
}

/** The options of a param as a list with the braces, or an empty one if there are none. */
function formatOptions(options: Record<string, number | undefined>): string[] {
  const entries = Object.entries(options).filter(([, value]) => value !== undefined)
  return entries.length === 0 ? [] : [`{ ${entries.map(([name, value]) => `${name}: ${value}`).join(', ')} }`]
}

/** A call with an input in front, if it has numbers, and what is set by name. */
function formatCall(start: string, input: string | null, entries: readonly string[]): string {
  const values = input === null ? [] : [input]
  const line = `${start}(${[...values, ...(entries.length > 0 ? [`{ ${entries.join(', ')} }`] : [])].join(', ')});`
  if (line.length <= maxLineLength || entries.length === 0) return line
  return `${start}(${[...values, `{\n${entries.map((entry) => `  ${entry},\n`).join('')}}`].join(', ')});`
}

function withComment(comment: string, lines: readonly string[]): string[] {
  return lines.length > 0 ? [`// ${comment}`, ...lines] : []
}
