import { scopeViews, type ScopeParam, type ScopeView } from '../runtime/abi'
import type { ScopeReader } from '../engine/scope-buffer'
import { createDisplay, type Display, type Frame, type Surface } from './display'
import { getShortName } from './param-groups'
import type { ScopeValue } from './param-values'
import { drawHorizontalLine, drawVerticalLine, formatNumber, plotArea, setLabelFont } from './plot'
import { formatSeconds, getShownSeconds, listRanges, listTimes, type RangeChoice } from './scope-settings'
import { AutoRange, maxSweepSeconds, pointCount, readTraces, type Range, type Trace } from './scope-trace'
import { createSpectrogram } from './spectrogram'
import { SpectrumLevels, spectrumSize } from './spectrum-analysis'
import { drawSpectrum, drawSpectrumGrid, type SpectrumLabels } from './spectrum-plot'
import type { Area } from './waveform'

/** Slow, so that the scale does not jump back and forth. */
const shrinkSeconds = 1

/** As many as fit into a module of the patcher. */
const spectrumLabels: SpectrumLabels = { frequencies: [20, 100, 1000, 10000], levels: [-96, -48, 0] }

/** Of the signals, from the last one to the first, which is on top. */
const layers = [[1, '--signal-right'], [0, '--signal-left']] as const

/** What a view draws. There is no reader at rest, and while nothing plays that has the scope. */
type Draw = (surface: Surface, area: Area, frame: Frame | undefined, reader: ScopeReader | null, signals: readonly number[]) => void

export interface ScopeViewOptions {
  value: ScopeValue
  /** What the patch that plays writes. Null if there is nothing. */
  getReader: () => ScopeReader | null
  onChange: (value: ScopeValue) => void
  /** The first of its channels, if that can be another one than in the param. Null if the patch that plays does not have it. */
  getChannel?: () => number | null
}

/** Creates a display for the signals of a scope, with menus for how it shows them. */
export function createScopeView(param: ScopeParam, { value, getReader, onChange, getChannel = () => param.channel }: ScopeViewOptions): { control: HTMLElement; display: Display } {
  const { name } = param
  const listSignals = (channel: number) => Array.from({ length: param.signals }, (_, i) => channel + i)
  let signals = listSignals(param.channel)
  let view = value.show ?? param.show
  let seconds = value.seconds ?? param.seconds
  const ranges = listRanges(param)
  const codeRange = ranges.find(({ isDefault }) => isDefault)!
  let range = ranges.find(({ range }) => range !== undefined && range === value.range) ?? codeRange
  let autoRange = new AutoRange(shrinkSeconds)

  const title = document.createElement('span')
  title.className = 'name'
  title.textContent = getShortName(name)
  title.dataset.param = name
  const canvas = document.createElement('canvas')
  canvas.role = 'img'
  canvas.ariaLabel = `Signals of ${name}`

  const display = createDisplay(canvas, (surface, frame) => {
    const area = plotArea(surface)
    const channel = getChannel()
    if (channel !== null && channel !== signals[0]) signals = listSignals(channel)
    const reader = frame && signals.length > 0 && channel !== null ? getReader() : null
    draw(surface, area, frame, reader, signals)
  })

  function createDraw(): Draw {
    if (view === 'wave') return drawWave
    if (view === 'spectrum') return createSpectra(param.signals)
    const drawSpectrogram = createSpectrogram(param.signals, getShownSeconds(seconds, view))
    return (surface, area, frame, reader, signals) => {
      drawTimes(surface, area, getShownSeconds(seconds, view), false)
      drawSpectrogram(surface, area, reader && { reader, signals, sampleRate: frame!.sampleRate })
    }
  }

  const drawWave: Draw = (surface, area, frame, reader, signals) => {
    const traces = reader ? readTraces(reader, signals, seconds, frame!.sampleRate) : []
    const { min, max } = range.edges ?? autoRange.update(traces, frame?.seconds ?? 0)
    drawGrid(surface, area, seconds, { min, max })
    for (const [index, color] of layers) {
      const trace = traces[index]
      if (trace) drawTrace(surface, area, trace, { min, max }, surface.color(color))
    }
  }

  /** Anew for each change, so that nothing is left of what was shown before. */
  let draw = createDraw()

  const viewMenu = createMenu('View', scopeViews.map((view) => [view, view]), view, (text) => {
    view = text as ScopeView
    draw = createDraw()
    fitMenus()
  })
  const timeMenu = createMenu('Time', [], '', (text) => {
    seconds = Number(text)
    draw = createDraw()
  })
  const rangeMenu = createMenu('Range', ranges.map(({ label }) => [label, label]), range.label, (text) => {
    range = ranges.find(({ label }) => label === text)!
    autoRange = new AutoRange(shrinkSeconds)
  })

  /** Hides the menus that mean nothing for the view. */
  function fitMenus(): void {
    timeMenu.replaceChildren(...listTimes(param, seconds, view).map((time) => new Option(formatSeconds(time), String(time))))
    timeMenu.value = String(getShownSeconds(seconds, view))
    timeMenu.hidden = view === 'spectrum'
    rangeMenu.hidden = view !== 'wave'
  }

  function createMenu(text: string, options: Array<[value: string, label: string]>, initial: string, change: (value: string) => void): HTMLSelectElement {
    const menu = document.createElement('select')
    menu.append(...options.map(([value, label]) => new Option(label, value)))
    menu.value = initial
    menu.ariaLabel = `${text} of ${name}`
    menu.title = text
    menu.addEventListener('input', () => {
      change(menu.value)
      onChange(getValue(param, view, seconds, range))
      // Without sound, no other frame follows.
      display.show()
    })
    return menu
  }

  const control = document.createElement('div')
  control.className = 'control scope'
  control.role = 'group'
  control.ariaLabel = name
  fitMenus()
  control.append(title, viewMenu, timeMenu, rangeMenu, canvas)
  return { control, display }
}

