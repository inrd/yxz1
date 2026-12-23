import type { ChannelCounts, ParamInfo } from '../runtime/abi'
import { compileCode, standardSources, type CodeSources } from './code-sources'

/** A param or a button that the call of a machine can set. */
export interface MachineParam {
  name: string
  /** Its range or its choices, or that it is a button. */
  values: string
}

export interface MachineInfo {
  /** Null if the machine has errors. Its params are not known then either. */
  channels: ChannelCounts | null
  /** Without those that can only be set on the page: tables, matrices, and what belongs to the machines that it uses. */
  params: readonly MachineParam[]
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

function createInfo(code: string, sources: CodeSources): MachineInfo {
  const { patch } = compileCode(code, sources)
  const params = (patch?.params ?? []).flatMap((param) => {
    const { name } = param
    const values = describeValues(param)
    return values === null || name.includes('.') ? [] : [{ name, values }]
  })
  return { channels: patch?.channels ?? null, params }
}

/** What a param can be set to. Null for those that a call cannot set. */
function describeValues(param: ParamInfo): string | null {
  if (param.items) return null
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
