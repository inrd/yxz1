import type { SignalKind } from '../graph/connections'
import type { Place } from '../graph/graph'
import type { ScopeReader } from '../engine/scope-buffer'
import type { ParamInfo, RangeParam } from '../runtime/abi'
import type { Display } from './display'
import { createModuleKnob } from './module-knob'
import { breakName, moduleWidth, type LayoutControl, type LayoutPort, type ModuleLayout } from './module-layout'
import { showParamControls } from './param-controls'
import { getShortName } from './param-groups'
import { isScopeValue, type ParamValue, type ParamValuesByName } from './param-values'
import { createScopeView } from './scope-view'

export interface ModuleOptions {
  name: string
  /** The name of the machine. Empty for the nodes of the input and the output. */
  machine: string
  layout: ModuleLayout
  /** Why it has nothing to show, or null. */
  problem: string | null
  /** With one for each param that has any. */
  values: ParamValuesByName
  onValue: (param: string, value: ParamValue) => void
  onAmount: (param: string, amount: number) => void
  onButton: (param: string, isHeld: boolean) => void
  getScopes: () => ScopeReader | null
  getScopeChannel: (scope: string) => number | null
  /** Null if there is no code to edit. */
  editing: { title: string; edit: () => void } | null
  /** Null if it cannot be deleted. */
  onDelete: (() => void) | null
}

/** A cable that ends at a param. */
export interface ParamCable {
  param: string
  kind: SignalKind
  amount: number
}

export interface ModuleView {
  element: HTMLElement
  displays: readonly Display[]
  moveTo(corner: Place): void
  /** Shows the ports and the amounts of the params that have a cable, and only those. */
  showCables(cables: readonly ParamCable[]): void
  /** Puts a field in the place of the name. */
  startRenaming(options: RenamingOptions): void
  /** What a cable can be dropped on, to light it up. */
  findElement(port: string, isOutput: boolean): HTMLElement | undefined
}

const amountParam: RangeParam = { id: 0, name: 'amount', min: -1, max: 1, default: 0 }

export function createModule(options: ModuleOptions): ModuleView {
  const { name, machine, layout, problem, editing, onDelete } = options
  const element = document.createElement('section')
  element.className = 'patcher-module'
  if (layout.outputs[0]) element.classList.add(`gives-${layout.outputs[0].kind}`)
  element.ariaLabel = name
  element.style.width = `${moduleWidth}px`
  element.style.height = `${layout.height}px`
  const title = document.createElement('h3')
  const label = createText('b', name)
  title.append(label, createText('span', machine))
  title.title = machine === '' ? name : `${name}: ${machine}`
  if (editing) title.append(createTitleButton('Edit', `${editing.title} (E)`, `${editing.title}, for ${name}`, editing.edit))
  if (onDelete) title.append(createTitleButton('×', 'Delete', `Delete ${name}`, onDelete))
  element.append(title)
  if (problem !== null) {
    const note = createText('p', problem)
    note.className = 'module-problem'
    element.append(note)
  }

  const displays: Display[] = []
  const outputs = new Map(layout.outputs.map((port) => [port.name, createPort(port, true)]))
  const inputs = new Map(layout.inputs.map((port) => [port.name, createPort(port, false)]))
  const cells = new Map(layout.controls.map((control) => [control.param.name, createCell(control, options, displays)]))
  const headings = layout.headings.map(({ text, x, y }) => {
    const heading = createText('h4', text)
    placeAt(heading, { x, y })
    return heading
  })
  element.append(...outputs.values(), ...inputs.values(), ...headings, ...Array.from(cells.values(), ({ element }) => element))

  return {
    element,
    displays,
    moveTo(corner) {
      placeAt(element, corner)
    },
    showCables(cables) {
      for (const [param, cell] of cells) cell.showCable(cables.find((cable) => cable.param === param) ?? null)
    },
    startRenaming: (options) => openNameField(label, options),
    findElement: (port, isOutput) => (isOutput ? outputs.get(port) : (inputs.get(port) ?? cells.get(port)?.element)),
  }
}

function createTitleButton(text: string, title: string, label: string, onClick: () => void): HTMLElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'title-button'
  button.textContent = text
  button.title = title
  button.ariaLabel = label
  button.addEventListener('click', onClick)
  return button
}

interface RenamingOptions {
  /** Tells what is wrong with a name, or gives null. */
  findProblem: (name: string) => string | null
  rename: (name: string) => void
}

/** Enter and leaving the field apply the name, unless something is wrong with it, and Escape does not. */
function openNameField(label: HTMLElement, { findProblem, rename }: RenamingOptions): void {
  const field = document.createElement('input')
  field.type = 'text'
  field.className = 'name-field'
  field.value = label.textContent!
  field.ariaLabel = `New name of ${label.textContent}`
  field.autocomplete = 'off'
  field.spellcheck = false
  let isClosed = false
  function close(): void {
    // Removing it takes the focus away, which closes it again.
    if (isClosed) return
    isClosed = true
    const rack = field.closest<HTMLElement>('.rack')
    const hadFocus = document.activeElement === field
    field.replaceWith(label)
    if (hadFocus) rack?.focus({ preventScroll: true })
  }
  /** Closes the field first, because another name can replace the whole module. */
  function apply(name: string): void {
    close()
    if (name !== label.textContent) rename(name)
  }
  field.addEventListener('keydown', (event) => {
    event.stopPropagation()
    // Enter can also end the input of a character that takes several keys.
    if (event.isComposing) return
    if (event.key === 'Escape') return close()
    if (event.key !== 'Enter') return
    const { value } = field
    const problem = value === label.textContent ? null : findProblem(value)
    if (problem === null) return apply(value)
    field.setCustomValidity(problem)
    field.reportValidity()
  })
  field.addEventListener('input', () => field.setCustomValidity(''))
  field.addEventListener('blur', () => {
    // Also when the whole window loses the focus. Then the field keeps it.
    if (isClosed || document.activeElement === field) return
    const { value } = field
    if (value === label.textContent || findProblem(value) === null) apply(value)
    else close()
  })
  for (const type of ['pointerdown', 'dblclick'] as const) field.addEventListener(type, (event) => event.stopPropagation())
  label.replaceWith(field)
  field.focus()
  field.select()
}

