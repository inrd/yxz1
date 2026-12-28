import type { Graph } from '../graph/graph'

/** The steps that can be undone. Graphs share what is the same in them, so many of them take little room. */
const maxSteps = 500

/** What a graph was before each change, and what it was before each undo. */
export class GraphHistory {
  private undone: Graph[] = []
  private done: Graph[] = []
  private lastControl: string | null = null

  get canUndo(): boolean {
    return this.done.length > 0
  }

  get canRedo(): boolean {
    return this.undone.length > 0
  }

  /** Notes what the graph was before a change. All that one control does in a row is a single step. `control` is null for any other change. */
  add(before: Graph, control: string | null): void {
    this.undone = []
    if (control === null || control !== this.lastControl) this.done = [...this.done, before].slice(-maxSteps)
    this.lastControl = control
  }

  /** What the graph was before the last step. Undefined if there is none. */
  undo(current: Graph): Graph | undefined {
    return this.move(this.done, this.undone, current)
  }

  /** The other way round. */
  redo(current: Graph): Graph | undefined {
    return this.move(this.undone, this.done, current)
  }

  /** Changes every step in the same way. */
  map(change: (graph: Graph) => Graph): void {
    this.undone = this.undone.map(change)
    this.done = this.done.map(change)
  }

  clear(): void {
    this.undone = []
    this.done = []
    this.lastControl = null
  }

  private move(from: Graph[], to: Graph[], current: Graph): Graph | undefined {
    const graph = from.pop()
    if (!graph) return undefined
    to.push(current)
    this.lastControl = null
    return graph
  }
}
