import type { ScopeReader } from '../engine/scope-buffer'
import type { TableParam } from '../runtime/abi'
import type { Display } from './display'

export interface PlayheadSource {
  /** What the patch that plays writes. Null if there is nothing. */
  getReader: () => ScopeReader | null
  /** Which of its playheads it is, if that can be another one than in the param. Null if the patch that plays does not have it. */
  getChannel?: () => number | null
}

/** Marks the item of a table that plays, whose elements are given in their order. None is marked at rest. */
export function createPlayhead(param: TableParam, elements: readonly HTMLElement[], { getReader, getChannel = () => param.playhead ?? null }: PlayheadSource): Display {
  let shown = -1
  return {
    show(frame) {
      const channel = frame ? getChannel() : null
      const next = (channel === null ? null : getReader()?.readPlayhead(channel)) ?? -1
      if (next === shown) return
      elements[shown]?.classList.remove('playing')
      elements[next]?.classList.add('playing')
      shown = next
    },
  }
}
