import { isSamePatch, type CompiledPatch, type PatchSize } from '../compiler/compile'
import type { Diagnostic } from '../compiler/diagnostics'
import type { Engine } from '../engine/engine'
import type { PatchModule } from '../engine/patch'
import type { FindMachine, GraphProblem } from '../graph/connections'
import { generateCode, listPatchValues, type GeneratedPatch } from '../graph/generate-code'
import { emptyGraph, isSameSocket, renameMachines, type Graph, type Socket } from '../graph/graph'
import { createSeed } from '../machines/pick-params'
import type { ParamInfo } from '../runtime/abi'
import type { AudioFiles } from './audio-files'
import { compileCode, type CodeSources } from './code-sources'
import { GraphHistory } from './graph-history'
import { carryOver, hasValue, listSettings, type ParamValue, type ParamValuesByName } from './param-values'
import { PatchAudio } from './patch-audio'
import { createModule } from './patch-module'
import { randomizeInstance } from './randomize'

export interface GraphPlayerOptions {
  findMachine: FindMachine
  /** What the machines and libs are that the code can use. */
  getSources: () => CodeSources
  audio: AudioFiles
  /** Called after every change that is made here, to save it. Not when a graph is opened or followed. */
  onChange: (graph: Graph) => void
  /** Called when there is something else to say about the graph. */
  onMessages: () => void
}

type PlayingEngine = Pick<Engine, 'swap' | 'silence' | 'setParams' | 'setButton'>

/** The patch that was compiled last, with the names that its params have. */
interface PlayingPatch extends Pick<GeneratedPatch, 'knobs'> {
  compiled: CompiledPatch
  module: PatchModule
  params: ReadonlyMap<string, ParamInfo>
}

/**
 * Plays a graph. Its code is only compiled if it differs, and then the machines go on from what they keep. Values are set in the patch
 * that plays.
 */
export class GraphPlayer {
  /** What the last code was, which is empty if there is nothing to play. */
  code = ''
  diagnostics: readonly Diagnostic[] = []
  problems: readonly GraphProblem[] = []
  /** Why the engine could not start the patch, or null. */
  startError: string | null = null
  /** That of the last code that compiled, or was only too large to do so. Null if there is none. */
  size: PatchSize | null = null
  /** How many samples its audio files have. */
  audioSamples = 0

  private current: Graph = emptyGraph
  private readonly history = new GraphHistory()
  private engine: PlayingEngine | undefined
  private isOpen = false
  /** Whether what plays is still from before this graph, for the moment that it takes to compile. */
  private isOpening = false
  /** Whether the values can differ from those in the patch that plays. */
  private hasOtherValues = false
  private playing: PlayingPatch | null = null
  private compilations = 0
  private readonly heldButtons = new Set<number>()

  private readonly audio: PatchAudio
  private audioLoads = 0
  /** Why what plays has none of its audio files, or null. */
  private audioProblem: string | null = null

  constructor(private readonly options: GraphPlayerOptions) {
    this.audio = new PatchAudio(options.audio)
  }

  /** From now on, graphs play on this engine. */
  start(engine: PlayingEngine): void {
    this.engine = engine
    this.play('silence')
  }

  /** With all that was changed here. */
  get graph(): Graph {
    return this.current
  }

  get canUndo(): boolean {
    return this.history.canUndo
  }

  get canRedo(): boolean {
    return this.history.canRedo
  }

  /** Plays a graph in place of any other. */
  open(graph: Graph): Promise<void> {
    this.close()
    this.history.clear()
    this.current = graph
    this.isOpen = true
    this.isOpening = true
    return this.compile(true)
  }

  /** Changes the graph. `compile` lets it be heard, unless only places differ. */
  change(graph: Graph): void {
    this.replace(graph, null)
  }

  /**
   * Takes over what somebody else made of the graph. As with an undo, `compile` lets it be heard. Returns whether it differs, and
   * otherwise keeps the history.
   */
  follow(graph: Graph): boolean {
    // Plain data. Another order of the keys would only cost the history.
    const isOther = graph !== this.current && JSON.stringify(graph) !== JSON.stringify(this.current)
    this.current = graph
    if (!isOther) return false
    this.history.clear()
    this.hasOtherValues = true
    return true
  }

  /** Lets the graph and all steps of its history use machines by their new names, which is no step itself. The names stand by the old ones. */
  renameMachines(newNames: ReadonlyMap<string, string>): void {
    this.current = renameMachines(this.current, newNames)
    this.history.map((graph) => renameMachines(graph, newNames))
  }

  /** Goes back to what the graph was before the last change. Returns whether there was one. */
  undo(): boolean {
    return this.recall(this.history.undo(this.current))
  }

  redo(): boolean {
    return this.recall(this.history.redo(this.current))
  }

