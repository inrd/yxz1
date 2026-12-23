import type { LoopTiming } from '../engine/file-loop'

export interface StretchSettings {
  /** The duration of the result, relative to that of the file. */
  ratio: number
  /** The length of the grains, in seconds. */
  grain: number
}

/** The longest result, in seconds, because it is held in memory as a whole. */
export const maxStretchedDuration = 600

/** The length of the crossfades between the grains, in seconds. */
const fadeSeconds = 0.003

/** The lengths that a file can have in time, in beats. Even the longest is far below that limit at any tempo. */
export const loopLengths = [1, 2, 4, 8, 16, 32, 64, 128]

/** The length of the grains of a file in time, in beats: a 32nd note. */
const grainBeats = 0.125

/** The ratio for a position of the knob, which is an exponent of 2. In whole percent, as the page shows it. */
export function getStretchRatio(position: number): number {
  return Math.round(100 * 2 ** position) / 100
}

/** The part of a ratio that a file of this duration can have. One that is too long already can still get shorter. */
export function limitStretchRatio(ratio: number, duration: number): number {
  return Math.min(ratio, Math.max(maxStretchedDuration / duration, 1))
}

/** What makes a file of this duration last its beats. */
export function getTimedStretch({ beats, tempo }: LoopTiming, duration: number): StretchSettings {
  const beatSeconds = 60 / tempo
  return { ratio: (beats * beatSeconds) / duration, grain: grainBeats * beatSeconds }
}

/** The length in beats that changes a file of this duration the least. */
export function findLoopLength(duration: number, tempo: number): number {
  const change = (beats: number) => Math.abs(Math.log(getTimedStretch({ beats, tempo }, duration).ratio))
  return loopLengths.reduce((best, beats) => (change(beats) < change(best) ? beats : best))
}

/**
 * Changes the duration of a file but not its pitch, as old samplers did: the grains are not aligned to
 * the waveform, so that held notes buzz and beats stutter. At a ratio of 1, it is the same file.
 */
export function stretchFile(audio: AudioBuffer, { ratio, grain }: StretchSettings): AudioBuffer {
  const { sampleRate, numberOfChannels } = audio
  const length = Math.max(Math.round(audio.length * limitStretchRatio(ratio, audio.duration)), 1)
  if (length === audio.length) return audio
  const result = new AudioBuffer({ length, sampleRate, numberOfChannels })
  for (let i = 0; i < numberOfChannels; i++) {
    stretchChannel(audio.getChannelData(i), result.getChannelData(i), grain * sampleRate, fadeSeconds * sampleRate)
  }
  return result
}

/**
 * Fills `output`, which has to be silent, with grains from the same relative places in `input`. They
 * lie end to end, with linear crossfades around their borders. Their length is adjusted so that a whole
 * number of them fits, and both ends wrap around, so that the result loops without a seam. The lengths
 * are in samples.
 */
export function stretchChannel(input: Float32Array, output: Float32Array, grainLength: number, fadeLength: number): void {
  const count = Math.max(Math.round(output.length / grainLength), 1)
  const spacing = output.length / count
  const fade = Math.max(Math.min(Math.floor(fadeLength), Math.floor(spacing / 2)), 1)
  /** How far a grain reaches over its start. It reaches over its end by the rest of the fade. */
  const lead = fade >> 1
  for (let grain = 0; grain < count; grain++) {
    const start = Math.round(grain * spacing)
    const length = Math.round((grain + 1) * spacing) - start + fade
    let from = wrap(Math.round((start * input.length) / output.length) - lead, input.length)
    let to = wrap(start - lead, output.length)
    for (let i = 0; i < length; i++) {
      const gain = Math.min((i + 0.5) / fade, (length - i - 0.5) / fade, 1)
      output[to]! += input[from]! * gain
      if (++from === input.length) from = 0
      if (++to === output.length) to = 0
    }
  }
}

function wrap(index: number, length: number): number {
  return ((index % length) + length) % length
}
