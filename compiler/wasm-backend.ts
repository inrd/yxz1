import { flushThreshold, type IrExpression, type IrPatch, type IrStatement, type IrType } from './ir'
import {
  emptyBlock,
  encodeBody,
  encodeF64,
  encodeFunctionType,
  encodeModule,
  encodeMutableGlobal,
  encodeName,
  encodeSection,
  encodeSigned,
  encodeUnsigned,
  exportKind,
  longOpcode,
  opcode,
  valueType,
} from './wasm-format'

const { i32, f64 } = valueType

/** What each IR type is in WebAssembly. Buffers hold f64, so `sample` needs no conversion. */
const types = {
  sample: {
    valueType: f64,
    encodeConstant: (value: number) => [opcode.f64Const, ...encodeF64(value)],
    load: opcode.f64Load,
    store: opcode.f64Store,
    negate: opcode.f64Neg,
    absolute: opcode.f64Abs,
    squareRoot: opcode.f64Sqrt,
    floor: opcode.f64Floor,
    add: opcode.f64Add,
    subtract: opcode.f64Sub,
    multiply: opcode.f64Mul,
    divide: opcode.f64Div,
    min: opcode.f64Min,
    max: opcode.f64Max,
    // Comparisons give a condition: an i32 that is 1 or 0.
    equal: opcode.f64Eq,
    notEqual: opcode.f64Ne,
    lessThan: opcode.f64Lt,
    lessOrEqual: opcode.f64Le,
    greaterThan: opcode.f64Gt,
    greaterOrEqual: opcode.f64Ge,
    convertCondition: opcode.f64ConvertI32U,
    toInteger: longOpcode.i32TruncSatF64S,
  },
} satisfies Record<IrType, object>

const sampleBytes = 8

/** The factor `sampleBytes` as a shift. */
const sampleShift = 3

const pageBytes = 65536

/** The alignment (2^3 bytes) and offset that loads and stores of samples carry. */
const sampleAccess = [sampleShift, 0]

// The locals of `process`. The first three are its parameters. Those of the patch come last.
const local = { in: 0, out: 1, n: 2, channelBytes: 3, flushed: 4, position: 5, firstOfPatch: 6 } as const

/** The globals, which keep what outlives a call of `process`. All but the last one hold samples. */
interface Globals {
  sampleRate: number
  firstOfParams: number
  firstOfStates: number
  firstOfFixed: number
  /**
   * An i32 that counts the samples, for the delays. It wraps around after 2^32, which does not
   * matter, because the lengths of the buffers divide that.
   */
  position: number
}

function layOutGlobals({ params, fixedValues, states }: IrPatch): Globals {
  const firstOfParams = 1
  const firstOfStates = firstOfParams + params.length
  const firstOfFixed = firstOfStates + states.length
  return { sampleRate: 0, firstOfParams, firstOfStates, firstOfFixed, position: firstOfFixed + fixedValues.length }
}

/**
 * A ring buffer in memory. A value is at the position of its sample modulo the length. That is a
 * power of two, so a mask does the modulo, and no index can lead outside of the buffer.
 */
interface Ring {
  /** In bytes. */
  start: number
  /** In samples. */
  length: number
}

interface Memory {
  /** One for each delay. */
  rings: Ring[]
  pages: number
}

/** Every sample reads before it writes, so a buffer needs no room beyond the longest time. */
function layOutMemory({ delays }: IrPatch): Memory {
  let end = 0
  const rings = delays.map(({ maximum }) => {
    const ring = { start: end, length: 2 ** Math.ceil(Math.log2(Math.ceil(maximum))) }
    end += ring.length * sampleBytes
    return ring
  })
  return { rings, pages: Math.ceil(end / pageBytes) }
}

interface Layout {
  globals: Globals
  rings: Ring[]
}

/** Writes a module with the interface in `runtime/abi.ts`. */
export function generateWasm(patch: IrPatch): Uint8Array<ArrayBuffer> {
  const { rings, pages } = layOutMemory(patch)
  const layout = { globals: layOutGlobals(patch), rings }
  const locals = [i32, types.sample.valueType, i32, ...patch.locals.map((type) => types[type].valueType)]
  const functions = [
    { name: 'init', params: [f64], body: encodeBody([], generateInit(patch, layout)) },
    { name: 'process', params: [i32, i32, i32], body: encodeBody(locals, generateProcess(patch, layout)) },
    { name: 'setParam', params: [i32, f64], body: encodeBody([], generateSetParam(patch, layout)) },
    { name: 'reset', params: [], body: encodeBody([], generateReset(patch, layout)) },
  ]
  const { valueType, encodeConstant } = types.sample
  const sampleGlobals = Array.from({ length: layout.globals.position }, () => encodeMutableGlobal(valueType, encodeConstant(0)))
  const positionGlobal = encodeMutableGlobal(i32, [opcode.i32Const, 0])
  // Only the pages for the delays, and no maximum so that the host can add some.
  const memory = [0x00, ...encodeUnsigned(pages)]
  return encodeModule([
    encodeSection('type', functions.map(({ params }) => encodeFunctionType(params))),
    encodeSection('function', functions.map((_, index) => encodeUnsigned(index))),
    encodeSection('memory', [memory]),
    encodeSection('global', [...sampleGlobals, positionGlobal]),
    encodeSection('export', [
      [...encodeName('memory'), exportKind.memory, 0],
      ...functions.map(({ name }, index) => [...encodeName(name), exportKind.function, index]),
    ]),
    encodeSection('code', functions.map(({ body }) => body)),
  ])
}

