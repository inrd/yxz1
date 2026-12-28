export interface NameFieldOptions {
  /** Tells what is wrong with a name, or gives null. */
  findProblem: (name: string) => string | null
  rename: (name: string) => void
  /** Called when the field goes away while it has the focus. */
  returnFocus: () => void
}

/** Puts a field in the place of a name. Enter and leaving the field apply the name, unless something is wrong with it, and Escape does not. */
export function openNameField(label: HTMLElement, { findProblem, rename, returnFocus }: NameFieldOptions): void {
  const field = document.createElement('input')
  field.type = 'text'
  field.className = 'name-field'
  field.value = label.textContent!
  field.ariaLabel = `New name of ${label.textContent}`
  field.autocomplete = 'off'
  field.spellcheck = false
  let isClosed = false
  function close(): void {
    // Removing it takes the focus away, which closes it again.
    if (isClosed) return
    isClosed = true
    const hadFocus = document.activeElement === field
    field.replaceWith(label)
    if (hadFocus) returnFocus()
  }
  /** Closes the field first, because another name can replace the whole module. */
  function apply(name: string): void {
    close()
    if (name !== label.textContent) rename(name)
  }
  field.addEventListener('keydown', (event) => {
    event.stopPropagation()
    // Enter can also end the input of a character that takes several keys.
    if (event.isComposing) return
    if (event.key === 'Escape') return close()
    if (event.key !== 'Enter') return
    // Otherwise it also adds a line to the code, if that has the focus next.
    event.preventDefault()
    const { value } = field
    const problem = value === label.textContent ? null : findProblem(value)
    if (problem === null) return apply(value)
    field.setCustomValidity(problem)
    field.reportValidity()
  })
  field.addEventListener('input', () => field.setCustomValidity(''))
  field.addEventListener('blur', () => {
    // Also when the whole window loses the focus. Then the field keeps it.
    if (isClosed || document.activeElement === field) return
    const { value } = field
    if (value === label.textContent || findProblem(value) === null) apply(value)
    else close()
  })
  for (const type of ['pointerdown', 'dblclick'] as const) field.addEventListener(type, (event) => event.stopPropagation())
  label.replaceWith(field)
  field.focus()
  field.select()
}
