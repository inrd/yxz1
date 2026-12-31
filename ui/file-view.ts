import { hostChannels } from '../engine/messages'
import { createDisplay, type Surface } from './display'
import { createOverview, findPeak, type Overview } from './file-overview'

/** About one for each pixel of a wide window. */
const maxParts = 2048

/** The playhead of a shorter file would only flicker. In seconds. */
const minPlayheadDuration = 1

/** The waveform is zoomed so that its peak fits, but not beyond these levels. */
const minZoomLevel = 0.01
const maxZoomLevel = 4

/** Between the channels and at the edges, in CSS pixels. */
const margin = 2

export interface FileView {
  /** Shows the whole waveform of a file, with one channel above the other. */
  show(audio: AudioBuffer): void
  /** Shows none. */
  clear(): void
  /** Takes the position in the file in seconds, or null if it does not play. */
  movePlayhead(position: number | null): void
}

/** The overviews of files that were shown, so that going back and forth between some is quick. */
const overviews = new WeakMap<AudioBuffer, readonly Overview[]>()

function getOverviews(audio: AudioBuffer): readonly Overview[] {
  const known = overviews.get(audio)
  if (known) return known
  // Any other channels are mixed into these.
  const count = Math.min(audio.numberOfChannels, hostChannels)
  const created = Array.from({ length: count }, (_, i) => createOverview(audio.getChannelData(i), maxParts))
  overviews.set(audio, created)
  return created
}

/** The waveform of an audio file, in an element that is hidden until there is one. A shorter one than `minDuration` shows no playhead. */
export function createFileView(element: HTMLElement, minDuration = minPlayheadDuration): FileView {
  const playhead = element.querySelector<HTMLElement>('.playhead')!
  let channels: readonly Overview[] = []
  let duration = 0

  const display = createDisplay(element.querySelector('canvas')!, (surface) => {
    const edgeLevel = Math.min(Math.max(findPeak(channels), minZoomLevel), maxZoomLevel)
    const height = (surface.height - margin * (channels.length + 1)) / channels.length
    for (const [index, overview] of channels.entries()) {
      const color = surface.color(index === 0 ? '--signal-left' : '--signal-right')
      drawOverview(surface, overview, margin + index * (height + margin), height, edgeLevel, color)
    }
  })

  return {
    show(audio) {
      channels = getOverviews(audio)
      duration = audio.duration
      element.hidden = false
      display.show()
    },
    clear() {
      channels = []
      duration = 0
      display.show()
    },
    movePlayhead(position) {
      playhead.hidden = position === null || duration < minDuration || duration === 0
      // An element of its own, so that the waveform is not drawn again each time.
      if (position !== null) playhead.style.left = `${(100 * position) / duration}%`
    },
  }
}

function drawOverview(
  { context, width }: Surface,
  { low, high }: Overview,
  top: number,
  height: number,
  edgeLevel: number,
  color: string,
): void {
  const step = width / Math.max(low.length - 1, 1)
  const y = (sample: number) => top + (height / 2) * (1 - Math.min(Math.max(sample / edgeLevel, -1), 1))
  context.beginPath()
  // Along the peaks, and back along the lowest samples.
  for (let i = 0; i < high.length; i++) context.lineTo(i * step, y(high[i]!))
  for (let i = low.length - 1; i >= 0; i--) context.lineTo(i * step, y(low[i]!))
  context.closePath()
  context.fillStyle = color
  context.fill()
  // The line keeps quiet and short files visible, whose area is empty.
  context.lineWidth = 1
  context.lineJoin = 'round'
  context.strokeStyle = color
  context.stroke()
}
