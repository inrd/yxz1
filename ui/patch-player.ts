import { isSamePatch, type CompiledPatch, type MachineInstance, type PatchSize } from '../compiler/compile'
import type { Diagnostic } from '../compiler/diagnostics'
import type { Engine } from '../engine/engine'
import type { PatchModule } from '../engine/patch'
import type { ButtonParam, ParamInfo } from '../runtime/abi'
import type { AudioFiles } from './audio-files'
import { compileCode, type CodeSources } from './code-sources'
import { listStartValues, type GetMachineValues } from './machine-values'
import { carryOver, pickFiles, hasValue, isScopeValue, listSettings, type ParamValue, type ParamValuesByName, type ValueParam } from './param-values'
import { PatchAudio } from './patch-audio'
import type { PatchLibrary, SavedPatch } from './patch-library'
import { createModule } from './patch-module'

export interface PatchPlayerOptions {
  /** Where to look for a patch by its id, which no two of them share. */
  libraries: readonly PatchLibrary[]
  /** What the patch with this id can use at the moment. */
  getSources: (id: string) => CodeSources
  getMachineValues: GetMachineValues
  audio: AudioFiles
  /**
   * Called when there are other params or instances, or when values changed that `setParam` did not set. No button is
   * held any more then, so that new controls can take the place of the old ones.
   */
  onParams: () => void
  /** Called when the patch got other audio files, with a `startError` if it cannot have them. */
  onAudio: () => void
}

type PlayingEngine = Pick<Engine, 'swap' | 'silence' | 'setParams' | 'setButton'>

/**
 * The patch or the machine that plays, with the values of its params. It is the one in the editor, or
 * while a lib is there, the last one that was. It always compiles the code that the library has.
 */
export class PatchPlayer {
  /** What the last compilation had to say about the code. */
  source = ''
  diagnostics: readonly Diagnostic[] = []
  /** Why the engine could not start that version, or null. */
  startError: string | null = null
  /** Those of the last version that compiled. */
  params: readonly ParamInfo[] = []
  /** The machines that some of the params belong to. */
  instances: readonly MachineInstance[] = []
  /** That of the last version that compiled, or was only too large to do so. Null if there is none. */
  size: PatchSize | null = null
  /** How many samples its audio files have. */
  audioSamples = 0

  private engine: PlayingEngine | undefined
  /** Only `open` changes it. Empty before that. */
  id = ''
  /** The patch as it was last seen in the library. */
  private saved: SavedPatch | undefined
  /** The last result without errors, which may still be on its way to `module`. */
  private latest: CompiledPatch | undefined
  /** The last version that compiled. */
  private module: PatchModule | undefined
  /** By name. Until the patch has compiled, they are those that were saved with it. */
  private values = new Map<string, ParamValue>()
  /** Whether `module`, `params` and what plays are still from the patch before, for the moment that this one takes to compile. */
  private isOpening = false
  /** Whether the patch was changed here since it was opened. Only then does it get saved. */
  private isChanged = false
  private compilations = 0
  /** The ids of the buttons that are held in the patch that plays. */
  private readonly heldButtons = new Set<number>()

  private readonly audio: PatchAudio
  private audioLoads = 0
  /** Why what plays has none of its audio files, or null. */
  private audioProblem: string | null = null

  constructor(private readonly options: PatchPlayerOptions) {
    this.audio = new PatchAudio(options.audio)
  }

  /** The name of the patch. Undefined if there is none, as after it was deleted. */
  get name(): string | undefined {
    return this.saved?.name
  }

  /** Whether it has outputs, but none that can be heard. */
  get hasOnlyCv(): boolean {
    const { outputs, cv = 0 } = this.module?.channels ?? { outputs: 0 }
    return outputs === 0 && cv > 0
  }

  get paramValues(): ParamValuesByName {
    return this.values
  }

