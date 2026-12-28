import type { MachineInstance } from '../compiler/compile'
import { standardSources, type CodeSources } from './code-sources'
import type { DocName } from './doc-index'
import { isStandardMachine, readMachine, type MachineInfo } from './machine-info'
import { describeUsage, listEntryItems, type EntryItem } from './machine-usage'

/** In front of the name of a machine of the user, whose entry is only made when it is opened. It has a space, so it is no id of a heading. */
const ownPrefix = 'own machine '

/** The id by which the docs open the entry of a machine. Null if there is no such machine. The entries are all names in the docs. */
export function findMachineEntry(name: string, { machines }: Pick<CodeSources, 'machines'>, entries: readonly DocName[]): string | null {
  const code = machines.get(name)
  if (code === undefined) return null
  if (!isStandardMachine(name, code)) return `${ownPrefix}${name}`
  return entries.find((entry) => entry.kind === 'machine' && entry.name === name)?.id ?? null
}

/** The name of the machine of the user that an id stands for, or null. */
export function getOwnMachine(entryId: string): string | null {
  return entryId.startsWith(ownPrefix) ? entryId.slice(ownPrefix.length) : null
}

/**
 * What the code says about a param of a patch, going by its name there, as in "kick.decay". `readOwn` reads the code of
 * the patch itself, for its own params, and the sources are what that can use.
 */
export function findParamItem(name: string, instances: readonly MachineInstance[], readOwn: () => MachineInfo | null, sources: CodeSources): EntryItem {
  const dot = name.lastIndexOf('.')
  const instance = instances.find(({ path }) => path === name.slice(0, Math.max(dot, 0)))
  const info = dot < 0 ? readOwn() : instance ? readMachine(instance.machine, instance.isStandard ? standardSources : sources) : null
  const item = info ? listEntryItems(info).find(({ title }) => title === 'Params')?.items.find((param) => param.name === name.slice(dot + 1)) : undefined
  return { name, comment: item?.comment ?? '', details: item?.details ?? '' }
}

/** Shows what stands in backticks as code. All of it is plain text, because it can come from anyone. */
export function createRichText(text: string): Node[] {
  return text.split(/(`[^`]+`)/).filter((part) => part !== '').map((part) => {
    if (part.length < 3 || !part.startsWith('`') || !part.endsWith('`')) return new Text(part)
    const code = document.createElement('code')
    code.textContent = part.slice(1, -1)
    return code
  })
}

/** Creates an entry for a machine of the user, in the form of those in the docs, from the comments in its code. */
export function createMachineEntry(name: string, info: MachineInfo): HTMLElement {
  const entry = document.createElement('article')
  entry.className = 'own-machine'
  const title = document.createElement('h3')
  title.tabIndex = -1
  title.append(createText('code', name))
  const usage = document.createElement('p')
  usage.append(createText('code', describeUsage(name, info)))
  entry.append(title, createText('p', 'A machine of your own.'), usage, ...info.about.map((text) => createParagraph(text)))
  const lists = listEntryItems(info)
  for (const { title, items } of lists) entry.append(createText('p', `${title}:`), createList(items))
  if (!info.channels) entry.append(createText('p', 'It has errors, so its inputs, outputs and params are not known.'))
  if (info.about.length === 0 || lists.some(({ items }) => items.some(({ comment }) => comment === ''))) {
    const hint = document.createElement('p')
    const link = document.createElement('a')
    link.href = '#doc-app-help-for-a-machine-of-your-own'
    link.textContent = 'Comments in its code'
    hint.append(link, new Text(' add what is missing here.'))
    entry.append(hint)
  }
  return entry
}

function createList(items: readonly EntryItem[]): HTMLElement {
  const list = document.createElement('ul')
  list.append(...items.map(({ name, comment, details }) => {
    const item = document.createElement('li')
    item.append(createText('code', name))
    if (comment !== '') item.append(new Text(': '), ...createRichText(comment))
    if (details !== '') {
      const values = document.createElement('em')
      values.append(...createRichText(details))
      item.append(new Text(comment === '' ? ': ' : ' '), values)
    }
    return item
  }))
  return list
}

function createParagraph(text: string): HTMLElement {
  const paragraph = document.createElement('p')
  paragraph.append(...createRichText(text))
  return paragraph
}

function createText(tag: string, text: string): HTMLElement {
  const element = document.createElement(tag)
  element.textContent = text
  return element
}
