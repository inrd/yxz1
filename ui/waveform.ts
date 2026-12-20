import type { Frame, Surface } from './display'
import { findTrigger, peakLevel } from './signal-analysis'

/** The time that a waveform shows, and how far back it looks for a place to start. */
export const waveformSeconds = 0.02
const triggerSeconds = 0.05

/**
 * A waveform is zoomed so that its peak fits. These are the lowest and the
 * highest level that still fill the height. Beyond, samples are drawn at the edge.
 */
const minZoomLevel = 0.01
const maxZoomLevel = 4

/** Where to draw, in CSS pixels. */
export interface Area {
  left: number
  top: number
  width: number
  height: number
}

/** The part of each channel to draw, so that a periodic signal stands still. Follows the left channel. */
export function selectWaveform({ samples, sampleRate }: Frame): Float32Array[] {
  const length = Math.round(waveformSeconds * sampleRate)
  const searchLength = Math.min(length + Math.round(triggerSeconds * sampleRate), samples[0]!.length)
  const recent = samples.map((channel) => channel.subarray(-searchLength))
  const start = findTrigger(recent[0]!, length)
  return recent.map((channel) => channel.subarray(start, start + length))
}

/** The level at the edge of a waveform over time: it follows a peak at once, and then zooms in again. */
export class Zoom {
  private level = minZoomLevel

  /** Takes the time constant of zooming in, in seconds. */
  constructor(private readonly zoomInSeconds: number) {}

  update(channels: readonly Float32Array[], seconds: number): number {
    const peak = Math.min(Math.max(...channels.map((samples) => peakLevel(samples))), maxZoomLevel)
    this.level = Math.max(peak, minZoomLevel, this.level * Math.exp(-seconds / this.zoomInSeconds))
    return this.level
  }

  reset(): void {
    this.level = minZoomLevel
  }
}

/** Draws the waveforms of the channels on top of each other, with a level at the edges of the area. */
export function drawWaveforms(surface: Surface, area: Area, channels: readonly Float32Array[], edgeLevel: number): void {
  // The left channel is on top, and covers the right one if they are the same.
  for (const [index, name] of [[1, '--signal-right'], [0, '--signal-left']] as const) {
    drawWaveform(surface, area, channels[index]!, edgeLevel, surface.color(name))
  }
}

function drawWaveform(
  { context, color }: Surface,
  { left, top, width, height }: Area,
  samples: Float32Array,
  edgeLevel: number,
  stroke: string,
): void {
  const middle = height / 2
  const scale = waveformScale(height, edgeLevel)
  const step = width / (samples.length - 1)
  const error = color('--error')
  // In red above full scale.
  const gradient = context.createLinearGradient(0, top, 0, top + height)
  const edge = Math.max((middle - scale) / height, 0)
  gradient.addColorStop(edge, error)
  gradient.addColorStop(edge, stroke)
  gradient.addColorStop(1 - edge, stroke)
  gradient.addColorStop(1 - edge, error)

  context.beginPath()
  let drawing = false
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]!
    const x = left + i * step
    if (Number.isNaN(sample)) {
      // A NaN has no place on the scale, so it fills the height. A bit wider, to leave no gap to the next.
      context.fillStyle = error
      context.fillRect(x, top, step + 1, height)
      drawing = false
      continue
    }
    const y = top + Math.min(Math.max(middle - sample * scale, 1), height - 1)
    if (drawing) context.lineTo(x, y)
    else context.moveTo(x, y)
    drawing = true
  }
  context.lineWidth = 1.5
  context.lineJoin = 'round'
  context.strokeStyle = gradient
  context.stroke()
}

/** The height of a level of 1. Half a line less at the edges, so that the peaks are not cut off. */
export function waveformScale(height: number, edgeLevel: number): number {
  return (height / 2 - 1) / edgeLevel
}
