import { hasAmount, type SignalKind } from '../graph/connections'
import type { Place } from '../graph/graph'
import type { ScopeReader } from '../engine/scope-buffer'
import type { ParamInfo, RangeParam } from '../runtime/abi'
import type { Panel } from '../runtime/panels'
import type { AudioFiles } from './audio-files'
import type { Display } from './display'
import { createModuleKnob } from './module-knob'
import { fitName, moduleWidth, type LayoutControl, type LayoutPort, type ModuleLayout } from './module-layout'
import { openNameField, type NameFieldOptions } from './name-field'
import { showParamControls } from './param-controls'
import { getShortName } from './param-groups'
import { isScopeValue, type ParamValue, type ParamValuesByName } from './param-values'
import { setUpPush } from './push'
import { createRandomizeMenu, type RandomizeMenuOptions } from './randomize-menu'
import { createScopeView } from './scope-view'

export interface ModuleOptions {
  name: string
  /** The name of the machine. Empty for the nodes of the input and the output. */
  machine: string
  layout: ModuleLayout
  /** The color and the background are from it. Null for the look of the theme. */
  panel: Panel | null
  /** Why it has nothing to show, or null. */
  problem: string | null
  /** With one for each param that has any. */
  values: ParamValuesByName
  onValue: (param: string, value: ParamValue, isOwnStep?: boolean) => void
  onAmount: (param: string, amount: number) => void
  onButton: (param: string, isHeld: boolean) => void
  getScopes: () => ScopeReader | null
  getScopeChannel: (scope: string) => number | null
  audio: AudioFiles
  /** Null if there is no code to edit. */
  editing: { title: string; edit: () => void } | null
  /** Shows what the docs say about the machine. Null if it is not there. */
  onHelp: (() => void) | null
  /** Null if it has no params that this can change. */
  randomizing: (Omit<RandomizeMenuOptions, 'name'> & { randomize: () => void }) | null
  /** Called to pick another machine for it. Null if it cannot have one. */
  onReplace: (() => void) | null
  /** Null if it cannot be duplicated. */
  onDuplicate: (() => void) | null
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
  startRenaming(options: Omit<NameFieldOptions, 'returnFocus'>): void
  /** What a cable can be dropped on, to light it up. */
  findElement(port: string, isOutput: boolean): HTMLElement | undefined
}

const amountParam: RangeParam = { id: 0, name: 'amount', min: -1, max: 1, default: 0 }

const diceIcon = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="2.5" /><path d="M5.25 5.25h0M8 8h0M10.75 10.75h0" /></svg>'
const slidersIcon = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 4h5.5M11.5 4H14M2 12h2.5M8.5 12H14" /><circle cx="9.5" cy="4" r="2" /><circle cx="6.5" cy="12" r="2" /></svg>'
const swapIcon = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2 5.5h11M10 2.5l3 3-3 3M14 10.5H3M6 7.5l-3 3 3 3" /></svg>'
const copyIcon = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 2.5H4A1.5 1.5 0 0 0 2.5 4v6.5" /></svg>'