/**
 * Only what differs from the code, so that a change there still shows. That of a machine always has a time, because without
 * a value, a patch would take over again what is saved with the machine.
 */
function getValue(param: ScopeParam, view: ScopeView, seconds: number, { range, isDefault }: RangeChoice): ScopeValue {
  return { ...(view !== param.show && { show: view }), ...((seconds !== param.seconds || param.name.includes('.')) && { seconds }), ...(!isDefault && range !== undefined && { range }) }
}

/** Shows the level of each frequency, as the spectrum of the output does. */
function createSpectra(count: number): Draw {
  const spectra = Array.from({ length: count }, () => new SpectrumLevels())
  const samples = new Float32Array(spectrumSize)
  return (surface, area, frame, reader, signals) => {
    drawSpectrumGrid(surface, area, spectrumLabels)
    if (!reader) {
      for (const levels of spectra) levels.clear()
      return
    }
    const { position } = reader
    for (const [index, color] of layers) {
      const levels = spectra[index]
      if (!levels) continue
      reader.readSamples(signals[index]!, position, samples)
      levels.update(samples, frame!.seconds)
      drawSpectrum(surface, area, levels.shown, frame!.sampleRate, surface.color(color))
    }
  }
}

function drawGrid(surface: Surface, area: Area, seconds: number, { min, max }: Range): void {
  drawTimes(surface, area, seconds, seconds <= maxSweepSeconds)
  for (const level of [max, (min + max) / 2, min]) {
    drawHorizontalLine(surface, area, getY(area, level, { min, max }), formatNumber(Number(level.toPrecision(4))))
  }
}

function drawTimes(surface: Surface, area: Area, seconds: number, isSweep: boolean): void {
  setLabelFont(surface)
  for (let i = 0; i <= 4; i++) {
    // A sweep starts at 0, and what scrolls ends there.
    const time = (seconds * (isSweep ? i : 4 - i)) / 4
    const label = i % 2 === 1 ? '' : time === 0 ? '0' : `${isSweep ? '' : '−'}${formatSeconds(time)}`
    drawVerticalLine(surface, area, area.left + (area.width * i) / 4, label)
  }
}

/** Beyond the range, a value stands at the edge. Half a line less there, so that it is not cut off. */
function getY({ top, height }: Area, value: number, { min, max }: Range): number {
  const share = Math.min(Math.max((value - min) / (max - min), 0), 1)
  return top + 1 + (1 - share) * (height - 2)
}

function drawTrace({ context, color }: Surface, area: Area, { first, lows, highs }: Trace, range: Range, stroke: string): void {
  const step = area.width / pointCount
  context.beginPath()
  let last: number | null = null
  for (let i = first; i < pointCount; i++) {
    const x = area.left + i * step
    if (Number.isNaN(lows[i]!)) {
      // It has no place on the scale, so it fills the height. Up to a whole pixel, to leave no gap to the next.
      context.fillStyle = color('--error')
      const start = Math.floor(x)
      context.fillRect(start, area.top, Math.min(Math.ceil(x + step), area.left + area.width) - start, area.height)
      last = null
      continue
    }
    const [low, high] = [getY(area, lows[i]!, range), getY(area, highs[i]!, range)]
    // First the end that is nearer to where the line is. The other one is where the time of the point ends, so that
    // what only rises or falls has no stairs.
    const [from, to]: [number, number] = last !== null && Math.abs(last - high) < Math.abs(last - low) ? [high, low] : [low, high]
    if (last === null) context.moveTo(x, from)
    else context.lineTo(x, from)
    context.lineTo(x + step, to)
    last = to
  }
  context.lineWidth = 1.5
  context.lineJoin = 'round'
  context.strokeStyle = stroke
  context.stroke()
}
