import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import type { PatchExports } from '../runtime/abi'
import type { IrExpression, IrOperation, IrPatch } from './ir'
import { generateWasm } from './wasm-backend'
import { encodeSigned, encodeUnsigned } from './wasm-format'

const blockSize = 128

const constant = (value: number): IrExpression => ({ kind: 'constant', type: 'sample', value })
const input = (channel: number): IrExpression => ({ kind: 'input', type: 'sample', channel })
const operation = (kind: IrOperation, left: IrExpression, right: IrExpression): IrExpression => ({
  kind,
  type: 'sample',
  left,
  right,
})

/** A patch that sets its outputs to these values, in order. */
function createPatch(inputs: number, values: IrExpression[]): IrPatch {
  return {
    channels: { inputs, outputs: values.length },
    params: [],
    locals: [],
    body: values.map((value, channel) => ({ kind: 'setOutput', channel, value })),
  }
}

const patches = {
  empty: createPatch(0, []),
  stereo: createPatch(2, [operation('multiply', input(0), constant(-0.3)), operation('multiply', input(1), input(0))]),
  arithmetic: createPatch(2, [
    operation('add', input(0), input(1)),
    operation('subtract', input(0), input(1)),
    operation('divide', input(0), input(1)),
    operation('divide', input(0), constant(0)),
    operation('divide', constant(0), constant(0)),
  ]),
  negation: createPatch(1, [
    { kind: 'negate', type: 'sample', operand: input(0) },
    { kind: 'negate', type: 'sample', operand: constant(0) },
  ]),
  sampleRate: createPatch(1, [
    { kind: 'sampleRate', type: 'sample' },
    operation('divide', input(0), { kind: 'sampleRate', type: 'sample' }),
  ]),
  wide: createPatch(32, Array.from({ length: 32 }, (_, channel) => input(31 - channel))),
}

describe.each(Object.entries(patches))('%s patch', (_, patch) => {
  const bytes = generateWasm(patch)

  test('is valid and exports the patch interface only', () => {
    expect(WebAssembly.validate(bytes)).toBe(true)
    const module = new WebAssembly.Module(bytes)
    const exports = WebAssembly.Module.exports(module).map((e) => `${e.kind} ${e.name}`)
    expect(exports.sort()).toEqual([
      'function init',
      'function process',
      'function reset',
      'function setParam',
      'memory memory',
    ])
    expect(WebAssembly.Module.imports(module)).toEqual([])
  })

  test('survives every call of the interface', () => {
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes))
    const { memory, init, process, setParam, reset } = exports as unknown as PatchExports
    init(48000)
    memory.grow(1)
    setParam(0, 1)
    setParam(-1, NaN)
    reset()
    process(0, 32 * 8, 1)
    // Without samples, nothing may be accessed.
    process(-8, -8, 0)
    process(-8, -8, -1)
  })

  test('computes every sample of every output', () => {
    const inputs = Array.from({ length: 32 }, (_, channel) =>
      Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i + 1000 * channel)),
    )
    const evaluate = (expression: IrExpression, i: number): number => {
      switch (expression.kind) {
        case 'constant':
          return expression.value
        case 'input':
          return inputs[expression.channel]![i]!
        case 'sampleRate':
          return 48000
        case 'param':
        case 'local':
          throw new Error('Not in these patches')
        case 'negate':
          return -evaluate(expression.operand, i)
        case 'add':
          return evaluate(expression.left, i) + evaluate(expression.right, i)
        case 'subtract':
          return evaluate(expression.left, i) - evaluate(expression.right, i)
        case 'divide':
          return evaluate(expression.left, i) / evaluate(expression.right, i)
        case 'multiply':
          return evaluate(expression.left, i) * evaluate(expression.right, i)
      }
    }
    const instance = new WasmPatch(
      { module: new WebAssembly.Module(bytes), channels: patch.channels },
      48000,
      blockSize,
    )
    // Plain arrays, unlike typed ones, compare NaN and -0 exactly.
    const expected = patch.body.map(({ value }) =>
      Array.from({ length: blockSize }, (_, i) => evaluate(value, i)),
    )
    expect(instance.process(inputs).map((samples) => Array.from(samples))).toEqual(expected)
  })
})

test('keeps the locals of a patch apart from its own', () => {
  // Past 127, the index of a local takes two bytes.
  const count = 200
  const local = (local: number): IrExpression => ({ kind: 'local', type: 'sample', local })
  const patch: IrPatch = {
    channels: { inputs: 0, outputs: count },
    params: [],
    locals: Array.from({ length: count }, () => 'sample'),
    body: [
      ...Array.from({ length: count }, (_, i) => ({ kind: 'setLocal', local: i, value: constant(i) }) as const),
      ...Array.from({ length: count }, (_, i) => ({ kind: 'setOutput', channel: i, value: local(i) }) as const),
    ],
  }
  const module = new WebAssembly.Module(generateWasm(patch))
  const outputs = new WasmPatch({ module, channels: patch.channels }, 48000, blockSize).process([])
  expect(outputs.map((samples) => [samples[0], samples.at(-1)])).toEqual(
    Array.from({ length: count }, (_, i) => [i, i]),
  )
})

test('keeps many params apart', () => {
  // Past 127, the index of a global takes two bytes. Past 63, so does the id.
  const ids = Array.from({ length: 200 }, (_, id) => id)
  const patch: IrPatch = {
    channels: { inputs: 0, outputs: ids.length },
    params: ids.map((id) => ({ id, name: `p${id}`, min: 0, max: 1000, default: id })),
    locals: [],
    body: ids.map((id) => ({ kind: 'setOutput', channel: id, value: { kind: 'param', type: 'sample', param: id } })),
  }
  const module = new WebAssembly.Module(generateWasm(patch))
  const instance = new WasmPatch({ module, channels: patch.channels }, 48000, blockSize)
  const play = () => instance.process([]).map((samples) => samples[0])
  expect(play()).toEqual(ids)
  for (const id of ids) instance.setParam(id, 999 - id)
  expect(play()).toEqual(ids.map((id) => 999 - id))
})

test('encodes integers as LEB128', () => {
  expect(encodeUnsigned(127)).toEqual([0x7f])
  expect(encodeUnsigned(128)).toEqual([0x80, 0x01])
  expect(encodeUnsigned(624485)).toEqual([0xe5, 0x8e, 0x26])
  expect(encodeSigned(63)).toEqual([0x3f])
  expect(encodeSigned(64)).toEqual([0xc0, 0x00])
  expect(encodeSigned(-1)).toEqual([0x7f])
  expect(encodeSigned(-123456)).toEqual([0xc0, 0xbb, 0x78])
})
