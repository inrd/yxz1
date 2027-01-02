import type { FindMachine } from '../graph/connections'
import type { RangeParam } from '../runtime/abi'
import { getPosition, isToggle } from '../runtime/params'
import type { GraphPlayer } from './graph-player'
import { diceIcon } from './icons'
import { setUpKnob } from './knob'
import { moveByKey, turnTo, type ParamValue, type ParamValuesByName } from './param-values'
import { listPerformedModules, type PerformedModule } from './performed-modules'
import { setUpPush } from './push'

export interface PerformerOptions {
  player: GraphPlayer
  findMachine: FindMachine
  onRecall: (isUndo: boolean) => void
  onError: (error: unknown) => void
}

export interface Performer {
  /** Shows the graph of the player with the values that it has now. Does nothing while the page is hidden. */
  update(): void
}

interface Control {
  element: HTMLElement
  show(value: ParamValue | undefined): void
}

interface ShownModule {
  element: HTMLElement
  controls: Map<string, Control>
  /** What it was made for. With anything else, it has to be made again. */
  source: string
}

/** Shows a graph as large controls for fingers, one or a few for each module, that several can hold at once. */
export function createPerformer(container: HTMLElement, { player, findMachine, onRecall, onError }: PerformerOptions): Performer {
  const list = document.createElement('div')
  list.className = 'performed-modules'
  const note = document.createElement('p')
  note.className = 'performer-note'
  note.textContent = 'Nothing to play here yet. Add machines in the patcher.'
  container.replaceChildren(list, note)
  let shown = new Map<string, ShownModule>()

  /** Keeps the elements that still fit, because a finger can be on one of them. */
  function update(): void {
    if (container.hidden) return
    const modules = listPerformedModules(player.graph, findMachine)
    const next = new Map<string, ShownModule>()
    for (const performed of modules) {
      const source = JSON.stringify([performed.params, performed.panel?.color, performed.canRandomize])
      const current = shown.get(performed.name)
      const module = current?.source === source ? current : createPerformedModule(performed, source)
      for (const [param, control] of module.controls) control.show(performed.values.get(param))
      next.set(performed.name, module)
    }
    shown = next
    list.style.setProperty('--count', String(next.size))
    const elements = Array.from(next.values(), ({ element }) => element)
    // Putting them in again would take the focus and the fingers away.
    if (elements.length !== list.children.length || elements.some((element, i) => element !== list.children[i])) list.replaceChildren(...elements)
    note.hidden = modules.length > 0
  }

  function createPerformedModule({ name, panel, params, values, canRandomize }: PerformedModule, source: string): ShownModule {
    const element = document.createElement('section')
    element.className = 'performed-module'
    element.ariaLabel = name
    if (panel?.color) element.dataset.color = panel.color
    const controls = new Map(params.map((param) => [param.name, createControl(name, param, values)]))
    if (controls.size === 0) {
      const title = document.createElement('div')
      title.className = 'performed-control'
      title.append(createLabel(name, ''))
      element.append(title)
    }
    element.append(...Array.from(controls.values(), ({ element }) => element))
    if (canRandomize) element.append(createDice(name))
    return { element, controls, source }
  }

  function createControl(module: string, param: PerformedModule['params'][number], values: ParamValuesByName): Control {
    const { name } = param
    const label = createLabel(module, name)
    if (!param.isButton && !isToggle(param)) return createSlider(param, `${module} ${name}`, label, Number(values.get(name)), (value) => player.setValue(module, name, value))
    const element = document.createElement('button')
    element.type = 'button'
    element.className = 'performed-control'
    element.append(label)
    if (param.isButton) {
      setUpPush(element, (isHeld) => player.setButton(module, name, isHeld))
      return { element, show() {} }
    }
    const show = (value: ParamValue | undefined) => void (element.ariaPressed = String(Number(value) === 1))
    element.addEventListener('click', () => {
      const value = Number(element.ariaPressed !== 'true')
      show(value)
      player.setValue(module, name, value)
    })
    return { element, show }
  }

  function createDice(module: string): HTMLElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'performed-dice'
    button.innerHTML = diceIcon
    button.title = `Randomize ${module}, by its own toggles`
    button.ariaLabel = `Randomize ${module}`
    button.addEventListener('click', () => {
      if (!player.randomize([module])) return
      update()
      // The code stays the same, so this only sends the values.
      player.compile().catch(onError)
    })
    return button
  }

  container.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase()
    if (!(event.ctrlKey || event.metaKey) || event.altKey || (key !== 'z' && key !== 'y')) return
    event.preventDefault()
    onRecall(key === 'z' && !event.shiftKey)
  })

  return { update }
}

/** A bar that is filled up to the value. Dragging moves that from where it is, so touching it never makes it jump. */
function createSlider(param: RangeParam, name: string, label: HTMLElement, initial: number, onChange: (value: number) => void): Control {
  let value = initial
  const input = document.createElement('input')
  input.type = 'range'
  // Holds the position on the travel, not the value.
  input.min = '0'
  input.max = '1'
  input.step = 'any'
  input.ariaLabel = name
  const output = document.createElement('span')
  output.className = 'performed-value'
  label.append(output)
  const element = document.createElement('div')
  element.className = 'performed-control performed-slider'
  element.append(label, input)
  const draw = setUpKnob(input, 'across')

  function showText(): void {
    output.textContent = String(value)
    input.ariaValueText = String(value)
  }

  function show(next: number): void {
    value = next
    input.value = String(getPosition(param, value))
    draw()
    showText()
  }

  input.addEventListener('input', () => {
    const next = turnTo(param, input.valueAsNumber)
    if (next === value) return
    // With steps, the bar shows the value that counts.
    if (param.step === undefined) {
      value = next
      showText()
    } else show(next)
    onChange(next)
  })
  input.addEventListener('keydown', (event) => {
    const next = event.altKey || event.ctrlKey || event.metaKey ? null : moveByKey(param, value, event.key)
    if (next === null) return
    event.preventDefault()
    if (next === value) return
    show(next)
    onChange(next)
  })
  show(initial)
  return { element, show: (value) => show(Number(value)) }
}

function createLabel(module: string, param: string): HTMLElement {
  const label = document.createElement('span')
  label.className = 'performed-label'
  const name = document.createElement('b')
  name.textContent = module
  const paramName = document.createElement('span')
  paramName.textContent = param
  label.append(name, paramName)
  return label
}
