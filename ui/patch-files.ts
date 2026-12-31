import { isCurveValue, isFileListValue, isFileValue, isMatrixValue, isScopeValue, type CurveValue, type FileListValue, type FileValue, type MatrixValue, type ParamValue, type ParamValuesByName, type ScopeValue } from './param-values'
import { fileNameReplacements, replaceChars, restoreChars } from './download'
import { isWholeGraph, parseGraphData, type SavedGraph } from './graph-library'
import { parsePatchData, type PatchContent, type SavedPatch } from './patch-library'
import { version } from './version'

/** The content of a file to export. */
export interface PatchFile {
  name: string
  text: string
}

/** A patch or a machine from a file. The library gives it a free name. */
export type ImportedPatch = Omit<SavedPatch, 'id'>

export interface ImportedLib {
  name: string
  code: string
}

export type ImportedGraph = Omit<SavedGraph, 'id'>

/** The user's own machines and libs that go along with patches. */
export interface FileSources {
  machines: readonly ImportedPatch[]
  libs: readonly ImportedLib[]
}

export const noSources: FileSources = { machines: [], libs: [] }

export interface Import extends FileSources {
  patches: ImportedPatch[]
  graphs: ImportedGraph[]
  /** How many more of each the file has that make no sense. */
  skippedPatches: number
  skippedMachines: number
  skippedLibs: number
  skippedGraphs: number
  /** How many of the graphs had something in them that was left out. */
  incompleteGraphs: number
}

/** The entries of a file with everything, before they are checked. */
interface Backup {
  patches: unknown[]
  machines: unknown[]
  libs: unknown[]
  graphs: unknown[]
}

/** All that is saved in the browser, or a part of it. */
export interface SavedContents extends FileSources {
  patches: readonly ImportedPatch[]
  graphs: readonly ImportedGraph[]
}

const header = '// Param values:'
const headerPattern = /^[ \t]*\/\/[ \t]*param values:?[ \t]*$/i
/** A number, a choice in quotes, or a list of numbers in brackets, as the language writes them. The points of a curve are lists in such a list. The amounts of a matrix stand in braces, as do how a scope is shown and which audio file was picked. The name of a param of a machine has those of the instances in front, as in "kick.decay". */
const valuePattern = /^\s*\/\/\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*[=:]\s*(?:'([^']*)'|"([^"]*)"|\[((?:[^[\]]|\[[^[\]]*\])*)\]|\{([^}]*)\}|([^\s'";[\]{}]+))\s*;?\s*$/

/** The line above each machine and lib that follows a patch. Exact, so that no other comment is taken for one. */
const sectionPattern = /^\/\/ ={5} (Machine|Lib): (.*) ={5}$/

/** Marks the file with everything. It is older than the libs, the machines and the graphs, which such a file need not have. */
const backupFormat = 'yxz1 patches'

/**
 * A patch as a text file: the code as it is, followed by the positions of the knobs and sliders in comments.
 * They come after a line break of their own, which `parsePatchText` removes with them.
 */
export function formatPatchText({ code, params }: PatchContent): string {
  // Without positions, code that ends in such comments itself would lose them.
  if (params.size === 0 && !findValues(code)) return code
  const lines = Array.from(params, ([name, value]) => `// ${name} = ${formatValue(value)}`)
  return [code, header, ...lines, ''].join('\n')
}

/**
 * A patch as above, followed by a section for each machine and lib that it needs. A section starts after a
 * line break of its own, which `parsePatchFile` removes with its heading.
 */
export function formatPatchFile(patch: PatchContent, sources: FileSources): string {
  return [formatContent(patch), ...formatSections(sources)].join('\n')
}

/** The sections, for behind any text whose lines do not look like their headings. */
export function formatSections({ machines, libs }: FileSources): string[] {
  const formatSection = (kind: string, name: string, text: string) => `// ===== ${kind}: ${name} =====\n${text}`
  return [
    ...machines.map((machine) => formatSection('Machine', machine.name, formatContent(machine))),
    ...libs.map(({ name, code }) => formatSection('Lib', name, hideHeadings(code))),
  ]
}

const formatContent = ({ code, params }: PatchContent) => formatPatchText({ code: hideHeadings(code), params })

/** Code can have a comment that looks like the heading of a section, as after pasting a file. One more space makes it any other comment. */
function hideHeadings(code: string): string {
  return code.split('\n').map((line) => (sectionPattern.test(line.trimEnd()) ? line.replace('//', '// ') : line)).join('\n')
}

/** The other way round, also after somebody edited the file. */
export function parsePatchFile(text: string): { content: PatchContent; sources: FileSources } {
  const { text: patchText, sources } = parseSections(text)
  return { content: parsePatchText(patchText), sources }
}

