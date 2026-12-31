import type { ScopeReader } from '../engine/scope-buffer'
import type { CurveParam, FileParam, TableParam } from '../runtime/abi'
import type { Display } from './display'

export interface PlayheadSource {
  /** What the patch that plays writes. Null if there is nothing. */
  getReader: () => ScopeReader | null
  /** Which of its playheads it is, if that can be another one than in the param. Null if the patch that plays does not have it. */
  getChannel?: () => number | null
}

/** Calls `mark` with each new item of a table that plays, position at which a curve is read, or place in the audio files that plays. Null stands for none, as at rest. */
export function createPlayhead(param: TableParam | CurveParam | FileParam, mark: (place: number | null) => void, { getReader, getChannel = () => param.playhead ?? null }: PlayheadSource): Display {
  let shown: number | null = null
  return {
    show(frame) {
      const channel = frame ? getChannel() : null
      const place = channel === null ? -1 : (getReader()?.readPlayhead(channel) ?? -1)
      const next = place < 0 ? null : place
      if (next === shown) return
      shown = next
      mark(next)
    },
  }
}

/** Marks one of the elements of a table, which are given in the order of its items. */
export function createItemMarker(elements: readonly HTMLElement[]): (item: number | null) => void {
  let marked: HTMLElement | undefined
  return (item) => {
    marked?.classList.remove('playing')
    marked = item === null ? undefined : elements[item]
    marked?.classList.add('playing')
  }
}
