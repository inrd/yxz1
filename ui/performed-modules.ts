import { hasAmount, takesCable, type FindMachine } from '../graph/connections'
import type { Graph, Instance } from '../graph/graph'
import type { ButtonParam, ParamInfo, RangeParam } from '../runtime/abi'
import type { Panel } from '../runtime/panels'
import { isToggle } from '../runtime/params'
import { carryOver, type ParamValue, type ParamValuesByName } from './param-values'
import { canRandomize } from './randomize'

/** A module as it is shown for playing. */
export interface PerformedModule {
  name: string
  panel: Panel | null
  /** Those that lead. Can be empty if Randomize has something to change. */
  params: Array<RangeParam | ButtonParam>
  /** With one for each param that has any. */
  values: ParamValuesByName
  canRandomize: boolean
}

/** Picks what of a graph is there for playing, from left to right and from top to bottom. Leaves out modules without anything, and those that have errors. */
export function listPerformedModules(graph: Graph, findMachine: FindMachine): PerformedModule[] {
  const instances = graph.instances.toSorted((a, b) => a.x - b.x || a.y - b.y)
  return instances.flatMap((instance) => {
    const machine = findMachine(instance.machine)?.patch
    if (!machine) return []
    const params = findLeadingParams(graph, instance, machine.params, machine.panel)
    const isRandom = machine.params.some((param) => canRandomize(param) && !param.isRandomizeOff)
    if (params.length === 0 && !isRandom) return []
    const values = carryOver(machine.params, new Map(Object.entries(instance.values as Record<string, ParamValue>)))
    return [{ name: instance.name, panel: machine.panel, params, values, canRandomize: isRandom }]
  })
}

/**
 * What the panel of the machine shows larger, or else the first knob that Randomize can change, in the order of the panel. The others set
 * up the machine, such as a level or a tuning. What a cable sets completely is left out, because nothing else would be heard.
 */
function findLeadingParams({ cables }: Graph, { name }: Instance, params: readonly ParamInfo[], panel: Panel | null): Array<RangeParam | ButtonParam> {
  const isSet = (param: ParamInfo) => !hasAmount(param) && cables.some(({ to }) => to.instance === name && to.port === param.name)
  const usable = params.filter(takesCable).filter((param) => !isSet(param))
  const big = usable.filter((param) => panel?.big.includes(param.name))
  if (big.length > 0) return big
  const inPanel = (panel?.rows ?? []).flatMap((row) => ('title' in row ? [] : row.params))
  const ordered = [...inPanel.flatMap((name) => usable.find((param) => param.name === name) ?? []), ...usable.filter((param) => !inPanel.includes(param.name))]
  const first = ordered.find((param) => !param.isButton && !isToggle(param) && !param.isRandomizeOff)
  return first ? [first] : []
}
