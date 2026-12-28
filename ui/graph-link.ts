import type { Graph } from '../graph/graph'
import { formatGraphText, parseGraphText } from './graph-text'
import { formatSections, noSources, parseSections, type FileSources } from './patch-files'
import { formatLink, parseLink, type LinkSettings, type LinkSource } from './patch-link'

export interface GraphLink extends LinkSettings {
  graph: Graph
  /** Whether all of the graph could be read. If not, it may be from a later version. */
  isWhole: boolean
  /** The machines and libs that the graph needs, by the names that it uses. */
  sources: FileSources
}

/** A link that opens a graph. It has `graph` in the place of the `code` of a patch, and is otherwise the same. */
export function formatGraphLink(page: string, name: string, graph: Graph, source: LinkSource, tempo: number, sources = noSources): string {
  return formatLink(page, name, { key: 'graph', text: [formatGraphText(graph), ...formatSections(sources)].join('\n') }, source, tempo)
}

/** Reads the hash of an address. Null if it is not for a graph. Throws with a message for the user if the link is damaged. */
export function parseGraphLink(hash: string): GraphLink | null {
  const link = parseLink(hash)
  if (link?.key !== 'graph') return null
  const { text, sources } = parseSections(link.text)
  return { ...link.settings, ...parseGraphText(text), sources }
}

/** Whether two graphs have the same modules, places, values and cables. */
export function isSameGraph(a: Graph, b: Graph): boolean {
  return a === b || formatGraphText(a) === formatGraphText(b)
}
