import type { ParamValue, ParamValuesByName } from './param-values'
import { parsePatchData, type PatchContent, type SavedPatch } from './patch-library'

/** The content of a file to export. */
export interface PatchFile {
  name: string
  text: string
}

/** A patch from a file. The library gives it a free name. */
export type ImportedPatch = Omit<SavedPatch, 'id'>

export interface Import {
  patches: ImportedPatch[]
  /** How many more the file has that make no sense. */
  skipped: number
}

const header = '// Param values:'
const headerPattern = /^[ \t]*\/\/[ \t]*param values:?[ \t]*$/i
/** A number, a choice in quotes, or a list of numbers in brackets, as the language writes them. */
const valuePattern = /^\s*\/\/\s*([A-Za-z_]\w*)\s*[=:]\s*(?:'([^']*)'|"([^"]*)"|\[([^\]]*)\]|([^\s'";[\]]+))\s*;?\s*$/

/** Marks the file with all patches. */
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

function formatValue(value: ParamValue): string {
  return typeof value === 'object' ? `[${value.join(', ')}]` : typeof value === 'string' ? `'${value}'` : String(value)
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
    const [, name, single, double, list, number] = valuePattern.exec(line) ?? []
    if (name === undefined) continue
    const value = single ?? double ?? (list === undefined ? parseNumber(number!) : parseNumbers(list))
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

/** All patches in one file, which keeps them exactly. */
export function formatBackup(patches: readonly SavedPatch[]): string {
  const data = patches.map(({ name, code, params }) => ({ name, code, params: Object.fromEntries(params) }))
  return `${JSON.stringify({ format: backupFormat, patches: data }, null, 2)}\n`
}

/** Characters that file names cannot have on some systems, and wide ones that look the same. */
const replacements = new Map(Array.from('/\\:*?"<>|', (char) => [char, String.fromCharCode(char.charCodeAt(0) + 0xfee0)]))
const originals = new Map(Array.from(replacements, ([original, replacement]) => [replacement, original]))

const replaceChars = (text: string, map: ReadonlyMap<string, string>) => Array.from(text, (char) => map.get(char) ?? char).join('')

/** A file for a single patch, named after it. */
export function exportPatch(patch: SavedPatch): PatchFile {
  return { name: `${replaceChars(patch.name, replacements)}.txt`, text: formatPatchText(patch) }
}

/** A file for all patches, named after the day. */
export function exportAll(patches: readonly SavedPatch[], date: Date): PatchFile {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0'))
  return { name: `yxz1 patches ${day.join('-')}.json`, text: formatBackup(patches) }
}

/** Reads either kind of file. Throws with a message for the user if it is neither. */
export function importFile({ name, text }: PatchFile): Import {
  const backup = parseBackup(text)
  if (backup) {
    const patches = backup.map(parsePatchData).filter((patch) => patch !== null)
    return { patches, skipped: backup.length - patches.length }
  }
  if (/\.json$/i.test(name)) throw new Error(`"${name}" is not a file with patches, or it is damaged`)
  // What takes the place of bytes that are not text.
  if (/[\0\ufffd]/.test(text)) throw new Error(`"${name}" is not a text file`)
  const patchName = replaceChars(name.normalize('NFC').replace(/\.txt$/i, ''), originals)
  return { patches: [{ name: patchName, ...parsePatchText(text) }], skipped: 0 }
}

/** The entries of a file with all patches. Null if it is another kind of file. */
function parseBackup(text: string): unknown[] | null {
  try {
    const data: unknown = JSON.parse(text)
    const { format, patches } = data as Record<string, unknown>
    return format === backupFormat && Array.isArray(patches) ? patches : null
  } catch {
    return null
  }
}
