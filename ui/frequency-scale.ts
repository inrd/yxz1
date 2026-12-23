/** The scale of the frequency knob, from 20 Hz at 0 to 20 kHz at 1. */
const min = 20
const ratio = 1000

/** In whole Hz, as the page shows it. */
export function getFrequency(position: number): number {
  return Math.round(min * ratio ** position)
}

/** The other way round. Beyond the ends of the knob for a frequency that it does not have. */
export function getFrequencyPosition(frequency: number): number {
  return Math.log(frequency / min) / Math.log(ratio)
}
