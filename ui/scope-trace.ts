import { readableBlocks, readableSamples, scopeBlockSize, type ScopeReader } from '../engine/scope-buffer'
import { findTrigger, roundUpLevel } from './signal-analysis'

/** How many points a trace has, whatever time it covers. */
export const pointCount = 240

/** Up to this time, each trace starts at the same place of a wave. Slower ones scroll. */
export const maxSweepSeconds = 0.1

/** How far back a sweep looks for a place to start, and how much of it shows what was before that place. */
const triggerSeconds = 0.05
const leadIn = 0.05

/** The points of a signal from left to right, each with the lowest and the highest value of its time. */
export interface Trace {
  /** Those before this one have no values yet. */
  first: number
  /** NaN, as in `highs`, if a value of that time is not finite. */
  lows: Float32Array
  highs: Float32Array
}

/** Reads what a scope shows of its signals, all of them at the same time. The first one decides where a sweep starts. */
export function readTraces(reader: ScopeReader, signals: readonly number[], seconds: number, sampleRate: number): Trace[] {
  const { position } = reader
  const length = Math.max(Math.round(seconds * sampleRate), 1)
  return seconds <= maxSweepSeconds ? readSweeps(reader, signals, position, length, sampleRate) : readScrolls(reader, signals, position, length)
}

function readSweeps(reader: ScopeReader, signals: readonly number[], position: number, wanted: number, sampleRate: number): Trace[] {
  const length = Math.min(wanted, readableSamples)
  const samples = signals.map((signal) => {
    const samples = new Float32Array(Math.min(length + Math.round(triggerSeconds * sampleRate), readableSamples))
    reader.readSamples(signal, position, samples)
    return samples
  })
  const total = samples[0]?.length ?? 0
  const written = Math.min(position, total)
  const lead = Math.round(length * leadIn)
  // What was before the first sample does not count as a part of the wave.
  const start = written < length ? total - length : Math.max(total - written + findTrigger(samples[0]!.subarray(total - written), length) - lead, total - written)
  return samples.map((samples) => createTrace(samples, samples, (point) => start + (point * length) / pointCount, total - written))
}

/** The time of each point always starts at the same samples, so that points only move and never change. */
function readScrolls(reader: ScopeReader, signals: readonly number[], position: number, length: number): Trace[] {
  // As soon as each point has at least one block, these are enough.
  const unit = length < pointCount * scopeBlockSize ? 1 : scopeBlockSize
  const size = length / unit / pointCount
  const written = Math.floor(position / unit)
  const lastPoint = Math.floor(written / size)
  const end = Math.floor(lastPoint * size)
  const count = Math.min(end - Math.floor((lastPoint - pointCount) * size), unit === 1 ? readableSamples : readableBlocks)
  return signals.map((signal) => {
    const lows = new Float32Array(count)
    const highs = unit === 1 ? lows : new Float32Array(count)
    if (unit === 1) reader.readSamples(signal, end, lows)
    else reader.readBlocks(signal, end, lows, highs)
    return createTrace(lows, highs, (point) => (lastPoint - pointCount + point) * size - (end - count), count - end)
  })
}

/** `getStart` tells where the time of a point starts. What is before `firstValue` was never written. */
function createTrace(lows: Float32Array, highs: Float32Array, getStart: (point: number) => number, firstValue: number): Trace {
  const trace: Trace = { first: 0, lows: new Float32Array(pointCount), highs: new Float32Array(pointCount) }
  for (let point = 0; point < pointCount; point++) {
    const start = Math.floor(getStart(point))
    const end = Math.max(Math.floor(getStart(point + 1)), start + 1)
    if (start < firstValue) {
      trace.first = point + 1
      continue
    }
    let low = Infinity
    let high = -Infinity
    for (let i = start; i < end && i < lows.length; i++) {
      // With NaN, both stay that.
      low = Math.min(low, lows[i]!)
      high = Math.max(high, highs[i]!)
    }
    const areFinite = Number.isFinite(low) && Number.isFinite(high)
    trace.lows[point] = areFinite ? low : NaN
    trace.highs[point] = areFinite ? high : NaN
  }
  return trace
}

export interface Range {
  min: number
  max: number
}

/** Below this, a signal counts as silent. */
const silentLevel = 1e-6

/** The part that the smaller side has to have of the larger one, to be shown once it is over. */
const minShare = 0.01

/** The range of a scope that follows its signals: it grows at once, and shrinks slowly. Starts at 0 if nothing is below, and ends there if nothing is above. */
export class AutoRange {
  private above = 0
  private below = 0
  private range: Range = { min: 0, max: 1 }

  /** Takes the time constant of shrinking, in seconds. */
  constructor(private readonly shrinkSeconds: number) {}

  update(traces: readonly Trace[], seconds: number): Range {
    let low = 0
    let high = 0
    for (const { first, lows, highs } of traces) {
      for (let i = first; i < pointCount; i++) {
        if (lows[i]! < low) low = lows[i]!
        if (highs[i]! > high) high = highs[i]!
      }
    }
    // In silence, nothing would be left to see of the range.
    if (Math.max(high, -low) < silentLevel) return this.range
    const decay = Math.exp(-seconds / this.shrinkSeconds)
    this.above = Math.max(high, this.above * decay)
    this.below = Math.max(-low, this.below * decay)
    // The samples are rounded to 32 bits, so 0.1 is a bit more than that.
    const level = roundUpLevel(Number(Math.max(this.above, this.below).toPrecision(6)))
    const hasBoth = (actual: number, kept: number, other: number) => actual > 0 || kept > other * minShare
    const isAbove = hasBoth(high, this.above, this.below)
    const isBelow = hasBoth(-low, this.below, this.above)
    this.range = { min: isBelow ? -level : 0, max: isAbove ? level : 0 }
    return this.range
  }
}
