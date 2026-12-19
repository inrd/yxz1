import { rampTo } from './ramp'

/** Equal loudness at 220 Hz, measured with ITU-R BS.1770 K-weighting. */
const sourceGains = { sine: 0.74, sawtooth: 1, square: 0.59, noise: 0.57 }

type Source = keyof typeof sourceGains

export interface TestSourceSettings {
  source: 'off' | Source
  /** In Hz. Has no effect on the noise. */
  frequency: number
  /** Peak level of the saw, in dB relative to full scale. The other sources peak lower. */
  level: number
}

const noiseSeconds = 4

/**
 * Test signals to feed a patch. Every source runs all the time and only the
 * gains change, so switching is a short crossfade. Silent until updated.
 */
export class TestSource {
  private readonly oscillators: OscillatorNode[] = []
  private readonly gains = new Map<Source, GainNode>()
  private readonly output: GainNode

  constructor(private readonly context: BaseAudioContext) {
    this.output = new GainNode(context, { gain: 0 })
    for (const type of ['sine', 'sawtooth', 'square'] as const) {
      const oscillator = new OscillatorNode(context, { type })
      this.oscillators.push(oscillator)
      this.add(type, oscillator)
    }
    this.add('noise', createNoise(context))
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

  private add(name: Source, node: AudioScheduledSourceNode): void {
    const gain = new GainNode(this.context, { gain: 0 })
    node.connect(gain).connect(this.output)
    node.start()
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
