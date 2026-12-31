import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { maxDelaySamples, maxTableItems, startStatus, type PatchExports } from '../runtime/abi'
import type { IrBinaryOperation, IrExpression, IrPatch, IrStatement, IrUnaryOperation } from './ir'
import { generateWasm } from './wasm-backend'
import { encodeSigned, encodeSigned64, encodeUnsigned } from './wasm-format'

const blockSize = 128

const constant = (value: number): IrExpression => ({ kind: 'constant', type: 'sample', value })
const input = (channel: number): IrExpression => ({ kind: 'input', type: 'sample', channel })
const operation = (kind: IrBinaryOperation, left: IrExpression, right: IrExpression): IrExpression => ({
  kind,
  type: 'sample',
  left,
  right,
})

const unary = (kind: IrUnaryOperation, operand: IrExpression): IrExpression => ({ kind, type: 'sample', operand })

const flush = (operand: IrExpression): IrExpression => ({ kind: 'flush', type: 'sample', operand })

const select = (condition: IrExpression, whenTrue: IrExpression, whenFalse: IrExpression): IrExpression => ({
  kind: 'select',
  type: 'sample',
  condition,
  whenTrue,
  whenFalse,
})

const comparisons = ['equal', 'notEqual', 'lessThan', 'lessOrEqual', 'greaterThan', 'greaterOrEqual'] as const

/** Where operations are easy to get wrong. */
const specialValues = [0, -0, 0.5, -0.5, 1.5, -1.5, 2, 5e-324, -5e-324, 1e300, Infinity, -Infinity, NaN]

/** A patch that sets its outputs to these values, in order. */
function createPatch(inputs: number, values: IrExpression[]): IrPatch {
  return {
    channels: { inputs, outputs: values.length },
    params: [],
    fixedValues: [],
    blockBody: [],
    locals: [],
    states: [],
    delays: [],
    tables: [],
    body: values.map((value, channel) => ({ kind: 'setOutput', channel, value })),
  }
}

function createUnaryPatch(kind: IrUnaryOperation, values = specialValues): IrPatch {
  return createPatch(1, [input(0), ...values.map(constant)].map((operand) => unary(kind, operand)))
}

