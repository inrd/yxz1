import { listInputs, listOutputs, takesCable, type GraphMachine, type SignalKind } from '../graph/connections'
import { patchInput, patchOutput, type Place } from '../graph/graph'
import type { ParamInfo } from '../runtime/abi'
import { placesPerRow, widePlaces } from '../runtime/panels'
import { isToggle } from '../runtime/params'

/** All modules have the same width, in pixels, and differ only in their height. */
export const moduleWidth = 264
export const titleHeight = 20
/** Heights are multiples of it, and modules snap to it. */
export const gridUnit = 8

/** The place of one control, with its name below it. */
export const cellSize = { width: 58, height: 48 }
/** Where things are in a cell, so that nothing has to move when a cable comes. The amount stands between the port and the knob. */
export const cellPlaces = { port: { x: 6, y: 16 }, amount: { x: 20, y: 16 }, knob: { x: 43, y: 16 }, name: { x: 14, y: 32 } }

/** The same for one that the panel of its machine shows larger. Its name is in line with those of the cells next to it. */
export const bigCellSize = { width: widePlaces * cellSize.width, height: 68 }
export const bigCellPlaces: typeof cellPlaces = { port: { x: 25, y: 26 }, amount: { x: 39, y: 26 }, knob: { x: 72, y: 26 }, name: { x: 14, y: 52 } }

const cellsLeft = 20
const blockLeft = 8
const portRowHeight = 22
/** Between the names of ports that stand next to each other. */
const portSpacing = 60
const portLeft = 12
/** How far the area of a port goes beyond its middle, and where its name starts, which `style.css` has too. */
const portSize = 8
/** Of the names, in the font that `style.css` has for modules. */
const characterWidth = 6.2
/** The same for the names that are smaller to fit into their cells. */
const smallCharacterWidth = 5.6
const padding = 4
const headingHeight = 16

/** How a param is shown. What needs more than a cell or two is a block, which is as wide as the module. */
export type ControlKind = 'knob' | 'switch' | 'button' | 'menu' | 'block'

export interface LayoutBox extends Place {
  width: number
  height: number
}

export interface LayoutControl extends LayoutBox {
  param: ParamInfo
  kind: ControlKind
  /** Whether the panel of the machine shows it larger. */
  isBig: boolean
  /** Where a cable to it ends. Null if it takes none. */
  port: Place | null
  /** For the pointer: the port with the control, and the name below them, which is as wide, but stands further to the right. */
  areas: LayoutBox[]
}

export interface LayoutPort extends Place {
  name: string
  kind: SignalKind | 'input'
  /** The port with its name, for the pointer. No two areas of a module overlap, nor do they and the controls. */
  area: LayoutBox
}

/** A title of the panel, or the name of a machine that the one of the module uses, above its params. */
export interface LayoutHeading extends Place {
  text: string
}

/** Where everything is in a module, in pixels from its top left corner. */
export interface ModuleLayout {
  height: number
  inputs: LayoutPort[]
  outputs: LayoutPort[]
  controls: LayoutControl[]
  headings: LayoutHeading[]
}

/** For a machine that is missing or has errors, with room for the reason. */
export const emptyLayout: ModuleLayout = { height: 64, inputs: [], outputs: [], controls: [], headings: [] }

/** For the two nodes that every graph has. */
export const inputLayout: ModuleLayout = { ...emptyLayout, height: 48, outputs: [createPort(patchInput.port, 'sound', { x: moduleWidth - portLeft, y: 34 })] }
export const outputLayout: ModuleLayout = { ...emptyLayout, height: 48, inputs: [createPort(patchOutput.port, 'input', { x: portLeft, y: 34 })] }

/**
 * Lays out the module of a machine: its inputs, its params and its outputs. The params are in the rows of its panel, and what is in none of
 * them follows in the order of the code.
 */
