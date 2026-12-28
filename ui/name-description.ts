import type { DocName } from './doc-index'
import { createRichText } from './machine-help'

/** What describes a name: its entry in the docs, or what the code says about it. */
export interface Description extends Pick<DocName, 'name' | 'usages' | 'description'> {
  /** The id of the entry. Null without one. */
  id: string | null
}

/** Shows how a name is written, and what it is if that is known. */
export function createNameDescription({ name, usages, description }: Description): HTMLElement {
  const element = createUsages(usages.length > 0 ? usages : [name])
  if (description === '') return element
  const text = document.createElement('p')
  text.append(...createRichText(description))
  element.append(text)
  return element
}

/** Shows only how a name is written, with a line for each form. */
export function createUsages(usages: readonly string[]): HTMLElement {
  const element = document.createElement('div')
  element.className = 'name-description'
  for (const usage of usages) {
    const code = document.createElement('code')
    code.textContent = usage
    element.append(code)
  }
  return element
}