function createPort({ name, kind, x, y }: LayoutPort, isOutput: boolean): HTMLElement {
  const port = createText('span', name)
  port.className = `port ${isOutput ? 'output' : 'input'} carries-${kind}`
  port.title = name
  placeAt(port, { x, y })
  return port
}

interface Cell {
  element: HTMLElement
  showCable(cable: ParamCable | null): void
}

function createCell(control: LayoutControl, options: ModuleOptions, displays: Display[]): Cell {
  const { param, kind, x, y, width, height, port } = control
  const element = document.createElement('div')
  element.className = `cell with-${kind}`
  element.classList.toggle('connectable', port !== null)
  placeAt(element, { x, y })
  element.style.width = `${width}px`
  element.style.height = `${height}px`
  if (kind === 'block') {
    element.append(createBlock(param, options, displays))
    return { element, showCable() {} }
  }
  const shortName = getShortName(param.name)
  const label = document.createElement('span')
  label.className = 'name'
  label.title = param.name
  const lines = breakName(shortName, width)
  /** What is pointed at, in the place of the name. */
  function showValue(value: number | null): void {
    label.textContent = value === null ? lines : String(value)
    label.classList.toggle('broken', value === null && lines !== shortName)
  }
  showValue(null)
  element.append(createCellControl(param, kind, options, showValue), label)

  let added: HTMLElement[] = []
  let shown: ParamCable | null = null
  function showCable(cable: ParamCable | null): void {
    // The amount is kept by its knob, so that nothing replaces that while it is turned.
    if (cable?.kind === shown?.kind && cable?.param === shown?.param) return
    shown = cable
    for (const part of added) part.remove()
    added = []
    element.classList.toggle('connected', cable !== null)
    if (!cable) return
    const socket = document.createElement('span')
    socket.className = `port input carries-${cable.kind}`
    added.push(socket)
    if (kind === 'knob' && param.name !== 'note') {
      const amount = createModuleKnob(amountParam, {
        label: `Amount of ${param.name}`,
        value: cable.amount,
        onChange: (value) => options.onAmount(param.name, value),
        onShow: showValue,
      })
      amount.classList.add('amount')
      added.push(amount)
    }
    element.append(...added)
  }
  return { element, showCable }
}

function createCellControl(param: ParamInfo, kind: LayoutControl['kind'], { values, onValue, onButton }: ModuleOptions, onShow: (value: number | null) => void): HTMLElement {
  const { name } = param
  if (kind === 'knob') {
    const range = param as RangeParam
    return createModuleKnob(range, { label: name, value: Number(values.get(name)), onChange: (value) => onValue(name, value), onShow })
  }
  if (param.choices) {
    const menu = document.createElement('select')
    menu.append(...param.choices.map((choice) => new Option(choice, choice)))
    menu.value = String(values.get(name))
    menu.ariaLabel = name
    menu.addEventListener('input', () => onValue(name, menu.value))
    return menu
  }
  const button = document.createElement('button')
  button.type = 'button'
  button.ariaLabel = name
  if (kind === 'switch') {
    button.className = 'light'
    button.ariaPressed = String(Number(values.get(name)) === 1)
    button.addEventListener('click', () => {
      const isOn = button.ariaPressed !== 'true'
      button.ariaPressed = String(isOn)
      onValue(name, Number(isOn))
    })
    return button
  }
  const hold = (isHeld: boolean) => {
    button.classList.toggle('held', isHeld)
    onButton(name, isHeld)
  }
  button.className = 'light'
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    button.setPointerCapture(event.pointerId)
    hold(true)
  })
  button.addEventListener('lostpointercapture', () => hold(false))
  return button
}

/** What needs the whole width, as the page shows it elsewhere. */
function createBlock(param: ParamInfo, { values, onValue, getScopes, getScopeChannel }: ModuleOptions, displays: Display[]): HTMLElement {
  if (param.isScope) {
    const value = values.get(param.name)
    const { control, display } = createScopeView(param, {
      value: isScopeValue(value) ? value : {},
      getReader: getScopes,
      getChannel: () => getScopeChannel(param.name),
      onChange: (value) => onValue(param.name, value),
    })
    displays.push(display)
    return control
  }
  const block = document.createElement('div')
  block.className = 'param-block'
  const current = new Map(values)
  showParamControls(block, { params: [param], groups: [] }, {
    values: current,
    emptyNote: '',
    onChange(param, value) {
      current.set(param.name, value)
      onValue(param.name, value)
    },
    onButton() {},
    isOpen: () => true,
    onToggle() {},
    selectedPoints: new Map(),
    getScopes,
  })
  return block
}

function createText(tag: string, text: string): HTMLElement {
  const element = document.createElement(tag)
  element.textContent = text
  return element
}

function placeAt(element: HTMLElement, { x, y }: Place): void {
  element.style.left = `${x}px`
  element.style.top = `${y}px`
}
