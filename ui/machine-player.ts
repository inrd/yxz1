import { compile } from '../compiler/compile'
import type { Engine } from '../engine/engine'
import type { PatchModule } from '../engine/patch'
import { standardLibs } from '../libs'
import { machines, type MachineName } from '../machines'
import { createSeed, parseSeed, pickParams } from '../machines/pick-params'
import type { ParamInfo } from '../runtime/abi'

export interface MachinePlayerOptions {
  /** The seed that was saved last for a machine, or null. */
  loadSeed: (name: MachineName) => string | null
  saveSeed: (name: MachineName, seed: string) => void
}

type PlayingEngine = Pick<Engine, 'setMachine'>

interface CompiledMachine {
  module: PatchModule
  params: readonly ParamInfo[]
}

/** The machine that feeds the patch, if one is selected. Each keeps its last result, also after a reload. */
export class MachinePlayer {
  private engine: PlayingEngine | undefined
  private selected: MachineName | null = null
  private readonly seeds = new Map<MachineName, number>()
  /** Those that were played so far. */
  private readonly compiled = new Map<MachineName, Promise<CompiledMachine>>()

  constructor(private readonly options: MachinePlayerOptions) {}

  /** From now on, machines play on this engine. */
  start(engine: PlayingEngine): Promise<void> {
    this.engine = engine
    return this.play()
  }

  /** The one that already plays just goes on. */
  async select(name: MachineName | null): Promise<void> {
    if (name === this.selected) return
    this.selected = name
    await this.play()
  }

  /** Crossfades to another result of the same machine. */
  async randomize(): Promise<void> {
    if (!this.selected) return
    this.setSeed(this.selected, createSeed())
    await this.play()
  }

  /** Brings back a result from its number. Plays it if the machine is selected. */
  async recall(name: MachineName, seed: number): Promise<void> {
    if (this.seeds.get(name) === seed) return
    this.setSeed(name, seed)
    if (this.selected === name) await this.play()
  }

  private async play(): Promise<void> {
    const { engine, selected } = this
    if (!engine) return
    if (!selected) return engine.setMachine(null)
    const seed = this.getSeed(selected)
    const { module, params } = await this.compile(selected)
    // It may have changed in the meantime, and then a later call plays it.
    if (this.selected === selected && this.getSeed(selected) === seed) engine.setMachine(module, pickParams(params, seed))
  }

  /** The number that the last result of a machine is generated from. */
  getSeed(name: MachineName): number {
    return this.seeds.get(name) ?? this.setSeed(name, parseSeed(this.options.loadSeed(name)) ?? createSeed())
  }

  private setSeed(name: MachineName, seed: number): number {
    this.seeds.set(name, seed)
    this.options.saveSeed(name, String(seed))
    return seed
  }

  private compile(name: MachineName): Promise<CompiledMachine> {
    const compiled = this.compiled.get(name) ?? compileMachine(name)
    this.compiled.set(name, compiled)
    return compiled
  }
}

async function compileMachine(name: MachineName): Promise<CompiledMachine> {
  // The tests make sure that all of them compile.
  const { bytes, params, ...rest } = compile(machines[name], standardLibs).patch!
  return { module: { module: await WebAssembly.compile(bytes), ...rest }, params }
}
