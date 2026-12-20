import { createDisplay, type Display, type Surface } from './display'
import { drawHorizontalLine, drawVerticalLine, formatNumber, plotArea, setLabelFont } from './plot'
import { roundUpLevel } from './signal-analysis'
import { drawWaveforms, selectWaveform, waveformScale, waveformSeconds, Zoom, type Area } from './waveform'

/** Slow, so that the scale does not jump back and forth. */
const zoomInSeconds = 1

/** The time between two vertical lines, in milliseconds. */
const timeStep = 5

/** Shows a waveform with a scale for the time and the level. */
export function createOscilloscope(canvas: HTMLCanvasElement): Display {
  const zoom = new Zoom(zoomInSeconds)

  return createDisplay(canvas, (surface, frame) => {
    const area = plotArea(surface)
    if (!frame) {
      zoom.reset()
      drawGrid(surface, area, 1)
      return
    }
    const channels = selectWaveform(frame)
    const edgeLevel = roundUpLevel(zoom.update(channels, frame.seconds))
    drawGrid(surface, area, edgeLevel)
    drawWaveforms(surface, area, channels, edgeLevel)
  })
}

function drawGrid(surface: Surface, area: Area, edgeLevel: number): void {
  setLabelFont(surface)
  const milliseconds = waveformSeconds * 1000
  for (let time = 0; time <= milliseconds; time += timeStep) {
    const label = time === milliseconds ? `${time} ms` : String(time)
    drawVerticalLine(surface, area, area.left + (area.width * time) / milliseconds, label)
  }
  const scale = waveformScale(area.height, edgeLevel)
  // Full scale in place of the half if it is inside.
  const inner = edgeLevel > 1 ? 1 : edgeLevel / 2
  for (const level of [edgeLevel, inner, 0, -inner, -edgeLevel]) {
    drawHorizontalLine(surface, area, area.top + area.height / 2 - level * scale, formatNumber(level))
  }
}
