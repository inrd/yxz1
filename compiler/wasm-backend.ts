import { maxDelaySamples, startStatus } from '../runtime/abi'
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
  encodeSigned64,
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
    // From 2^52 to 2^53, the lowest bits of an f64 are those of a whole number. Adding 2^52 + 1023
    // therefore puts the exponent there, and the shift moves it to its place and everything else out.
    powerOfTwo: [
      opcode.f64Const, ...encodeF64(2 ** 52 + 1023), opcode.f64Add,
      opcode.i64ReinterpretF64, opcode.i64Const, 52, opcode.i64Shl, opcode.f64ReinterpretI64,
    ],
    exponent: [
      opcode.i64ReinterpretF64, opcode.i64Const, 52, opcode.i64ShrU, opcode.i32WrapI64,
      opcode.i32Const, ...encodeSigned(0x7ff), opcode.i32And, opcode.f64ConvertI32U,
      opcode.f64Const, ...encodeF64(1023), opcode.f64Sub,
    ],
    // Keeps the sign and the bits of the fraction, and sets the exponent to 0.
    fraction: [
      opcode.i64ReinterpretF64, opcode.i64Const, ...encodeSigned64(0x800fffffffffffffn), opcode.i64And,
      opcode.i64Const, ...encodeSigned64(0x3ff0000000000000n), opcode.i64Or, opcode.f64ReinterpretI64,
    ],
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

// The locals of `init`. The first one is its parameter.
const initLocal = { sampleRate: 0, maximum: 1, total: 2, length: 3, end: 4 } as const

/**
 * The globals, which keep what outlives a call of `process`. They hold samples up to `position`,
 * and i32 from there on.
 */
interface Globals {
  sampleRate: number
  firstOfParams: number
  firstOfStates: number
  firstOfFixed: number
  /**
   * Counts the samples, for the delays. It wraps around after 2^32, which does not
   * matter, because the lengths of the buffers divide that.
   */
  position: number
  /**
   * Two for each delay, set once by `init`: the address of its ring buffer, and the length of that
   * in samples minus 1. A value is at the position of its sample modulo the length. That is a power
   * of two, so this mask does the modulo, and no index can lead outside of the buffer.
   */
  firstOfRings: number
  /**
   * For each delay that is written in a branch, what it has instead of `position`: counts the values
   * that it was given, because it stands still while the branch does not run.
   */
  ownPositions: ReadonlyMap<number, number>
  count: number
}

function layOutGlobals({ params, fixedValues, states, delays, body }: IrPatch): Globals {
  const firstOfParams = 1
  const firstOfStates = firstOfParams + params.length
  const firstOfFixed = firstOfStates + states.length
  const position = firstOfFixed + fixedValues.length
  const firstOfRings = position + 1
  const firstOfOwnPositions = firstOfRings + 2 * delays.length
  const ownPositions = new Map(findBranchDelays(body).map((delay, i) => [delay, firstOfOwnPositions + i]))
  const count = firstOfOwnPositions + ownPositions.size
  return { sampleRate: 0, firstOfParams, firstOfStates, firstOfFixed, position, firstOfRings, ownPositions, count }
}

/** The delays that are written in a branch. */
function findBranchDelays(body: IrStatement[], isBranch = false): number[] {
  return body.flatMap((statement) => {
    if (statement.kind === 'if') return [...findBranchDelays(statement.whenTrue, true), ...findBranchDelays(statement.whenFalse, true)]
    return isBranch && statement.kind === 'writeDelay' ? statement.delay : []
  })
}

