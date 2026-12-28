import { parseSeed } from '../machines/pick-params'
import { formatPatchFile, formatPatchText, noSources, parsePatchFile, type FileSources } from './patch-files'
import type { PatchContent } from './patch-library'

/** The test source in a link. What is not there stays as it is on the page that opens the link. */
export interface LinkSource {
  /** A signal or a machine, as in the menu of the page, or `fileSource`. A link from a later version can have others. */
  name: string
  /** In Hz. */
  frequency?: number
  /** In dB. */
  level?: number
  /** What the result of a machine is generated from. */
  seed?: number
}

/** What a link says besides the patch or the graph itself. */
export interface LinkSettings {
  /** As it is in the link. The library makes it a possible one. */
  name: string
  /** Null if the link does not say what feeds the patch. */
  source: LinkSource | null
  /** In bpm, and not yet limited to what the page has. Undefined if the link does not say it. */
  tempo?: number
}

export interface PatchLink extends LinkSettings {
  content: PatchContent
  /** The machines and libs that the patch needs, by the names that it uses. */
  sources: FileSources
}

/** What a link opens: the text of a patch, or that of a graph. */
interface LinkText {
  key: 'code' | 'graph'
  text: string
}

/** Stands for an audio file, which a link cannot contain. */
export const fileSource = 'file'

/** From this length on, some programs through which people send links cut them off or refuse them. */
const safeLength = 2000

/** Some browsers do not open longer ones. */
const maxLength = 1_000_000

/** A link that opens a patch. The text is that of an exported file. */
export function formatPatchLink(page: string, name: string, content: PatchContent, source: LinkSource, tempo: number, sources = noSources): string {
  return formatLink(page, name, { key: 'code', text: formatPatchFile(content, sources) }, source, tempo)
}

/**
 * A link of either kind. Everything stands behind the `#`, so it is not sent to the server. `length` tells whether all of it has arrived, and stands in front of it, so
 * that it is still there if the end of the link is missing.
 *
 * Links are out there for good, and `docs/app.md` tells others how to make them, so each one that could
 * be made so far has to keep its meaning.
 */
export function formatLink(page: string, name: string, { key: textKey, text }: LinkText, source: LinkSource, tempo: number): string {
  const fields = new URLSearchParams({ name, source: source.name })
  for (const key of ['frequency', 'level', 'seed'] as const) {
    if (source[key] !== undefined) fields.set(key, String(source[key]))
  }
  fields.set('tempo', String(tempo))
  fields.set('length', String(text.length))
  fields.set(textKey, text)
  return `${page.replace(/#.*$/s, '')}#${fields}`
}

/** What to tell about the length of a link, as a sentence without a period. Null if it is fine. */
export function checkLinkLength(link: string, noun = 'patch'): { problem: string; canOpen: boolean } | null {
  if (link.length > maxLength) return { problem: `The ${noun} is too long for a link. Export it as a file instead`, canOpen: false }
  if (link.length <= safeLength) return null
  return { problem: `It is long, with ${link.length} characters, so some chat and mail programs may cut it off. A file from Export always works`, canOpen: true }
}

/** Reads the hash of an address. Null if it is not for a patch. Throws with a message for the user if the link is damaged. */
export function parsePatchLink(hash: string): PatchLink | null {
  const link = parseLink(hash)
  return link?.key === 'code' ? { ...link.settings, ...parsePatchFile(link.text) } : null
}

/** The same for a link of either kind. Null if it is none: the headings of the docs have ids without a `=`. */
export function parseLink(hash: string): (LinkText & { settings: LinkSettings }) | null {
  if (!hash.includes('=')) return null
  const fields = new URLSearchParams(hash.replace(/^#/, ''))
  const key = fields.has('graph') && !fields.has('code') ? 'graph' : 'code'
  const text = fields.get(key)
  const length = fields.get('length')
  // The end can also be missing in the middle of an encoded character.
  const isCutOff = /%(?![\da-f]{2})/i.test(hash) || (length !== null && Number(length) !== text?.length)
  if (text === null || isCutOff) {
    throw new Error('This link is incomplete. It may have been cut off on its way, so ask for it again, or for a file.')
  }
  // What takes the place of bytes that are not text.
  if (/[\0\ufffd]/.test(text)) throw new Error('This link is damaged, so it cannot be opened.')
  const sourceName = fields.get('source')
  const source: LinkSource | null = sourceName === null ? null : {
    name: sourceName,
    frequency: parseNumber(fields.get('frequency')),
    level: parseNumber(fields.get('level')),
    seed: parseSeed(fields.get('seed')) ?? undefined,
  }
  return { key, text, settings: { name: fields.get('name') ?? '', source, tempo: parseNumber(fields.get('tempo')) } }
}

/** Whether two patches have the same code and the same values. */
export function isSameContent(a: PatchContent, b: PatchContent): boolean {
  return a.code === b.code && formatPatchText(a) === formatPatchText(b)
}

/** Undefined if it is not a finite number. */
function parseNumber(text: string | null): number | undefined {
  const value = Number(text)
  return text !== null && text.trim() !== '' && Number.isFinite(value) ? value : undefined
}
