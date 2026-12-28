import type { CompiledPatch } from '../compiler/compile'
import { compileCode, standardSources, type CodeSources } from './code-sources'
import { isStandardMachine } from './machine-info'

/** Keeps what the machines of a graph compile to, because that is asked for again and again. */
export class MachineCache {
  private readonly machines = new Map<string, { patch: CompiledPatch | null } | null>()

  constructor(private readonly getSources: () => CodeSources) {}

  /** A `FindMachine` for a graph. */
  readonly find = (name: string): { patch: CompiledPatch | null } | null => {
    const known = this.machines.get(name)
    if (known !== undefined) return known
    const sources = this.getSources()
    const code = sources.machines.get(name)
    const machine = code === undefined ? null : compileCode(code, isStandardMachine(name, code) ? standardSources : sources)
    this.machines.set(name, machine)
    return machine
  }

  /** For when a machine or a lib of the user has changed. */
  forget(): void {
    const { machines } = this.getSources()
    for (const name of this.machines.keys()) {
      const code = machines.get(name)
      if (code === undefined || !isStandardMachine(name, code)) this.machines.delete(name)
    }
  }
}
