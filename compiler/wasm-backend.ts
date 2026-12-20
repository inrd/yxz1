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
  },
} satisfies Record<IrType, object>

const sampleBytes = 8

/** The alignment (2^3 bytes) and offset that loads and stores of samples carry. */
const sampleAccess = [3, 0]

// The locals of `process`. The first three are its parameters. Those of the patch come last.
const local = { in: 0, out: 1, n: 2, channelBytes: 3, flushed: 4, firstOfPatch: 5 } as const

/** The globals, which keep what outlives a call of `process`. They hold samples. */
interface Globals {
  sampleRate: number
  firstOfParams: number
  firstOfStates: number
  count: number
}

function layOutGlobals({ params, states }: IrPatch): Globals {
  const firstOfParams = 1
  const firstOfStates = firstOfParams + params.length
  return { sampleRate: 0, firstOfParams, firstOfStates, count: firstOfStates + states.length }
}

/** Writes a module with the interface in `runtime/abi.ts`. */
export function generateWasm(patch: IrPatch): Uint8Array<ArrayBuffer> {
  const globals = layOutGlobals(patch)
  const locals = [i32, types.sample.valueType, ...patch.locals.map((type) => types[type].valueType)]
  const functions = [
    { name: 'init', params: [f64], body: encodeBody([], generateInit(patch, globals)) },
    { name: 'process', params: [i32, i32, i32], body: encodeBody(locals, generateProcess(patch, globals)) },
    { name: 'setParam', params: [i32, f64], body: encodeBody([], generateSetParam(patch, globals)) },
    { name: 'reset', params: [], body: encodeBody([], generateReset(patch, globals)) },
  ]
  // No pages of its own, and no maximum so that the host can add some.
  const memory = [0x00, 0]
  return encodeModule([
    encodeSection('type', functions.map(({ params }) => encodeFunctionType(params))),
    encodeSection('function', functions.map((_, index) => encodeUnsigned(index))),
    encodeSection('memory', [memory]),
    encodeSection(
      'global',
      Array.from({ length: globals.count }, () =>
        encodeMutableGlobal(types.sample.valueType, types.sample.encodeConstant(0)),
      ),
    ),
    encodeSection('export', [
      [...encodeName('memory'), exportKind.memory, 0],
      ...functions.map(({ name }, index) => [...encodeName(name), exportKind.function, index]),
    ]),
    encodeSection('code', functions.map(({ body }) => body)),
  ])
}

function generateInit(patch: IrPatch, globals: Globals): number[] {
  const code: number[] = [opcode.localGet, 0, opcode.globalSet, ...encodeUnsigned(globals.sampleRate)]
  for (const param of patch.params) {
    code.push(...types.sample.encodeConstant(param.default))
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfParams + param.id))
  }
  code.push(...generateReset(patch, globals))
  return code
}

function generateReset({ states }: IrPatch, globals: Globals): number[] {
  return states.flatMap(({ type, initial }, state) => [
    ...types[type].encodeConstant(initial),
    opcode.globalSet,
    ...encodeUnsigned(globals.firstOfStates + state),
  ])
}

function generateSetParam({ params }: IrPatch, globals: Globals): number[] {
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
function generateProcess({ body }: IrPatch, globals: Globals): number[] {
  const code: number[] = []
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(sampleBytes), opcode.i32Mul)
  code.push(opcode.localSet, local.channelBytes)
  code.push(opcode.block, emptyBlock, opcode.loop, emptyBlock)
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(0), opcode.i32LeS)
  code.push(opcode.brIf, 1)
  for (const statement of body) generateStatement(statement, globals, code)
  generateIncrement(local.in, sampleBytes, code)
  generateIncrement(local.out, sampleBytes, code)
  generateIncrement(local.n, -1, code)
  code.push(opcode.br, 0, opcode.end, opcode.end)
  return code
}

function generateStatement(statement: IrStatement, globals: Globals, code: number[]): void {
  const { value } = statement
  switch (statement.kind) {
    case 'setOutput':
      generateAddress(local.out, statement.channel, code)
      generateExpression(value, globals, code)
      code.push(types[value.type].store, ...sampleAccess)
      break
    case 'setLocal':
      generateExpression(value, globals, code)
      code.push(opcode.localSet, ...encodeUnsigned(local.firstOfPatch + statement.local))
      break
    case 'setState':
      generateExpression(value, globals, code)
      code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfStates + statement.state))
      break
  }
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
    case 'param':
      code.push(opcode.globalGet, ...encodeUnsigned(globals.firstOfParams + expression.param))
      break
    case 'local':
      code.push(opcode.localGet, ...encodeUnsigned(local.firstOfPatch + expression.local))
      break
    case 'state':
      code.push(opcode.globalGet, ...encodeUnsigned(globals.firstOfStates + expression.state))
      break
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
