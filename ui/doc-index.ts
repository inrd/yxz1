import { creators, languageNames, languageValues } from '../compiler/language-names'
import { keywords } from '../compiler/lexer'
import type { DocHeading } from './doc-heading'

export type NameKind = 'keyword' | 'channel' | 'value' | 'function' | 'creator' | 'export'

/** A name of the language, as its entry in the reference describes it, or a function that a standard lib exports. */
export interface DocName {
  /** The id of the entry in the app. */
  id: string
  name: string
  kind: NameKind
  /** The title of the section that the entry is in, which is the name of the lib for what one exports. */
  group: string
  /** How it is written in code, with one item per form. Empty if that is just the name. */
  usages: readonly string[]
  /** A few words, without a period at the end. */
  description: string
  searchWords: readonly string[]
}

/** A section of a page about something else than single names, or a part of one. */
export interface DocTopic {
  id: string
  title: string
  /** The title of the page. */
  page: string
  /** The title of the section that it is a part of. Null if it is a section itself. */
  section: string | null
  searchWords: readonly string[]
}

export interface DocIndex {
  names: readonly DocName[]
  topics: readonly DocTopic[]
}

/** Creates the index from the headings of the reference, of the page about the standard libs and of the others, in the order that they have there. */
export function createDocIndex(
  reference: readonly DocHeading[],
  libs: readonly DocHeading[],
  pages: readonly (readonly DocHeading[])[],
): DocIndex {
  const names = [...listNames(reference, findKind), ...listNames(libs, () => 'export')]
  const topics: DocTopic[] = []
  let page = ''
  let section = ''
  // The parts of the libs are names already.
  for (const { id, depth, title, searchWords } of [...pages.flat(), ...libs.filter(({ depth }) => depth < 3)]) {
    if (depth === 1) page = title
    if (depth === 2) section = title
    if (depth > 1) topics.push({ id, title, page, section: depth === 2 ? null : section, searchWords })
  }
  return { names, topics }
}

/** The entries of a page, each with a name as its heading. */
function listNames(headings: readonly DocHeading[], findKind: (name: string) => NameKind): DocName[] {
  const names: DocName[] = []
  let group = ''
  for (const { id, depth, title, usages, summary, searchWords } of headings) {
    if (depth === 2) group = title
    if (depth === 3) names.push({ id, name: title, kind: findKind(title), group, usages, description: summary, searchWords })
  }
  return names
}

/** The names that code can use by themselves. What a lib exports can only be found in there. */
export function listLanguageNames({ names }: DocIndex): DocName[] {
  return names.filter(({ kind }) => kind !== 'export')
}

function findKind(name: string): NameKind {
  if (keywords.has(name)) return 'keyword'
  if (creators.has(name)) return 'creator'
  if (languageValues.has(name)) return 'value'
  if (name === 'in' || name === 'out') return 'channel'
  if (languageNames.has(name)) return 'function'
  throw new Error(`The reference has an entry for "${name}", which is not a name of the language`)
}

/**
 * Finds what matches every word of a text. Names come first, starting with those that begin with the
 * text, and then topics. Otherwise the order stays as it is.
 */
export function searchDocs({ names, topics }: DocIndex, text: string): DocIndex {
  // A hyphen between words is like a space, so that "low-pass" finds "lowpass" too. On its own, it is an operator.
  const words = text.toLowerCase().split(/\s+|(?<=\p{L})-/u).filter((word) => word !== '')
  return {
    names: rank(names, words, rankName),
    topics: rank(topics, words, rankTopic),
  }
}

/** The items that match every word, with the lowest ranks first. The worst match of an item counts. */
function rank<Item>(
  items: readonly Item[],
  words: readonly string[],
  rankItem: (item: Item, word: string) => number,
): Item[] {
  return items
    .map((item) => ({ item, rank: Math.max(0, ...words.map((word) => rankItem(item, word))) }))
    .filter(({ rank }) => rank < Infinity)
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item)
}

function rankName({ name, description, searchWords }: DocName, word: string): number {
  const lowerName = name.toLowerCase()
  if (lowerName === word) return 0
  if (lowerName.startsWith(word)) return 1
  if (searchWords.some((other) => other.toLowerCase() === word)) return 2
  if (lowerName.includes(word)) return 3
  if (searchWords.some((other) => hasWord(other, word))) return 4
  return hasWord(description, word) ? 5 : Infinity
}

function rankTopic({ title, searchWords }: DocTopic, word: string): number {
  const lowerTitle = title.toLowerCase()
  if (lowerTitle === word) return 0
  if (lowerTitle.startsWith(word)) return 1
  if (searchWords.some((other) => other.toLowerCase() === word)) return 2
  if (hasWord(title, word)) return 3
  return searchWords.some((other) => hasWord(other, word)) ? 4 : Infinity
}

/** Whether one of the words of a text starts with another text, which is in lower case. */
function hasWord(text: string, start: string): boolean {
  const lowerText = text.toLowerCase()
  for (let index = lowerText.indexOf(start); index >= 0; index = lowerText.indexOf(start, index + 1)) {
    if (index === 0 || !/[\p{L}\p{N}]/u.test(lowerText[index - 1]!)) return true
  }
  return false
}
