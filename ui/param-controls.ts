import type { ParamInfo } from '../runtime/abi'
import { parseEntry, roundPosition, type ParamValuesByName } from './param-values'

/**
 * Fills the container with a slider and a number field for each param, in place
 * of what it held. `onChange` gets every value the user sets, always within the range.
 */
export function showParamControls(
  container: HTMLElement,
  params: readonly ParamInfo[],
  values: ParamValuesByName,
  onChange: (param: ParamInfo, value: number) => void,
): void {
  container.replaceChildren(
    ...params.map((param) =>
      createParamControl(param, values.get(param.name) ?? param.default, (value) => onChange(param, value)),
    ),
  )
}

function createParamControl(param: ParamInfo, initial: number, onChange: (value: number) => void): HTMLElement {
  const slider = createInput('range', param)
  const field = createInput('number', param)
  field.ariaLabel = `Value of ${param.name}`
  let value = initial

  function show(): void {
    slider.value = String(value)
    field.value = String(value)
  }

  slider.addEventListener('input', () => {
    value = roundPosition(param, slider.valueAsNumber)
    // Only the field, so that the slider stays where it is held.
    field.value = String(value)
    onChange(value)
  })
  // Not on every key, because what is typed passes through other values on the way.
  field.addEventListener('change', () => {
    const entry = parseEntry(param, field.value)
    if (entry !== null) value = entry
    // Also replaces an entry that was limited or is not a number.
    show()
    if (entry !== null) onChange(value)
  })

  show()
  const label = document.createElement('label')
  label.append(param.name, ' ', slider)
  const row = document.createElement('div')
  row.append(label, ' ', field)
  return row
}

function createInput(type: 'range' | 'number', { min, max }: ParamInfo): HTMLInputElement {
  const input = document.createElement('input')
  input.type = type
  // Before the value, which a slider limits to its range.
  input.min = String(min)
  input.max = String(max)
  input.step = 'any'
  return input
}
