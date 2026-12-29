import { peakLevel } from './signal-analysis'

/** The samples in each spectrum that is shown. More separate low frequencies better, but react later. */
export const spectrumSize = 2 ** 13

/**
 * Creates a function that measures the spectrum of a block of samples, whose
 * number is a power of 2. It fills `levels`, which holds one value more than half as many,
 * with the level in dB of each frequency from 0 to half the sample rate, evenly spaced.
 * A sine at full scale reads 0 dB. With an infinity or a NaN in the block, all levels are NaN.
 */
export function createSpectrumAnalyzer(size: number): (samples: Float32Array, levels: Float32Array) => void {
  // Hann, divided by its sum, and doubled for the other half of the spectrum.
  const window = Float64Array.from({ length: size }, (_, i) => (2 * (1 - Math.cos((2 * Math.PI * i) / size))) / size)
  const real = new Float64Array(size)
  const imaginary = new Float64Array(size)
  const transform = createFourierTransform(size)

  return (samples, levels) => {
    if (peakLevel(samples) === Infinity) {
      levels.fill(NaN)
      return
    }
    for (let i = 0; i < size; i++) real[i] = samples[i]! * window[i]!
    imaginary.fill(0)
    transform(real, imaginary)
    for (let i = 0; i < levels.length; i++) {
      const power = real[i]! ** 2 + imaginary[i]! ** 2
      // The ends have no other half.
      levels[i] = 10 * Math.log10(i === 0 || i === size / 2 ? power / 4 : power)
    }
  }
}

/** How fast the levels fall, in dB per second. */
const fall = 60

/** Where they fall from at most, so that a very loud moment is not seen for long. A bit above full scale, where the output is muted. */
const highestFall = 12

/** Shared by all that show a spectrum, because it keeps nothing from one to the next. */
const analyze = createSpectrumAnalyzer(spectrumSize)

/** Fills `levels` with those of the latest samples, as `createSpectrumAnalyzer` describes it. */
export function measureSpectrum(samples: Float32Array, levels: Float32Array): void {
  analyze(samples.subarray(-spectrumSize), levels)
}

export function createLevels(): Float32Array {
  return new Float32Array(spectrumSize / 2 + 1).fill(-Infinity)
}

/** The levels of a signal as they are shown: they rise at once, and fall slowly. */
export class SpectrumLevels {
  /** In dB, for each frequency from 0 to half the sample rate. All are NaN if one of the samples is not finite. */
  readonly shown = createLevels()
  private readonly measured = createLevels()

  /** Takes the latest samples, at least `spectrumSize`, and the time since the last ones. */
  update(samples: Float32Array, seconds: number): void {
    const { shown, measured } = this
    measureSpectrum(samples, measured)
    for (let i = 0; i < shown.length; i++) {
      const fallen = Math.min(shown[i]!, highestFall) - fall * seconds
      // A NaN is shown, but does not stay.
      shown[i] = Number.isNaN(fallen) ? measured[i]! : Math.max(measured[i]!, fallen)
    }
  }

  clear(): void {
    this.shown.fill(-Infinity)
  }
}

/** Creates a function that replaces a complex signal by its Fourier transform. The size is a power of 2. */
export function createFourierTransform(size: number): (real: Float64Array, imaginary: Float64Array) => void {
  const cosines = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size))
  const sines = Float64Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size))
  // Each index with its bits in reverse order.
  const reversed = new Uint32Array(size)
  for (let i = 1; i < size; i++) reversed[i] = (reversed[i >> 1]! >> 1) | (i & 1 ? size / 2 : 0)

  function swap(values: Float64Array, a: number, b: number): void {
    const value = values[a]!
    values[a] = values[b]!
    values[b] = value
  }

  return (real, imaginary) => {
    for (let i = 0; i < size; i++) {
      const j = reversed[i]!
      if (i >= j) continue
      swap(real, i, j)
      swap(imaginary, i, j)
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half)
      for (let start = 0; start < size; start += 2 * half) {
        for (let k = 0; k < half; k++) {
          const cosine = cosines[k * step]!
          const sine = sines[k * step]!
          const a = start + k
          const b = a + half
          const x = real[b]! * cosine - imaginary[b]! * sine
          const y = real[b]! * sine + imaginary[b]! * cosine
          real[b] = real[a]! - x
          imaginary[b] = imaginary[a]! - y
          real[a] = real[a]! + x
          imaginary[a] = imaginary[a]! + y
        }
      }
    }
  }
}

/** Where a frequency is on a logarithmic scale that goes from 0 at `min` to 1 at `max`. */
export function frequencyPosition(frequency: number, min: number, max: number): number {
  return Math.log(frequency / min) / Math.log(max / min)
}

/**
 * The highest level between two places in a spectrum, as fractional indices.
 * Interpolates at both ends, so that neighboring ranges connect. Minus infinity beyond the end.
 */
export function highestLevel(levels: Float32Array, start: number, end: number): number {
  if (end > levels.length - 1) return -Infinity
  let highest = Math.max(levelAt(levels, start), levelAt(levels, end))
  for (let i = Math.ceil(start); i <= end; i++) highest = Math.max(highest, levels[i]!)
  return highest
}

function levelAt(levels: Float32Array, index: number): number {
  const before = Math.floor(index)
  const fraction = index - before
  // Without it, the infinity of silence times 0 would be NaN.
  if (fraction === 0) return levels[before]!
  return levels[before]! * (1 - fraction) + levels[before + 1]! * fraction
}
