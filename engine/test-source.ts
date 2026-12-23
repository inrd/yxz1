import { findLoopSample, repeatLoop, type LoopTiming, type RepeatedLoop } from './file-loop'
import { blockSize, machineProcessorName, type MachineMessage } from './messages'
import type { ParamValues, PatchModule } from './patch'
import { rampSeconds, rampTo } from './ramp'
import { Transport, type TransportSettings } from './transport'

/**
 * Equal loudness at 220 Hz, measured with ITU-R BS.1770 K-weighting. Only a machine is quieter on
 * average, because its notes fade, and it must not go beyond the level either. A file plays as it is.
 */
const sourceGains = { sine: 0.74, sawtooth: 1, square: 0.59, noise: 0.57, machine: 1, file: 1 }

type Source = keyof typeof sourceGains

export interface TestSourceSettings {
  source: 'off' | Source
  /** In Hz. Only has an effect on the sine, the saw and the square. */
  frequency: number
  /** Peak level of the saw, in dB relative to full scale. The other sources do not go beyond it, except for a file that itself goes beyond full scale. */
  level: number
}

const noiseSeconds = 4

/**
 * How far ahead the transport and the files in time are scheduled, in seconds. The audio thread has to know
 * by then, so that nothing misses its beginning.
 */
const lookahead = 0.05

interface File {
  /** One pass of the loop, in seconds. */
  duration: number
  loop: RepeatedLoop
  timing: LoopTiming | null
}

interface PlayingFile {
  player: AudioBufferSourceNode
  fade: GainNode
  /** When the buffer would have started from its beginning. */
  startTime: number
}

/**
 * Test signals to feed a patch. Every source runs all the time and only the
 * gains change, so switching is a short crossfade. Only a machine and a file have to be given, and take
 * no time without one. Silent until updated. Needs the module of the worklet.
 */
export class TestSource {
  private readonly oscillators: OscillatorNode[] = []
  private readonly gains = new Map<Source, GainNode>()
  private readonly output: GainNode
  private readonly machine: AudioWorkletNode
  /** Every file has a gain of its own that leads here, to crossfade from one to the next. */
  private readonly files: GainNode
  private file: File | null = null
  /** Null without a file, and while one waits for the transport. */
  private playing: PlayingFile | null = null
  /** The same as that of the worklet, but ahead of it, so it already has the settings that were scheduled last. */
  private readonly transport: Transport

  constructor(
    private readonly context: BaseAudioContext,
    onError: (message: string) => void,
  ) {
    this.transport = new Transport(context.sampleRate)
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
    this.files = new GainNode(context)
    this.add('file', this.files)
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

  /** Returns the sample from which the settings have to apply everywhere. */
  setTransport(settings: TransportSettings): number {
    const frame = this.nextFrame
    const wasPlaying = this.transport.isPlaying
    this.transport.set(settings, frame)
    if (this.file?.timing && settings.isPlaying !== wasPlaying) this.playInTime(this.file, this.file.timing, frame)
    return frame
  }

  /**
   * Crossfades to a file, which plays in a loop, or fades it out. It starts from its beginning, or with
   * `goesOn` at the same relative place as the one before. With a timing, it plays where the transport is.
   */
  setFile(audio: AudioBuffer | null, goesOn: boolean, timing: LoopTiming | null): void {
    const place = goesOn && this.file ? this.filePosition! / this.file.duration : 0
    if (!audio) {
      this.file = null
      this.stopFile(this.context.currentTime)
    } else if (timing) {
      const loop = repeatLoop(audio, timing)
      this.file = { duration: audio.duration, loop, timing }
      this.playInTime(this.file, timing, this.nextFrame)
    } else {
      const { duration } = audio
      this.file = { duration, loop: { buffer: audio, passes: 1 }, timing }
      this.playFile(audio, this.context.currentTime, place * duration)
    }
  }

  /** Where the file is in its loop, in seconds. Null without a file. */
  get filePosition(): number | null {
    if (!this.file) return null
    const { duration, loop, timing } = this.file
    if (this.playing) {
      // The time of the context stands still while it is suspended, and so does the file. One that is scheduled has not started.
      const position = Math.max(this.context.currentTime - this.playing.startTime, 0) % loop.buffer.duration
      return position % (loop.buffer.duration / loop.passes)
    }
    return timing ? ((this.transport.beats % timing.beats) / timing.beats) * duration : 0
  }

  /** The first sample of a block, which the audio thread has not reached yet. */
  private get nextFrame(): number {
    const { currentTime, sampleRate } = this.context
    return Math.ceil(((currentTime + lookahead) * sampleRate) / blockSize) * blockSize
  }

  /** Crossfades to where the transport is at this sample, or fades out if it stands still. */
  private playInTime({ loop }: File, { beats }: LoopTiming, frame: number): void {
    const { context, transport } = this
    const { sampleRate } = context
    transport.moveTo(frame)
    if (transport.isPlaying) {
      const sample = findLoopSample(transport.beats, beats, loop)
      this.playFile(loop.buffer, frame / sampleRate, sample / sampleRate, sample === 0)
    } else {
      this.stopFile(frame / sampleRate)
    }
  }

  /** Crossfades to a buffer, from an offset in seconds. If it starts at once, there is no fade in, which would soften its attack. */
  private playFile(buffer: AudioBuffer, time: number, offset: number, startsAtOnce = false): void {
    const { context } = this
    this.stopFile(time)
    const player = new AudioBufferSourceNode(context, { buffer, loop: true })
    const fade = new GainNode(context, { gain: startsAtOnce ? 1 : 0 })
    player.connect(fade).connect(this.files)
    if (!startsAtOnce) rampTo(fade.gain, 1, context, time)
    player.start(time, offset)
    this.playing = { player, fade, startTime: time - offset }
  }

  private stopFile(time: number): void {
    if (!this.playing) return
    const { player, fade } = this.playing
    // It may be about to start.
    fade.gain.cancelScheduledValues(time)
    rampTo(fade.gain, 0, this.context, time)
    player.onended = () => fade.disconnect()
    player.stop(time + rampSeconds * 10)
    this.playing = null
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