  /** Leaves the engine to another player. */
  close(): void {
    this.isOpen = false
    this.isOpening = false
    this.hasOtherValues = false
    this.compilations++
    this.releaseButtons()
    this.playing = null
    this.audioProblem = null
    this.size = null
    this.audioSamples = 0
    this.code = ''
  }

  /**
   * Compiles the graph if its code is another one, or in any case, as when a machine has changed. What is wrong with
   * it is there at once, the rest when this resolves.
   */
  async compile(isForced = false): Promise<void> {
    if (!this.isOpen) return
    const { code, knobs, problems } = generateCode(this.graph, this.options.findMachine)
    this.problems = problems
    if (this.hasOtherValues) this.sendAll()
    this.hasOtherValues = false
    if (code === this.code && !isForced) return this.options.onMessages()
    this.code = code
    this.startError = null
    const compilation = ++this.compilations
    const { patch: compiled, diagnostics, size } = code === '' ? { patch: null, diagnostics: [], size: null } : compileCode(code, this.options.getSources(), { keepsMemory: true })
    this.diagnostics = diagnostics
    if (size || code === '') this.size = size
    this.options.onMessages()
    if (code === '' || (!compiled && this.isOpening)) return this.silence()
    // As with a patch, the last version without errors goes on.
    if (!compiled) return
    if (this.playing && isSamePatch(compiled, this.playing.compiled)) return this.showAudio(this.audioProblem, this.audioSamples)
    const module = await createModule(compiled)
    const { memory, problem, samples } = await this.audio.prepare(compiled.params, this.listValues(compiled, knobs))
    if (compilation !== this.compilations) return
    this.releaseButtons()
    const params = new Map(compiled.params.map((param) => [param.name, param]))
    this.playing = { compiled, module: { ...module, files: memory }, params, knobs }
    this.showAudio(problem, samples)
    this.play(this.isOpening ? 'silence' : 'previous')
    this.isOpening = false
    // Another one may have been picked in the meantime.
    void this.reloadAudio()
  }

  /** The engine could not start the patch that it got last. The next change tries again. */
  handleStartError(message: string): void {
    this.startError = message
    this.playing = null
    this.code = ''
    this.options.onMessages()
  }

  /** Sets a param of a machine, by its name there, without compiling anything. What it gets in a row is a single step for the undo, except with `isOwnStep`. */
  setValue(instance: string, param: string, value: ParamValue, isOwnStep = false): void {
    const { instances } = this.graph
    const previous = instances.find(({ name }) => name === instance)?.values[param]
    const changed = instances.map((other) => (other.name === instance ? { ...other, values: { ...other.values, [param]: value } } : other))
    this.replace({ ...this.graph, instances: changed }, isOwnStep ? null : `value ${instance}.${param}`)
    const played = this.findParam(instance, param, false)
    if (played?.isFile) void this.reloadAudio()
    else this.send(played, value, previous as ParamValue | undefined)
  }

  /** Sets all params of a machine at once, which is a single step. Those that are missing get their defaults. */
  setValues(instance: string, values: ParamValuesByName): Promise<void> {
    const instances = this.graph.instances.map((other) => (other.name === instance ? { ...other, values: Object.fromEntries(values) } : other))
    this.replace({ ...this.graph, instances }, null)
    this.hasOtherValues = true
    return this.compile()
  }

  /**
   * Sets any number of params of any machines at once, without compiling anything. As with `setValue`, all that the same `control` does in
   * a row is a single step for the undo. Null makes it a step of its own.
   */
  setAllValues(values: ReadonlyMap<string, ParamValuesByName>, control: string | null): void {
    const before = this.graph.instances
    const instances = before.map((instance) => {
      const changed = values.get(instance.name)
      return changed?.size ? { ...instance, values: { ...instance.values, ...Object.fromEntries(changed) } } : instance
    })
    if (instances.every((instance, i) => instance === before[i])) return
    this.replace({ ...this.graph, instances }, control)
    const settings = before.flatMap(({ name, values: previous }) =>
      Array.from(values.get(name) ?? []).flatMap(([param, value]) => {
        const played = this.findParam(name, param, false)
        return played && hasValue(played) ? listSettings(played, value, previous[param] as ParamValue | undefined) : []
      }),
    )
    if (settings.length > 0) this.engine?.setParams(settings)
  }

  /** Gives machines other values at random, each as its toggles say, in a single step for all of them. Returns whether there was something to change. */
  randomize(names: readonly string[]): boolean {
    let { graph } = this
    for (const { name, machine } of graph.instances.filter(({ name }) => names.includes(name))) {
      // Each with a seed of its own, or two of the same machine would get the same values.
      graph = randomizeInstance(graph, name, this.options.findMachine(machine)?.patch?.params ?? [], createSeed())
    }
    if (graph === this.graph) return false
    this.replace(graph, null)
    // The code has no values, so the next call of `compile` only sends them.
    this.hasOtherValues = true
    return true
  }