/** The input with a constant, then every pair of these special values. */
function createBinaryPatch(kind: IrBinaryOperation): IrPatch {
  const values = [0, -0, 1, Infinity, NaN].map(constant)
  const pairs = values.flatMap((left) => values.map((right) => operation(kind, left, right)))
  return createPatch(2, [operation(kind, input(0), input(1)), operation(kind, input(0), constant(0.5)), ...pairs])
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
  negate: createUnaryPatch('negate'),
  absolute: createUnaryPatch('absolute'),
  squareRoot: createUnaryPatch('squareRoot'),
  floor: createUnaryPatch('floor'),
  exponent: createUnaryPatch('exponent', [...specialValues, 1, 2 ** -1022, Number.MAX_VALUE]),
  // Without those for which any result is right.
  fraction: createUnaryPatch('fraction', [0, -0, 0.5, -1.5, 3, 2 ** -1022, Number.MAX_VALUE, Infinity, -Infinity]),
  powerOfTwo: createPatch(1, [
    unary('powerOfTwo', unary('floor', operation('multiply', input(0), constant(1022)))),
    ...[-1022, -53, -1, -0, 0, 1, 52, 1023].map((value) => unary('powerOfTwo', constant(value))),
  ]),
  min: createBinaryPatch('min'),
  max: createBinaryPatch('max'),
  equal: createBinaryPatch('equal'),
  notEqual: createBinaryPatch('notEqual'),
  lessThan: createBinaryPatch('lessThan'),
  lessOrEqual: createBinaryPatch('lessOrEqual'),
  greaterThan: createBinaryPatch('greaterThan'),
  greaterOrEqual: createBinaryPatch('greaterOrEqual'),
  and: createBinaryPatch('and'),
  or: createBinaryPatch('or'),
  selectByCombination: createPatch(2, [
    select(
      operation('and', operation('lessThan', input(0), input(1)), operation('or', input(0), constant(0))),
      constant(1),
      constant(2),
    ),
    select(operation('and', constant(2), constant(4)), constant(1), constant(2)),
  ]),
  selectByNumber: createPatch(2, [
    ...[input(0), ...specialValues.map(constant)].map((condition) => select(condition, input(1), constant(3))),
    select(input(0), constant(NaN), constant(-0)),
    select(constant(0), constant(NaN), constant(-0)),
  ]),
  selectByComparison: createPatch(2, [
    ...comparisons.map((kind) => select(operation(kind, input(0), input(1)), input(0), constant(-0))),
    ...comparisons.map((kind) => select(operation(kind, constant(NaN), constant(NaN)), constant(1), constant(2))),
    // A comparison of comparisons, and conditionals in every part.
    select(operation('equal', operation('lessThan', input(0), input(1)), constant(0)), constant(1), constant(2)),
    select(
      select(operation('lessThan', input(0), constant(0)), input(1), constant(0)),
      select(input(1), constant(1), constant(2)),
      flush(select(operation('greaterThan', input(1), constant(0)), input(0), constant(1e-31))),
    ),
  ]),
  flush: createPatch(1, [
    flush(input(0)),
    ...[1e-31, -1e-31, -0, 5e-324, 1e-30, -1e-30, 9.99e-31, Infinity, -Infinity, NaN].map((value) => flush(constant(value))),
    // Each flush is done with its operand before the next one starts.
    operation('subtract', flush(input(0)), flush(operation('multiply', flush(input(0)), constant(3)))),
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
      'function setTransport',
      'memory memory',
    ])
    expect(WebAssembly.Module.imports(module)).toEqual([])
  })

  test('survives every call of the interface', () => {
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes))
    const { memory, init, process, setParam, setTransport, reset } = exports as unknown as PatchExports
    init(48000)
    memory.grow(1)
    setParam(0, 1)
    setParam(-1, NaN)
    setTransport(90, 1, 1)
    reset()
    process(0, 32 * 8, 1)
    // Without samples, nothing may be accessed.
    process(-8, -8, 0)
    process(-8, -8, -1)
  })

  test('computes every sample of every output', () => {
    const getExponent = (value: number) => {
      const magnitude = Math.abs(value)
      if (magnitude < 2 ** -1022) return -1023
      let exponent = -1022
      while (exponent < 1024 && magnitude / 2 ** exponent >= 2) exponent++
      return Number.isFinite(value) ? exponent : 1024
    }
    const inputs = Array.from({ length: 32 }, (_, channel) =>
      Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i + 1000 * channel)),
    )
    const isTrue = (value: number) => Number.isNaN(value) || Math.abs(value) > 0
    const evaluate = (expression: IrExpression, i: number): number => {
      switch (expression.kind) {
        case 'constant':
          return expression.value
        case 'input':
          return inputs[expression.channel]![i]!
        case 'sampleRate':
          return 48000
        case 'tempo':
        case 'beats':
        case 'beatStep':
        case 'fixed':
        case 'param':
        case 'local':
        case 'state':
        case 'readDelay':
        case 'readTable':
        case 'fileLength':
          throw new Error('Not in these patches')
        case 'flush': {
          const operand = evaluate(expression.operand, i)
          return Math.abs(operand) < 1e-30 ? 0 : operand
        }
        case 'negate':
          return -evaluate(expression.operand, i)
        case 'absolute':
          return Math.abs(evaluate(expression.operand, i))
        case 'squareRoot':
          return Math.sqrt(evaluate(expression.operand, i))
        case 'floor':
          return Math.floor(evaluate(expression.operand, i))
        case 'powerOfTwo':
          return 2 ** evaluate(expression.operand, i)
        case 'exponent':
          return getExponent(evaluate(expression.operand, i))
        case 'fraction': {
          const operand = evaluate(expression.operand, i)
          if (operand === 0 || !Number.isFinite(operand)) return Object.is(operand, -0) || operand < 0 ? -1 : 1
          return operand / 2 ** getExponent(operand)
        }
        case 'add':
          return evaluate(expression.left, i) + evaluate(expression.right, i)
        case 'subtract':
          return evaluate(expression.left, i) - evaluate(expression.right, i)
        case 'divide':
          return evaluate(expression.left, i) / evaluate(expression.right, i)
        case 'multiply':
          return evaluate(expression.left, i) * evaluate(expression.right, i)
        case 'min':
          return Math.min(evaluate(expression.left, i), evaluate(expression.right, i))
        case 'max':
          return Math.max(evaluate(expression.left, i), evaluate(expression.right, i))
        case 'equal':
          return evaluate(expression.left, i) === evaluate(expression.right, i) ? 1 : 0
        case 'notEqual':
          return evaluate(expression.left, i) !== evaluate(expression.right, i) ? 1 : 0
        case 'lessThan':
          return evaluate(expression.left, i) < evaluate(expression.right, i) ? 1 : 0
        case 'lessOrEqual':
          return evaluate(expression.left, i) <= evaluate(expression.right, i) ? 1 : 0
        case 'greaterThan':
          return evaluate(expression.left, i) > evaluate(expression.right, i) ? 1 : 0
        case 'greaterOrEqual':
          return evaluate(expression.left, i) >= evaluate(expression.right, i) ? 1 : 0
        case 'and':
          return isTrue(evaluate(expression.left, i)) && isTrue(evaluate(expression.right, i)) ? 1 : 0
        case 'or':
          return isTrue(evaluate(expression.left, i)) || isTrue(evaluate(expression.right, i)) ? 1 : 0
        case 'select':
          return evaluate(isTrue(evaluate(expression.condition, i)) ? expression.whenTrue : expression.whenFalse, i)
      }
    }
    const instance = new WasmPatch(
      { module: new WebAssembly.Module(bytes), channels: patch.channels },
      48000,
      blockSize,
    )
    // Plain arrays, unlike typed ones, compare NaN and -0 exactly.
    const expected = patch.body.map((statement) =>
      Array.from({ length: blockSize }, (_, i) => evaluate((statement as Extract<IrStatement, { kind: 'setOutput' }>).value, i)),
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
    fixedValues: [],
    blockBody: [],
    locals: Array.from({ length: count }, () => 'sample'),
    states: [],
    delays: [],
    tables: [],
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
    params: ids.map((id) => ({ id, min: 0, max: 1000, default: id })),
    fixedValues: [],
    blockBody: [],
    locals: [],
    states: [],
    delays: [],
    tables: [],
    body: ids.map((id) => ({ kind: 'setOutput', channel: id, value: { kind: 'param', type: 'sample', param: id } })),
  }
  const module = new WebAssembly.Module(generateWasm(patch))
  const instance = new WasmPatch({ module, channels: patch.channels }, 48000, blockSize)
  const play = () => instance.process([]).map((samples) => samples[0])
  expect(play()).toEqual(ids)
  for (const id of ids) instance.setParam(id, 999 - id)
  expect(play()).toEqual(ids.map((id) => 999 - id))
})