/** Takes the sections off a text. */
export function parseSections(text: string): { text: string; sources: FileSources } {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const headings = lines.flatMap((line, i) => {
    const [, kind, name] = sectionPattern.exec(line.trimEnd()) ?? []
    return name === undefined ? [] : [{ line: i, kind, name }]
  })
  const sections = headings.map(({ line, kind, name }, i) => ({ kind, name, text: lines.slice(line + 1, headings[i + 1]?.line).join('\n') }))
  return {
    text: lines.slice(0, headings[0]?.line).join('\n'),
    sources: {
      machines: sections.filter(({ kind }) => kind === 'Machine').map(({ name, text }) => ({ name, ...parsePatchText(text) })),
      libs: sections.filter(({ kind }) => kind === 'Lib').map(({ name, text }) => ({ name, code: text })),
    },
  }
}

function formatValue(value: ParamValue): string {
  if (typeof value === 'string') return `'${value}'`
  if (isMatrixValue(value)) return `{ ${Object.entries(value).map(([key, amount]) => `${key}: ${amount}`).join(', ')} }`
  if (isScopeValue(value)) return `{ ${Object.entries(value).map(([key, setting]) => `${key}: ${setting}`).join(', ')} }`
  if (typeof value === 'number') return String(value)
  // The pattern above ends at the first brace.
  if (isFileValue(value)) return `{ audio: "${value.audio}", name: ${JSON.stringify(value.name).replaceAll('}', '\\u007d')} }`
  // Each as a single text, with the id in front.
  if (isFileListValue(value)) return `{ files: ${JSON.stringify(value.files.map(({ audio, name }) => `${audio} ${name}`)).replaceAll('}', '\\u007d')} }`
  return `[${value.map((item) => (typeof item === 'number' ? item : `[${item.join(', ')}]`)).join(', ')}]`
}

/**
 * The other way round, also after somebody edited the file. Lines among the positions that make no
 * sense are ignored. If there is code after them, they stay where they are as a part of the code.
 */
export function parsePatchText(text: string): PatchContent {
  const code = text.replace(/\r\n?/g, '\n')
  const values = findValues(code)
  if (!values) return { code, params: new Map() }
  return { code: values.isLast ? values.before : code, params: values.params }
}

/** Finds the last positions in a text. Null if it has none. */
function findValues(text: string): { before: string; params: ParamValuesByName; isLast: boolean } | null {
  const lines = text.split('\n')
  const start = lines.findLastIndex((line) => headerPattern.test(line))
  if (start < 0) return null
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.trim() !== '' && !line.trimStart().startsWith('//'))
  const params = new Map<string, ParamValue>()
  for (const line of end < 0 ? rest : rest.slice(0, end)) {
    const [, name, single, double, list, amounts, number] = valuePattern.exec(line) ?? []
    if (name === undefined) continue
    const value = single ?? double ?? (list !== undefined ? (list.includes('[') ? parsePoints(list) : parseNumbers(list)) : amounts !== undefined ? (parseFileValue(amounts) ?? parseFileListValue(amounts) ?? parseScopeValue(amounts) ?? parseAmounts(amounts)) : parseNumber(number!))
    if (value !== null) params.set(name, value)
  }
  return { before: lines.slice(0, start).join('\n'), params, isLast: end < 0 }
}

/** Null if it is not a finite number. */
function parseNumber(text: string): number | null {
  const value = Number(text)
  return text.trim() !== '' && Number.isFinite(value) ? value : null
}

/** The numbers of a list, without its brackets. Null if one of them makes no sense. A comma can follow the last one. */
function parseNumbers(text: string): number[] | null {
  const numbers = text.replace(/,\s*$/, '').split(',').map(parseNumber)
  return numbers.every((number) => number !== null) ? numbers : null
}

/** The points of a curve, without the outer brackets. Null if they make no sense. A comma can follow the last one. */
function parsePoints(text: string): CurveValue | null {
  const [, inner] = /^\s*\[(.*)\]\s*,?\s*$/.exec(text) ?? []
  const points = inner?.split(/\]\s*,\s*\[/).map(parseNumbers)
  return isCurveValue(points) ? points : null
}

/** An audio file, without the braces. Null if it makes no sense. */
function parseFileValue(text: string): FileValue | null {
  const [, audio, name] = /^\s*audio\s*:\s*"(\w*)"\s*,\s*name\s*:\s*(".*")\s*,?\s*$/.exec(text) ?? []
  try {
    const value: unknown = name === undefined ? null : { audio, name: JSON.parse(name) }
    return isFileValue(value) ? value : null
  } catch {
    return null
  }
}

/** The audio files of a list, without the braces. Null if they make no sense. */
function parseFileListValue(text: string): FileListValue | null {
  const [, list] = /^\s*files\s*:\s*(\[.*\])\s*,?\s*$/.exec(text) ?? []
  try {
    const items: unknown = list === undefined ? null : JSON.parse(list)
    if (!Array.isArray(items)) return null
    const files = items.map((item) => /^(\w+) (.*)$/s.exec(String(item)) ?? []).map(([, audio, name]) => ({ audio, name }))
    const value: unknown = { files }
    return isFileListValue(value) ? value : null
  } catch {
    return null
  }
}

