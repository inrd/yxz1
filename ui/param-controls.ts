import type { MachineInstance } from '../compiler/compile'
import type { ButtonParam, ChoiceParam, CurveParam, FileParam, ParamInfo, RangeParam, TableParam } from '../runtime/abi'
import { getPosition, isToggle } from '../runtime/params'
import type { AudioFiles } from './audio-files'
import { createCurvePlot } from './curve-plot'
import { createFileControl } from './file-control'
import { createFileListControl } from './file-list-control'
import { setUpKnob } from './knob'
import { createMatrixGrid } from './matrix-grid'
import { getShortName, type ParamGroup, type ParamList } from './param-groups'
import { isFileListValue, isFileValue, isScopeValue, listAmounts, moveByKey, noFile, parseEntry, setAmounts, turnTo, type CurveValue, type ParamValue, type ParamValuesByName, type ValueParam } from './param-values'
import type { ScopeReader } from '../engine/scope-buffer'
import type { Display } from './display'
import { setUpPush } from './push'
import { createItemMarker, createPlayhead } from './playhead'
import { createScopeView } from './scope-view'
import { createSliderRow } from './slider-row'
import { createSwitch, createToggleRow } from './toggles'

export interface ParamControlOptions {
  /** Has to have each new value once `onChange` returns. */
  values: ParamValuesByName
  /** Shown if there are no params. */
  emptyNote: string
  /**
   * Gets every value the user sets, always one of the choices, or within the range and on a step. With `isOwnStep`, it is
   * a step of its own for the undo, and not one with those right before and after it.
   */
  onChange: (param: ValueParam, value: ParamValue, isOwnStep?: boolean) => void
  /** Gets each press and release. */
  onButton: (param: ButtonParam, isHeld: boolean) => void
  /** Whether the group of an instance is open, by its path. */
  isOpen: (path: string) => boolean
  onToggle: (path: string, isOpen: boolean) => void
  /** Called to show what the docs say about the machine of a group. */
  onHelp?: (instance: MachineInstance) => void
  /** The selected point of each curve, by the name of the param. Kept up to date here. */
  selectedPoints: Map<string, number>
  /** What an audio file can be picked from. */
  audio: AudioFiles
  /** What the scopes and the playheads of the patch that plays are given. Null if there is nothing. */
  getScopes: () => ScopeReader | null
  /** The first channel of a scope, or the playhead of a table or a curve, by the name of its param, if that can be another one than in the param. Null if it does not play. */
  getScopeChannel?: (scope: string) => number | null
  /** Gets a function for each control that shows the values of other params, to call after one is set by anything but these controls. */
  followers?: Array<() => void>
}

interface InnerOptions extends ParamControlOptions {
  /** Also called after each value that the user sets here. */
  followers: Array<() => void>
  /** Those of the scopes and the playheads. */
  displays: Display[]
}

/**
 * Fills the container with a control for each param, in place of what it held: a menu for one with choices, a row
 * of sliders for a table, a grid for a matrix, a plot for a curve, a display for a scope, a waveform for an audio file, a button for a button, otherwise a knob and a number
 * field. What can only be 0 or 1 is a switch instead, or a row or a grid of toggles. Those of a machine stand in a group
 * that opens and closes. Returns the displays, which have to be shown every frame.
 */
export function showParamControls(container: HTMLElement, list: ParamList, options: ParamControlOptions): Display[] {
  if (list.params.length === 0 && list.groups.length === 0) {
    const note = document.createElement('p')
    note.className = 'empty'
    note.textContent = options.emptyNote
    container.replaceChildren(note)
    return []
  }
  /** What shows the values of other params, and has to follow them. */
  const followers = options.followers ?? []
  const onChange: ParamControlOptions['onChange'] = (param, value, isOwnStep) => {
    options.onChange(param, value, isOwnStep)
    for (const follow of followers) follow()
  }
  const displays: Display[] = []
  container.replaceChildren(...createControls(list, { ...options, onChange, followers, displays }))
  return displays
}

function createControls({ params, groups }: ParamList, options: InnerOptions): HTMLElement[] {
  return [...params.map((param) => createParamControl(param, options)), ...groups.map((group) => createGroup(group, options))]
}

