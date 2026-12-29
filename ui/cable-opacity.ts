import { load, save } from './storage'

/** Connects the slider for the opacity of all cables on the canvas, in percent. A double-click sets it back to its default. */
export function setUpCableOpacity(slider: HTMLInputElement, canvas: HTMLElement): void {
  const saved = load('cableOpacity')
  // The slider limits it to its range, and takes its middle for what is no number.
  if (saved !== null && Number.isFinite(Number(saved))) slider.value = saved
  slider.addEventListener('input', () => {
    save('cableOpacity', slider.value)
    show()
  })
  slider.addEventListener('dblclick', () => {
    slider.value = slider.defaultValue
    slider.dispatchEvent(new Event('input'))
  })
  show()

  function show(): void {
    // The cable in the icon next to the slider fades too.
    for (const element of [canvas, slider.parentElement!]) element.style.setProperty('--cable-opacity', String(slider.valueAsNumber / 100))
    slider.ariaValueText = `${slider.value}%`
  }
}