export function layOutModule(machine: GraphMachine): ModuleLayout {
  const { panel } = machine
  const params = machine.params.filter(({ name }) => !name.includes('.'))
  const isBig = ({ name }: ParamInfo) => panel?.big.includes(name) ?? false
  const rows = (panel?.rows ?? []).map((row) => ('title' in row ? row : { params: row.params.map((name) => params.find((param) => param.name === name)!) }))
  const placed = new Set(rows.flatMap((row) => ('title' in row ? [] : row.params)))
  const others = params.filter((param) => !placed.has(param))
  const found = findGrid(others)
  const grid = found?.params.some(isBig) ? null : found
  const inputs = listInputs(machine).map(({ name }) => name)
  /** Those that stand next to their row, by the first param in it. */
  const rowInputs = new Map<ParamInfo, string>()
  for (const name of inputs) {
    const param = findRowStart(name, params, rows, grid)
    if (param && !rowInputs.has(param)) rowInputs.set(param, name)
  }
  const layout: ModuleLayout = { height: 0, inputs: [], outputs: [], controls: [], headings: [] }
  let top = titleHeight + padding

  const besideRows = new Set(rowInputs.values())
  const topInputs = inputs.filter((name) => !besideRows.has(name))
  const columns = findColumns(topInputs, rows, isBig)
  const inputPlaces = placePorts(topInputs.length, top, (i) => columns?.[i] ?? portLeft + i * portSpacing)
  layout.inputs.push(...topInputs.map((name, i) => createPort(name, 'input', inputPlaces[i]!)))
  top += countPortRows(topInputs.length) * portRowHeight

  function addBlock(param: ParamInfo): void {
    const height = findBlockHeight(param)
    layout.controls.push({ param, kind: 'block', isBig: false, x: blockLeft, y: top, width: moduleWidth - 2 * blockLeft, height, port: null, areas: [] })
    top += height + padding
  }

  function addRow(list: readonly ParamInfo[], left: number): void {
    const [first] = list
    if (!first) return
    const height = list.some(isBig) ? bigCellSize.height : cellSize.height
    const input = rowInputs.get(first)
    // Its name is a single letter, which fits in front of the first cell.
    const area = { x: 0, y: top, width: cellsLeft, height }
    if (input !== undefined) layout.inputs.push({ name: input, kind: 'input', x: cellPlaces.port.x, y: top + height - cellSize.height + cellPlaces.port.y, area })
    let x = left
    for (const param of list) {
      const cell = createCell(param, isBig(param), x, top + height)
      layout.controls.push(cell)
      x += cell.width
    }
    top += height
  }

  /** Fills the rows from the left. */
  function addParams(list: readonly ParamInfo[]): void {
    let row: ParamInfo[] = []
    const endRow = () => {
      addRow(row, cellsLeft)
      row = []
    }
    for (const param of list) {
      if (grid?.params.includes(param)) {
        if (param !== grid.params[0]) continue
        endRow()
        for (const letter of grid.letters) addRow(listGridRow(grid, letter), cellsLeft)
        continue
      }
      if (findKind(param) === 'block') {
        endRow()
        addBlock(param)
        continue
      }
      if (countPlaces([...row, param], isBig) > placesPerRow) endRow()
      row.push(param)
    }
    endRow()
  }

  for (const row of rows) {
    if ('title' in row) {
      layout.headings.push({ text: row.title, x: blockLeft, y: top })
      top += headingHeight
    } else if (row.params[0] && findKind(row.params[0]) === 'block') addBlock(row.params[0])
    else addRow(row.params, findRowLeft(row.params, isBig))
  }
  addParams(others)
  const inner = Map.groupBy(machine.params.filter(({ name }) => name.includes('.')), ({ name }) => name.slice(0, name.lastIndexOf('.')))
  for (const [text, list] of inner) {
    layout.headings.push({ text, x: blockLeft, y: top })
    top += headingHeight
    addParams(list)
  }

  const outputs = listOutputs(machine)
  // From the right, with the first one on the left.
  const outputPlaces = placePorts(outputs.length, top, (i, count) => moduleWidth - portLeft - (count - 1 - i) * portSpacing)
  layout.outputs.push(...outputs.map(({ name, kind }, i) => createPort(name, kind, outputPlaces[i]!)))
  top += countPortRows(outputs.length) * portRowHeight
  layout.height = Math.ceil((top + padding) / gridUnit) * gridUnit
  return layout
}

