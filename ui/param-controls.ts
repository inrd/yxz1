import type { ButtonParam, ChoiceParam, ParamInfo, RangeParam } from '../runtime/abi'
import { getPosition } from '../runtime/params'
import { setUpKnob } from './knob'
import { createMatrixGrid } from './matrix-grid'
import { listAmounts, moveByKey, parseEntry, setAmounts, turnTo, type ParamValue, type ParamValuesByName, type ValueParam } from './param-values'
import { createSliderRow } from './slider-row'

/**
 * Fills the container with a control for each param, in place of what it held, or with a note if
 * there are none, which is `emptyNote`: a menu for one with choices, a row of sliders for a table, a grid for a
 * matrix, a button for a button, otherwise a knob and a number field. `onChange` gets every value the user sets, always one of the choices, or within the
 * range and on a step. `onButton` gets each press and release.
 */
export function showParamControls(
  container: HTMLElement,
  params: readonly ParamInfo[],
  values: ParamValuesByName,
  emptyNote: string,
  onChange: (param: ValueParam, value: ParamValue) => void,
  onButton: (param: ButtonParam, isHeld: boolean) => void,
): void {
  if (params.length === 0) {
    const note = document.createElement('p')
    note.className = 'empty'
    note.textContent = emptyNote
    container.replaceChildren(note)
    return
  }
  container.replaceChildren(
    ...params.map((param) => {
      if (param.isButton) return createButton(param, (isHeld) => onButton(param, isHeld))
      const value = values.get(param.name)!
      if (param.rows) return createMatrixGrid(param, listAmounts(param, value), (amounts) => onChange(param, setAmounts(param, value, amounts)))
      if (param.items) return createSliderRow(param, value as readonly number[], (values) => onChange(param, values))
      return param.choices
        ? createMenu(param, String(value), (value) => onChange(param, value))
        : createKnob(param, Number(value), (value) => onChange(param, value))
    }),
  )
}

function createButton(param: ButtonParam, onChange: (isHeld: boolean) => void): HTMLElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'push'
  button.textContent = param.name
  // For a name that is cut off.
  button.title = param.name

  function hold(isHeld: boolean): void {
    button.classList.toggle('held', isHeld)
    onChange(isHeld)
  }

  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    // So that the release arrives wherever the pointer is then.
    button.setPointerCapture(event.pointerId)
    hold(true)
  })
  // Also comes after a release, and when the pointer is taken away.
  button.addEventListener('lostpointercapture', () => hold(false))
  // A long touch would open one, and take the pointer away.
  button.addEventListener('contextmenu', (event) => event.preventDefault())
  button.addEventListener('keydown', (event) => {
    if (!isPushKey(event) || event.altKey || event.ctrlKey || event.metaKey) return
    // Otherwise there is a click too.
    event.preventDefault()
    if (!event.repeat) hold(true)
  })
  button.addEventListener('keyup', (event) => {
    if (!isPushKey(event)) return
    event.preventDefault()
    hold(false)
  })
  // The key may be released elsewhere.
  button.addEventListener('blur', () => hold(false))
  // One without a pointer or a key, as from a screen reader, has no length.
  button.addEventListener('click', ({ detail }) => {
    if (detail !== 0) return
    hold(true)
    hold(false)
  })
  return createControl(button)
}

function isPushKey({ key }: KeyboardEvent): boolean {
  return key === ' ' || key === 'Enter'
}

function createMenu(param: ChoiceParam, initial: string, onChange: (value: string) => void): HTMLElement {
  const menu = document.createElement('select')
  menu.id = `param-menu-${param.id}`
  menu.append(...param.choices.map((name) => new Option(name, name)))
  menu.value = initial
  const showTitle = () => (menu.title = menu.value)
  menu.addEventListener('input', () => {
    showTitle()
    onChange(menu.value)
  })
  showTitle()
  return createControl(createLabel(param, menu), menu)
}

function createKnob(param: RangeParam, initial: number, onChange: (value: number) => void): HTMLElement {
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
  return createControl(knob, createLabel(param, slider), field)
}

function createLabel({ name }: ParamInfo, input: HTMLElement): HTMLElement {
  const label = document.createElement('label')
  label.htmlFor = input.id
  label.textContent = name
  // For a name that is cut off, as with that of a choice.
  label.title = name
  return label
}

function createControl(...parts: HTMLElement[]): HTMLElement {
  const control = document.createElement('div')
  control.className = 'control'
  control.append(...parts)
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
