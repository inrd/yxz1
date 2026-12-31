import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { Transport } from '../engine/transport'
import { listPatchValues } from '../graph/generate-code'
import { createFinder, generate } from '../graph/test-utils'
import { countFiles, type CurvePoint } from '../runtime/abi'
import { listCurveNumbers } from '../runtime/param-curves'
import { screenshotGraph } from '../scripts/screenshot-graph'
import { firstGraph } from './first-graph'
import { gridUnit, inputLayout, layOutModule, moduleWidth, outputLayout } from './module-layout'

const findMachine = createFinder()

describe.each([
  ['the first graph', firstGraph],
  ['the graph of the screenshot', screenshotGraph],
])('%s', (_, graph) => {
  const { instances, input, output } = graph
  const { patch, knobs, problems, delayedCables } = generate(graph)

  test('has only cables that fit, and values that its machines know', () => {
    expect(problems).toEqual([])
    expect(delayedCables).toEqual([])
    for (const { machine, values } of instances) {
      const { params } = findMachine(machine)!.patch!
      for (const [name, value] of Object.entries(values)) {
        const param = params.find((param) => param.name === name)!
        expect(param, `${machine}: ${name}`).toBeDefined()
        if (param.choices) expect(param.choices, name).toContain(value as string)
        else if (param.points) {
          for (const [position, height] of value as CurvePoint[]) {
            expect(position).toBeWithin(0, 1 + 1e-9)
            expect(height).toBeWithin(param.min, param.max + 1e-9)
          }
        } else if ('min' in param) expect(value).toBeWithin(param.min, param.max + 1e-9)
      }
    }
  })

  test('has modules that do not overlap', () => {
    const boxes = [
      ...instances.map(({ name, machine, x, y }) => ({ name, x, y, height: layOutModule(findMachine(machine)!.patch!).height / gridUnit })),
      { name: 'the input', ...input, height: inputLayout.height / gridUnit },
      { name: 'the output', ...output, height: outputLayout.height / gridUnit },
    ]
    const width = moduleWidth / gridUnit
    const overlaps = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => Math.abs(a.x - b.x) < width && a.y < b.y + b.height && b.y < a.y + a.height).map((b) => `${a.name} and ${b.name}`))
    expect(overlaps).toEqual([])
  })

  test('is heard, and stays within full scale', () => {
    const { bytes, ...rest } = patch
    const transport = new Transport(48000)
    transport.set({ tempo: 120, isPlaying: true }, 0)
    const values = listPatchValues(graph, knobs)
    const settings = patch.params.flatMap((param) => {
      const value = values.get(param.name)
      if (param.points) return listCurveNumbers(param, (value ?? param.points) as CurvePoint[]).map(([id, value]) => ({ id, value }))
      if (param.items) return Array.isArray(value) ? param.items.map(({ id }, i) => ({ id, value: value[i] as number })) : []
      return 'id' in param && value !== undefined ? [{ id: param.id, value: param.choices ? param.choices.indexOf(value as string) : (value as number) }] : []
    })
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest, fileCount: countFiles(patch.params) }, 48000, 128, [], transport)
    for (const { id, value } of settings) instance.setParam(id, value)
    let peak = 0
    let sum = 0
    const blocks = 375 * 8
    for (let block = 0; block < blocks; block++) {
      transport.moveTo(block * 128)
      for (const channel of instance.process([])) {
        for (const sample of channel) {
          peak = Math.max(peak, Math.abs(sample))
          sum += sample * sample
        }
      }
    }
    const level = 10 * Math.log10(sum / (blocks * 256))
    expect(peak).toBeLessThan(1)
    expect(level).toBeGreaterThan(-30)
  })
})
