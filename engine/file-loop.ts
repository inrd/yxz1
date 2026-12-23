/** Makes a loop last a number of beats. */
export interface LoopTiming {
  beats: number
  /** The tempo that the audio of the loop was made for. */
  tempo: number
}

export interface RepeatedLoop {
  buffer: AudioBuffer
  /** How often the buffer has the loop. */
  passes: number
}

/** The longest buffer that a loop is repeated in, in seconds. */
const maxRepeatedDuration = 30

/**
 * A loop has a whole number of samples, but the beats that it lasts rarely do, so it would drift away
 * from them. The buffer therefore has several passes, with one sample more or less where they meet. Only
 * the length of all of them together is rounded, which adds up to a few milliseconds per hour at most.
 */
export function repeatLoop(audio: AudioBuffer, { beats, tempo }: LoopTiming): RepeatedLoop {
  const { sampleRate, numberOfChannels } = audio
  const passLength = (beats * 60 * sampleRate) / tempo
  const passes = countPasses(passLength, maxRepeatedDuration * sampleRate)
  const length = Math.round(passes * passLength)
  if (passes === 1 && length === audio.length) return { buffer: audio, passes }
  const buffer = new AudioBuffer({ length, sampleRate, numberOfChannels })
  for (let i = 0; i < numberOfChannels; i++) repeatChannel(audio.getChannelData(i), buffer.getChannelData(i), passes)
  return { buffer, passes }
}

/** How many passes of this length come closest to a whole number of samples, for each pass. At least one, however long. */
export function countPasses(passLength: number, maxLength: number): number {
  let best = 1
  let smallestError = Infinity
  for (let passes = 1; passes === 1 || passes * passLength <= maxLength; passes++) {
    const length = passes * passLength
    const error = Math.abs(Math.round(length) - length) / passes
    if (error < smallestError) {
      best = passes
      smallestError = error
    }
    if (error === 0) break
  }
  return best
}

/** Fills `output` with passes of `input`, which are cut off, or start over, where the next one begins. */
export function repeatChannel(input: Float32Array, output: Float32Array, passes: number): void {
  const passLength = output.length / passes
  for (let pass = 0; pass < passes; pass++) {
    const end = Math.round((pass + 1) * passLength)
    for (let from = Math.round(pass * passLength); from < end; from += input.length) {
      output.set(input.subarray(0, end - from), from)
    }
  }
}

/** The sample of a repeated loop that belongs to a position in beats. */
export function findLoopSample(position: number, beats: number, { buffer, passes }: RepeatedLoop): number {
  const duration = passes * beats
  return Math.round(((position % duration) / duration) * buffer.length) % buffer.length
}
