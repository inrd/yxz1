/** The distance to drag for the whole range, in pixels. */
const dragDistance = 200

/** How much slower the value changes while Shift is held. */
export const fineFactor = 10

/**
 * Makes a range input work as a knob, which turns by dragging up and down. The
 * input must be inside a `.knob` element, which draws it. It keeps its keyboard
 * control and its `input` events. Returns a function to call after setting the
 * value from code, which redraws the knob.
 */
export function setUpKnob(input: HTMLInputElement): () => void {
  const knob = input.parentElement!
  const min = Number(input.min)
  const max = Number(input.max)
  /** From 0 to 1. Kept during a drag, because the input can round its value, or be set to another by what listens to it. */
  let position = 0
  let lastY = 0

  const getPosition = () => (input.valueAsNumber - min) / (max - min)
  const draw = () => knob.style.setProperty('--position', String(getPosition()))

  input.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    // Otherwise the value jumps to where a slider would have its thumb.
    event.preventDefault()
    input.focus({ preventScroll: true })
    input.setPointerCapture(event.pointerId)
    position = getPosition()
    lastY = event.clientY
  })
  input.addEventListener('pointermove', ({ pointerId, clientY, shiftKey }) => {
    if (!input.hasPointerCapture(pointerId)) return
    const step = (lastY - clientY) / dragDistance / (shiftKey ? fineFactor : 1)
    position = Math.min(Math.max(position + step, 0), 1)
    lastY = clientY
    const previous = input.value
    input.value = String(min + position * (max - min))
    if (input.value !== previous) input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  input.addEventListener('input', draw)

  draw()
  return draw
}
