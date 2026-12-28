import { expect, test } from 'bun:test'
import { standardMachines } from '../machines'
import { createFinder } from '../graph/test-utils'
import { cellSize, findGrid, fitName, gridUnit, layOutModule, moduleWidth, titleHeight, type ModuleLayout } from './module-layout'
import { getShortName } from './param-groups'

const layOut = (machine: string, own: Record<string, string> = {}): ModuleLayout => layOutModule(createFinder(own)(machine)!.patch!)

/** The names of the params in each row, from top to bottom. */
function listRows({ controls }: ModuleLayout): string[] {
  const rows = Map.groupBy(controls, ({ y }) => y)
  return [...rows].sort(([a], [b]) => a - b).map(([, row]) => row.map(({ param }) => param.name).join(' '))
}

test('the params stand in rows in the order of the code, and a menu takes two places', () => {
  expect(listRows(layOut('Clock'))).toEqual(['sync noteLength rateHz', 'swing width', 'view'])
})

test('params that differ only in their last letter are a grid, next to their inputs', () => {
  const layout = layOut('Mixer')
  expect(listRows(layout)).toEqual(['levelA panA sendA muteA', 'levelB panB sendB muteB', 'levelC panC sendC muteC', 'levelD panD sendD muteD', 'output softClip'])
  for (const { name, x, y } of layout.inputs) {
    const level = layout.controls.find(({ param }) => param.name === `level${name.toUpperCase()}`)!
    expect(y).toBe(level.port!.y)
    expect(x).toBeLessThan(level.x)
  }
})

test('no grid without a name for each letter, or with more names than fit into a row', () => {
  const find = (...names: string[]) => findGrid(names.map((name, id) => ({ id, name, min: 0, max: 1, default: 0 })))
  expect(find('levelA', 'levelB', 'panA', 'panB')).toMatchObject({ bases: ['level', 'pan'], letters: ['A', 'B'] })
  expect(find('levelA', 'levelB', 'levelC', 'panA', 'panB')).toBeNull()
  expect(find('levelA', 'panB')).toBeNull()
  expect(find('level', 'pan')).toBeNull()
  expect(find(...['a', 'b', 'c', 'd', 'e'].flatMap((name) => [`${name}A`, `${name}B`]))).toBeNull()
})

test('params of a machine in the machine come last, below its name, and take no cable', () => {
  const layout = layOut('Outer', {
    Inner: 'const depth = createParam(0, 1, 0); out[0] = depth;',
    Outer: "const inner = useMachine('Inner'); const level = createParam(0, 1, 0); out[0] = inner() * level;",
  })
  expect(listRows(layout)).toEqual(['level', 'inner.depth'])
  expect(layout.headings.map(({ text }) => text)).toEqual(['inner'])
  expect(layout.controls.map(({ port }) => port !== null)).toEqual([true, false])
})

test.each([...standardMachines.keys()])('nothing overlaps or stands outside in %s', (name) => {
  const { controls, inputs, outputs, height } = layOut(name)
  expect(height % gridUnit).toBe(0)
  for (const [i, box] of controls.entries()) {
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(moduleWidth)
    expect(box.y).toBeGreaterThanOrEqual(titleHeight)
    expect(box.y + box.height).toBeLessThanOrEqual(height)
    for (const other of controls.slice(i + 1)) {
      const isApart = box.x + box.width <= other.x || other.x + other.width <= box.x || box.y + box.height <= other.y || other.y + other.height <= box.y
      expect(isApart).toBe(true)
    }
  }
  for (const { x, y } of [...inputs, ...outputs]) {
    expect(x).toBeWithin(0, moduleWidth)
    expect(y).toBeWithin(titleHeight, height)
  }
})

test('a cell has the size of its control', () => {
  expect(layOut('FM').controls.every(({ width, height }) => width === cellSize.width && height === cellSize.height)).toBe(true)
})

test('the areas of ports, with their names, overlap neither each other nor the controls', () => {
  for (const name of standardMachines.keys()) {
    const layout = layOutModule(createFinder()(name)!.patch!)
    const areas = [...[...layout.inputs, ...layout.outputs].map(({ area }) => area), ...layout.controls.flatMap(({ areas }) => areas)]
    for (const [i, a] of areas.entries()) {
      expect(a.x >= 0 && a.x + a.width <= moduleWidth && a.y + a.height <= layout.height).toBe(true)
      for (const b of areas.slice(i + 1)) {
        const isApart = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
        expect(isApart).toBe(true)
      }
    }
  }
})

test('a long name is broken at a capital letter or smaller, so that it fits', () => {
  const { width } = cellSize
  expect(fitName('level', width)).toEqual({ text: 'level', isSmall: false })
  expect(fitName('attackMs', width)).toEqual({ text: 'attackMs', isSmall: false })
  expect(fitName('stepsPerBeat', width)).toEqual({ text: 'steps\nPerBeat', isSmall: false })
  expect(fitName('kickDecayMs', width)).toEqual({ text: 'kick\nDecayMs', isSmall: false })
  expect(fitName('brightness', width)).toEqual({ text: 'brightness', isSmall: true })
  expect(fitName('modulationDepth', width)).toEqual({ text: 'modulation\nDepth', isSmall: true })
  // Nothing helps, so it is cropped.
  expect(fitName('extraordinarilyLong', width)).toEqual({ text: 'extraordinarilyLong', isSmall: true })
  // A menu has twice the room.
  expect(fitName('stepsPerBeat', 2 * width)).toEqual({ text: 'stepsPerBeat', isSmall: false })
})

test.each([...standardMachines.keys()])('no name is cropped in %s', (name) => {
  for (const { param, kind, width } of layOut(name).controls) {
    if (kind === 'block') continue
    const { text, isSmall } = fitName(getShortName(param.name), width)
    // As wide as the font is.
    for (const line of text.split('\n')) expect(line.length * (isSmall ? 5.6 : 6.2)).toBeLessThanOrEqual(width)
  }
})
