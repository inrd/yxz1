import type { FindMachine } from '../graph/connections'
import { maxSnapshots, type Graph, type Snapshot } from '../graph/graph'
import type { ParamInfo } from '../runtime/abi'
import { createPoint } from '../runtime/param-curves'
import { getPosition } from '../runtime/params'
import { carryOver, isFileListValue, isFileValue, isSameValue, isScopeValue, listAmounts, setAmounts, turnTo, type CurveValue, type ParamValue, type ParamValuesByName, type ValueParam } from './param-values'

/** A param that a snapshot sets, so any but a button, a scope and an audio file. */
type MorphedParam = Exclude<ValueParam, { isScope: true } | { isFile: true }>

const isMorphed = (param: ParamInfo): param is MorphedParam => !param.isButton && !param.isScope && !param.isFile

/** Keeps the values of all modules, except for what the scopes show and the audio files. */
export function takeSnapshot({ instances }: Graph): Snapshot {
  const isKept = (value: unknown) => !isScopeValue(value) && !isFileValue(value) && !isFileListValue(value)
  return Object.fromEntries(instances.map(({ name, values }) => [name, Object.fromEntries(Object.entries(values).filter(([, value]) => isKept(value)))]))
}

/** Adds a snapshot of the values that the graph has now, or puts it in the place of another one. The same graph if there is no room. */
export function storeSnapshot(graph: Graph, index = graph.snapshots?.length ?? 0): Graph {
  const { snapshots = [] } = graph
  if (index >= maxSnapshots || graph.instances.length === 0) return graph
  return { ...graph, snapshots: [...snapshots.slice(0, index), takeSnapshot(graph), ...snapshots.slice(index + 1)] }
}

export function removeSnapshot(graph: Graph, index: number): Graph {
  const { snapshots = [], ...rest } = graph
  const others = snapshots.filter((_, i) => i !== index)
  return others.length === 0 ? rest : { ...rest, snapshots: others }
}

/**
 * The values that a graph has to change to be at a position among its snapshots, by the names of its instances. 0 is the first
 * snapshot, 1 the second, and 0.5 halfway between them. Leaves alone what came after either of the two.
 */
export function listMorphedValues({ instances, snapshots = [] }: Graph, findMachine: FindMachine, position: number): Map<string, ParamValuesByName> {
  const [from, to] = [snapshots[Math.floor(position)], snapshots[Math.ceil(position)]]
  const fraction = position - Math.floor(position)
  const changes = new Map<string, ParamValuesByName>()
  if (!from || !to) return changes
  for (const { name, machine, values } of instances) {
    const params = findMachine(machine)?.patch?.params.filter(isMorphed)
    if (!params || !Object.hasOwn(from, name) || !Object.hasOwn(to, name)) continue
    const complete = (values: Snapshot[string]) => carryOver(params, new Map(Object.entries(values as Record<string, ParamValue>)))
    const [current, start, end] = [complete(values), complete(from[name]!), complete(to[name]!)]
    const changed = params
      .map((param): [string, ParamValue] => [param.name, mixValues(param, start.get(param.name)!, end.get(param.name)!, fraction)])
      .filter(([param, value]) => !isSameValue(value, current.get(param)!))
    if (changed.length > 0) changes.set(name, new Map(changed))
  }
  return changes
}

/**
 * The value on the way from `a` at 0 to `b` at 1, which it reaches exactly. Knobs and sliders move along their travel, so that a
 * frequency moves evenly to the ear. What has no values in between changes halfway.
 */
export function mixValues(param: MorphedParam, a: ParamValue, b: ParamValue, fraction: number): ParamValue {
  const nearest = fraction < 0.5 ? a : b
  if (fraction <= 0) return a
  if (fraction >= 1) return b
  if (isSameValue(a, b) || param.choices) return nearest
  const mixNumbers = (a: number, b: number) => a + (b - a) * fraction
  if (param.points) {
    const [from, to] = [a as CurveValue, b as CurveValue]
    if (from.length !== to.length) return nearest
    return from.map(([position, height, bend = 0], i) => {
      const [nextPosition, nextHeight, nextBend = 0] = to[i]!
      return createPoint(mixNumbers(position, nextPosition), mixNumbers(height, nextHeight), mixNumbers(bend, nextBend))
    })
  }
  const mix = (item: Parameters<typeof turnTo>[0], a: number, b: number) => (a === b ? a : turnTo(item, mixNumbers(getPosition(item, a), getPosition(item, b))))
  if (param.rows) {
    const [from, to] = [listAmounts(param, a), listAmounts(param, b)]
    return setAmounts(param, nearest, param.items.map((item, i) => mix(item, from[i]!, to[i]!)))
  }
  if (param.items) {
    const [from, to] = [a as readonly number[], b as readonly number[]]
    return [...param.items.map((item, i) => mix(item, from[i]!, to[i]!)), ...(nearest as readonly number[]).slice(param.items.length)]
  }
  return mix(param, a as number, b as number)
}
