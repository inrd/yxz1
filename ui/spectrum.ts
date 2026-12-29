import { hostChannels } from '../engine/messages'
import { createDisplay, type Display } from './display'
import { plotArea } from './plot'
import { SpectrumLevels } from './spectrum-analysis'
import { drawSpectrum, drawSpectrumGrid, type SpectrumLabels } from './spectrum-plot'

const labels: SpectrumLabels = {
  frequencies: [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000],
  levels: [-96, -72, -48, -24, 0],
}

/** Shows the level of each frequency. */
export function createSpectrum(canvas: HTMLCanvasElement): Display {
  const channels = Array.from({ length: hostChannels }, () => new SpectrumLevels())

  return createDisplay(canvas, (surface, frame) => {
    const area = plotArea(surface)
    drawSpectrumGrid(surface, area, labels)
    if (!frame) {
      for (const channel of channels) channel.clear()
      return
    }
    for (const [i, channel] of channels.entries()) channel.update(frame.samples[i]!, frame.seconds)
    // The left channel is on top, and covers the right one if they are the same.
    for (const [i, color] of [[1, '--signal-right'], [0, '--signal-left']] as const) {
      drawSpectrum(surface, area, channels[i]!.shown, frame.sampleRate, surface.color(color))
    }
  })
}