test('keeps many states between samples, apart from each other and from the params', () => {
  const ids = Array.from({ length: 200 }, (_, id) => id)
  const state = (state: number): IrExpression => ({ kind: 'state', type: 'sample', state })
  const param: IrExpression = { kind: 'param', type: 'sample', param: 0 }
  const patch: IrPatch = {
    channels: { inputs: 0, outputs: ids.length },
    params: [{ id: 0, min: 0, max: 1, default: 1 }],
    fixedValues: [],
    blockBody: [],
    locals: [],
    states: ids.map((id) => ({ type: 'sample', initial: -id })),
    delays: [],
    tables: [],
    body: [
      ...ids.map((id) => ({ kind: 'setOutput', channel: id, value: state(id) }) as const),
      ...ids.map((id) => {
        const step = operation('multiply', param, constant(id))
        return { kind: 'setState', state: id, value: operation('add', state(id), step) } as const
      }),
    ],
  }
  const module = new WebAssembly.Module(generateWasm(patch))
  const instance = new WasmPatch({ module, channels: patch.channels }, 48000, blockSize)
  const play = () => instance.process([]).map((samples) => [samples[0], samples[1], samples.at(-1)])
  const expected = (...factors: number[]) => ids.map((id) => factors.map((factor) => factor * id))
  expect(play()).toEqual(expected(-1, 0, 126))
  expect(play()).toEqual(expected(127, 128, 254))
})