/** Leaves the delays alone, because memory starts out as 0, and filling it would take time. */
function generateInit(patch: IrPatch, layout: Layout): number[] {
  const { globals } = layout
  const code: number[] = [opcode.localGet, 0, opcode.globalSet, ...encodeUnsigned(globals.sampleRate)]
  for (const param of patch.params) {
    code.push(...types.sample.encodeConstant(param.default))
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfParams + param.id))
  }
  for (const [index, value] of patch.fixedValues.entries()) {
    generateExpression(value, layout, code)
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfFixed + index))
  }
  code.push(...generateStateReset(patch, globals))
  return code
}

function generateReset(patch: IrPatch, { globals, rings }: Layout): number[] {
  const code = generateStateReset(patch, globals)
  for (const { start, length } of rings) {
    for (const value of [start, 0, length * sampleBytes]) code.push(opcode.i32Const, ...encodeSigned(value))
    code.push(...longOpcode.memoryFill)
  }
  return code
}

function generateStateReset({ states }: IrPatch, globals: Globals): number[] {
  return states.flatMap(({ type, initial }, state) => [
    ...types[type].encodeConstant(initial),
    opcode.globalSet,
    ...encodeUnsigned(globals.firstOfStates + state),
  ])
}

function generateSetParam({ params }: IrPatch, { globals }: Layout): number[] {
  const { encodeConstant, notEqual, min, max } = types.sample
  const id = 0
  const value = 1
  // Only NaN differs from itself.
  const code: number[] = [opcode.localGet, value, opcode.localGet, value, notEqual]
  code.push(opcode.if, emptyBlock, opcode.return, opcode.end)
  for (const param of params) {
    code.push(opcode.localGet, id, opcode.i32Const, ...encodeSigned(param.id), opcode.i32Eq)
    code.push(opcode.if, emptyBlock)
    code.push(opcode.localGet, value)
    code.push(...encodeConstant(param.min), max, ...encodeConstant(param.max), min)
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfParams + param.id), opcode.end)
  }
  return code
}

/**
 * A loop over the samples. `in` and `out` advance with it and point to the
 * current sample of channel 0, while `n` counts down.
 */
function generateProcess({ body }: IrPatch, layout: Layout): number[] {
  const positionGlobal = encodeUnsigned(layout.globals.position)
  const code: number[] = []
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(sampleBytes), opcode.i32Mul)
  code.push(opcode.localSet, local.channelBytes)
  code.push(opcode.globalGet, ...positionGlobal, opcode.localSet, local.position)
  code.push(opcode.block, emptyBlock, opcode.loop, emptyBlock)
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(0), opcode.i32LeS)
  code.push(opcode.brIf, 1)
  for (const statement of body) generateStatement(statement, layout, code)
  generateIncrement(local.in, sampleBytes, code)
  generateIncrement(local.out, sampleBytes, code)
  generateIncrement(local.n, -1, code)
  generateIncrement(local.position, 1, code)
  code.push(opcode.br, 0, opcode.end, opcode.end)
  code.push(opcode.localGet, local.position, opcode.globalSet, ...positionGlobal)
  return code
}

function generateStatement(statement: IrStatement, layout: Layout, code: number[]): void {
  const { value } = statement
  switch (statement.kind) {
    case 'setOutput':
      generateAddress(local.out, statement.channel, code)
      generateExpression(value, layout, code)
      code.push(types[value.type].store, ...sampleAccess)
      break
    case 'setLocal':
      generateExpression(value, layout, code)
      code.push(opcode.localSet, ...encodeUnsigned(local.firstOfPatch + statement.local))
      break
    case 'setState':
      generateExpression(value, layout, code)
      code.push(opcode.globalSet, ...encodeUnsigned(layout.globals.firstOfStates + statement.state))
      break
    case 'writeDelay': {
      const ring = layout.rings[statement.delay]!
      code.push(opcode.localGet, local.position)
      generateRingOffset(ring, code)
      generateExpression(value, layout, code)
      code.push(types[value.type].store, sampleShift, ...encodeUnsigned(ring.start))
      break
    }
  }
}