/** Writes a module with the interface in `runtime/abi.ts`. */
export function generateWasm(patch: IrPatch): Uint8Array<ArrayBuffer> {
  const globals = layOutGlobals(patch)
  const locals = [i32, types.sample.valueType, i32, ...patch.locals.map((type) => types[type].valueType)]
  const functions = [
    { name: 'init', params: [f64], results: [i32], body: encodeBody([f64, f64, i32, i32], generateInit(patch, globals)) },
    { name: 'process', params: [i32, i32, i32], results: [], body: encodeBody(locals, generateProcess(patch, globals)) },
    { name: 'setParam', params: [i32, f64], results: [], body: encodeBody([], generateSetParam(patch, globals)) },
    { name: 'reset', params: [], results: [], body: encodeBody([], generateReset(patch, globals)) },
  ]
  const { valueType, encodeConstant } = types.sample
  const sampleGlobals = Array.from({ length: globals.position }, () => encodeMutableGlobal(valueType, encodeConstant(0)))
  const integerGlobals = Array.from({ length: globals.count - globals.position }, () => encodeMutableGlobal(i32, [opcode.i32Const, 0]))
  // No pages of its own, and no maximum, because `init` adds those for the delays and the host those for the signals.
  const memory = [0x00, 0]
  return encodeModule([
    encodeSection('type', functions.map(({ params, results }) => encodeFunctionType(params, results))),
    encodeSection('function', functions.map((_, index) => encodeUnsigned(index))),
    encodeSection('memory', [memory]),
    encodeSection('global', [...sampleGlobals, ...integerGlobals]),
    encodeSection('export', [
      [...encodeName('memory'), exportKind.memory, 0],
      ...functions.map(({ name }, index) => [...encodeName(name), exportKind.function, index]),
    ]),
    encodeSection('code', functions.map(({ body }) => body)),
  ])
}

function generateInit(patch: IrPatch, globals: Globals): number[] {
  const code: number[] = [opcode.localGet, 0, opcode.globalSet, ...encodeUnsigned(globals.sampleRate)]
  for (const [id, param] of patch.params.entries()) {
    code.push(...types.sample.encodeConstant(param.default))
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfParams + id))
  }
  for (const [index, value] of patch.fixedValues.entries()) {
    generateExpression(value, globals, code)
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfFixed + index))
  }
  if (patch.delays.length > 0) generateAllocation(patch, globals, code)
  generateStateReset(patch, globals, code)
  code.push(opcode.i32Const, ...encodeSigned(startStatus.ok))
  return code
}

/**
 * Adds the memory for the delays, or returns from `init` with what is wrong. New memory is 0
 * already. Every sample reads before it writes, so a buffer needs no room beyond the longest time.
 */
function generateAllocation({ delays }: IrPatch, globals: Globals, code: number[]): void {
  const { add, lessOrEqual, greaterThan, greaterOrEqual, toInteger, encodeConstant } = types.sample
  const { maximum, total, length, end } = initLocal
  const returnIf = (status: number) =>
    code.push(opcode.if, emptyBlock, opcode.i32Const, ...encodeSigned(status), opcode.return, opcode.end)
  const pageShift = [opcode.i32Const, ...encodeSigned(Math.log2(pageBytes))]

  code.push(...longOpcode.memorySize, ...pageShift, opcode.i32Shl, opcode.localSet, end)
  for (const [index, delay] of delays.entries()) {
    generateExpression(delay.maximum, globals, code)
    // Neither comparison holds for NaN.
    code.push(opcode.localTee, maximum, ...encodeConstant(1), greaterOrEqual)
    code.push(opcode.localGet, maximum, ...encodeConstant(maxDelaySamples), lessOrEqual, opcode.i32And, opcode.i32Eqz)
    returnIf(index + 1)
    code.push(opcode.localGet, maximum, opcode.f64Ceil, opcode.localTee, maximum)
    code.push(opcode.localGet, total, add, opcode.localTee, total, ...encodeConstant(maxDelaySamples), greaterThan)
    returnIf(startStatus.delaysTooLong)

    // The next power of two: 1 << (32 - clz(maximum - 1)). For 1, a shift by 0.
    code.push(opcode.i32Const, 1, opcode.i32Const, 32, opcode.localGet, maximum, ...toInteger)
    code.push(opcode.i32Const, 1, opcode.i32Sub, opcode.i32Clz, opcode.i32Sub, opcode.i32Shl, opcode.localSet, length)
    const { start, mask } = getRing(index, globals)
    code.push(opcode.localGet, end, opcode.globalSet, ...start)
    code.push(opcode.localGet, length, opcode.i32Const, 1, opcode.i32Sub, opcode.globalSet, ...mask)
    code.push(opcode.localGet, length, opcode.i32Const, sampleShift, opcode.i32Shl)
    code.push(opcode.localGet, end, opcode.i32Add, opcode.localSet, end)
  }
  code.push(opcode.localGet, end, opcode.i32Const, ...encodeSigned(pageBytes - 1), opcode.i32Add, ...pageShift, opcode.i32ShrU)
  code.push(...longOpcode.memorySize, opcode.i32Sub, ...longOpcode.memoryGrow)
  code.push(opcode.i32Const, ...encodeSigned(-1), opcode.i32Eq)
  returnIf(startStatus.outOfMemory)
}

