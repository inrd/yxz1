import type { RangeParam } from '../runtime/abi'
import { getPosition } from '../runtime/params'
import { setUpKnob } from './knob'
import { moveByKey, turnTo } from './param-values'

export interface ModuleKnobOptions {
  label: string
  value: number
  onChange: (value: number) => void
  /** Gets the value while the knob is turned or pointed at, and null once it is not any more. */
  onShow: (value: number | null) => void
}

/** Creates a knob without a field. A double-click sets it back to its default. */
export function createModuleKnob(param: RangeParam, { label, value: initial, onChange, onShow }: ModuleKnobOptions): HTMLElement {
  let value = initial
  const slider = document.createElement('input')
  slider.type = 'range'
  // Holds the position on the travel, not the value.
  slider.min = '0'
  slider.max = '1'
  slider.step = 'any'
  slider.ariaLabel = label
  slider.value = String(getPosition(param, value))
  slider.ariaValueText = String(value)
  const knob = document.createElement('span')
  knob.className = 'knob'
  knob.append(slider)
  const draw = setUpKnob(slider)

  /** Without `isExact`, the knob stays where it is held, although its value is rounded. */
  function set(next: number, isExact: boolean): void {
    const previous = value
    value = next
    if (isExact) {
      slider.value = String(getPosition(param, value))
      draw()
    }
    slider.ariaValueText = String(value)
    onShow(value)
    if (value !== previous) onChange(value)
  }

  slider.addEventListener('input', () => set(turnTo(param, slider.valueAsNumber), param.step !== undefined))
  slider.addEventListener('keydown', (event) => {
    const next = event.altKey || event.ctrlKey || event.metaKey ? null : moveByKey(param, value, event.key)
    if (next === null) return
    event.preventDefault()
    set(next, true)
  })
  slider.addEventListener('dblclick', () => set(param.default, true))
  let isPointedAt = false
  slider.addEventListener('pointerenter', () => {
    isPointedAt = true
    onShow(value)
  })
  slider.addEventListener('pointerleave', () => {
    isPointedAt = false
    onShow(null)
  })
  slider.addEventListener('blur', () => {
    if (!isPointedAt) onShow(null)
  })
  return knob
}
