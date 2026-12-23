/** The lowest and the highest sample of each part of a channel, from its start to its end. */
export interface Overview {
  low: Float32Array
  high: Float32Array
}

/** Splits a channel into parts of about the same length, but not into more than it has samples. */
export function createOverview(samples: Float32Array, maxParts: number): Overview {
  const parts = Math.min(samples.length, maxParts)
  const low = new Float32Array(parts).fill(Infinity)
  const high = new Float32Array(parts).fill(-Infinity)
  for (let part = 0; part < parts; part++) {
    const end = Math.floor(((part + 1) * samples.length) / parts)
    for (let i = Math.floor((part * samples.length) / parts); i < end; i++) {
      const sample = samples[i]!
      if (sample < low[part]!) low[part] = sample
      if (sample > high[part]!) high[part] = sample
    }
    // A file can contain NaN, which is neither.
    if (low[part]! > high[part]!) low[part] = high[part] = 0
  }
  return { low, high }
}

/** The highest absolute value in any of the channels. */
export function findPeak(overviews: readonly Overview[]): number {
  let peak = 0
  for (const { low, high } of overviews) {
    for (const value of low) peak = Math.max(peak, -value)
    for (const value of high) peak = Math.max(peak, value)
  }
  return peak
}
