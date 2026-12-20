import { hostChannels } from '../engine/messages'
import { readableLength, type SignalReader } from '../engine/signal-ring'
import { findTrigger, peakLevel } from './signal-analysis'

/** The time that the waveform shows, and how far back it looks for a place to start. */
const waveformSeconds = 0.02
const triggerSeconds = 0.05

/** The range of the meter in dB. It ends where the output is muted. */
const meterMin = -60
const meterMax = 12
/** How fast the meter falls, in dB per second. */
const meterFall = 30

/**
 * The waveform is zoomed so that its peak fits. These are the lowest and the
 * highest level that still fill the height. Beyond, samples are drawn at the edge.
 */
const minZoomLevel = 0.01
const maxZoomLevel = 4
/** The time constant of zooming in again after a peak, in seconds. */
const zoomInSeconds = 0.3

/** Heights in CSS pixels, from the bottom of the canvas. */
const scaleHeight = 12
const barHeight = 4
const barGap = 1
const meterHeight = scaleHeight + hostChannels * barHeight + (hostChannels - 1) * barGap
const waveformMargin = 4

export interface Visualizer {
  /** Shows a signal from now on. */
  start(signal: SignalReader, sampleRate: number): void
  /** Goes back to showing silence. */
  stop(): void
}

/** Draws the level and the waveform of a signal on a canvas, at the size that CSS gives it. */
export function createVisualizer(canvas: HTMLCanvasElement): Visualizer {
  const context = canvas.getContext('2d')!
  const styles = getComputedStyle(canvas)
  const color = (name: string) => styles.getPropertyValue(name)
  const channels = Array.from({ length: hostChannels }, () => ({
    samples: new Float32Array(readableLength),
    /** In dB, as the meter shows it. */
    level: -Infinity,
  }))
  let source: { signal: SignalReader; sampleRate: number } | undefined
  let frame = 0
  let lastTime = 0
  let lastPosition = 0
  /** The level at the edge of the waveform. */
  let zoomLevel = minZoomLevel
  let width = 0
  let height = 0

  function update(time: number): void {
    const { signal } = source!
    const seconds = Math.max(time - lastTime, 0) / 1000
    const position = signal.position
    const newSamples = Math.min((position - lastPosition) | 0, readableLength)
    for (const [index, channel] of channels.entries()) {
      signal.read(index, position, channel.samples)
      // All that was played since the last frame, so that no peak is missed.
      const level = 20 * Math.log10(peakLevel(channel.samples, readableLength - newSamples))
      const fallen = Math.min(channel.level, meterMax) - meterFall * seconds
      channel.level = Math.max(level, fallen)
    }
    lastTime = time
    lastPosition = position
    drawFrame(seconds)
    frame = requestAnimationFrame(update)
  }

  function drawFrame(seconds: number): void {
    context.clearRect(0, 0, width, height)
    drawWaveform(seconds)
    drawMeter()
  }

  function drawWaveform(seconds: number): void {
    const waveformHeight = height - meterHeight - waveformMargin
    const middle = waveformHeight / 2
    context.lineWidth = 1

    if (!source) {
      drawLevelLine(middle)
      return
    }

    const length = Math.round(waveformSeconds * source.sampleRate)
    const searchLength = Math.min(length + Math.round(triggerSeconds * source.sampleRate), readableLength)
    const recent = channels.map(({ samples }) => samples.subarray(-searchLength))
    const start = findTrigger(recent[0]!, length)
    const shown = recent.map((samples) => samples.subarray(start, start + length))

    const peak = Math.min(Math.max(...shown.map((samples) => peakLevel(samples))), maxZoomLevel)
    zoomLevel = Math.max(peak, minZoomLevel, zoomLevel * Math.exp(-seconds / zoomInSeconds))
    // Half a line less, so that the peaks are not cut off.
    const scale = (middle - 1) / zoomLevel

    drawLevelLine(middle)
    if (zoomLevel > 1) {
      drawLevelLine(middle - scale)
      drawLevelLine(middle + scale)
    }
    context.lineWidth = 1.5
    context.lineJoin = 'round'
    // The left channel is on top, and covers the right one if they are the same.
    for (const [index, name] of [[1, '--signal-right'], [0, '--signal-left']] as const) {
      drawSignal(shown[index]!, middle, scale, color(name))
    }
  }

  /** A horizontal line across the waveform. */
  function drawLevelLine(y: number): void {
    context.fillStyle = color('--graticule')
    context.fillRect(0, Math.round(y), width, 1)
  }

  function drawSignal(samples: Float32Array, middle: number, scale: number, stroke: string): void {
    const step = width / (samples.length - 1)
    const error = color('--error')
    // In red above full scale.
    const gradient = context.createLinearGradient(0, 0, 0, 2 * middle)
    const edge = Math.max((middle - scale) / (2 * middle), 0)
    gradient.addColorStop(edge, error)
    gradient.addColorStop(edge, stroke)
    gradient.addColorStop(1 - edge, stroke)
    gradient.addColorStop(1 - edge, error)

    context.beginPath()
    let drawing = false
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i]!
      if (Number.isNaN(sample)) {
        // A NaN has no place on the scale, so it fills the height. A bit wider, to leave no gap to the next.
        context.fillStyle = error
        context.fillRect(i * step, 0, step + 1, 2 * middle)
        drawing = false
        continue
      }
      const y = Math.min(Math.max(middle - sample * scale, 1), 2 * middle - 1)
      if (drawing) context.lineTo(i * step, y)
      else context.moveTo(i * step, y)
      drawing = true
    }
    context.strokeStyle = gradient
    context.stroke()
  }

  function drawMeter(): void {
    const top = height - meterHeight
    const x = (level: number) =>
      (width * (Math.min(Math.max(level, meterMin), meterMax) - meterMin)) / (meterMax - meterMin)
    const fullScale = x(0)
    for (const [index, { level }] of channels.entries()) {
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

  new ResizeObserver(() => {
    const ratio = devicePixelRatio
    width = canvas.clientWidth
    height = canvas.clientHeight
    // This also clears the canvas.
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    context.scale(ratio, ratio)
    drawFrame(0)
  }).observe(canvas, { box: 'device-pixel-content-box' })

  return {
    start(signal, sampleRate) {
      source = { signal, sampleRate }
      lastTime = performance.now()
      lastPosition = signal.position
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    },
    stop() {
      source = undefined
      cancelAnimationFrame(frame)
      for (const channel of channels) channel.level = -Infinity
      zoomLevel = minZoomLevel
      drawFrame(0)
    },
  }
}
