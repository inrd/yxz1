import { processorName, type HostError, type HostMessage } from './messages'
import type { ParamValues } from './patch'
import workletUrl from './worklet.ts?worker&url'

/** Time constant of the fades that keep start and stop from clicking. */
const rampSeconds = 0.005

/** Main-thread handle on the audio context and the worklet that runs patches. */
export class Engine {
  private suspendTimer: ReturnType<typeof setTimeout> | undefined

  private constructor(
    private readonly context: AudioContext,
    private readonly host: AudioWorkletNode,
    private readonly master: GainNode,
  ) {}

  /** Call from a user gesture, or the browser keeps the context suspended. */
  static async create(onError: (message: string) => void): Promise<Engine> {
    const context = new AudioContext({ latencyHint: 'interactive' })
    await context.audioWorklet.addModule(workletUrl)
    const host = new AudioWorkletNode(context, processorName, {
      channelCount: 1,
      channelCountMode: 'explicit',
      outputChannelCount: [1],
    })
    host.port.onmessage = ({ data }: MessageEvent<HostError>) => onError(data.message)
    host.onprocessorerror = () => onError('The audio processor crashed')
    const master = new GainNode(context, { gain: 0 })
    host.connect(master).connect(context.destination)
    return new Engine(context, host, master)
  }

  async start(): Promise<void> {
    clearTimeout(this.suspendTimer)
    await this.context.resume()
    this.rampTo(1)
  }

  stop(): void {
    clearTimeout(this.suspendTimer)
    this.rampTo(0)
    this.suspendTimer = setTimeout(() => this.context.suspend(), rampSeconds * 10 * 1000)
  }

  /** Crossfades to a new instance of a patch, with these initial parameters. */
  swap(module: WebAssembly.Module, params: ParamValues = []): void {
    this.post({ type: 'swap', module, params })
  }

  /** Sets a parameter of the patch most recently swapped in. */
  setParam(id: number, value: number): void {
    this.post({ type: 'setParam', id, value })
  }

  private rampTo(gain: number): void {
    this.master.gain.setTargetAtTime(gain, this.context.currentTime, rampSeconds)
  }

  private post(message: HostMessage): void {
    this.host.port.postMessage(message)
  }
}
