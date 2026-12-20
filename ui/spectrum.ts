import { hostChannels } from '../engine/messages'
import { createDisplay, type Display, type Surface } from './display'
import { drawHorizontalLine, drawVerticalLine, formatNumber, plotArea, setLabelFont } from './plot'
import { createSpectrumAnalyzer, frequencyPosition, highestLevel } from './spectrum-analysis'
import type { Area } from './waveform'

/** The samples in a spectrum. More separate low frequencies better, but react later. */
const blockSize = 2 ** 13

/** In Hz. */
const minFrequency = 20
const maxFrequency = 20000
const labeledFrequencies = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]

/** In dB. The top is where the output is muted. */
const minLevel = -96
const maxLevel = 12
const levelStep = 24

/** How fast the levels fall, in dB per second. */
const fall = 60

/** Shows the level of each frequency. */
export function createSpectrum(canvas: HTMLCanvasElement): Display {
  const analyze = createSpectrumAnalyzer(blockSize)
  const measured = new Float32Array(blockSize / 2 + 1)
  /** As they are shown, for each channel. */
  const shown = Array.from({ length: hostChannels }, () => new Float32Array(measured.length).fill(-Infinity))

  return createDisplay(canvas, (surface, frame) => {
    const area = plotArea(surface)
    drawGrid(surface, area)
    if (!frame) {
      for (const levels of shown) levels.fill(-Infinity)
      return
    }
    for (const [channel, levels] of shown.entries()) {
      analyze(frame.samples[channel]!.subarray(-blockSize), measured)
      for (let i = 0; i < levels.length; i++) {
        const fallen = Math.min(levels[i]!, maxLevel) - fall * frame.seconds
        // A NaN is shown, but does not stay.
        levels[i] = Number.isNaN(fallen) ? measured[i]! : Math.max(measured[i]!, fallen)
      }
    }
    const indexOfHertz = blockSize / frame.sampleRate
    // The left channel is on top, and covers the right one if they are the same.
    for (const [channel, name] of [[1, '--signal-right'], [0, '--signal-left']] as const) {
      drawSpectrum(surface, area, shown[channel]!, indexOfHertz, surface.color(name))
    }
  })
}

function levelY({ top, height }: Area, level: number): number {
  return top + (height * (maxLevel - Math.min(Math.max(level, minLevel), maxLevel))) / (maxLevel - minLevel)
}

function drawSpectrum(
  { context, color }: Surface,
  area: Area,
  levels: Float32Array,
  indexOfHertz: number,
  stroke: string,
): void {
  const { left, top, width, height } = area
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

  const indexAt = (x: number) => minFrequency * (maxFrequency / minFrequency) ** (x / width) * indexOfHertz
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

function drawGrid(surface: Surface, area: Area): void {
  setLabelFont(surface)
  for (const frequency of labeledFrequencies) {
    const x = area.left + area.width * frequencyPosition(frequency, minFrequency, maxFrequency)
    drawVerticalLine(surface, area, x, frequency < 1000 ? String(frequency) : `${frequency / 1000}k`)
  }
  for (let level = minLevel; level <= maxLevel; level += levelStep) {
    drawHorizontalLine(surface, area, levelY(area, level), formatNumber(level))
  }
}
