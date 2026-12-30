import { emptyGraph, findFreeName } from '../graph/graph'
import type { MachineInfo, MachineParam, MachinePort } from './machine-info'

/** What a list in the entry of a machine says about a port or a param. */
export interface EntryItem {
  name: string
  comment: string
  /** The range or the choices of a param, or that a port is in stereo. Empty if there is nothing to say. */
  details: string
}

export interface EntryList {
  title: string
  items: readonly EntryItem[]
}

/** How a machine is called, as in "quantizer({ value, gate, ... })". */
export function describeUsage(name: string, { channels, inputPorts, params }: MachineInfo): string {
  // As the patcher names it, because a variable cannot be called like a function of the language, such as `noise`.
  const variable = findFreeName(emptyGraph, name)
  if (!channels) return variable
  if (inputPorts) return `${variable}({ ${[...inputPorts.map(({ name }) => name), ...(params.length > 0 ? ['...'] : [])].join(', ')} })`
  const inputs = channels.inputs === 0 ? [] : [`[${Array.from({ length: channels.inputs }, (_, i) => `in[${i}]`).join(', ')}]`]
  return `${variable}(${[...inputs, ...(params.length > 0 ? ['{ ... }'] : [])].join(', ')})`
}

/** The inputs, the outputs and the params of a machine, without what it has none of. */
export function listEntryItems({ inputs, outputs, inputPorts, outputPorts, allParams }: MachineInfo): EntryList[] {
  const lists = [
    { title: 'Inputs', items: inputs.map((port) => describePort(port, inputPorts ? '' : 'in')) },
    { title: 'Outputs', items: outputs.map((port) => describePort(port, outputPorts ? '' : 'out')) },
    { title: 'Params', items: allParams.map(({ name, comment, details }: MachineParam) => ({ name, comment: comment.replace(/\s*\n\s*/g, ' '), details })) },
  ]
  return lists.filter(({ items }) => items.length > 0)
}

function describePort({ name, isPair, comment }: MachinePort, side: string): EntryItem {
  return { name: side === '' ? name : `${side}[${name}]`, comment, details: isPair ? 'stereo' : '' }
}
