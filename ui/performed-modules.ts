import { hasAmount, takesCable, type FindMachine, type GraphMachine } from '../graph/connections'
import type { Graph, Instance } from '../graph/graph'
import type { ButtonParam, ChoiceParam, ParamInfo, RangeParam } from '../runtime/abi'
import type { Panel } from '../runtime/panels'
import { isToggle } from '../runtime/params'
import { carryOver, type ParamValue, type ParamValuesByName } from './param-values'
import { canRandomize } from './randomize'

/** A param that can have a control for performing: a single value or a button, and not one of a machine inside. */
export type PerformedParam = RangeParam | ButtonParam | ChoiceParam

/** A module as it is shown for performing. */
export interface PerformedModule {
  name: string
  panel: Panel | null
  /** Those with a control. Can be empty if Randomize has something to change. */
  params: PerformedParam[]
  /** With one for each param that has any. */
  values: ParamValuesByName
  canRandomize: boolean
}

/** What can be chosen for a module. */
export interface PerformChoices {
  name: string
  panel: Panel | null
  params: ReadonlyArray<{
    param: PerformedParam
    isOn: boolean
    /** Whether a cable sets it completely, so that a control would change nothing. */
    isSet: boolean
  }>
}

/** Picks what of a graph has controls for performing. Leaves out modules without anything, and those that have errors. */
export function listPerformedModules(graph: Graph, findMachine: FindMachine): PerformedModule[] {
  return listUsable(graph, findMachine).flatMap(({ instance, machine }) => {
    const choices = listParams(graph, instance, machine)
    const params = choices.filter(({ isOn, isSet }) => isOn && !isSet).map(({ param }) => param)
    const isRandom = machine.params.some((param) => canRandomize(param) && !param.isRandomizeOff)
    // Somebody who switches all of them off wants the module to be gone.
    const isOff = params.length === 0 && Object.values(instance.perform ?? {}).includes(false)
    if (isOff || (params.length === 0 && !isRandom)) return []
    const values = carryOver(machine.params, new Map(Object.entries(instance.values as Record<string, ParamValue>)))
    return [{ name: instance.name, panel: machine.panel, params, values, canRandomize: isRandom }]
  })
}

/** All that can be chosen, in the same order. Leaves out modules without any param for it. */
export function listPerformChoices(graph: Graph, findMachine: FindMachine): PerformChoices[] {
  return listUsable(graph, findMachine).flatMap(({ instance, machine }) => {
    const params = listParams(graph, instance, machine)
    return params.length === 0 ? [] : [{ name: instance.name, panel: machine.panel, params }]
  })
}

/** Chooses whether a param has a control. Only what differs from the choice of the page is kept. */
export function setPerformed(graph: Graph, findMachine: FindMachine, name: string, param: string, isOn: boolean): Graph {
  const instances = graph.instances.map((instance) => {
    const machine = instance.name === name ? findMachine(instance.machine)?.patch : null
    if (!machine) return instance
    const { perform, ...rest } = instance
    const isLeading = listParams(graph, rest, machine).find((choice) => choice.param.name === param)?.isOn ?? false
    const toggles = new Map(Object.entries(perform ?? {}))
    if (isOn === isLeading) toggles.delete(param)
    else toggles.set(param, isOn)
    return toggles.size === 0 ? rest : { ...rest, perform: Object.fromEntries(toggles) }
  })
  return { ...graph, instances }
}

/** The modules without errors, from left to right and from top to bottom. */
function listUsable({ instances }: Graph, findMachine: FindMachine): Array<{ instance: Instance; machine: GraphMachine }> {
  return instances
    .toSorted((a, b) => a.x - b.x || a.y - b.y)
    .flatMap((instance) => {
      const machine = findMachine(instance.machine)?.patch
      return machine ? [{ instance, machine }] : []
    })
}

/**
 * The params of a module that can have a control, in the order of its panel. Those that nobody chose have one if they lead: what the panel
 * shows larger, or else the first knob that Randomize can change. The others set up the machine, such as a level or a tuning.
 */
function listParams({ cables }: Graph, { name, perform = {} }: Instance, { params, panel }: GraphMachine): PerformChoices['params'] {
  const inPanel = (panel?.rows ?? []).flatMap((row) => ('title' in row ? [] : row.params))
  const place = ({ name }: ParamInfo) => (inPanel.includes(name) ? inPanel.indexOf(name) : inPanel.length)
  const usable = params.filter(canPerform).toSorted((a, b) => place(a) - place(b))
  const isSet = (param: ParamInfo) => !hasAmount(param) && cables.some(({ to }) => to.instance === name && to.port === param.name)
  const free = usable.filter((param) => !isSet(param))
  const big = free.filter((param) => panel?.big.includes(param.name))
  const first = free.find((param) => !param.isButton && !param.choices && !isToggle(param) && !param.isRandomizeOff)
  const leading = big.length > 0 ? big : first ? [first] : []
  return usable.map((param) => ({ param, isOn: Object.hasOwn(perform, param.name) ? perform[param.name]! : leading.includes(param), isSet: isSet(param) }))
}

function canPerform(param: ParamInfo): param is PerformedParam {
  return takesCable(param) || (param.choices !== undefined && !param.name.includes('.'))
}
