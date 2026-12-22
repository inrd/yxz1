import type { EditorSettings } from './editor'
import { load, save } from './storage'

/** The text size without a setting, in pixels. */
const defaultTextSize = '13'

/** Connects the controls in the popover. `onChange` gets the saved settings right away, and then each change. */
export function setUpEditorSettings(popover: HTMLElement, onChange: (settings: EditorSettings) => void): void {
  const wrapBox = setUpBox('#wrap-lines', 'wrapLines')
  const bracketsBox = setUpBox('#close-brackets', 'closeBrackets')
  const tabBox = setUpBox('#indent-with-tab', 'indentWithTab')
  const sizeSelect = popover.querySelector<HTMLSelectElement>('#text-size')!

  sizeSelect.value = load('textSize') ?? defaultTextSize
  // What was saved may not be among the sizes any more.
  if (sizeSelect.selectedIndex === -1) sizeSelect.value = defaultTextSize
  sizeSelect.addEventListener('change', () => {
    save('textSize', sizeSelect.value)
    apply()
  })
  apply()

  /** A checkbox that is off at first. */
  function setUpBox(selector: string, key: 'wrapLines' | 'closeBrackets' | 'indentWithTab'): HTMLInputElement {
    const box = popover.querySelector<HTMLInputElement>(selector)!
    box.checked = load(key) === 'true'
    box.addEventListener('change', () => {
      save(key, String(box.checked))
      apply()
    })
    return box
  }

  function apply(): void {
    onChange({
      wrapsLines: wrapBox.checked,
      closesBrackets: bracketsBox.checked,
      indentsWithTab: tabBox.checked,
      textSize: Number(sizeSelect.value),
    })
  }
}
