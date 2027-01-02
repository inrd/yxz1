import type { Cable, Graph, Instance, Place, Socket } from '../graph/graph'
import { inputNode, outputNode } from '../graph/graph'
import { isWholeGraph, parseGraphData } from './graph-library'

/** What needs no quotes. Params of machines in machines have dots in their names. */
const wordPattern = /^\w+(?:\.\w+)*$/
/** Text in quotes, as in JSON. */
const quoted = String.raw`"(?:[^"\\]|\\.)*"`
/** The parts of a line, which stand between spaces. */
const partPattern = new RegExp(`(?:${quoted}|[^\\s"])+`, 'gs')
const valuePattern = new RegExp(`^(${quoted}|[^\\s"=]+)=(.+)$`, 's')

/**
 * A graph as text for a link: a line for each module, for the two nodes and for each cable. It is much shorter
 * there than JSON, whose quotes and braces take three characters each.
 *
 *     clock Clock 0 0 noteLength="1/8" swing=0.15 +swing -width
 *     pluck "Lowpass Gate" 34 0
 *     in 0 66
 *     out 68 0
 *     clock.gate > pluck.level 0.5
 *     @1 clock swing=0.5
 *     @1 pluck
 *
 * The last two lines are the first snapshot, with the values of each module.
 * A `+` or a `-` in front of a param tells that Randomize changes it or not, where that is not as in the code of the machine.
 * In the same way, a `*` or a `~` tells that the param has a control for performing or not, where somebody chose that.
 * Links are out there for good, so this form can only grow.
 */
export function formatGraphText({ instances, cables, input, output, snapshots = [] }: Graph): string {
  return [
    ...instances.map(formatInstance),
    formatNode(inputNode, input),
    formatNode(outputNode, output),
    ...cables.map(({ from, to, amount }) => `${formatSocket(from)} > ${formatSocket(to)}${amount === undefined ? '' : ` ${amount}`}`),
    ...snapshots.flatMap((snapshot, i) => Object.entries(snapshot).map(([name, values]) => `@${i + 1} ${name}${formatValues(values)}`)),
  ].join('\n')
}

function formatInstance({ name, machine, x, y, values, randomize = {}, perform = {} }: Instance): string {
  const formatToggles = (toggles: Readonly<Record<string, boolean>>, on: string, off: string) => Object.entries(toggles).map(([param, isOn]) => ` ${isOn ? on : off}${formatWord(param)}`)
  const toggles = [...formatToggles(randomize, '+', '-'), ...formatToggles(perform, '*', '~')]
  return `${name} ${formatWord(machine)} ${x} ${y}${formatValues(values)}${toggles.join('')}`
}

/** JSON without spaces outside of quotes, so that a value is a single part. */
const formatValues = (values: Instance['values']) => Object.entries(values).map(([param, value]) => ` ${formatWord(param)}=${JSON.stringify(value)}`).join('')
const formatNode = (name: string, { x, y }: Place) => `${name} ${x} ${y}`
const formatSocket = ({ instance, port }: Socket) => `${instance}.${formatWord(port)}`
const formatWord = (text: string) => (wordPattern.test(text) ? text : JSON.stringify(text))

/**
 * The other way round. Never throws: what makes no sense is left out, as it can come from a later version, and
 * `isWhole` tells whether that was the case.
 */
