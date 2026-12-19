import type { IrExpression, IrPatch, IrStatement, IrType } from './ir'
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
    add: opcode.f64Add,
    subtract: opcode.f64Sub,
    multiply: opcode.f64Mul,
    divide: opcode.f64Div,
  },
} satisfies Record<IrType, object>

const sampleBytes = 8

/** The alignment (2^3 bytes) and offset that loads and stores of samples carry. */
const sampleAccess = [3, 0]

// The locals of `process`. The first three are its parameters. Those of the patch come last.
const local = { in: 0, out: 1, n: 2, channelBytes: 3, firstOfPatch: 4 } as const

/** The globals, which keep what is set from outside `process`. */
const global = { sampleRate: 0 } as const

/** Writes a module with the interface in `runtime/abi.ts`. */
export function generateWasm(patch: IrPatch): Uint8Array<ArrayBuffer> {
  const locals = [i32, ...patch.locals.map((type) => types[type].valueType)]
  const functions = [
    { name: 'init', params: [f64], body: encodeBody([], generateInit()) },
    { name: 'process', params: [i32, i32, i32], body: encodeBody(locals, generateProcess(patch)) },
    { name: 'setParam', params: [i32, f64], body: encodeBody([], []) },
    { name: 'reset', params: [], body: encodeBody([], []) },
  ]
  // No pages of its own, and no maximum so that the host can add some.
  const memory = [0x00, 0]
  return encodeModule([
    encodeSection('type', functions.map(({ params }) => encodeFunctionType(params))),
    encodeSection('function', functions.map((_, index) => encodeUnsigned(index))),
    encodeSection('memory', [memory]),
    encodeSection('global', [encodeMutableGlobal(types.sample.valueType, types.sample.encodeConstant(0))]),
    encodeSection('export', [
      [...encodeName('memory'), exportKind.memory, 0],
      ...functions.map(({ name }, index) => [...encodeName(name), exportKind.function, index]),
    ]),
    encodeSection('code', functions.map(({ body }) => body)),
  ])
}

function generateInit(): number[] {
  return [opcode.localGet, 0, opcode.globalSet, global.sampleRate]
}

/**
 * A loop over the samples. `in` and `out` advance with it and point to the
 * current sample of channel 0, while `n` counts down.
 */
function generateProcess({ body }: IrPatch): number[] {
  const code: number[] = []
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(sampleBytes), opcode.i32Mul)
  code.push(opcode.localSet, local.channelBytes)
  code.push(opcode.block, emptyBlock, opcode.loop, emptyBlock)
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(0), opcode.i32LeS)
  code.push(opcode.brIf, 1)
  for (const statement of body) generateStatement(statement, code)
  generateIncrement(local.in, sampleBytes, code)
  generateIncrement(local.out, sampleBytes, code)
  generateIncrement(local.n, -1, code)
  code.push(opcode.br, 0, opcode.end, opcode.end)
  return code
}

function generateStatement(statement: IrStatement, code: number[]): void {
  const { value } = statement
  switch (statement.kind) {
    case 'setOutput':
      generateAddress(local.out, statement.channel, code)
      generateExpression(value, code)
      code.push(types[value.type].store, ...sampleAccess)
      break
    case 'setLocal':
      generateExpression(value, code)
      code.push(opcode.localSet, ...encodeUnsigned(local.firstOfPatch + statement.local))
      break
  }
}

function generateExpression(expression: IrExpression, code: number[]): void {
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
      code.push(opcode.globalGet, global.sampleRate)
      break
    case 'local':
      code.push(opcode.localGet, ...encodeUnsigned(local.firstOfPatch + expression.local))
      break
    case 'negate':
      generateExpression(expression.operand, code)
      code.push(type.negate)
      break
    case 'add':
    case 'subtract':
    case 'multiply':
    case 'divide':
      generateExpression(expression.left, code)
      generateExpression(expression.right, code)
      code.push(type[expression.kind])
      break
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
