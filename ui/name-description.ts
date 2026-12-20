import type { DocName } from './doc-index'

/** Shows how a name of the language is written, and what it is. */
export function createNameDescription({ name, usages, description }: DocName): HTMLElement {
  const element = createUsages(usages.length > 0 ? usages : [name])
  const text = document.createElement('p')
  text.textContent = description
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
