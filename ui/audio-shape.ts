/** How many bars the shape of a file has, whatever its length is. */
const barCount = 40
/** The height of the highest bar. The heights are whole, from 0, so that each fits into a hexadecimal digit. */
const maxHeight = 15
/** How many samples of a channel count for a bar. More would take longer, but look the same. */
const samplesPerBar = 16_384
/** Below 1, so that the quiet parts next to a loud one can still be seen. */
const exponent = 0.7

/** How loud the parts of a file are, compared to the loudest one, with a digit for each bar. Short enough to be saved with its name. */
export function createShape(channels: readonly Float32Array[]): string {
  const powers = Array.from({ length: barCount }, (_, bar) => Math.max(0, ...channels.map((samples) => findPower(samples, bar))))
  const highest = Math.max(...powers)
  return powers.map((power) => (highest === 0 ? 0 : Math.round(maxHeight * (power / highest) ** (exponent / 2))).toString(16)).join('')
}

function findPower(samples: Float32Array, bar: number): number {
  const start = Math.floor((bar * samples.length) / barCount)
  const end = Math.floor(((bar + 1) * samples.length) / barCount)
  const step = Math.max(1, Math.floor((end - start) / samplesPerBar))
  let sum = 0
  let count = 0
  for (let i = start; i < end; i += step) {
    const sample = samples[i]!
    // A file can contain NaN or an infinity.
    if (!Number.isFinite(sample)) continue
    sum += sample * sample
    count++
  }
  return count === 0 ? 0 : sum / count
}

/** Whether anything, also from outside, can be a shape. */
export function isShape(value: unknown): value is string {
  return typeof value === 'string' && value.length === barCount && /^[\da-f]+$/.test(value)
}

/** A CSS image with the bars, which can be stretched to any size. Even silence has low ones. */
export function drawShape(shape: string): string {
  const height = maxHeight + 1
  const bars = Array.from(shape, (digit, bar) => {
    const half = (Number.parseInt(digit, 16) + 1) / 2
    return `M${3 * bar} ${height / 2 - half}h2v${2 * half}h-2z`
  })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${3 * barCount - 1} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${bars.join('')}"/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}
