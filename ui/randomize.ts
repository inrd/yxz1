import { hasAmount } from '../graph/connections'
import type { Graph, Instance } from '../graph/graph'
import { pickParams } from '../machines/pick-params'
import type { ParamInfo } from '../runtime/abi'
import { readSettings } from './param-values'

/** A param that Randomize can change, so any but a button, a curve, a scope and an audio file. */
export type RandomParam = Exclude<ParamInfo, { isButton: true } | { isScope: true } | { isFile: true } | { points: readonly unknown[] }>

export function canRandomize(param: ParamInfo): param is RandomParam {
  return !param.isButton && !param.isScope && !param.points && !param.isFile
}

/** Whether the toggle of a param is on, which the code of the machine decides until somebody changes it. */
export function isRandomized({ randomize = {} }: Pick<Instance, 'randomize'>, param: RandomParam): boolean {
  return Object.hasOwn(randomize, param.name) ? randomize[param.name]! : !param.isRandomizeOff
}

/** Sets the toggles of some params of an instance. It only keeps those that differ from the code of its machine. */
export function setRandomized(graph: Graph, name: string, params: readonly RandomParam[], isOn: boolean): Graph {
  const instances = graph.instances.map((instance) => {
    if (instance.name !== name) return instance
    const { randomize, ...rest } = instance
    const toggles = new Map(Object.entries(randomize ?? {}))
    for (const param of params) {
      if (isOn === !param.isRandomizeOff) toggles.delete(param.name)
      else toggles.set(param.name, isOn)
    }
    return toggles.size === 0 ? rest : { ...rest, randomize: Object.fromEntries(toggles) }
  })
  return { ...graph, instances }
}

/**
 * Gives the params of an instance random values, always the same ones for the same seed. Leaves alone those whose toggle is off, and
 * those that a cable sets completely, where a value would not be heard. The same graph if nothing is left.
 */
export function randomizeInstance(graph: Graph, name: string, params: readonly ParamInfo[], seed: number): Graph {
  const instance = graph.instances.find((instance) => instance.name === name)
  if (!instance) return graph
  const isSet = (param: ParamInfo) => !hasAmount(param) && graph.cables.some(({ to }) => to.instance === name && to.port === param.name)
  const chosen = params.filter(canRandomize).filter((param) => isRandomized(instance, param) && !isSet(param))
  if (chosen.length === 0) return graph
  const values = { ...instance.values, ...Object.fromEntries(readSettings(chosen, pickParams(chosen, seed))) }
  return { ...graph, instances: graph.instances.map((other) => (other === instance ? { ...instance, values } : other)) }
}
