import type { Surface } from './display'
import type { Area } from './waveform'

/** Room for the labels, in CSS pixels. The same in every plot, so that they line up. */
const labelWidth = 40
const labelHeight = 16
const margin = 8
/** Half of the last label below the plot. */
const rightMargin = 16

/** The part of a surface that is left between the labels of a plot. */
export function plotArea({ width, height }: Surface): Area {
  return {
    left: labelWidth,
    top: margin,
    width: Math.max(width - labelWidth - rightMargin, 0),
    height: Math.max(height - labelHeight - margin, 0),
  }
}

export function setLabelFont({ context, color }: Surface): void {
  context.font = `10px ${color('--ui-font')}`
}

/** A line across the plot, with a label to the left of it. */
export function drawHorizontalLine({ context, color }: Surface, area: Area, y: number, label: string): void {
  context.fillStyle = color('--graticule')
  context.fillRect(area.left, Math.round(y), area.width, 1)
  context.fillStyle = color('--text-dim')
  context.textAlign = 'right'
  context.textBaseline = 'middle'
  context.fillText(label, area.left - 6, y + 0.5)
}

/** A line from the top to the bottom of the plot, with a label below it. */
export function drawVerticalLine({ context, color }: Surface, area: Area, x: number, label: string): void {
  context.fillStyle = color('--graticule')
  context.fillRect(Math.round(x), area.top, 1, area.height)
  context.fillStyle = color('--text-dim')
  context.textAlign = 'center'
  context.textBaseline = 'top'
  context.fillText(label, x, area.top + area.height + 4)
}

/** With a real minus sign. */
export function formatNumber(value: number): string {
  return String(value).replace('-', '−')
}
