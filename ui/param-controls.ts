import type { ParamInfo } from '../runtime/abi'
import { getPosition } from '../runtime/params'
import { setUpKnob } from './knob'
import { moveByKey, parseEntry, turnTo, type ParamValuesByName } from './param-values'

/**
 * Fills the container with a knob and a number field for each param, in place
 * of what it held, or with a note if there are none. `onChange` gets every value the user sets, always within the range and on a step.
 */
export function showParamControls(
  container: HTMLElement,
  params: readonly ParamInfo[],
  values: ParamValuesByName,
  onChange: (param: ParamInfo, value: number) => void,
): void {
  if (params.length === 0) {
    const note = document.createElement('p')
    note.className = 'empty'
    note.textContent = 'This patch has no params'
    container.replaceChildren(note)
    return
  }
  container.replaceChildren(
    ...params.map((param) =>
      createParamControl(param, values.get(param.name) ?? param.default, (value) => onChange(param, value)),
    ),
  )
}

function createParamControl(param: ParamInfo, initial: number, onChange: (value: number) => void): HTMLElement {
  // Holds the position on the travel of the knob, not the value.
  const slider = createInput('range', 0, 1)
  slider.id = `param-slider-${param.id}`
  const knob = document.createElement('span')
  knob.className = 'knob'
  knob.append(slider)
  const drawKnob = setUpKnob(slider)
  const field = createInput('number', param.min, param.max)
  field.ariaLabel = `Value of ${param.name}`
  let value = initial

  function show(): void {
    slider.value = String(getPosition(param, value))
    drawKnob()
    showValue()
  }

  function showValue(): void {
    field.value = String(value)
    slider.ariaValueText = field.value
  }

  slider.addEventListener('input', () => {
    const previous = value
    value = turnTo(param, slider.valueAsNumber)
    // Without steps not the knob, so that it stays where it is held.
    if (param.step === undefined) showValue()
    else show()
    if (value !== previous) onChange(value)
  })
  slider.addEventListener('keydown', (event) => handleKey(event, value))
  // Not on every key, because what is typed passes through other values on the way.
  field.addEventListener('change', () => {
    const entry = parseEntry(param, field.value)
    if (entry !== null) value = entry
    // Also replaces an entry that was limited or is not a number.
    show()
    if (entry !== null) onChange(value)
  })
  field.addEventListener('keydown', (event) => {
    // The others move the cursor.
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') handleKey(event, parseEntry(param, field.value) ?? value)
  })

  function handleKey(event: KeyboardEvent, from: number): void {
    const next = event.altKey || event.ctrlKey || event.metaKey ? null : moveByKey(param, from, event.key)
    if (next === null) return
    event.preventDefault()
    const previous = value
    value = next
    show()
    if (value !== previous) onChange(value)
  }

  show()
  const label = document.createElement('label')
  label.htmlFor = slider.id
  label.textContent = param.name
  // For a name that is cut off.
  label.title = param.name
  const control = document.createElement('div')
  control.className = 'control'
  control.append(knob, label, field)
  return control
}

function createInput(type: 'range' | 'number', min: number, max: number): HTMLInputElement {
  const input = document.createElement('input')
  input.type = type
  // Before the value, which a slider limits to its range.
  input.min = String(min)
  input.max = String(max)
  input.step = 'any'
  return input
}