function createParamControl(param: ParamInfo, { values, onChange, onButton, selectedPoints, followers, getScopes, getScopeChannel, displays, audio }: InnerOptions): HTMLElement {
  const addPlayhead = (param: TableParam | CurveParam | FileParam, mark: (place: number | null) => void) => {
    if (param.playhead === undefined) return
    displays.push(createPlayhead(param, mark, { getReader: getScopes, getChannel: getScopeChannel && (() => getScopeChannel(param.name)) }))
  }
  if (param.isButton) return createButton(param, (isHeld) => onButton(param, isHeld))
  if (param.isScope) {
    const value = values.get(param.name)
    const { control, display } = createScopeView(param, {
      value: isScopeValue(value) ? value : {},
      getReader: getScopes,
      getChannel: getScopeChannel && (() => getScopeChannel(param.name)),
      onChange: (value) => onChange(param, value),
    })
    displays.push(display)
    return control
  }
  if (param.isFile) {
    const value = values.get(param.name)
    const change = (value: ParamValue) => onChange(param, value)
    const { control, markPlace } =
      param.count === undefined
        ? createFileControl(param, { value: isFileValue(value) ? value : noFile, audio, onChange: change })
        : createFileListControl(param, { value: isFileListValue(value) ? value : { files: [] }, audio, onChange: change })
    addPlayhead(param, markPlace)
    return control
  }
  const value = values.get(param.name)!
  if (param.rows) return createMatrixGrid(param, listAmounts(param, value), (amounts) => onChange(param, setAmounts(param, value, amounts)))
  if (param.points) {
    const { control, showMarks, showPlayhead } = createCurvePlot(param, {
      points: value as CurveValue,
      // The first one that can have a bend.
      selected: selectedPoints.get(param.name) ?? 1,
      onChange: (points) => onChange(param, points),
      onSelect: (index) => selectedPoints.set(param.name, index),
    })
    const { marks } = param
    if (marks) {
      const follow = () => showMarks(marks.map((name) => Number(values.get(name))))
      followers.push(follow)
      follow()
    }
    addPlayhead(param, showPlayhead)
    return control
  }
  if (param.items) {
    const createRow = param.items.every(isToggle) ? createToggleRow : createSliderRow
    const { control, cells } = createRow(param, value as readonly number[], (values, isFromMenu) => onChange(param, values, isFromMenu))
    addPlayhead(param, createItemMarker(cells))
    return control
  }
  if (param.choices) return createMenu(param, String(value), (value) => onChange(param, value))
  if (isToggle(param)) return createControl(createSwitch(param, Number(value), (value) => onChange(param, value)))
  return createKnob(param, Number(value), (value) => onChange(param, value))
}

/** The params of an instance and the groups of those that it uses, below a title that opens and closes them. */
function createGroup({ instance, ...list }: ParamGroup, options: InnerOptions): HTMLElement {
  const { path, machine } = instance
  const content = document.createElement('div')
  content.id = `param-group-${path}`
  content.className = 'param-grid'
  content.append(...createControls(list, options))
  const machineName = document.createElement('span')
  machineName.textContent = machine
  const title = document.createElement('button')
  title.type = 'button'
  title.className = 'toggle'
  title.setAttribute('aria-controls', content.id)
  title.append(new Text(path), new Text(' '), machineName)
  // For names that are cut off.
  title.title = `${path}: ${machine}`
  const heading = document.createElement('h3')
  heading.append(title)
  const { onHelp } = options
  if (onHelp) {
    const help = document.createElement('button')
    help.type = 'button'
    help.className = 'help-button'
    help.textContent = '?'
    help.title = 'Help'
    help.ariaLabel = `Help for ${machine}`
    help.addEventListener('click', () => onHelp(instance))
    heading.append(help)
  }

  function show(isOpen: boolean): void {
    title.ariaExpanded = String(isOpen)
    content.hidden = !isOpen
  }

  title.addEventListener('click', () => {
    const isOpen = content.hidden !== false
    show(isOpen)
    options.onToggle(path, isOpen)
  })
  show(options.isOpen(path))

  const group = document.createElement('div')
  group.className = 'param-group'
  group.role = 'group'
  group.ariaLabel = path
  group.append(heading, content)
  return group
}

function createButton(param: ButtonParam, onChange: (isHeld: boolean) => void): HTMLElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'push'
  button.textContent = getShortName(param.name)
  // For a name that is cut off, or without that of its instance.
  button.dataset.param = param.name

  setUpPush(button, onChange)
  return createControl(button)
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
  label.textContent = getShortName(name)
  // For a name that is cut off, as with that of a choice, or without that of its instance.
  label.dataset.param = name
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
