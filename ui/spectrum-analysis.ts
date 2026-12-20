import { peakLevel } from './signal-analysis'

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
      const amplitude = Math.hypot(real[i]!, imaginary[i]!)
      // The ends have no other half.
      levels[i] = 20 * Math.log10(i === 0 || i === size / 2 ? amplitude / 2 : amplitude)
    }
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
