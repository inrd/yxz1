import type { PatchSize } from '../compiler/compile'
import type { MemorySize } from '../engine/patch'
import { maxDelaySamples, maxFileSamples, maxScopes, maxTableItems } from '../runtime/abi'

/** How large a patch is, as far as it is known. */
export interface PatchUse {
  patch: PatchSize
  /** Of its audio files, both sides together. */
  audioSamples: number
  /** Null until it has started, because the lengths depend on the sample rate. */
  memory: MemorySize | null
  sampleRate: number
}

/** One of the things that a patch can have only so much of. */
export interface PatchLimit {
  name: string
  /** How much of it is used, where 1 is all. Above that, there is too much. Null if it is not known. */
  share: number | null
  /** What that is in its own unit. Empty if it has none. */
  detail: string
}

/** From these shares on, the page points out how little is left. */
const [raisedShare, highShare] = [0.75, 0.9]

export function listLimits({ patch, audioSamples, memory, sampleRate }: PatchUse): PatchLimit[] {
  const describeTime = (samples: number, max: number) => `${samples > max ? 'more than' : `${formatTime(samples / sampleRate)} of`} ${formatTime(max / sampleRate)} min`
  const describeMemory = (describe: (size: MemorySize) => string) => (memory ? describe(memory) : 'known once DSP is on')
  return [
    { name: 'Code', share: patch.code, detail: patch.code > 1 ? 'too much' : '' },
    { name: 'Scopes', share: patch.scopes / maxScopes, detail: patch.scopes > maxScopes ? `more than ${maxScopes}` : `${patch.scopes} of ${maxScopes}` },
    // Both sides count.
    { name: 'Audio files', share: audioSamples / maxFileSamples, detail: describeTime(audioSamples / 2, maxFileSamples / 2) },
    { name: 'Delays', share: memory && memory.delays / maxDelaySamples, detail: describeMemory(({ delays }) => describeTime(delays, maxDelaySamples)) },
    { name: 'Tables', share: memory && memory.tables / maxTableItems, detail: describeMemory(({ tables }) => (tables > maxTableItems ? `more than ${formatCount(maxTableItems)} items` : `${formatCount(tables)} of ${formatCount(maxTableItems)} items`)) },
  ]
}

/** The one that is reached first if the patch grows as it did so far. */
export function findFullest(limits: readonly PatchLimit[]): PatchLimit {
  return limits.reduce((fullest, limit) => ((limit.share ?? 0) > (fullest.share ?? 0) ? limit : fullest))
}

/** Never says 0% or 100% if it is only close to that. */
export function formatShare(share: number): string {
  if (share > 1) return '>100%'
  if (share === 0 || share === 1) return `${share * 100}%`
  return share < 0.01 ? '<1%' : `${Math.min(Math.round(share * 100), 99)}%`
}

export function getShareLevel(share: number): 'high' | 'raised' | '' {
  return share >= highShare ? 'high' : share >= raisedShare ? 'raised' : ''
}

function formatTime(seconds: number): string {
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

function formatCount(count: number): string {
  return count.toLocaleString('en-US')
}