  /** From now on, patches play on this engine. */
  start(engine: PlayingEngine): void {
    this.engine = engine
    // Otherwise it follows once it has compiled.
    if (!this.isOpening) this.play('silence')
  }

  /**
   * Takes a patch of the library, with the values that its params had. It plays once it is compiled.
   * The one that already plays just goes on.
   */
  open(id: string): void {
    if (id === this.id && this.saved) return
    this.id = id
    this.load()
  }

  /**
   * Swaps in the current version. Keeps the old one if there are errors, or if the new one is the
   * same, because a swap starts over what the patch itself keeps. The diagnostics are there
   * at once, the rest when this resolves.
   */
  async compile(): Promise<void> {
    if (!this.saved) return
    this.source = this.saved.code
    const { patch: compiled, diagnostics, size } = compileCode(this.source, this.options.getSources(this.id))
    this.diagnostics = diagnostics
    if (size) this.size = size
    this.startError = null
    if (!compiled) {
      if (this.isOpening) this.silence()
      return
    }
    // Without an engine there is nothing to keep playing, so the latest names can replace the old ones.
    if (this.engine && this.latest && isSamePatch(compiled, this.latest)) {
      // They can still have other names, as when a machine was renamed. Set in `latest` for when that is on its way.
      if (JSON.stringify(compiled.instances) !== JSON.stringify(this.latest.instances)) {
        this.latest.instances = compiled.instances
        this.instances = compiled.instances
        if (!this.isOpening) this.announceParams()
      }
      this.startError = this.audioProblem
      return
    }
    this.latest = compiled

    const compilation = ++this.compilations
    const module = await createModule(compiled)
    const { memory, problem, samples } = await this.audio.prepare(compiled.params, this.complete(this.values, compiled))
    // A later one may have finished first.
    if (compilation !== this.compilations) return
    this.module = { ...module, files: memory }
    this.startError = this.audioProblem = problem
    this.audioSamples = samples
    this.params = compiled.params
    this.instances = compiled.instances
    const { values } = this
    this.values = this.complete(values)
    const hasNew = Array.from(this.values.keys()).some((name) => !values.has(name) && this.instances.some(({ path }) => name.startsWith(`${path}.`)))
    this.announceParams()
    this.play(this.isOpening ? 'silence' : 'previous')
    this.isOpening = false
    // Another one may have been picked in the meantime.
    void this.reloadAudio()
    // Otherwise a new default in the code would replace a value that was never set by hand, and what is changed in
    // a machine later would change the patch.
    if (this.isChanged || hasNew) this.save()
  }

  /** The engine could not start the patch that it got last. Compiling the same code again tries again. */
  handleStartError(message: string): void {
    this.startError = message
    this.latest = undefined
  }

  /**
   * Takes over what changed in the library. If the patch was deleted, nothing plays until it is back
   * or another one is opened. Returns whether it has to be compiled, and how soon.
   */
  follow(): 'now' | 'later' | null {
    const before = this.saved
    const saved = this.find()
    if (!before) {
      if (!saved) return null
      this.load()
      return 'now'
    }
    if (!saved) {
      this.load()
      return null
    }
    this.saved = saved
    // Not after a new name.
    if (saved.code === before.code && saved.params === before.params) return null
    this.isChanged = false
    this.values = new Map(saved.params)
    if (!this.isOpening) {
      // The others are of params that only the new code has, and wait until it is compiled.
      for (const [name, value] of this.complete(saved.params)) this.values.set(name, value)
      this.sendParams()
      this.announceParams()
    }
    return saved.code === before.code ? null : 'later'
  }

  saveCode(code: string): void {
    this.isChanged = true
    this.save(code)
  }

  setParam(param: ValueParam, value: ParamValue): void {
    if (this.isOpening) return
    const settings = listSettings(param, value, this.values.get(param.name))
    if (settings.length > 0) this.engine?.setParams(settings)
    // What a scope shows as in the code has no value.
    if (param.isScope && !isScopeValue(value)) this.values.delete(param.name)
    else this.values.set(param.name, value)
    if (param.isFile) void this.reloadAudio()
    this.isChanged = true
    this.save()
  }

