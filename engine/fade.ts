/**
 * Gains of a fade-in. A raised cosine from 0 to 1, which is flat at both ends:
 * the corners of a linear fade would add more high frequencies.
 */
export function fadeInGains(length: number): Float64Array {
  return Float64Array.from({ length }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * (i / length)))
}
