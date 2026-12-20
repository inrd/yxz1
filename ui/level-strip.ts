import { hostChannels } from '../engine/messages'
import { createDisplay, type Display, type Surface } from './display'
import { peakLevel } from './signal-analysis'
import { drawWaveforms, selectWaveform, waveformScale, Zoom, type Area } from './waveform'

/** The range of the meter in dB. It ends where the output is muted. */
const meterMin = -60
const meterMax = 12
/** How fast the meter falls, in dB per second. */
const meterFall = 30

const zoomInSeconds = 0.3

/** Heights in CSS pixels, from the bottom of the canvas. */
const scaleHeight = 12
const barHeight = 4
const barGap = 1
const meterHeight = scaleHeight + hostChannels * barHeight + (hostChannels - 1) * barGap
const waveformMargin = 4

/** Shows a small waveform above a level meter. */
export function createLevelStrip(canvas: HTMLCanvasElement): Display {
  const zoom = new Zoom(zoomInSeconds)
  /** In dB, as the meter shows them. */
  const levels = new Array<number>(hostChannels).fill(-Infinity)

  return createDisplay(canvas, (surface, frame) => {
    const area = { left: 0, top: 0, width: surface.width, height: surface.height - meterHeight - waveformMargin }
    const middle = area.height / 2
    drawLevelLine(surface, middle)
    if (!frame) {
      zoom.reset()
      levels.fill(-Infinity)
    } else {
      const channels = selectWaveform(frame)
      const edgeLevel = zoom.update(channels, frame.seconds)
      if (edgeLevel > 1) drawFullScale(surface, area, edgeLevel)
      drawWaveforms(surface, area, channels, edgeLevel)
      for (const [index, samples] of frame.samples.entries()) {
        // All that was played since the last frame, so that no peak is missed.
        const level = 20 * Math.log10(peakLevel(samples, samples.length - frame.newSamples))
        const fallen = Math.min(levels[index]!, meterMax) - meterFall * frame.seconds
        levels[index] = Math.max(level, fallen)
      }
    }
    drawMeter(surface, levels)
  })
}

function drawFullScale(surface: Surface, { height }: Area, edgeLevel: number): void {
  const scale = waveformScale(height, edgeLevel)
  drawLevelLine(surface, height / 2 - scale)
  drawLevelLine(surface, height / 2 + scale)
}

/** A horizontal line across the waveform. */
function drawLevelLine({ context, width, color }: Surface, y: number): void {
  context.fillStyle = color('--graticule')
  context.fillRect(0, Math.round(y), width, 1)
}

function drawMeter({ context, width, height, color }: Surface, levels: readonly number[]): void {
  const top = height - meterHeight
  const x = (level: number) =>
    (width * (Math.min(Math.max(level, meterMin), meterMax) - meterMin)) / (meterMax - meterMin)
  const fullScale = x(0)
  for (const [index, level] of levels.entries()) {
    const y = top + index * (barHeight + barGap)
    context.fillStyle = color('--graticule')
    context.fillRect(0, y, width, barHeight)
    context.fillStyle = color('--ok')
    context.fillRect(0, y, Math.min(x(level), fullScale), barHeight)
    context.fillStyle = color('--error')
    context.fillRect(fullScale, y, Math.max(x(level) - fullScale, 0), barHeight)
  }
  context.font = `9px ${color('--ui-font')}`
  context.textAlign = 'center'
  context.textBaseline = 'bottom'
  for (let level = meterMin + 12; level < meterMax; level += 12) {
    // Cuts the bars.
    context.fillStyle = color('--screen')
    context.fillRect(Math.round(x(level)), top, 1, meterHeight - scaleHeight)
    context.fillStyle = color('--text-dim')
    context.fillText(String(level).replace('-', '−'), x(level), height)
  }
}
