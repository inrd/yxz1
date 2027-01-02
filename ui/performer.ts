import type { FindMachine } from '../graph/connections'
import type { ChoiceParam, RangeParam } from '../runtime/abi'
import { getPosition, isToggle } from '../runtime/params'
import type { GraphPlayer } from './graph-player'
import { diceIcon } from './icons'
import { setUpKnob } from './knob'
import { moveByKey, turnTo, type ParamValue, type ParamValuesByName } from './param-values'
import { maxSnapshots, type Graph } from '../graph/graph'
import { listMorphedValues, removeSnapshot, storeSnapshot } from './snapshots'
import { listPerformChoices, listPerformedModules, setPerformed, type PerformChoices, type PerformedModule } from './performed-modules'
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
  /** Shows what can be chosen for each module in the place of the controls, or the controls again. */
  setChoosing(isOn: boolean): void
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
  const choiceList = document.createElement('div')
  choiceList.className = 'perform-choices'
  const page = document.createElement('div')
  page.className = 'performer-page'
  page.append(list, choiceList, note)
  const snapshotBar = document.createElement('div')
  snapshotBar.className = 'snapshots'
  snapshotBar.role = 'group'
  snapshotBar.ariaLabel = 'Snapshots'
  container.replaceChildren(snapshotBar, page)
  /** Where a graph is among its snapshots, if its values were set by them. An undo leads back to the same graphs, and so to these places. */
  const positions = new WeakMap<Graph, number>()
  /** Where the bar was last, for as long as the snapshots are the same. It stays there while other controls are turned. */
  let morph: { position: number; snapshots: Graph['snapshots'] } | null = null
  /** What the bar with the snapshots was made for. */
  let shownCount = -1
  let morphSlider: { input: HTMLInputElement; draw: () => void } | null = null
  let isChoosing = false
  let shown = new Map<string, ShownModule>()

  /** Keeps the elements that still fit, because a finger can be on one of them. */
  function update(): void {
    if (container.hidden) return
    list.hidden = isChoosing
    choiceList.hidden = !isChoosing
    showSnapshots()
    if (isChoosing) return showChoices()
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
    list.style.setProperty('--count', String(modules.reduce((sum, { params }) => sum + Math.max(params.length, 1), 0)))
    const elements = Array.from(next.values(), ({ element }) => element)
    // Putting them in again would take the focus and the fingers away.
    if (elements.length !== list.children.length || elements.some((element, i) => element !== list.children[i])) list.replaceChildren(...elements)
    showNote(modules.length > 0 ? '' : player.graph.instances.length > 0 ? 'No module has a control here. Choose some with the button above.' : 'Nothing to play here yet. Add machines in the patcher.')
  }

  /** Keeps the slider as long as the number of snapshots stays the same, because a finger can be on it. */
  function showSnapshots(): void {
    const { instances, snapshots } = player.graph
    const count = snapshots?.length ?? 0
    snapshotBar.hidden = isChoosing || instances.length === 0
    if (count !== shownCount) {
      shownCount = count
      const buttons = document.createElement('div')
      buttons.className = 'snapshot-buttons'
      buttons.append(...Array.from({ length: count }, (_, i) => createSnapshotButton(String(i + 1), `Go to snapshot ${i + 1}`, () => goTo(i, null))))
      if (count < maxSnapshots) {
        buttons.append(
          createSnapshotButton(count === 0 ? '+ Snapshot' : '+', 'Keep all values as they are now in a new snapshot', () => {
            player.change(storeSnapshot(player.graph))
            positions.set(player.graph, count)
            update()
          }),
        )
      }
      const slider = count > 1 ? createMorphSlider(count) : null
      morphSlider = slider
      snapshotBar.replaceChildren(buttons, ...(slider ? [slider.element] : []))
    }
    const exactPosition = positions.get(player.graph)
    if (exactPosition !== undefined) morph = { position: exactPosition, snapshots }
    else if (morph?.snapshots !== snapshots) morph = null
    const position = morph?.position ?? null
    for (const [i, button] of Array.from(snapshotBar.querySelectorAll<HTMLElement>('.snapshot-buttons > button')).entries()) {
      if (i < count) button.ariaPressed = String(exactPosition === i)
    }
    if (!morphSlider) return
    morphSlider.input.value = String((position ?? 0) / (count - 1))
    morphSlider.input.ariaValueText = position === null ? '' : String(Math.round(100 * (position + 1)) / 100)
    morphSlider.draw()
  }

  function createSnapshotButton(text: string, title: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = text
    button.title = title
    button.ariaLabel = title
    button.addEventListener('click', onClick)
    return button
  }

  /** Sets all values to a position among the snapshots. */
  function goTo(position: number, control: string | null): void {
    player.setAllValues(listMorphedValues(player.graph, findMachine, position), control)
    positions.set(player.graph, position)
    update()
  }

  /** A bar on which the snapshots stand next to each other, with all that is between them. */
  function createMorphSlider(count: number): { element: HTMLElement; input: HTMLInputElement; draw: () => void } {
    const input = document.createElement('input')
    input.type = 'range'
    input.min = '0'
    input.max = '1'
    input.step = 'any'
    input.ariaLabel = 'Morph between the snapshots'
    const element = document.createElement('div')
    element.className = 'performed-control performed-slider morph'
    element.append(
      ...Array.from({ length: count }, (_, i) => {
        const mark = document.createElement('span')
        mark.className = 'morph-mark'
        mark.style.left = `${(100 * i) / (count - 1)}%`
        mark.textContent = String(i + 1)
        return mark
      }),
      input,
    )
    input.addEventListener('input', () => goTo(snapTo(input.valueAsNumber * (count - 1)), 'morph'))
    return { element, input, draw: setUpKnob(input, 'across') }
  }

  function showNote(text: string): void {
    note.textContent = text
    note.hidden = text === ''
  }

  function showChoices(): void {
    const modules = listPerformChoices(player.graph, findMachine)
    const snapshots = player.graph.snapshots ?? []
    choiceList.replaceChildren(...modules.map(createChoices), ...(snapshots.length > 0 ? [createSnapshotChoices(snapshots.length)] : []))
    showNote(modules.length > 0 ? '' : 'There is nothing to choose yet. Add machines in the patcher.')
  }

  /** A module with a toggle for each param. */
  function createChoices({ name, panel, params }: PerformChoices): HTMLElement {
    const element = document.createElement('section')
    element.ariaLabel = `Controls of ${name}`
    if (panel?.color) element.dataset.color = panel.color
    const title = document.createElement('h3')
    title.textContent = name
    const toggles = params.map(({ param, isOn, isSet }) => {
      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.textContent = param.name
      toggle.ariaPressed = String(isOn && !isSet)
      toggle.disabled = isSet
      if (isSet) toggle.title = 'A cable sets it, so a control would change nothing'
      toggle.addEventListener('click', () => {
        const isNowOn = toggle.ariaPressed !== 'true'
        toggle.ariaPressed = String(isNowOn)
        // Nothing of it is in the code.
        player.change(setPerformed(player.graph, findMachine, name, param.name, isNowOn))
      })
      return toggle
    })
    element.append(title, ...toggles)
    return element
  }

  /** To change the snapshots where nobody does it by accident while performing. */
  function createSnapshotChoices(count: number): HTMLElement {
    const element = document.createElement('section')
    element.ariaLabel = 'Edit the snapshots'
    const title = document.createElement('h3')
    title.textContent = 'Snapshots'
    const change = (graph: Graph) => {
      player.change(graph)
      update()
    }
    const buttons = Array.from({ length: count }, (_, i) => [
      createSnapshotButton(`Replace ${i + 1}`, `Put the values as they are now into snapshot ${i + 1}`, () => change(storeSnapshot(player.graph, i))),
      createSnapshotButton(`Delete ${i + 1}`, `Delete snapshot ${i + 1}`, () => change(removeSnapshot(player.graph, i))),
    ])
    element.append(title, ...buttons.flat())
    return element
  }

  function createPerformedModule({ name, panel, params, values, canRandomize }: PerformedModule, source: string): ShownModule {
    const element = document.createElement('section')
    element.className = 'performed-module'
    element.ariaLabel = name
    if (panel?.color) element.dataset.color = panel.color
    element.style.gridRow = `span ${Math.max(params.length, 1)}`
    const column = document.createElement('div')
    column.className = 'performed-controls'
    const controls = new Map(params.map((param) => [param.name, createControl(name, param, values)]))
    if (controls.size === 0) {
      const title = document.createElement('div')
      title.className = 'performed-control'
      title.append(createLabel(name, ''))
      column.append(title)
    }
    column.append(...Array.from(controls.values(), ({ element }) => element))
    element.append(column)
    if (canRandomize) element.append(createDice(name))
    return { element, controls, source }
  }

  function createControl(module: string, param: PerformedModule['params'][number], values: ParamValuesByName): Control {
    const { name } = param
    const label = createLabel(module, name)
    if (param.choices) return createMenu(param, `${module} ${name}`, label, String(values.get(name)), (value) => player.setValue(module, name, value))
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

  return {
    update,
    setChoosing(isOn) {
      isChoosing = isOn
      update()
    },
  }
}

/** The name of the choice, which opens the menu of the browser. */
function createMenu(param: ChoiceParam, name: string, label: HTMLElement, initial: string, onChange: (value: string) => void): Control {
  const menu = document.createElement('select')
  menu.append(...param.choices.map((choice) => new Option(choice, choice)))
  menu.ariaLabel = name
  const output = document.createElement('span')
  output.className = 'performed-value'
  label.append(output)
  const element = document.createElement('div')
  element.className = 'performed-control performed-menu'
  element.append(label, menu)

  function show(value: string): void {
    menu.value = value
    output.textContent = value
  }

  menu.addEventListener('input', () => {
    show(menu.value)
    onChange(menu.value)
  })
  show(initial)
  return { element, show: (value) => show(String(value)) }
}

/** How close to a snapshot the bar reaches it, as a share of the way to the next one. Otherwise its exact values would be hard to hit. */
const snapReach = 0.02

function snapTo(position: number): number {
  const nearest = Math.round(position)
  return Math.abs(position - nearest) <= snapReach ? nearest : position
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