  /**
   * Swaps in the patch that plays with the audio files that it should have, if these are others. To be called when files
   * were added, deleted or brought back too.
   */
  async reloadAudio(): Promise<void> {
    const { module } = this
    if (!module?.fileCount || this.isOpening) return
    const load = ++this.audioLoads
    const { memory, problem, samples } = await this.audio.prepare(this.params, this.values)
    if (load !== this.audioLoads || module !== this.module || memory === module.files) return
    this.module = { ...module, files: memory }
    this.startError = this.audioProblem = problem
    this.audioSamples = samples
    this.options.onAudio()
    this.play('previous')
  }

  /** Lets the patch start over, with nothing in its memory. The values of the params stay. */
  restart(): void {
    if (!this.isOpening) this.play('previous', false)
  }

  /** Presses or releases a button. This is never saved. */
  setButton({ id }: ButtonParam, isHeld: boolean): void {
    if (this.heldButtons.has(id) === isHeld) return
    if (isHeld) this.heldButtons.add(id)
    else this.heldButtons.delete(id)
    this.engine?.setButton(id, isHeld)
  }

  /** The audio files stay, because the code has none to go back to. */
  resetParams(): void {
    if (this.isOpening) return
    const { saved } = this
    // The defaults in the code are not what a standard one starts with.
    const isStandard = this.options.libraries.some((library) => library.isStandard(this.id))
    this.values = this.complete(new Map([...(isStandard ? saved!.params : []), ...pickFiles(this.values)]))
    this.sendParams()
    this.announceParams()
    this.isChanged = true
    this.save()
  }

  /** The values for the params there are. Those of machines that are missing start with what the machine has, and all others with the default. */
  private complete(values: ParamValuesByName, { params, instances }: Pick<PatchPlayer, 'params' | 'instances'> = this): Map<string, ParamValue> {
    return carryOver(params, new Map([...listStartValues(instances, this.options.getMachineValues), ...values]))
  }

  private find(): SavedPatch | undefined {
    return this.options.libraries.map((library) => library.get(this.id)).find((patch) => patch !== undefined)
  }

  private save(code = this.saved!.code): void {
    for (const library of this.options.libraries) library.update(this.id, { code, params: this.values })
    this.saved = this.find()
  }

  /** If the patch cannot start, its previous version goes on, and otherwise the machines go on from that. There is none if the patch was just opened. */
  private play(otherwise: 'previous' | 'silence', keepsMemory = otherwise === 'previous'): void {
    if (this.module) this.engine?.swap(this.module, this.listSettings(), otherwise, keepsMemory)
  }

  private listSettings(): Array<[id: number, value: number]> {
    return this.params.filter(hasValue).flatMap((param) => listSettings(param, this.values.get(param.name)!))
  }

  private sendParams(): void {
    this.engine?.setParams(this.listSettings())
    void this.reloadAudio()
  }

  /** Before a swap, so that a button that is held is let go in the patch that it belongs to. */
  private announceParams(): void {
    for (const id of this.heldButtons) this.engine?.setButton(id, false)
    this.heldButtons.clear()
    this.options.onParams()
  }

  /** Starts over with what the library has. If the patch is not there, nothing plays. */
  private load(): void {
    this.saved = this.find()
    this.values = new Map(this.saved?.params)
    this.isOpening = true
    this.isChanged = false
    // Whatever was still compiling is from the patch before.
    this.compilations++
    this.latest = undefined
    this.source = ''
    this.diagnostics = []
    this.startError = this.audioProblem = null
    this.size = null
    this.audioSamples = 0
    if (!this.saved) this.silence()
  }

  private silence(): void {
    this.isOpening = false
    this.module = undefined
    this.params = []
    this.instances = []
    this.announceParams()
    this.engine?.silence()
  }
}
