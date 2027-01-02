import { emptyGraph, parseGraph, type Graph, type Place } from '../graph/graph'
import { parseParamValues } from './patch-library'
import { parseSaved, SavedLibrary, type ContentType, type KeyValueStorage, type Saved, type SavedKind } from './saved-library'

/** What makes up a graph, apart from its name. */
export interface GraphContent {
  graph: Graph
}

export type SavedGraph = Saved<GraphContent>

export const graphKind: SavedKind = {
  noun: 'graph',
  plural: 'graphs',
  prefix: 'yxz1.graph.',
  defaultName: 'Graph',
  isNameInCode: false,
}

/** What a new one starts with: the two nodes, with room for a module between them. */
export const initialGraph: Graph = { ...emptyGraph, output: { x: 68, y: 0 } }

/** The furthest place that something can have, in steps of the grid. Without a limit, damaged data could make the canvas endless. */
const maxPlace = 10_000

const graphContent: ContentType<GraphContent> = {
  copy: ({ graph }) => ({ graph }),
  format: ({ graph }) => ({ graph }),
  parse: parseContent,
}

/** The graphs of the user. */
export class GraphLibrary extends SavedLibrary<GraphContent> {
  constructor(storage: KeyValueStorage | null) {
    super(storage, graphKind, graphContent)
  }
}

/** Checks data from outside. Null if it has no name or graph. What makes no sense in the graph is left out. */
export function parseGraphData(data: unknown): Omit<SavedGraph, 'id'> | null {
  return parseSaved(data, parseContent)
}

function parseContent({ graph: data }: Record<string, unknown>): GraphContent | null {
  const graph = parseGraph(data)
  if (!graph) return null
  const instances = graph.instances.map((instance) => ({ ...instance, ...tidyPlace(instance), values: Object.fromEntries(parseParamValues(instance.values)) }))
  const snapshots = graph.snapshots?.map((snapshot) => Object.fromEntries(Object.entries(snapshot).map(([name, values]) => [name, Object.fromEntries(parseParamValues(values))])))
  return { graph: { ...graph, instances, input: tidyPlace(graph.input), output: tidyPlace(graph.output), ...(snapshots && { snapshots }) } }
}

/** Whether a graph has all that is in the data that it was read from. Otherwise something in there makes no sense, or is from a later version. */
export function isWholeGraph(data: unknown, graph: Graph): boolean {
  return hasAll(graph, data)
}

function hasAll(value: unknown, data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return value === data
  if (typeof value !== 'object' || value === null || Array.isArray(value) !== Array.isArray(data)) return false
  // Something at the end of a list may be missing in the other one.
  if (Array.isArray(value) && Array.isArray(data) && value.length !== data.length) return false
  return Object.entries(data).every(([key, item]) => Object.hasOwn(value, key) && hasAll((value as Record<string, unknown>)[key], item))
}

function tidyPlace({ x, y }: Place): Place {
  const tidy = (value: number) => Math.min(Math.max(Math.round(value), 0), maxPlace)
  return { x: tidy(x), y: tidy(y) }
}