/** How a scope is shown, without the braces. Null if it makes no sense. A comma can follow the last setting. */
function parseScopeValue(text: string): ScopeValue | null {
  const entries = text.replace(/,\s*$/, '').split(',').map((entry) => {
    const [, key = '', setting = ''] = /^\s*(\w+)\s*:\s*(\S+)\s*$/.exec(entry) ?? []
    return [key, parseNumber(setting) ?? setting] as const
  })
  const value: unknown = Object.fromEntries(entries)
  return isScopeValue(value) ? value : null
}

/** The amounts of a matrix, without the braces, each behind the names of its row and its column. Null if one of them makes no sense. A comma can follow the last one. */
function parseAmounts(text: string): MatrixValue | null {
  const amounts = text.replace(/,\s*$/, '').split(',').map((entry) => {
    const [, row, column, number] = /^\s*(\w+)\s+(\w+)\s*:(.*)$/.exec(entry) ?? []
    const amount = parseNumber(number ?? '')
    return amount === null ? null : ([`${row} ${column}`, amount] as const)
  })
  return amounts.every((amount) => amount !== null) ? Object.fromEntries(amounts) : null
}

/** Any patches, machines, libs and graphs in one file, which keeps them exactly. */
function formatBackup({ patches, machines, libs, graphs }: SavedContents): string {
  const listContents = (patches: readonly ImportedPatch[]) => patches.map(({ name, code, params }) => ({ name, code, params: Object.fromEntries(params) }))
  const data = {
    format: backupFormat,
    // What wrote the file. Reading it does not depend on this.
    version,
    patches: listContents(patches),
    machines: listContents(machines),
    libs: libs.map(({ name, code }) => ({ name, code })),
    graphs: graphs.map(({ name, graph }) => ({ name, graph })),
  }
  return `${JSON.stringify(data, null, 2)}\n`
}

/** A file for a single patch, named after it, with the machines and libs that it needs. */
export function exportPatch(patch: SavedPatch, sources = noSources): PatchFile {
  return { name: `${replaceChars(patch.name, fileNameReplacements)}.txt`, text: formatPatchFile(patch, sources) }
}

/**
 * The same for a single graph. It is a backup with nothing else in it, so every version that has graphs can import it.
 */
export function exportGraph({ name, graph }: ImportedGraph, sources: FileSources): PatchFile {
  return { name: `${replaceChars(name, fileNameReplacements)}.json`, text: formatBackup({ patches: [], ...sources, graphs: [{ name, graph }] }) }
}

/** A file for all patches and graphs and the user's own machines and libs, named after the day. */
export function exportAll(contents: SavedContents, date: Date): PatchFile {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0'))
  return { name: `yxz1 backup ${day.join('-')}.json`, text: formatBackup(contents) }
}

/** Reads either kind of file. Throws with a message for the user if it is neither. */
export function importFile({ name, text }: PatchFile): Import {
  const backup = parseBackup(text)
  if (backup) {
    const [patches, machines, libs] = [backup.patches, backup.machines, backup.libs].map((entries) =>
      entries.map(parsePatchData).filter((entry) => entry !== null),
    ) as [ImportedPatch[], ImportedPatch[], ImportedPatch[]]
    const readGraphs = backup.graphs.map((data) => ({ data, graph: parseGraphData(data) }))
    const graphs = readGraphs.map(({ graph }) => graph).filter((graph) => graph !== null)
    return {
      patches,
      graphs,
      machines,
      libs: libs.map(({ name, code }) => ({ name, code })),
      skippedPatches: backup.patches.length - patches.length,
      skippedMachines: backup.machines.length - machines.length,
      skippedLibs: backup.libs.length - libs.length,
      skippedGraphs: backup.graphs.length - graphs.length,
      incompleteGraphs: readGraphs.filter(({ data, graph }) => graph && !isWholeGraph((data as { graph: unknown }).graph, graph.graph)).length,
    }
  }
  if (/\.json$/i.test(name)) throw new Error(`"${name}" is not a file with patches, or it is damaged`)
  // What takes the place of bytes that are not text.
  if (/[\0\ufffd]/.test(text)) throw new Error(`"${name}" is not a text file`)
  const patchName = restoreChars(name.normalize('NFC').replace(/\.txt$/i, ''))
  const { content, sources } = parsePatchFile(text)
  return { patches: [{ name: patchName, ...content }], ...sources, graphs: [], skippedPatches: 0, skippedMachines: 0, skippedLibs: 0, skippedGraphs: 0, incompleteGraphs: 0 }
}

/** Null if it is another kind of file. */
function parseBackup(text: string): Backup | null {
  try {
    const data: unknown = JSON.parse(text)
    const { format, patches, ...others } = data as Record<string, unknown>
    if (format !== backupFormat || !Array.isArray(patches)) return null
    const [machines, libs, graphs] = [others.machines, others.libs, others.graphs].map((entries): unknown[] => (Array.isArray(entries) ? entries : []))
    return { patches, machines: machines!, libs: libs!, graphs: graphs! }
  } catch {
    return null
  }
}