export function createModule(options: ModuleOptions): ModuleView {
  const { name, machine, layout, panel, problem, randomizing, editing, onHelp, onReplace, onDuplicate, onDelete } = options
  const values = new Map(options.values)
  const cellOptions: CellOptions = {
    ...options,
    values,
    displays: [],
    followers: [],
    onValue(param, value, isOwnStep) {
      values.set(param, value)
      options.onValue(param, value, isOwnStep)
      for (const follow of cellOptions.followers) follow()
    },
  }
  const element = document.createElement('section')
  element.className = 'patcher-module'
  if (layout.outputs[0]) element.classList.add(`gives-${layout.outputs[0].kind}`)
  if (panel) element.classList.add('with-panel')
  if (panel?.color) element.dataset.color = panel.color
  if (panel?.background) element.dataset.background = panel.background
  element.ariaLabel = name
  element.style.width = `${moduleWidth}px`
  element.style.height = `${layout.height}px`
  const title = document.createElement('h3')
  const label = createText('b', name)
  title.append(label, createText('span', machine))
  title.dataset.machine = machine
  const buttons = document.createElement('span')
  buttons.className = 'title-buttons'
  if (randomizing) {
    const menu = createRandomizeMenu(element, { name, ...randomizing })
    const menuButton = createTitleButton(slidersIcon, 'What Randomize changes', `What Randomize changes in ${name}`, () => {})
    menuButton.popoverTargetElement = menu
    buttons.append(createTitleButton(diceIcon, 'Randomize (R)', `Randomize ${name}`, randomizing.randomize), menuButton)
    element.append(menu)
  }
  if (onHelp) buttons.append(createTitleButton('?', 'Help (F1)', `Help for ${name}`, onHelp))
  if (editing) buttons.append(createTitleButton('Edit', `${editing.title} (E)`, `${editing.title}, for ${name}`, editing.edit))
  if (onReplace) buttons.append(createTitleButton(swapIcon, 'Replace with another machine (M)', `Replace the machine of ${name}`, onReplace))
  if (onDuplicate) buttons.append(createTitleButton(copyIcon, 'Duplicate (D)', `Duplicate ${name}`, onDuplicate))
  if (onDelete) buttons.append(createTitleButton('×', 'Delete', `Delete ${name}`, onDelete))
  if (buttons.hasChildNodes()) title.append(buttons)
  element.append(title)
  if (problem !== null) {
    const note = createText('p', problem)
    note.className = 'module-problem'
    element.append(note)
  }

  const outputs = new Map(layout.outputs.map((port) => [port.name, createPort(port, true)]))
  const inputs = new Map(layout.inputs.map((port) => [port.name, createPort(port, false)]))
  const cells = new Map(layout.controls.map((control) => [control.param.name, createCell(control, cellOptions)]))
  const headings = layout.headings.map(({ text, x, y }) => {
    const heading = createText('h4', text)
    placeAt(heading, { x, y })
    return heading
  })
  element.append(...outputs.values(), ...inputs.values(), ...headings, ...Array.from(cells.values(), ({ element }) => element))

  return {
    element,
    displays: cellOptions.displays,
    moveTo(corner) {
      placeAt(element, corner)
    },
    showCables(cables) {
      for (const [param, cell] of cells) cell.showCable(cables.find((cable) => cable.param === param) ?? null)
    },
    startRenaming: (options) => openNameField(label, { ...options, returnFocus: () => element.closest<HTMLElement>('.rack')?.focus({ preventScroll: true }) }),
    findElement: (port, isOutput) => (isOutput ? outputs.get(port) : (inputs.get(port) ?? cells.get(port)?.element)),
  }
}

/** `content` is a text or an icon. */
function createTitleButton(content: string, title: string, label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'title-button'
  if (content.startsWith('<svg')) button.innerHTML = content
  else button.textContent = content
  button.title = title
  button.ariaLabel = label
  button.addEventListener('click', onClick)
  return button
}

function createPort({ name, kind, x, y }: LayoutPort, isOutput: boolean): HTMLElement {
  const port = createText('span', name)
  port.className = `port ${isOutput ? 'output' : 'input'} carries-${kind}`
  port.dataset.port = `${isOutput ? 'out' : 'in'} ${name}`
  placeAt(port, { x, y })
  return port
}

interface CellOptions extends ModuleOptions {
  /** Those of the scopes, which each cell adds itself. */
  displays: Display[]
  /** Called after each new value. For what shows the values of other params. */
  followers: Array<() => void>
}

interface Cell {
  element: HTMLElement
  showCable(cable: ParamCable | null): void
}

function createCell(control: LayoutControl, options: CellOptions): Cell {
  const { param, kind, isBig, x, y, width, height, port } = control
  const element = document.createElement('div')
  element.className = `cell with-${kind}`
  element.classList.toggle('big', isBig)
  element.classList.toggle('connectable', port !== null)
  placeAt(element, { x, y })
  element.style.width = `${width}px`
  element.style.height = `${height}px`
  // The controls that need the whole width say it at their name.
  if (kind !== 'block') element.dataset.param = param.name
  if (kind === 'block') {
    element.append(createBlock(param, options))
    return { element, showCable() {} }
  }
  const shortName = getShortName(param.name)
  const label = document.createElement('span')
  label.className = 'name'
  const fitted = fitName(shortName, width)
  /** What is pointed at, in the place of the name. */
  function showValue(value: number | null): void {
    label.textContent = value === null ? fitted.text : String(value)
    label.classList.toggle('broken', value === null && fitted.text !== shortName)
    label.classList.toggle('small', value === null && fitted.isSmall)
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
    if (hasAmount(param)) {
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
  button.className = 'light'
  setUpPush(button, (isHeld) => onButton(name, isHeld))
  return button
}

/** What needs the whole width, as the page shows it elsewhere. */
function createBlock(param: ParamInfo, { values, onValue, getScopes, getScopeChannel, displays, followers, audio }: CellOptions): HTMLElement {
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
  const shown = showParamControls(block, { params: [param], groups: [] }, {
    values,
    emptyNote: '',
    onChange: (param, value, isOwnStep) => onValue(param.name, value, isOwnStep),
    onButton() {},
    isOpen: () => true,
    onToggle() {},
    selectedPoints: new Map(),
    getScopes,
    getScopeChannel,
    followers,
    audio,
  })
  displays.push(...shown)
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
