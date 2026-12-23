import { machineProcessorName, type MachineMessage } from './messages'
import type { ParamValues, PatchModule } from './patch'
import { rampTo } from './ramp'

/**
 * Equal loudness at 220 Hz, measured with ITU-R BS.1770 K-weighting. Only a machine is quieter on
 * average, because its notes fade, and it must not go beyond the level either.
 */
const sourceGains = { sine: 0.74, sawtooth: 1, square: 0.59, noise: 0.57, machine: 1 }

type Source = keyof typeof sourceGains

export interface TestSourceSettings {
  source: 'off' | Source
  /** In Hz. Has no effect on the noise and on a machine. */
  frequency: number
  /** Peak level of the saw, in dB relative to full scale. The other sources do not go beyond it. */
  level: number
}

const noiseSeconds = 4

/**
 * Test signals to feed a patch. Every source runs all the time and only the
 * gains change, so switching is a short crossfade. Only a machine has to be given, and takes no time
 * without one. Silent until updated. Needs the module of the worklet.
 */
export class TestSource {
  private readonly oscillators: OscillatorNode[] = []
  private readonly gains = new Map<Source, GainNode>()
  private readonly output: GainNode
  private readonly machine: AudioWorkletNode

  constructor(
    private readonly context: BaseAudioContext,
    onError: (message: string) => void,
  ) {
    this.output = new GainNode(context, { gain: 0 })
    for (const type of ['sine', 'sawtooth', 'square'] as const) {
      const oscillator = new OscillatorNode(context, { type })
      this.oscillators.push(oscillator)
      oscillator.start()
      this.add(type, oscillator)
    }
    const noise = createNoise(context)
    noise.start()
    this.add('noise', noise)
    this.machine = new AudioWorkletNode(context, machineProcessorName, { numberOfInputs: 0, outputChannelCount: [1] })
    this.machine.onprocessorerror = () => onError('The audio processor of the test source crashed')
    this.machine.port.onmessage = ({ data }: MessageEvent<string>) => onError(`The test source cannot start: ${data}`)
    this.add('machine', this.machine)
  }

  connect(destination: AudioNode): void {
    this.output.connect(destination)
  }

  update({ source, frequency, level }: TestSourceSettings): void {
    for (const [name, { gain }] of this.gains) {
      rampTo(gain, name === source ? sourceGains[name] : 0, this.context)
    }
    for (const oscillator of this.oscillators) {
      rampTo(oscillator.frequency, frequency, this.context)
    }
    rampTo(this.output.gain, 10 ** (level / 20), this.context)
  }

  /** Crossfades to a machine with these params, or fades it out. It starts from its beginning. */
  setMachine(patch: PatchModule | null, params: ParamValues): void {
    const message: MachineMessage = patch ? { type: 'swap', patch, params } : { type: 'silence' }
    this.machine.port.postMessage(message)
  }

  private add(name: Source, node: AudioNode): void {
    const gain = new GainNode(this.context, { gain: 0 })
    node.connect(gain).connect(this.output)
    this.gains.set(name, gain)
  }
}

/** White noise, in a loop long enough not to be heard as one. */
function createNoise(context: BaseAudioContext): AudioBufferSourceNode {
  const { sampleRate } = context
  const buffer = new AudioBuffer({ length: noiseSeconds * sampleRate, sampleRate })
  const samples = buffer.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1
  return new AudioBufferSourceNode(context, { buffer, loop: true })
}