test('computes fixed values from the sample rate and from each other', () => {
  const fixed = (fixed: number): IrExpression => ({ kind: 'fixed', type: 'sample', fixed })
  const sampleRate: IrExpression = { kind: 'sampleRate', type: 'sample' }
  const patch: IrPatch = {
    channels: { inputs: 0, outputs: 3 },
    params: [{ id: 0, min: 0, max: 1, default: 1 }],
    fixedValues: [
      operation('divide', sampleRate, constant(1000)),
      operation('multiply', fixed(0), fixed(0)),
      select(operation('lessThan', sampleRate, constant(46000)), fixed(1), constant(-1)),
    ],
    blockBody: [],
    locals: [],
    states: [{ type: 'sample', initial: 5 }],
    delays: [],
    tables: [],
    body: [0, 1, 2].map((index) => ({ kind: 'setOutput', channel: index, value: fixed(index) })),
  }
  const module = new WebAssembly.Module(generateWasm(patch))
  const play = (sampleRate: number) => {
    const instance = new WasmPatch({ module, channels: patch.channels }, sampleRate, blockSize)
    instance.reset()
    return instance.process([]).map((samples) => samples.at(-1))
  }
  expect(play(44100)).toEqual([44.1, 44.1 * 44.1, 44.1 * 44.1])
  expect(play(48000)).toEqual([48, 48 * 48, -1])
})

describe('a branch', () => {
  const local = (local: number): IrExpression => ({ kind: 'local', type: 'sample', local })
  const setLocal = (local: number, value: number): IrStatement => ({ kind: 'setLocal', local, value: constant(value) })
  const branch = (condition: IrExpression, whenTrue: IrStatement[], whenFalse: IrStatement[]): IrStatement => ({ kind: 'if', condition, whenTrue, whenFalse })

  test.each([
    ...specialValues.map((value) => [constant(value), value !== 0] as const),
    ...comparisons.map((kind) => [operation(kind, constant(1), constant(2)), ['notEqual', 'lessThan', 'lessOrEqual'].includes(kind)] as const),
  ])('runs the side that %j chooses', (condition, isTrue) => {
    const patch: IrPatch = {
      ...createPatch(0, [0, 1, 2, 3].map(local)),
      locals: ['sample', 'sample', 'sample', 'sample'],
    }
    patch.body.unshift(
      ...[0, 1, 2, 3].map((index) => setLocal(index, 0)),
      branch(condition, [setLocal(0, 1)], [setLocal(0, 2)]),
      branch(condition, [setLocal(1, 1)], []),
      branch(condition, [], [setLocal(2, 2)]),
      branch(condition, [branch(condition, [setLocal(3, 1)], [setLocal(3, 5)])], [branch(condition, [setLocal(3, 5)], [setLocal(3, 2)])]),
    )
    const instance = new WasmPatch({ module: new WebAssembly.Module(generateWasm(patch)), channels: patch.channels }, 48000, blockSize)
    expect(instance.process([]).map((samples) => samples.at(-1))).toEqual(isTrue ? [1, 1, 0, 1] : [2, 0, 2, 2])
  })

  test('moves the delays on that it writes, and no others', () => {
    const readDelay = (delay: number): IrExpression => ({ kind: 'readDelay', type: 'sample', delay, time: constant(2) })
    const writeDelay = (delay: number): IrStatement => ({ kind: 'writeDelay', delay, value: input(0) })
    const patch: IrPatch = {
      ...createPatch(2, [readDelay(0), readDelay(1), readDelay(2)]),
      delays: [0, 1, 2].map(() => ({ type: 'sample', maximum: constant(3) })),
      tables: [],
    }
    patch.body.push(writeDelay(0), branch(input(1), [writeDelay(1)], [writeDelay(2)]))
    const instance = new WasmPatch({ module: new WebAssembly.Module(generateWasm(patch)), channels: patch.channels }, 48000, 10)
    const inputs = [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [1, 1, 0, 0, 0, 1, 0, 1, 1, 0]].map((samples) => Float32Array.from(samples))
    const expected = [
      [0, 0, 1, 2, 3, 4, 5, 6, 7, 8],
      [0, 0, 1, 1, 1, 1, 2, 2, 6, 8],
      [0, 0, 0, 0, 3, 4, 4, 5, 5, 5],
    ]
    expect(instance.process(inputs).map((samples) => Array.from(samples))).toEqual(expected)
    instance.reset()
    expect(instance.process(inputs).map((samples) => Array.from(samples))).toEqual(expected)
  })
})

