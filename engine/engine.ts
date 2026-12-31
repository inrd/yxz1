import type { OutputStatus } from './guard'
import type { LoopTiming } from './file-loop'
import { blockSize, hostChannels, processorName, type HostMessage, type HostOptions, type HostReport } from './messages'
import { warmUp, type MemorySize, type ParamValues, type PatchModule } from './patch'
import { rampSeconds, rampTo } from './ramp'
import { Recording } from './recording'
import { createRecordingBuffer } from './recording-ring'
import { createScopeBuffer, ScopeReader } from './scope-buffer'
import { createSignalBuffer, SignalReader } from './signal-ring'
import { TestSource, type TestSourceSettings } from './test-source'
import type { TransportSettings } from './transport'
import type { WavFormat } from './wav'
import workletUrl from './worklet.ts?worker&url'

/** Main-thread handle on the audio context and the worklet that runs patches. */
export class Engine {
  private suspendTimer: ReturnType<typeof setTimeout> | undefined
  /** How many patches were swapped in so far. */
  private swaps = 0
  private isStarted = false
  private scopeReader: ScopeReader | null = null

  private constructor(
    private readonly context: AudioContext,
    private readonly host: AudioWorkletNode,
    private readonly testSource: TestSource,
    private readonly volume: GainNode,
    /** Fades the output in and out on start and stop. */
    private readonly fade: GainNode,
    /** The output before the guard and the volume, for display. */
    readonly signal: SignalReader,
    private readonly onPatchSize: (size: MemorySize | null) => void,
  ) {}

  /** Call from a user gesture, or the browser keeps the context suspended. */
  static async create(
    onError: (message: string) => void,
    /** The latest patch cannot start. */
    onPatchError: (message: string) => void,
    onOutputStatus: (status: OutputStatus) => void,
    /** How much memory the patch that was just swapped in uses. Null if nothing plays or it cannot start. */
    onPatchSize: (size: MemorySize | null) => void,
  ): Promise<Engine> {
    const context = new AudioContext({ latencyHint: 'interactive' })
    await context.audioWorklet.addModule(workletUrl)
    const signal = createSignalBuffer(hostChannels)
    const host = new AudioWorkletNode(context, processorName, {
      // A mono source feeds both channels at its own level.
      channelCount: hostChannels,
      channelCountMode: 'explicit',
      outputChannelCount: [hostChannels],
      processorOptions: { signal } satisfies HostOptions,
    })
    host.onprocessorerror = () => onError('The audio processor crashed')
    const testSource = new TestSource(context, onError)
    testSource.connect(host)
    // Nothing here may add gain, so that the guard in the host bounds the output.
    const volume = new GainNode(context, { gain: 0 })
    const fade = new GainNode(context, { gain: 0 })
    host.connect(volume).connect(fade).connect(context.destination)
    const engine = new Engine(context, host, testSource, volume, fade, new SignalReader(signal), onPatchSize)
    host.port.onmessage = ({ data }: MessageEvent<HostReport>) => {
      if (data.type === 'output') onOutputStatus(data.status)
      // Another patch may have replaced it before the report arrived.
      else if (data.number === engine.swaps) onPatchError(data.message)
    }
    return engine
  }

  /** What the scopes and the playheads of the patch most recently swapped in show. Null if it has none. */
  get scopes(): ScopeReader | null {
    return this.scopeReader
  }

  get sampleRate(): number {
    return this.context.sampleRate
  }

  /** How often the audio was not computed in time so far. Undefined if the browser does not tell. */
  get dropouts(): number | undefined {
    return this.context.playbackStats?.underrunEvents
  }

  async start(): Promise<void> {
    clearTimeout(this.suspendTimer)
    this.isStarted = true
    await this.context.resume()
    rampTo(this.fade.gain, 1, this.context)
  }

  stop(): void {
    clearTimeout(this.suspendTimer)
    this.isStarted = false
    rampTo(this.fade.gain, 0, this.context)
    this.suspendTimer = setTimeout(() => this.context.suspend(), rampSeconds * 10 * 1000)
  }

