import type { EditorSettings } from './editor'
import { load, save } from './storage'

/** The text size without a setting, in pixels. */
const defaultTextSize = '13'

/** Connects the controls in the popover. `onChange` gets the saved settings right away, and then each change. */
export function setUpEditorSettings(popover: HTMLElement, onChange: (settings: EditorSettings) => void): void {
  const wrapBox = popover.querySelector<HTMLInputElement>('#wrap-lines')!
  const sizeSelect = popover.querySelector<HTMLSelectElement>('#text-size')!

  const apply = () => onChange({ wrapsLines: wrapBox.checked, textSize: Number(sizeSelect.value) })

  wrapBox.checked = load('wrapLines') === 'true'
  sizeSelect.value = load('textSize') ?? defaultTextSize
  // What was saved may not be among the sizes any more.
  if (sizeSelect.selectedIndex === -1) sizeSelect.value = defaultTextSize
  apply()

  wrapBox.addEventListener('change', () => {
    save('wrapLines', String(wrapBox.checked))
    apply()
  })
  sizeSelect.addEventListener('change', () => {
    save('textSize', sizeSelect.value)
    apply()
  })
}
