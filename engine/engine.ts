import type { OutputStatus } from './guard'
import { hostChannels, processorName, type HostMessage, type HostOptions, type HostReport } from './messages'
import type { ParamValues, PatchModule } from './patch'
import { rampSeconds, rampTo } from './ramp'
import { createSignalBuffer, SignalReader } from './signal-ring'
import { TestSource, type TestSourceSettings } from './test-source'
import workletUrl from './worklet.ts?worker&url'

/** Main-thread handle on the audio context and the worklet that runs patches. */
export class Engine {
  private suspendTimer: ReturnType<typeof setTimeout> | undefined

  private constructor(
    private readonly context: AudioContext,
    private readonly host: AudioWorkletNode,
    private readonly testSource: TestSource,
    private readonly volume: GainNode,
    /** Fades the output in and out on start and stop. */
    private readonly fade: GainNode,
    /** The output before the guard and the volume, for display. */
    readonly signal: SignalReader,
  ) {}

  /** Call from a user gesture, or the browser keeps the context suspended. */
  static async create(
    onError: (message: string) => void,
    /** A patch cannot start, so the one before it keeps playing. */
    onPatchError: (message: string) => void,
    onOutputStatus: (status: OutputStatus) => void,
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
    host.port.onmessage = ({ data }: MessageEvent<HostReport>) => {
      if (data.type === 'patchError') onPatchError(data.message)
      else onOutputStatus(data.status)
    }
    host.onprocessorerror = () => onError('The audio processor crashed')
    const testSource = new TestSource(context)
    testSource.connect(host)
    // Nothing here may add gain, so that the guard in the host bounds the output.
    const volume = new GainNode(context, { gain: 0 })
    const fade = new GainNode(context, { gain: 0 })
    host.connect(volume).connect(fade).connect(context.destination)
    return new Engine(context, host, testSource, volume, fade, new SignalReader(signal))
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
    await this.context.resume()
    rampTo(this.fade.gain, 1, this.context)
  }

  stop(): void {
    clearTimeout(this.suspendTimer)
    rampTo(this.fade.gain, 0, this.context)
    this.suspendTimer = setTimeout(() => this.context.suspend(), rampSeconds * 10 * 1000)
  }

  /** Crossfades to a new instance of a patch, with these initial parameters. */
  swap(patch: PatchModule, params: ParamValues = []): void {
    this.post({ type: 'swap', patch, params })
  }

  /** Sets a parameter of the patch most recently swapped in. Has no effect if that one cannot start. */
  setParam(id: number, value: number): void {
    this.post({ type: 'setParam', id, value })
  }

  /** Clears the signal state of the patch and brings the sound back after a mute, unless the output is still too loud. */
  unmute(): void {
    this.post({ type: 'unmute' })
  }

  /** In dB, at most 0. The output is silent until this is set. */
  setVolume(level: number): void {
    rampTo(this.volume.gain, 10 ** (Math.min(level, 0) / 20), this.context)
  }

  /** Changes the signal fed to the patch's input. */
  setTestSource(settings: TestSourceSettings): void {
    this.testSource.update(settings)
  }

  private post(message: HostMessage): void {
    this.host.port.postMessage(message)
  }
}