  /**
   * Crossfades to a new instance of a patch, with these initial parameters. If it cannot start,
   * the previous patch goes on, or there is silence. With `keepsMemory`, it is another version of that one, so the
   * machines that are the same in both go on from what they keep.
   */
  swap(patch: PatchModule, params: ParamValues, otherwise: 'previous' | 'silence', keepsMemory: boolean): void {
    this.onPatchSize(warmUp(patch, this.context.sampleRate, blockSize, params))
    const { scopes: signals = 0, playheads = 0 } = patch.channels
    const scopes = signals + playheads > 0 ? createScopeBuffer(signals, playheads) : null
    this.scopeReader = scopes && new ScopeReader(scopes)
    this.post({ type: 'swap', number: ++this.swaps, patch, params, otherwise, keepsMemory, scopes })
  }

  /** Fades out the patch. Nothing plays until the next one is swapped in. */
  silence(): void {
    this.swaps++
    this.scopeReader = null
    this.onPatchSize(null)
    this.post({ type: 'silence' })
  }

  /** Sets parameters of the patch most recently swapped in, all of them at once. Has no effect if that one cannot start. */
  setParams(params: ParamValues): void {
    this.post({ type: 'setParams', params })
  }

  /**
   * Presses or releases a button of the same patch. A press has no effect while the engine is stopped,
   * or it would be heard on the next start.
   */
  setButton(id: number, isHeld: boolean): void {
    if (this.isStarted || !isHeld) this.post({ type: 'setButton', id, isHeld })
  }

  /** Clears the signal state of the patch and brings the sound back after a mute, unless the output is still too loud. */
  unmute(): void {
    this.post({ type: 'unmute' })
  }

  /**
   * Changes the tempo and whether the position moves, for the patch, the machines and a file in time. Until
   * this is set, it stands still.
   */
  setTransport(settings: TransportSettings): void {
    this.post({ type: 'setTransport', settings, frame: this.testSource.setTransport(settings) })
  }

  /**
   * Records what is played, as it is after the guard and before the volume. With `waitsForPlay`, it starts with the
   * first block in which the beats are counted, and otherwise at once. There can be only one at a time.
   */
  record(format: WavFormat, waitsForPlay: boolean): Recording {
    const buffer = createRecordingBuffer(hostChannels, waitsForPlay)
    this.post({ type: 'record', buffer })
    return new Recording({ buffer, format, channels: hostChannels, sampleRate: this.sampleRate })
  }

  /** In dB, at most 0. The output is silent until this is set. */
  setVolume(level: number): void {
    rampTo(this.volume.gain, 10 ** (Math.min(level, 0) / 20), this.context)
  }

  /** Changes the signal fed to the patch's input. */
  setTestSource(settings: TestSourceSettings): void {
    this.testSource.update(settings)
  }

  /** Changes what the source "machine" plays, with a crossfade. Without a patch, it takes no time. */
  setMachine(patch: PatchModule | null, params: ParamValues = []): void {
    if (patch) warmUp(patch, this.context.sampleRate, blockSize, params)
    this.testSource.setMachine(patch, params)
  }

  /**
   * Changes what the source "file" plays, in a loop, with a crossfade. It starts from its beginning, or
   * with `goesOn` at the same relative place as the one before, for another version of the same file. With a
   * timing, it plays along with the transport instead: its beginning falls on the multiples of its beats,
   * and it is silent while the position stands still.
   */
  setFile(buffer: AudioBuffer | null, goesOn = false, timing: LoopTiming | null = null): void {
    this.testSource.setFile(buffer, goesOn, timing)
  }

  /** Where the file is in its loop, in seconds, also while it waits for the transport. Null if none was set. */
  get filePosition(): number | null {
    return this.testSource.filePosition
  }

  private post(message: HostMessage): void {
    this.host.port.postMessage(message)
  }
}
