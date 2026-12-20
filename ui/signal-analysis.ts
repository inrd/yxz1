/** The highest absolute value from an index on, or infinity if there is a NaN. */
export function peakLevel(samples: Float32Array, start = 0): number {
  let peak = 0
  for (let i = start; i < samples.length; i++) {
    const level = Math.abs(samples[i]!)
    if (level > peak) peak = level
    else if (Number.isNaN(level)) return Infinity
  }
  return peak
}

/**
 * Where to start drawing a waveform of some length so that a periodic signal
 * stands still: the latest place where it rises through the middle of its range,
 * after having been well below. Without one, the latest place that leaves enough samples.
 */
export function findTrigger(samples: Float32Array, length: number): number {
  const latest = samples.length - length
  let low = Infinity
  let high = -Infinity
  for (const sample of samples) {
    if (!Number.isFinite(sample)) continue
    if (sample < low) low = sample
    if (sample > high) high = sample
  }
  const middle = (low + high) / 2
  // Ignores small wiggles around the middle.
  const armLevel = middle - (high - low) / 8
  let armed = false
  let trigger = latest
  for (let i = 0; i <= latest; i++) {
    const sample = samples[i]!
    if (sample < armLevel) {
      armed = true
    } else if (armed && sample >= middle) {
      armed = false
      trigger = i
    }
  }
  return trigger
}

/** The edge of a scale that is easy to read: the first of 1, 2, 5, 10 and so on, times a power of 10, that holds a level. */
export function roundUpLevel(level: number): number {
  // A bit less, because the division is not exact.
  const power = 10 ** Math.floor(Math.log10(level) + 1e-9)
  const step = [1, 2, 5].find((step) => step * power >= level * (1 - 1e-9)) ?? 10
  // Not times the power, which is not exact either below 1.
  return power < 1 ? step / Math.round(1 / power) : step * power
}
