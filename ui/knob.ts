/** The distance to drag for the whole range, in pixels. */
const dragDistance = 200

/** How much slower the value changes while Shift is held. */
export const fineFactor = 10

/**
 * Makes a range input work as a knob, which turns by dragging up and down, or with
 * `across` as a slider, which follows the pointer to the left and right. The
 * input must be inside an element that draws it, such as a `.knob`. It keeps its keyboard
 * control and its `input` events. Returns a function to call after setting the
 * value from code, which redraws the knob.
 */
export function setUpKnob(input: HTMLInputElement, direction: 'up' | 'across' = 'up'): () => void {
  const knob = input.parentElement!
  const min = Number(input.min)
  const max = Number(input.max)
  /** From 0 to 1. Kept during a drag, because the input can round its value, or be set to another by what listens to it. */
  let position = 0
  let last = 0

  const getPosition = () => (input.valueAsNumber - min) / (max - min)
  const locate = ({ clientX, clientY }: PointerEvent) => (direction === 'up' ? -clientY : clientX)
  const draw = () => knob.style.setProperty('--position', String(getPosition()))

  input.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    // Otherwise the value jumps to where a slider would have its thumb.
    event.preventDefault()
    input.focus({ preventScroll: true })
    input.setPointerCapture(event.pointerId)
    position = getPosition()
    last = locate(event)
  })
  input.addEventListener('pointermove', (event) => {
    if (!input.hasPointerCapture(event.pointerId)) return
    const distance = direction === 'up' ? dragDistance : knob.clientWidth
    const step = (locate(event) - last) / distance / (event.shiftKey ? fineFactor : 1)
    position = Math.min(Math.max(position + step, 0), 1)
    last = locate(event)
    const previous = input.value
    input.value = String(min + position * (max - min))
    if (input.value !== previous) input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  input.addEventListener('input', draw)

  draw()
  return draw
}
