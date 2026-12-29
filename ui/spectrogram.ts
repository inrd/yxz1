import type { ScopeReader } from '../engine/scope-buffer'
import type { Surface } from './display'
import { drawHorizontalLine } from './plot'
import { createLevels, highestLevel, measureSpectrum, spectrumSize } from './spectrum-analysis'
import { formatFrequency, getFrequencyAt, getFrequencyPosition, minLevel } from './spectrum-plot'
import type { Area } from './waveform'

/** How many times it shows, whatever it covers. */
export const columnCount = 240

/** How many frequencies, in equal steps per octave. */
export const rowCount = 128

/** The colors of the signals, from the first one, which is at the top. */
const signalColors = ['--signal-left', '--signal-right'] as const

/** From this height on, in pixels, there is room for all of the labels. */
const fullHeight = 48

/** What a scope reads. */
export interface SpectrogramSource {
  reader: ScopeReader
  signals: readonly number[]
  sampleRate: number
}

/** The spectra of the latest times, in columns that come around again. Only the page has them, because the samples are gone too soon. */
export class SpectrogramHistory {
  /** For each signal its columns, each with a level per row, from low to high. It is 0 at the bottom of the scale, and 1 at full scale. NaN if a sample is not finite. */
  readonly shares: readonly Float32Array[]
  /** The number of the column that comes next. A number stands at its remainder. */
  next = 0
  private reader: ScopeReader | null = null
  private readonly samples = new Float32Array(spectrumSize)
  private readonly levels = createLevels()

  constructor(signals: number, private readonly seconds: number) {
    this.shares = Array.from({ length: signals }, () => new Float32Array(columnCount * rowCount))
  }

  /**
   * Adds the columns that are over since the last time, and tells how many have changed. There is a single spectrum for all of them, of the latest
   * samples. Those that it does not reach stay empty, because nobody looked at that time.
   */
  update({ reader, signals, sampleRate }: SpectrogramSource): number {
    const { position } = reader
    const columnSize = (this.seconds * sampleRate) / columnCount
    const next = Math.floor(position / columnSize)
    if (reader !== this.reader) {
      // Another patch, which starts anew.
      this.clear()
      this.reader = reader
      this.next = next
      return columnCount
    }
    const added = Math.min(next - this.next, columnCount)
    if (added <= 0) return 0
    const reached = Math.min(added, Math.ceil(spectrumSize / columnSize))
    for (const [i, shares] of this.shares.entries()) {
      for (let column = next - added; column < next - reached; column++) fillColumn(shares, column, 0)
      reader.readSamples(signals[i]!, position, this.samples)
      measureSpectrum(this.samples, this.levels)
      const first = (next - reached) % columnCount
      this.measure(shares.subarray(first * rowCount, (first + 1) * rowCount), sampleRate)
      for (let column = next - reached + 1; column < next; column++) shares.copyWithin((column % columnCount) * rowCount, first * rowCount, (first + 1) * rowCount)
    }
    this.next = next
    return added
  }

  clear(): void {
    this.reader = null
    for (const shares of this.shares) shares.fill(0)
  }

  private measure(target: Float32Array, sampleRate: number): void {
    const { levels } = this
    const indexOfHertz = spectrumSize / sampleRate
    for (let row = 0; row < rowCount; row++) {
      const level = highestLevel(levels, getFrequencyAt(row / rowCount) * indexOfHertz, getFrequencyAt((row + 1) / rowCount) * indexOfHertz)
      target[row] = Number.isNaN(levels[0]!) ? NaN : Math.max(1 - level / minLevel, 0)
    }
  }
}

function fillColumn(shares: Float32Array, column: number, share: number): void {
  const start = (column % columnCount) * rowCount
  shares.fill(share, start, start + rowCount)
}

/** Creates what draws the levels of all frequencies over some time, which moves to the left. Without a source, it is at rest. */
export function createSpectrogram(signals: number, seconds: number): (surface: Surface, area: Area, source: SpectrogramSource | null) => void {
  const history = new SpectrogramHistory(signals, seconds)
  /** The columns of each signal at the places that they have in the history, so that only the new ones have to be painted. */
  const pictures = history.shares.map(() => new OffscreenCanvas(columnCount, rowCount).getContext('2d')!)
  let paintedColors = ''

  function paint(count: number, { color }: Surface): void {
    const [error, ...colors] = ['--error', ...signalColors].map(color)
    const usedColors = [error, ...colors].join()
    // With another theme, all of them look different.
    const first = history.next - (usedColors === paintedColors ? count : columnCount)
    paintedColors = usedColors
    for (const [i, picture] of pictures.entries()) {
      for (let column = first; column < history.next; column++) {
        // It can start before the first one.
        paintColumn(picture, history.shares[i]!, (column + columnCount) % columnCount, colors[i]!, error!)
      }
    }
  }

  return (surface, area, source) => {
    if (source) paint(history.update(source), surface)
    else history.clear()
    const height = area.height / pictures.length
    const { context } = surface
    for (const [i, { canvas }] of pictures.entries()) {
      const part = { ...area, top: area.top + i * height, height: height - (i < pictures.length - 1 ? 2 : 0) }
      for (const frequency of part.height < fullHeight ? [100, 10000] : [100, 1000, 10000]) {
        drawHorizontalLine(surface, part, part.top + part.height * (1 - getFrequencyPosition(frequency)), formatFrequency(frequency))
      }
      if (!source) continue
      // From the oldest one to the end of the picture, and then from its start on.
      const oldest = history.next % columnCount
      const x = part.left + (part.width * (columnCount - oldest)) / columnCount
      context.drawImage(canvas, oldest, 0, columnCount - oldest, rowCount, part.left, part.top, x - part.left, part.height)
      if (oldest > 0) context.drawImage(canvas, 0, 0, oldest, rowCount, x, part.top, part.left + part.width - x, part.height)
    }
  }
}

/** The stronger the color, the higher the level. */
function paintColumn(picture: OffscreenCanvasRenderingContext2D, shares: Float32Array, column: number, color: string, error: string): void {
  picture.globalAlpha = 1
  picture.clearRect(column, 0, 1, rowCount)
  for (let row = 0; row < rowCount; row++) {
    const share = shares[column * rowCount + row]!
    if (share === 0) continue
    // In red above full scale, as in a spectrum, and where there is none to show, as in a waveform.
    const isError = !(share <= 1)
    picture.fillStyle = isError ? error : color
    // Squared, so that what is hardly heard does not look like much.
    picture.globalAlpha = isError ? 1 : share * share
    picture.fillRect(column, rowCount - 1 - row, 1, 1)
  }
}