/** The encoded indices of the globals of a delay. */
function getRing(delay: number, { firstOfRings }: Globals): { start: number[]; mask: number[] } {
  const first = firstOfRings + 2 * delay
  return { start: encodeUnsigned(first), mask: encodeUnsigned(first + 1) }
}

function generateReset(patch: IrPatch, globals: Globals): number[] {
  const code: number[] = []
  generateStateReset(patch, globals, code)
  for (const index of patch.delays.keys()) {
    const { start, mask } = getRing(index, globals)
    code.push(opcode.globalGet, ...start, opcode.i32Const, 0)
    code.push(opcode.globalGet, ...mask, opcode.i32Const, 1, opcode.i32Add, opcode.i32Const, sampleShift, opcode.i32Shl)
    code.push(...longOpcode.memoryFill)
  }
  return code
}

function generateStateReset({ states }: IrPatch, globals: Globals, code: number[]): void {
  for (const [state, { type, initial }] of states.entries()) {
    code.push(...types[type].encodeConstant(initial), opcode.globalSet, ...encodeUnsigned(globals.firstOfStates + state))
  }
}

function generateSetParam({ params }: IrPatch, globals: Globals): number[] {
  const { encodeConstant, notEqual, min, max } = types.sample
  const id = 0
  const value = 1
  // Only NaN differs from itself.
  const code: number[] = [opcode.localGet, value, opcode.localGet, value, notEqual]
  code.push(opcode.if, emptyBlock, opcode.return, opcode.end)
  for (const [index, param] of params.entries()) {
    code.push(opcode.localGet, id, opcode.i32Const, ...encodeSigned(index), opcode.i32Eq)
    code.push(opcode.if, emptyBlock)
    code.push(opcode.localGet, value)
    code.push(...encodeConstant(param.min), max, ...encodeConstant(param.max), min)
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfParams + index), opcode.end)
  }
  return code
}

/**
 * A loop over the samples. `in` and `out` advance with it and point to the
 * current sample of channel 0, while `n` counts down.
 */
function generateProcess({ body }: IrPatch, globals: Globals): number[] {
  const positionGlobal = encodeUnsigned(globals.position)
  const code: number[] = []
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(sampleBytes), opcode.i32Mul)
  code.push(opcode.localSet, local.channelBytes)
  code.push(opcode.globalGet, ...positionGlobal, opcode.localSet, local.position)
  code.push(opcode.block, emptyBlock, opcode.loop, emptyBlock)
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(0), opcode.i32LeS)
  code.push(opcode.brIf, 1)
  for (const statement of body) generateStatement(statement, globals, code)
  generateIncrement(local.in, sampleBytes, code)
  generateIncrement(local.out, sampleBytes, code)
  generateIncrement(local.n, -1, code)
  generateIncrement(local.position, 1, code)
  code.push(opcode.br, 0, opcode.end, opcode.end)
  code.push(opcode.localGet, local.position, opcode.globalSet, ...positionGlobal)
  return code
}

function generateStatement(statement: IrStatement, globals: Globals, code: number[]): void {
  switch (statement.kind) {
    case 'setOutput':
      generateAddress(local.out, statement.channel, code)
      generateExpression(statement.value, globals, code)
      code.push(types[statement.value.type].store, ...sampleAccess)
      break
    case 'setLocal':
      generateExpression(statement.value, globals, code)
      code.push(opcode.localSet, ...encodeUnsigned(local.firstOfPatch + statement.local))
      break
    case 'setState':
      generateExpression(statement.value, globals, code)
      code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfStates + statement.state))
      break
    case 'writeDelay': {
      generatePosition(statement.delay, globals, code)
      generateRingAddress(statement.delay, globals, code)
      generateExpression(statement.value, globals, code)
      code.push(types[statement.value.type].store, ...sampleAccess)
      const ownPosition = globals.ownPositions.get(statement.delay)
      if (ownPosition === undefined) break
      generatePosition(statement.delay, globals, code)
      code.push(opcode.i32Const, 1, opcode.i32Add, opcode.globalSet, ...encodeUnsigned(ownPosition))
      break
    }
    case 'if':
      generateCondition(statement.condition, globals, code)
      code.push(opcode.if, emptyBlock)
      for (const inner of statement.whenTrue) generateStatement(inner, globals, code)
      if (statement.whenFalse.length > 0) code.push(opcode.else)
      for (const inner of statement.whenFalse) generateStatement(inner, globals, code)
      code.push(opcode.end)
      break
  }
}