describe('a table', () => {
  const read = (table: number, index: IrExpression): IrExpression => ({ kind: 'readTable', type: 'sample', table, index })
  const write = (table: number, index: IrExpression, value: IrExpression): IrStatement => ({ kind: 'writeTable', table, index, value })
  const table = (length: number, content: number[] | null = null) => ({ type: 'sample', length: constant(length), content, params: null, isConstant: false, delays: null, file: null }) as const
  const startPatch = (patch: IrPatch) => new WasmPatch({ module: new WebAssembly.Module(generateWasm(patch)), channels: patch.channels }, 48000, 1)
  const play = (instance: WasmPatch) => instance.process([]).map((samples) => samples[0]!)

  test.each([
    [0, 1], [-0, 1], [0.99, 1], [1, 2], [2.5, 3], [3, 3], [1e9, 3], [2 ** 32, 3], [2 ** 32 + 1, 3], [1e300, 3], [Infinity, 3],
    [-0.5, 1], [-1, 1], [-(2 ** 32) + 1, 1], [-1e300, 1], [-Infinity, 1], [NaN, 1],
  ])('limits the index %p, for reading and writing', (index, item) => {
    // Others in front and behind, which stay as they are.
    const tables = [table(3), table(3, [1, 2, 3]), table(3)]
    const reading: IrPatch = { ...createPatch(0, [read(1, constant(index))]), tables }
    expect(play(startPatch(reading))).toEqual([item])
    const writing: IrPatch = { ...createPatch(0, [0, 1, 2].flatMap((table) => [0, 1, 2].map((i) => read(table, constant(i))))), tables }
    writing.body.unshift(write(1, constant(index), constant(9)))
    expect(play(startPatch(writing))).toEqual([0, 0, 0, ...[1, 2, 3].map((value) => (value === item ? 9 : value)), 0, 0, 0])
  })

  test('takes a write at once, and any number of them', () => {
    const at = constant(2)
    const output = (channel: number): IrStatement => ({ kind: 'setOutput', channel, value: read(0, at) })
    const patch: IrPatch = { ...createPatch(0, []), channels: { inputs: 0, outputs: 3 }, tables: [table(4)] }
    patch.body.push(output(0), write(0, at, operation('add', read(0, at), constant(1))), output(1), write(0, at, operation('multiply', read(0, at), constant(2))), output(2))
    const instance = startPatch(patch)
    expect([play(instance), play(instance)]).toEqual([[0, 1, 2], [2, 3, 6]])
  })

  test('can take an index from a table, itself included', () => {
    const tables = [table(3, [2, 0, 1]), table(3, [1, 2, 0])]
    const patch = createPatch(0, [0, 1, 2].map((i) => read(0, read(1, read(0, constant(i))))))
    expect(play(startPatch({ ...patch, tables }))).toEqual([2, 0, 1].map((i) => [2, 0, 1][[1, 2, 0][i]!]!))
  })

  test('starts over with a reset, next to delays', () => {
    const patch: IrPatch = {
      ...createPatch(0, [read(0, constant(1)), read(1, constant(1)), { kind: 'readDelay', type: 'sample', delay: 0, time: constant(1) }]),
      delays: [{ type: 'sample', maximum: constant(5) }],
      tables: [table(2, [0.1, -0]), table(2)],
    }
    patch.body.push(write(0, constant(1), constant(4)), write(1, constant(1), constant(5)), { kind: 'writeDelay', delay: 0, value: constant(6) })
    const instance = startPatch(patch)
    expect([play(instance), play(instance)]).toEqual([[-0, 0, 0], [4, 5, 6]])
    instance.reset()
    expect(play(instance)).toEqual([-0, 0, 0])
  })

  test('with params only changes by their ids, and stays through a reset', () => {
    const withParams = (firstId: number, content: number[]) => ({ ...table(content.length, content), params: { firstId, min: -1, max: 5 } })
    const tables = [table(1, [9]), withParams(1, [1, 2, 3]), table(2), withParams(5, [0, 0])]
    const items = tables.flatMap(({ length }, i) => Array.from({ length: (length as { value: number }).value }, (_, item) => read(i, constant(item))))
    const params = [0, 4].map((id) => ({ id, min: -1, max: 5, default: 0.5 }))
    const values = [0, 1].map((param): IrExpression => ({ kind: 'param', type: 'sample', param }))
    const instance = startPatch({ ...createPatch(0, [...items, ...values]), params, tables })
    const initial = [9, 1, 2, 3, 0, 0, 0, 0, 0.5, 0.5]
    expect(play(instance)).toEqual(initial)
    for (const id of [-1, 7, 2 ** 31 - 1, -(2 ** 31)]) instance.setParam(id, 4)
    for (let id = 0; id < 7; id++) instance.setParam(id, NaN)
    expect(play(instance)).toEqual(initial)
    const expected = initial.slice()
    // Where the output of each id is.
    for (const [id, output] of [8, 1, 2, 3, 9, 6, 7].entries()) {
      instance.setParam(id, id === 2 ? -7 : id === 3 ? Infinity : id / 4)
      expected[output] = id === 2 ? -1 : id === 3 ? 5 : id / 4
      expect(play(instance)).toEqual(expected)
    }
    instance.reset()
    expect(play(instance)).toEqual(expected)
  })

  test('that is constant can have any values, and does not count towards the limit', () => {
    const content = [NaN, -0, Infinity, 1e-40]
    const patch: IrPatch = { ...createPatch(0, content.map((_, i) => read(1, constant(i)))), tables: [table(maxTableItems), { ...table(4, content), isConstant: true }] }
    const instance = startPatch(patch)
    expect(play(instance)).toEqual(content)
    instance.reset()
    expect(play(instance)).toEqual(content)
  })

  test('has as many items as the sample rate asks for', () => {
    const length = operation('multiply', { kind: 'sampleRate', type: 'sample' }, constant(2))
    const patch: IrPatch = { ...createPatch(0, [read(1, constant(1e9))]), tables: [table(1), { type: 'sample', length, content: null, params: null, isConstant: false, delays: null, file: null }] }
    patch.body.push(write(1, constant(95999), constant(7)))
    const instance = startPatch(patch)
    expect([play(instance), play(instance)]).toEqual([[0], [7]])
  })

  test('has a limited number of items', () => {
    const getStatus = (...lengths: number[]) => {
      const delays = [{ type: 'sample', maximum: constant(maxDelaySamples) } as const]
      const patch: IrPatch = { ...createPatch(0, []), delays, tables: lengths.map((length) => table(length)) }
      const { exports } = new WebAssembly.Instance(new WebAssembly.Module(generateWasm(patch)))
      return (exports as unknown as PatchExports).init(48000)
    }
    expect(getStatus(maxTableItems)).toBe(startStatus.ok)
    expect(getStatus(maxTableItems, 1)).toBe(startStatus.tablesTooLong)
    for (const length of [0, -1, NaN, Infinity, maxTableItems + 1]) expect(getStatus(1, length)).toBe(3)
  })
})

test('encodes integers as LEB128', () => {
  expect(encodeUnsigned(127)).toEqual([0x7f])
  expect(encodeUnsigned(128)).toEqual([0x80, 0x01])
  expect(encodeUnsigned(624485)).toEqual([0xe5, 0x8e, 0x26])
  expect(encodeSigned(63)).toEqual([0x3f])
  expect(encodeSigned(64)).toEqual([0xc0, 0x00])
  expect(encodeSigned(-1)).toEqual([0x7f])
  expect(encodeSigned(-123456)).toEqual([0xc0, 0xbb, 0x78])
  expect(encodeSigned64(64n)).toEqual([0xc0, 0x00])
  expect(encodeSigned64(0x3ff0000000000000n)).toEqual([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0xf8, 0x3f])
  // The highest bit is the sign.
  expect(encodeSigned64(0xffffffffffffffffn)).toEqual([0x7f])
})
