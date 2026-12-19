import { highlightCode } from '@lezer/highlight'
import languagePage from '../docs/language.md'
import { highlightStyle, language } from './language'

/** Fills the panel with the language documentation, and makes the button show and hide it. */
export function setUpDocPanel(panel: HTMLElement, button: HTMLButtonElement): void {
  panel.innerHTML = languagePage
  for (const code of panel.querySelectorAll<HTMLElement>('pre code')) highlight(code)
  button.addEventListener('click', () => {
    panel.hidden = !panel.hidden
    button.ariaExpanded = String(!panel.hidden)
  })
}

/** Colors an example like the editor does, which also adds the styles for it to the page. */
function highlight(element: HTMLElement): void {
  const code = element.textContent
  element.replaceChildren()
  highlightCode(
    code,
    language.parser.parse(code),
    highlightStyle,
    (text, style) => {
      if (!style) return element.append(text)
      const span = document.createElement('span')
      span.className = style
      span.textContent = text
      element.append(span)
    },
    () => element.append('\n'),
  )
}
