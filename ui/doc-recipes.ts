/**
 * Puts a button above each example of a page with recipes, which opens it as a patch. Each recipe
 * has one example, so the heading before it is a name for the patch.
 */
export function addOpenButtons(text: HTMLElement, onOpen: (name: string, code: string) => void): void {
  let name = ''
  for (const element of text.querySelectorAll<HTMLElement>('h3, pre')) {
    if (element.tagName === 'H3') name = element.textContent
    else addOpenButton(element, name, onOpen)
  }
}

function addOpenButton(example: HTMLElement, name: string, onOpen: (name: string, code: string) => void): void {
  const button = document.createElement('button')
  button.textContent = 'Open as new patch'
  button.ariaLabel = `Open as new patch: ${name}`
  button.addEventListener('click', ({ detail }) => {
    // The second click of a double click would add the same patch again.
    if (detail < 2) onOpen(name, example.textContent)
  })
  const recipe = document.createElement('div')
  recipe.className = 'doc-recipe'
  example.replaceWith(recipe)
  recipe.append(button, example)
}