  /** Sets how far the cable that ends there moves the knob. */
  setAmount(to: Socket, amount: number): void {
    const cables = this.graph.cables.map((cable) => (isSameSocket(cable.to, to) ? { ...cable, amount } : cable))
    this.replace({ ...this.graph, cables }, `amount ${to.instance}.${to.port}`)
    this.send(this.findParam(to.instance, to.port, true), amount)
  }

  /**
   * Swaps in the patch that plays with the audio files that it should have, if these are others. To be called when files
   * were added, deleted or brought back too.
   */
  async reloadAudio(): Promise<void> {
    const { playing } = this
    if (!playing?.module.fileCount) return
    const load = ++this.audioLoads
    const { memory, problem, samples } = await this.audio.prepare(playing.compiled.params, this.listValues(playing.compiled, playing.knobs))
    if (load !== this.audioLoads || playing !== this.playing || memory === playing.module.files) return
    this.playing = { ...playing, module: { ...playing.module, files: memory } }
    this.showAudio(problem, samples)
    this.play('previous')
  }

  private showAudio(problem: string | null, samples: number): void {
    const isSame = problem === this.startError && samples === this.audioSamples
    this.audioProblem = problem
    this.audioSamples = samples
    if (isSame) return
    this.startError = problem
    this.options.onMessages()
  }

  /** Lets all machines start over, with nothing in their memory. The values stay. */
  restart(): void {
    if (!this.isOpening) this.play('previous', false)
  }

  setButton(instance: string, param: string, isHeld: boolean): void {
    const button = this.findParam(instance, param, false)
    if (!button?.isButton || this.heldButtons.has(button.id) === isHeld) return
    if (isHeld) this.heldButtons.add(button.id)
    else this.heldButtons.delete(button.id)
    this.engine?.setButton(button.id, isHeld)
  }

  /** The first channel that a scope of a machine has in the patch that plays, or the playhead of a table, a curve or an audio file. Null if it is not in there. */
  getScopeChannel(instance: string, scope: string): number | null {
    const param = this.playing?.params.get(`${instance}.${scope}`)
    return (param?.isScope ? param.channel : param?.points || param?.isFile || (param?.items && !param.rows) ? param.playhead : undefined) ?? null
  }

  private replace(graph: Graph, control: string | null): void {
    this.history.add(this.current, control)
    this.current = graph
    this.options.onChange(graph)
  }

  private recall(graph: Graph | undefined): boolean {
    if (!graph) return false
    this.current = graph
    this.hasOtherValues = true
    this.options.onChange(graph)
    return true
  }

  private send(param: ParamInfo | undefined, value: ParamValue, previous?: ParamValue): void {
    if (!param || !hasValue(param)) return
    const settings = listSettings(param, value, previous)
    if (settings.length > 0) this.engine?.setParams(settings)
  }

  /** What a param of a machine, or the amount of its cable, is in the patch that plays. */
  private findParam(instance: string, param: string, isAmount: boolean): ParamInfo | undefined {
    if (!this.playing) return undefined
    const knob = this.playing.knobs.find((knob) => knob.instance === instance && knob.param === param && knob.isAmount === isAmount)
    if (!knob && isAmount) return undefined
    return this.playing.params.get(knob?.name ?? `${instance}.${param}`)
  }

  /** Without anything before it, a graph starts fresh. */
  private play(otherwise: 'previous' | 'silence', keepsMemory = otherwise === 'previous'): void {
    if (!this.playing) return
    this.engine?.swap(this.playing.module, this.listAll(this.playing), otherwise, keepsMemory)
  }

  private listAll({ compiled, knobs }: PlayingPatch): Array<[id: number, value: number]> {
    const values = this.listValues(compiled, knobs)
    return compiled.params.filter(hasValue).flatMap((param) => (param.isScope || param.isFile ? [] : listSettings(param, values.get(param.name)!)))
  }

  /** What the params of the patch are set to, by their names there. */
  private listValues({ params }: CompiledPatch, knobs: PlayingPatch['knobs']): ParamValuesByName {
    return carryOver(params, listPatchValues(this.graph, knobs) as ParamValuesByName)
  }

  private sendAll(): void {
    if (this.playing) this.engine?.setParams(this.listAll(this.playing))
    void this.reloadAudio()
  }

  private silence(): void {
    this.releaseButtons()
    this.playing = null
    this.isOpening = false
    this.engine?.silence()
  }

  private releaseButtons(): void {
    for (const id of this.heldButtons) this.engine?.setButton(id, false)
    this.heldButtons.clear()
  }
}
