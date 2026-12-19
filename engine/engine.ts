import type { OutputStatus } from './guard'
import { hostChannels, processorName, type HostMessage, type HostReport } from './messages'
import type { ParamValues, PatchModule } from './patch'
import { rampSeconds, rampTo } from './ramp'
import { TestSource, type TestSourceSettings } from './test-source'
import workletUrl from './worklet.ts?worker&url'

/** Main-thread handle on the audio context and the worklet that runs patches. */
export class Engine {
  private suspendTimer: ReturnType<typeof setTimeout> | undefined

  private constructor(
    private readonly context: AudioContext,
    private readonly host: AudioWorkletNode,
    private readonly testSource: TestSource,
    private readonly master: GainNode,
  ) {}

  /** Call from a user gesture, or the browser keeps the context suspended. */
  static async create(
    onError: (message: string) => void,
    onOutputStatus: (status: OutputStatus) => void,
  ): Promise<Engine> {
    const context = new AudioContext({ latencyHint: 'interactive' })
    await context.audioWorklet.addModule(workletUrl)
    const host = new AudioWorkletNode(context, processorName, {
      // A mono source feeds both channels at its own level.
      channelCount: hostChannels,
      channelCountMode: 'explicit',
      outputChannelCount: [hostChannels],
    })
    host.port.onmessage = ({ data }: MessageEvent<HostReport>) => {
      if (data.type === 'error') onError(data.message)
      else onOutputStatus(data.status)
    }
    host.onprocessorerror = () => onError('The audio processor crashed')
    const testSource = new TestSource(context)
    testSource.connect(host)
    const master = new GainNode(context, { gain: 0 })
    host.connect(master).connect(context.destination)
    return new Engine(context, host, testSource, master)
  }

  async start(): Promise<void> {
    clearTimeout(this.suspendTimer)
    await this.context.resume()
    rampTo(this.master.gain, 1, this.context)
  }

  stop(): void {
    clearTimeout(this.suspendTimer)
    rampTo(this.master.gain, 0, this.context)
    this.suspendTimer = setTimeout(() => this.context.suspend(), rampSeconds * 10 * 1000)
  }

  /** Crossfades to a new instance of a patch, with these initial parameters. */
  swap(patch: PatchModule, params: ParamValues = []): void {
    this.post({ type: 'swap', patch, params })
  }

  /** Sets a parameter of the patch most recently swapped in. */
  setParam(id: number, value: number): void {
    this.post({ type: 'setParam', id, value })
  }

  /** Brings the sound back after a mute, unless the output is still too loud. */
  unmute(): void {
    this.post({ type: 'unmute' })
  }

  /** Changes the signal fed to the patch's input. */
  setTestSource(settings: TestSourceSettings): void {
    this.testSource.update(settings)
  }

  private post(message: HostMessage): void {
    this.host.port.postMessage(message)
  }
}