/** Turns the position on the stack into the bytes from the start of the buffer. */
function generateRingOffset({ length }: Ring, code: number[]): void {
  code.push(opcode.i32Const, ...encodeSigned(length - 1), opcode.i32And)
  code.push(opcode.i32Const, sampleShift, opcode.i32Shl)
}

function generateExpression(expression: IrExpression, layout: Layout, code: number[]): void {
  const type = types[expression.type]
  switch (expression.kind) {
    case 'constant':
      code.push(...type.encodeConstant(expression.value))
      break
    case 'input':
      generateAddress(local.in, expression.channel, code)
      code.push(type.load, ...sampleAccess)
      break
    case 'sampleRate':
      code.push(opcode.globalGet, ...encodeUnsigned(layout.globals.sampleRate))
      break
    case 'fixed':
      code.push(opcode.globalGet, ...encodeUnsigned(layout.globals.firstOfFixed + expression.fixed))
      break
    case 'param':
      code.push(opcode.globalGet, ...encodeUnsigned(layout.globals.firstOfParams + expression.param))
      break
    case 'local':
      code.push(opcode.localGet, ...encodeUnsigned(local.firstOfPatch + expression.local))
      break
    case 'state':
      code.push(opcode.globalGet, ...encodeUnsigned(layout.globals.firstOfStates + expression.state))
      break
    case 'readDelay': {
      const ring = layout.rings[expression.delay]!
      code.push(opcode.localGet, local.position)
      generateExpression(expression.time, layout, code)
      code.push(...types[expression.time.type].toInteger, opcode.i32Sub)
      generateRingOffset(ring, code)
      code.push(type.load, sampleShift, ...encodeUnsigned(ring.start))
      break
    }
    case 'flush':
      // Selects the first value if the comparison holds, which it never does for NaN.
      code.push(...type.encodeConstant(0))
      generateExpression(expression.operand, layout, code)
      code.push(opcode.localTee, local.flushed, opcode.localGet, local.flushed, type.absolute)
      code.push(...type.encodeConstant(flushThreshold), type.lessThan, opcode.select)
      break
    case 'negate':
    case 'absolute':
    case 'squareRoot':
    case 'floor':
      generateExpression(expression.operand, layout, code)
      code.push(type[expression.kind])
      break
    case 'add':
    case 'subtract':
    case 'multiply':
    case 'divide':
    case 'min':
    case 'max':
      generateExpression(expression.left, layout, code)
      generateExpression(expression.right, layout, code)
      code.push(type[expression.kind])
      break
    case 'equal':
    case 'notEqual':
    case 'lessThan':
    case 'lessOrEqual':
    case 'greaterThan':
    case 'greaterOrEqual':
    case 'and':
    case 'or':
      generateCondition(expression, layout, code)
      code.push(type.convertCondition)
      break
    case 'select':
      generateExpression(expression.whenTrue, layout, code)
      generateExpression(expression.whenFalse, layout, code)
      generateCondition(expression.condition, layout, code)
      code.push(opcode.select)
      break
  }
}

/** Gives an i32: 0 if the expression is 0 or -0, otherwise 1. */
function generateCondition(expression: IrExpression, layout: Layout, code: number[]): void {
  switch (expression.kind) {
    case 'equal':
    case 'notEqual':
    case 'lessThan':
    case 'lessOrEqual':
    case 'greaterThan':
    case 'greaterOrEqual':
      generateExpression(expression.left, layout, code)
      generateExpression(expression.right, layout, code)
      code.push(types[expression.left.type][expression.kind])
      break
    case 'and':
    case 'or':
      generateCondition(expression.left, layout, code)
      generateCondition(expression.right, layout, code)
      code.push(expression.kind === 'and' ? opcode.i32And : opcode.i32Or)
      break
    default: {
      const type = types[expression.type]
      generateExpression(expression, layout, code)
      code.push(...type.encodeConstant(0), type.notEqual)
    }
  }
}

/** The address of a channel's current sample. */
function generateAddress(pointer: number, channel: number, code: number[]): void {
  code.push(opcode.localGet, pointer)
  if (channel === 0) return
  code.push(opcode.localGet, local.channelBytes, opcode.i32Const, ...encodeSigned(channel))
  code.push(opcode.i32Mul, opcode.i32Add)
}

function generateIncrement(variable: number, amount: number, code: number[]): void {
  code.push(opcode.localGet, variable, opcode.i32Const, ...encodeSigned(amount), opcode.i32Add)
  code.push(opcode.localSet, variable)
}
