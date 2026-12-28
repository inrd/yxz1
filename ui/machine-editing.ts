import { replaceMachine } from '../graph/graph'
import { compileCode, type CodeSources } from './code-sources'
import type { GraphPlayer } from './graph-player'
import { renameLibUses, renameMachineUses } from './lib-uses'
import type { CheckedCode } from './messages'
import { parseParamValues, type PatchLibrary, type SavedPatch } from './patch-library'
import type { NewNames } from './renaming'

export interface MachineEditingOptions {
  machines: PatchLibrary
  player: Pick<GraphPlayer, 'graph' | 'change'>
  /** What the machines of the user can use. */
  getSources: () => CodeSources
}

/**
 * The machine of a module whose code is open while the graph plays. It is always one of the user's own, because the module gets a copy of a
 * standard one. The graph only gets a version once that has compiled without errors.
 */
export class MachineEditing {
  /** What the last compilation had to say about the code. */
  check: CheckedCode = { source: '', diagnostics: [] }

  private current: { instance: string; id: string } | null = null
  /** The last version that compiled. Null if there is none yet. */
  private workingCode: string | null = null

  constructor(private readonly options: MachineEditingOptions) {}

  get isOpen(): boolean {
    return this.current !== null
  }

  /** The name of the module. Null if none is open. */
  get instance(): string | null {
    return this.current?.instance ?? null
  }

  /** Undefined if none is open, or if it was deleted meanwhile. */
  get machine(): SavedPatch | undefined {
    return this.options.machines.get(this.current?.id ?? null)
  }

  /** Whether the module is gone, or has another machine now, as after a change in another tab. */
  get isStale(): boolean {
    if (!this.current) return false
    const { machine } = this
    return !machine || this.findInstance(this.current.instance)?.machine !== machine.name
  }

  /** Opens the machine of a module, or a copy if it is a standard one. Returns whether there is one. */
  open(instance: string): boolean {
    const { machines } = this.options
    const name = this.findInstance(instance)?.machine
    const machine = machines.listUsable().find((machine) => machine.name === name)
    if (!machine) return false
    this.start(instance, machines.isStandard(machine.id) ? this.copyFor(instance, machine) : machine)
    return true
  }

  /** Lets the module go on with a copy of its machine, which is open from then on. */
  useCopy(): void {
    const { instance, machine } = this
    if (instance !== null && machine) this.start(instance, this.copyFor(instance, machine))
  }

  close(): void {
    this.current = null
    this.workingCode = null
    this.check = { source: '', diagnostics: [] }
  }

  save(code: string): void {
    const { machine } = this
    if (machine) this.options.machines.update(machine.id, { code, params: machine.params })
  }

  /** Checks what is saved. Returns whether the graph can use it. */
  compile(): boolean {
    const { machine } = this
    if (!machine) return false
    const { patch, diagnostics } = compileCode(machine.code, this.options.getSources())
    this.check = { source: machine.code, diagnostics }
    if (patch) this.workingCode = machine.code
    return patch !== null
  }

  /** What the graph can use: the same as the machines of the user, but with the last version of this one that compiled. */
  getGraphSources(): CodeSources {
    const sources = this.options.getSources()
    const { machine, workingCode } = this
    if (!machine || workingCode === null) return sources
    return { ...sources, machines: new Map([...sources.machines, [machine.name, workingCode]]) }
  }

  /** What the machine uses has other names now, also in what is saved. */
  followRenames({ machines, libs }: NewNames): void {
    if (this.workingCode !== null) this.workingCode = renameMachineUses(renameLibUses(this.workingCode, libs), machines)
  }

  private start(instance: string, { id }: SavedPatch): void {
    this.close()
    this.current = { instance, id }
    this.compile()
  }

  /** The copy starts with the values of the module, so that it also sounds like that by itself. */
  private copyFor(instance: string, { id, code }: SavedPatch): SavedPatch {
    const { machines, player } = this.options
    const copy = machines.duplicate(id, { code, params: parseParamValues(this.findInstance(instance)!.values) })
    player.change(replaceMachine(player.graph, instance, copy.name))
    return copy
  }

  private findInstance(name: string) {
    return this.options.player.graph.instances.find((instance) => instance.name === name)
  }
}