/** A row of a panel, with its params instead of their names. */
type Row = { title: string } | { params: ParamInfo[] }

/**
 * Finds the row that an input stands next to, which is that of the params with its letter, as of "levelA" and "panA" for "a". Gives the
 * first param in it, or undefined.
 */
function findRowStart(input: string, params: readonly ParamInfo[], rows: readonly Row[], grid: ParamGrid | null): ParamInfo | undefined {
  const letter = input.toUpperCase()
  if (grid?.letters.includes(letter)) return listGridRow(grid, letter)[0]
  if (!findGrid(params)?.letters.includes(letter)) return undefined
  const row = rows.find((row) => 'params' in row && row.params.length > 1 && row.params.every(({ name }) => name.endsWith(letter)))
  return row && 'params' in row ? row.params[0] : undefined
}

/** Where the inputs stand if the panel has a column for each, as with "levelA" and "levelB" in a row for "a" and "b". Otherwise null. */
function findColumns(inputs: readonly string[], rows: readonly Row[], isBig: (param: ParamInfo) => boolean): number[] | null {
  if (inputs.length < 2) return null
  for (const row of rows) {
    if (!('params' in row) || row.params.length !== inputs.length) continue
    const isMatch = row.params.every((param, i) => param.name.endsWith(inputs[i]!.toUpperCase()) && findKind(param) !== 'block')
    if (!isMatch) continue
    let x = findRowLeft(row.params, isBig)
    return row.params.map((param) => {
      const cell = createCell(param, isBig(param), x, 0)
      x += cell.width
      return cell.x + (cell.isBig ? bigCellPlaces : cellPlaces).port.x
    })
  }
  return null
}

function listGridRow({ bases, params }: ParamGrid, letter: string): ParamInfo[] {
  return bases.map((base) => params.find(({ name }) => name === base + letter)!)
}

/** How many of the places in a row some params take. */
function countPlaces(params: readonly ParamInfo[], isBig: (param: ParamInfo) => boolean): number {
  return params.reduce((sum, param) => sum + (findKind(param) === 'menu' || isBig(param) ? widePlaces : 1), 0)
}

/** Where a row of a panel starts, so that it stands in the middle. */
function findRowLeft(params: readonly ParamInfo[], isBig: (param: ParamInfo) => boolean): number {
  return cellsLeft + ((placesPerRow - countPlaces(params, isBig)) * cellSize.width) / 2
}

/** Places ports in rows of four. */
function placePorts(portCount: number, top: number, getX: (column: number, count: number) => number): Place[] {
  return Array.from({ length: portCount }, (_, i) => {
    const row = Math.floor(i / placesPerRow)
    const count = Math.min(portCount - row * placesPerRow, placesPerRow)
    return { x: getX(i % placesPerRow, count), y: top + row * portRowHeight + portRowHeight / 2 }
  })
}

/** The name of an input stands on the right of its port, and that of an output on the left. */
function createPort(name: string, kind: LayoutPort['kind'], { x, y }: Place): LayoutPort {
  // A longer name goes on below the next port.
  const width = Math.min(2 * portSize + name.length * characterWidth, portSpacing)
  const left = kind === 'input' ? x - portSize : x + portSize - width
  return { name, kind, x, y, area: { x: left, y: y - portRowHeight / 2, width, height: portRowHeight } }
}

function countPortRows(count: number): number {
  return Math.ceil(count / placesPerRow)
}

