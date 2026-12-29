import type { Surface } from './display'
import { drawHorizontalLine, drawVerticalLine, formatNumber, setLabelFont } from './plot'
import { frequencyPosition, highestLevel } from './spectrum-analysis'
import type { Area } from './waveform'

/** In Hz. */
const minFrequency = 20
const maxFrequency = 20000

/** In dB. The top is where the output is muted. */
export const minLevel = -96
const maxLevel = 12

/** The frequency at a place of the scale, from 0 at its start to 1 at its end. */
export function getFrequencyAt(position: number): number {
  return minFrequency * (maxFrequency / minFrequency) ** position
}

/** Where a frequency is on the scale. */
export function getFrequencyPosition(frequency: number): number {
  return frequencyPosition(frequency, minFrequency, maxFrequency)
}

export function formatFrequency(frequency: number): string {
  return frequency < 1000 ? String(frequency) : `${frequency / 1000}k`
}

/** Where a plot has lines with labels, as many as it has room for. */
export interface SpectrumLabels {
  /** In Hz. */
  frequencies: readonly number[]
  /** In dB. */
  levels: readonly number[]
}

export function drawSpectrumGrid(surface: Surface, area: Area, { frequencies, levels }: SpectrumLabels): void {
  setLabelFont(surface)
  for (const frequency of frequencies) {
    drawVerticalLine(surface, area, area.left + area.width * getFrequencyPosition(frequency), formatFrequency(frequency))
  }
  for (const level of levels) drawHorizontalLine(surface, area, levelY(area, level), formatNumber(level))
}

function levelY({ top, height }: Area, level: number): number {
  return top + (height * (maxLevel - Math.min(Math.max(level, minLevel), maxLevel))) / (maxLevel - minLevel)
}

/** Draws the levels of a spectrum, which stand for evenly spaced frequencies from 0 to half the sample rate. */
export function drawSpectrum(
  { context, color }: Surface,
  area: Area,
  levels: Float32Array,
  sampleRate: number,
  stroke: string,
): void {
  const { left, top, width, height } = area
  const indexOfHertz = (2 * (levels.length - 1)) / sampleRate
  const error = color('--error')
  if (Number.isNaN(levels[0]!)) {
    // Without a spectrum to show, the error fills the plot, as a NaN does in a waveform.
    context.fillStyle = error
    context.fillRect(left, top, width, height)
    return
  }

  // In red above full scale.
  const gradient = context.createLinearGradient(0, top, 0, top + height)
  const fullScale = (levelY(area, 0) - top) / height
  gradient.addColorStop(fullScale, error)
  gradient.addColorStop(fullScale, stroke)

  const indexAt = (x: number) => getFrequencyAt(x / width) * indexOfHertz
  context.beginPath()
  for (let x = 0; x < width; x++) {
    const y = levelY(area, highestLevel(levels, indexAt(x), indexAt(x + 1)))
    if (x === 0) context.moveTo(left, y)
    else context.lineTo(left + x, y)
  }
  context.lineWidth = 1.5
  context.lineJoin = 'round'
  context.strokeStyle = gradient
  context.stroke()
  context.lineTo(left + width, top + height)
  context.lineTo(left, top + height)
  context.globalAlpha = 0.2
  context.fillStyle = gradient
  context.fill()
  context.globalAlpha = 1
}