/** The position at which a delay gets its next value. */
function generatePosition(delay: number, { ownPositions }: Globals, code: number[]): void {
  const ownPosition = ownPositions.get(delay)
  if (ownPosition === undefined) code.push(opcode.localGet, local.position)
  else code.push(opcode.globalGet, ...encodeUnsigned(ownPosition))
}

/** Turns the position on the stack into the address of its value. */
function generateRingAddress(delay: number, globals: Globals, code: number[]): void {
  const { start, mask } = getRing(delay, globals)
  code.push(opcode.globalGet, ...mask, opcode.i32And, opcode.i32Const, sampleShift, opcode.i32Shl)
  code.push(opcode.globalGet, ...start, opcode.i32Add)
}

function generateExpression(expression: IrExpression, globals: Globals, code: number[]): void {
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
      code.push(opcode.globalGet, ...encodeUnsigned(globals.sampleRate))
      break
    case 'fixed':
      code.push(opcode.globalGet, ...encodeUnsigned(globals.firstOfFixed + expression.fixed))
      break
    case 'param':
      code.push(opcode.globalGet, ...encodeUnsigned(globals.firstOfParams + expression.param))
      break
    case 'local':
      code.push(opcode.localGet, ...encodeUnsigned(local.firstOfPatch + expression.local))
      break
    case 'state':
      code.push(opcode.globalGet, ...encodeUnsigned(globals.firstOfStates + expression.state))
      break
    case 'readDelay': {
      generatePosition(expression.delay, globals, code)
      generateExpression(expression.time, globals, code)
      code.push(...types[expression.time.type].toInteger, opcode.i32Sub)
      generateRingAddress(expression.delay, globals, code)
      code.push(type.load, ...sampleAccess)
      break
    }
    case 'flush':
      // Selects the first value if the comparison holds, which it never does for NaN.
      code.push(...type.encodeConstant(0))
      generateExpression(expression.operand, globals, code)
      code.push(opcode.localTee, local.flushed, opcode.localGet, local.flushed, type.absolute)
      code.push(...type.encodeConstant(flushThreshold), type.lessThan, opcode.select)
      break
    case 'negate':
    case 'absolute':
    case 'squareRoot':
    case 'floor':
      generateExpression(expression.operand, globals, code)
      code.push(type[expression.kind])
      break
    case 'powerOfTwo':
    case 'exponent':
    case 'fraction':
      generateExpression(expression.operand, globals, code)
      code.push(...type[expression.kind])
      break
    case 'add':
    case 'subtract':
    case 'multiply':
    case 'divide':
    case 'min':
    case 'max':
      generateExpression(expression.left, globals, code)
      generateExpression(expression.right, globals, code)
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
      generateCondition(expression, globals, code)
      code.push(type.convertCondition)
      break
    case 'select':
      generateExpression(expression.whenTrue, globals, code)
      generateExpression(expression.whenFalse, globals, code)
      generateCondition(expression.condition, globals, code)
      code.push(opcode.select)
      break
  }
}

/** Gives an i32: 0 if the expression is 0 or -0, otherwise 1. */
function generateCondition(expression: IrExpression, globals: Globals, code: number[]): void {
  switch (expression.kind) {
    case 'equal':
    case 'notEqual':
    case 'lessThan':
    case 'lessOrEqual':
    case 'greaterThan':
    case 'greaterOrEqual':
      generateExpression(expression.left, globals, code)
      generateExpression(expression.right, globals, code)
      code.push(types[expression.left.type][expression.kind])
      break
    case 'and':
    case 'or':
      generateCondition(expression.left, globals, code)
      generateCondition(expression.right, globals, code)
      code.push(expression.kind === 'and' ? opcode.i32And : opcode.i32Or)
      break
    default: {
      const type = types[expression.type]
      generateExpression(expression, globals, code)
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