/** The cells of a row end at the same height, so that their names are in line. */
function createCell(param: ParamInfo, isBig: boolean, x: number, bottom: number): LayoutControl {
  const kind = findKind(param)
  const { width, height } = isBig ? bigCellSize : cellSize
  const places = isBig ? bigCellPlaces : cellPlaces
  const top = bottom - height
  // A note has no knob while a cable is there, so its port takes that place.
  const port = param.name === 'note' ? places.knob : places.port
  const box = { x, y: top, width: kind === 'menu' ? widePlaces * width : width, height }
  const { name } = places
  const nameLeft = x + name.x
  const nameArea = { x: nameLeft, y: top + name.y, width: Math.min(box.width, moduleWidth - nameLeft), height: height - name.y }
  const areas = [{ ...box, height: name.y }, nameArea]
  return { param, kind, isBig, ...box, port: takesCable(param) ? { x: x + port.x, y: top + port.y } : null, areas }
}

function findKind(param: ParamInfo): ControlKind {
  if (param.isButton) return 'button'
  if (param.isScope || param.items || param.points || param.isFile) return 'block'
  if (param.choices) return 'menu'
  return isToggle(param) ? 'switch' : 'knob'
}

/** As high as the controls are that the page has for them. A matrix scrolls if it needs more. */
function findBlockHeight(param: ParamInfo): number {
  // A list has rows above the waveform.
  if (param.isFile && param.count !== undefined) return 200
  if (param.isScope || param.isFile) return 104
  if (param.points || param.rows) return 180
  return param.items?.every(isToggle) ? 44 : 100
}

/** How a name is shown in the width of its cell. */
export interface FittedName {
  /** With a line break, if it takes two lines. */
  text: string
  isSmall: boolean
}

/**
 * Fits a name into the width of its cell: in two lines, if there is a capital letter to break it at so that both fit, or in smaller text,
 * or both. One that is still too long is cropped.
 */
export function fitName(name: string, width: number): FittedName {
  const text = breakName(name, Math.floor(width / characterWidth))
  if (text !== null) return { text, isSmall: false }
  return { text: breakName(name, Math.floor(width / smallCharacterWidth)) ?? name, isSmall: true }
}

/** Null if it does not even fit in two lines, which have room for so many characters. */
function breakName(name: string, room: number): string | null {
  if (name.length <= room) return name
  const breaks = Array.from(name.matchAll(/[A-Z]/g), ({ index }) => index).filter((i) => i > 0 && i <= room && name.length - i <= room)
  // With lines that are as equal as they can be.
  const [middle] = breaks.sort((a, b) => Math.abs(a - name.length / 2) - Math.abs(b - name.length / 2))
  return middle === undefined ? null : `${name.slice(0, middle)}\n${name.slice(middle)}`
}

export interface ParamGrid {
  /** What the names have in common, one for each column. */
  bases: string[]
  /** The last letters of the names, one for each row. */
  letters: string[]
  /** In the order of the code. */
  params: ParamInfo[]
}

/**
 * Finds params whose names differ only in their last letter, such as "levelA", "levelB", "panA" and "panB". Null if there are none,
 * if a name is missing for one of the letters, or if they do not fit into the rows.
 */
export function findGrid(params: readonly ParamInfo[]): ParamGrid | null {
  const names = params.flatMap((param) => {
    const [, base, letter] = /^(.*[a-z0-9])([A-Z])$/.exec(param.name) ?? []
    return base && letter ? [{ param, base, letter }] : []
  })
  const repeated = names.filter(({ base }) => names.filter((other) => other.base === base).length > 1)
  const bases = [...new Set(repeated.map(({ base }) => base))]
  const letters = [...new Set(repeated.map(({ letter }) => letter))]
  const isGrid = letters.length > 1 && repeated.length === bases.length * letters.length && bases.length <= placesPerRow
  if (!isGrid || repeated.some(({ param }) => ['menu', 'block'].includes(findKind(param)))) return null
  return { bases, letters, params: repeated.map(({ param }) => param) }
}