export function parseGraphText(text: string): { graph: Graph; isWhole: boolean } {
  const instances: Instance[] = []
  const cables: Cable[] = []
  const nodes = new Map<string, Place>()
  const snapshots: Array<Record<string, Instance['values']>> = []
  let isWhole = true
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    const parts = line.match(partPattern) ?? []
    // Otherwise there is a quote without an end.
    let isRead = parts.join('') === removeSpaces(line)
    const [first = '', second = '', third = '', fourth = ''] = parts
    const snapshot = /^@([1-9]\d{0,2})$/.exec(first)
    if (snapshot) {
      const values = parts.slice(2).map(parseValue)
      // They follow each other, so a number that is missing has no lines.
      const index = Number(snapshot[1]) - 1
      if (index === snapshots.length) snapshots.push({})
      if (index === snapshots.length - 1) snapshots[index]![second] = collect(values)
      isRead &&= index === snapshots.length - 1 && !values.includes(null)
    } else if (second === '>') {
      const [from, to] = [parseSocket(first), parseSocket(third)]
      const amount = parseNumber(fourth)
      if (from && to) cables.push({ from, to, ...(amount !== null && { amount }) })
      isRead &&= from !== null && to !== null && parts.length <= (amount === null ? 3 : 4)
    } else if (parts.length === 3 && (first === inputNode || first === outputNode)) {
      const place = parsePlace(second, third)
      if (place) nodes.set(first, place)
      isRead &&= place !== null
    } else {
      const machine = parseWord(second)
      const place = parsePlace(third, fourth)
      const settings = parts.slice(4)
      const values = settings.filter((part) => !/^[+\-*~]/.test(part)).map(parseValue)
      const randomToggles = settings.filter((part) => /^[+-]/.test(part)).map((part) => parseToggle(part, '+'))
      const performToggles = settings.filter((part) => /^[*~]/.test(part)).map((part) => parseToggle(part, '*'))
      const toggles = [...randomToggles, ...performToggles]
      if (machine !== null && place) {
        instances.push({
          name: first,
          machine,
          ...place,
          values: collect(values),
          ...(randomToggles.length > 0 && { randomize: collect(randomToggles) }),
          ...(performToggles.length > 0 && { perform: collect(performToggles) }),
        })
      }
      isRead &&= machine !== null && place !== null && !values.includes(null) && !toggles.includes(null)
    }
    isWhole &&= isRead
  }
  const data = { instances, cables, ...(nodes.has(inputNode) && { input: nodes.get(inputNode) }), ...(nodes.has(outputNode) && { output: nodes.get(outputNode) }), ...(snapshots.length > 0 && { snapshots }) }
  // The same checks as for a file. It has a list of instances, so it is a graph.
  const { graph } = parseGraphData({ name: '', graph: data })!
  return { graph, isWhole: isWhole && isWholeGraph(data, graph) }
}

const collect = <T>(entries: ReadonlyArray<[string, T] | null>): Record<string, T> => Object.fromEntries(entries.filter((entry) => entry !== null))

/** What `parts` have of a line, to compare the two. */
const removeSpaces = (line: string) => line.replace(new RegExp(`(${quoted})|\\s+`, 'gs'), '$1')

/** The name of an instance has no dot, but that of a port can have some. */
function parseSocket(text: string): Socket | null {
  const [, instance, rest = ''] = /^(\w+)\.(.+)$/s.exec(text) ?? []
  const port = parseWord(rest)
  return instance === undefined || port === null ? null : { instance, port }
}

function parseValue(text: string): [name: string, value: unknown] | null {
  const [, word = '', json = ''] = valuePattern.exec(text) ?? []
  const name = parseWord(word)
  const value = parseJson(json)
  return name === null || value === undefined ? null : [name, value]
}

function parseToggle(text: string, on: string): [name: string, isOn: boolean] | null {
  const name = parseWord(text.slice(1))
  return name === null ? null : [name, text.startsWith(on)]
}

/** Null if it is neither a word nor text in quotes. */
function parseWord(text: string): string | null {
  if (wordPattern.test(text)) return text
  const value = text.startsWith('"') ? parseJson(text) : undefined
  return typeof value === 'string' ? value : null
}

function parsePlace(x: string, y: string): Place | null {
  const place = { x: parseNumber(x), y: parseNumber(y) }
  return place.x === null || place.y === null ? null : { x: place.x, y: place.y }
}

/** Null if it is not a finite number. */
function parseNumber(text: string): number | null {
  const value = Number(text)
  return text !== '' && Number.isFinite(value) ? value : null
}

/** Undefined if it is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
