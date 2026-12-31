import { defaultTempo, delayFields, fileFields, maxDelaySamples, maxTableItems, startStatus, tableFields, totalFields } from '../runtime/abi'
import { flushThreshold, type IrExpression, type IrPatch, type IrStatement, type IrTable, type IrType } from './ir'
import {
  emptyBlock,
  encodeAccess,
  encodeBody,
  encodeDataCount,
  encodeF64,
  encodeFunctionType,
  encodeModule,
  encodeMutableGlobal,
  encodeName,
  encodePassiveData,
  encodeSection,
  encodeSharedMemoryImport,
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
    // 0 below 0 as well.
    toIndex: longOpcode.i32TruncSatF64U,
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

/** The size of a sample of an audio file as a shift. */
const fileShift = 2

/** Which of the `fileFields` something about a file comes from. */
const fileInfoFields = { start: 0, length: 1, count: 2 }

const pageBytes = 65536

const integerBytes = 4

/** The memory of the audio files, which is the first one if there is one. */
const fileMemory = 0

// The locals of `process`. The first three are its parameters. Those of the patch come last, only
// followed by the `Globals.indexLocal`.
const local = { in: 0, out: 1, n: 2, channelBytes: 3, flushed: 4, position: 5, firstOfPatch: 6 } as const

// The locals of `init`. The first one is its parameter.
const initLocal = { sampleRate: 0, maximum: 1, total: 2, length: 3, end: 4 } as const

/**
 * The globals, which keep what outlives a call of `process`. They hold samples up to
 * `firstOfIntegers`, and i32 from there on. The states are in the memory instead, see `Addresses`.
 */
interface Globals {
  sampleRate: number
  tempo: number
  /** The position in beats, and how far each sample moves it on. */
  beats: number
  beatStep: number
  firstOfParams: number
  firstOfFixed: number
  /** The first one that is an i32. */
  firstOfIntegers: number
  /**
   * Two for each delay, set once by `init`: the address of its ring buffer, and the length of that
   * in samples minus 1. A value is at the position of its sample modulo the length. That is a power
   * of two, so this mask does the modulo, and no index can lead outside of the buffer.
   */
  firstOfRings: number
  /** Two for each table, set once by `init`: its address, and the index of its last item. */
  firstOfTables: number
  count: number
  /** The index of the memory of the patch. An imported memory has the first one, which is that of the audio files. */
  ownMemory: 0 | 1
}

/** The addresses of what stands at the start of the memory, where the host finds it, see `PatchMemory` in `runtime/abi.ts`. The states come first. */
interface Addresses {
  /** The table of where the delays and tables are. */
  map: number
  /** The address of the `totalFields`. */
  totals: number
  /**
   * An i32 that counts the samples, for the delays. It wraps around after 2^32, which does not
   * matter, because the lengths of the buffers divide that.
   */
  position: number
  /**
   * For each delay that is written in a branch or a `repeat`, what it has instead of `position`: counts the
   * values that it was given, because that is not one per sample.
   */
  ownPositions: ReadonlyMap<number, number>
  /** Where all of this ends. */
  end: number
}

/** What the code of a patch refers to. */
interface Layout extends Globals, Addresses {
  /** The local of `process` for an index while it is limited to a table. Only there if the patch has any. */
  indexLocal: number
  /** For each table with audio files, which one is its first. */
  fileTables: ReadonlyMap<number, { first: number; count: number }>
}

function layOut({ params, fixedValues, states, delays, tables, body, locals }: IrPatch): Layout {
  const firstOfParams = 4
  const firstOfFixed = firstOfParams + params.length
  const firstOfIntegers = firstOfFixed + fixedValues.length
  const firstOfRings = firstOfIntegers
  const firstOfTables = firstOfRings + 2 * delays.length
  const count = firstOfTables + 2 * tables.length
  const totals = states.length * sampleBytes
  const map = totals + totalFields * integerBytes
  const position = map + (delays.length * delayFields + tables.length * tableFields) * integerBytes
  const firstOfOwnPositions = position + (delays.length > 0 ? integerBytes : 0)
  const ownPositions = new Map(findOwnDelays(body).map((delay, i) => [delay, firstOfOwnPositions + i * integerBytes]))
  const end = firstOfOwnPositions + ownPositions.size * integerBytes
  const indexLocal = local.firstOfPatch + locals.length
  const fileTables = new Map(tables.flatMap(({ file }, table) => (file === null ? [] : [[table, file] as const])))
  const ownMemory = fileTables.size > 0 ? 1 : 0
  return { sampleRate: 0, tempo: 1, beats: 2, beatStep: 3, firstOfParams, firstOfFixed, firstOfIntegers, firstOfRings, firstOfTables, count, totals, map, position, ownPositions, end, indexLocal, ownMemory, fileTables }
}

/** The delays that are written in a branch or a `repeat`. */
function findOwnDelays(body: IrStatement[], isInside = false): number[] {
  return body.flatMap((statement) => {
    if (statement.kind === 'if') return [...findOwnDelays(statement.whenTrue, true), ...findOwnDelays(statement.whenFalse, true)]
    if (statement.kind === 'repeat') return findOwnDelays(statement.body, true)
    return isInside && statement.kind === 'writeDelay' ? statement.delay : []
  })
}

/** Writes a module with the interface in `runtime/abi.ts`. */
export function generateWasm(patch: IrPatch): Uint8Array<ArrayBuffer> {
  const globals = layOut(patch)
  const locals = [i32, types.sample.valueType, i32, ...patch.locals.map((type) => types[type].valueType)]
  if (patch.tables.length > 0) locals.push(i32)
  const data = findContents(patch).map(({ content }) => encodePassiveData(content.flatMap(encodeF64)))
  const functions = [
    { name: 'init', params: [f64], results: [i32], body: encodeBody([f64, f64, i32, i32], generateInit(patch, globals)) },
    { name: 'process', params: [i32, i32, i32], results: [], body: encodeBody(locals, generateProcess(patch, globals)) },
    { name: 'setParam', params: [i32, f64], results: [], body: encodeBody([], generateSetParam(patch, globals)) },
    { name: 'setTransport', params: [f64, f64, i32], results: [], body: encodeBody([], generateSetTransport(globals)) },
    { name: 'reset', params: [], results: [], body: encodeBody([], generateReset(patch, globals)) },
  ]
  const { valueType, encodeConstant } = types.sample
  const sampleGlobals = Array.from({ length: globals.firstOfIntegers }, () => encodeMutableGlobal(valueType, encodeConstant(0)))
  const integerGlobals = Array.from({ length: globals.count - globals.firstOfIntegers }, () => encodeMutableGlobal(i32, [opcode.i32Const, 0]))
  // No maximum, because `init` adds pages for the delays and tables, and the host those for the signals.
  const memory = [0x00, ...encodeUnsigned(Math.ceil(globals.end / pageBytes))]
  return encodeModule([
    encodeSection('type', functions.map(({ params, results }) => encodeFunctionType(params, results))),
    ...(globals.ownMemory === 1 ? [encodeSection('import', [encodeSharedMemoryImport('files', 'memory')])] : []),
    encodeSection('function', functions.map((_, index) => encodeUnsigned(index))),
    encodeSection('memory', [memory]),
    encodeSection('global', [...sampleGlobals, ...integerGlobals]),
    encodeSection('export', [
      [...encodeName('memory'), exportKind.memory, globals.ownMemory],
      ...functions.map(({ name }, index) => [...encodeName(name), exportKind.function, index]),
    ]),
    ...(data.length > 0 ? [encodeDataCount(data.length)] : []),
    encodeSection('code', functions.map(({ body }) => body)),
    ...(data.length > 0 ? [encodeSection('data', data)] : []),
  ])
}

/** The tables that start with something else than zeros. Each of them has the data with its index in this list. */
function findContents({ tables }: IrPatch): { table: number; content: readonly number[] }[] {
  return tables.flatMap(({ content }, table) => (content ? { table, content } : []))
}

function generateInit(patch: IrPatch, globals: Layout): number[] {
  const code: number[] = [opcode.localGet, 0, opcode.globalSet, ...encodeUnsigned(globals.sampleRate)]
  const { encodeConstant } = types.sample
  generateTransport(encodeConstant(defaultTempo), encodeConstant(0), [opcode.i32Const, 1], globals, code)
  for (const [id, param] of patch.params.entries()) {
    code.push(...types.sample.encodeConstant(param.default))
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfParams + id))
  }
  for (const [index, value] of patch.fixedValues.entries()) {
    generateExpression(value, globals, code)
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfFixed + index))
  }
  if (patch.delays.length + patch.tables.length > 0) generateAllocation(patch, globals, code)
  generateContents(patch, globals, code)
  generateStateReset(patch, globals, code)
  code.push(opcode.i32Const, ...encodeSigned(startStatus.ok))
  return code
}

/**
 * Adds the memory for the delays and the tables, or returns from `init` with what is wrong. New memory
 * is 0 already. Every sample reads a delay before it writes, so that needs no room beyond the longest time.
 */
function generateAllocation({ delays, tables }: IrPatch, globals: Layout, code: number[]): void {
  const { add, multiply, lessOrEqual, greaterThan, greaterOrEqual, toInteger, encodeConstant } = types.sample
  const { maximum, total, length, end } = initLocal
  const returnIf = (status: number) =>
    code.push(opcode.if, emptyBlock, opcode.i32Const, ...encodeSigned(status), opcode.return, opcode.end)
  /**
   * Leaves the size, rounded up, in the local `maximum`. `number` counts the delays and tables from 1. With a
   * `count`, there are as many of this size, and it leaves that of all of them.
   */
  const checkSize = (size: IrExpression, number: number, limit: number, isOverLimit: number, count = 1) => {
    generateExpression(size, globals, code)
    // Neither comparison holds for NaN.
    code.push(opcode.localTee, maximum, ...encodeConstant(1), greaterOrEqual)
    code.push(opcode.localGet, maximum, ...encodeConstant(Math.floor(limit / count)), lessOrEqual, opcode.i32And, opcode.i32Eqz)
    returnIf(number)
    code.push(opcode.localGet, maximum, opcode.f64Ceil)
    if (count > 1) code.push(...encodeConstant(count), multiply)
    code.push(opcode.localTee, maximum)
    code.push(opcode.localGet, total, add, opcode.localTee, total, ...encodeConstant(limit), greaterThan)
    returnIf(isOverLimit)
  }
  /** Moves the end on by as many samples as are in the local `length`. */
  const reserve = () => {
    code.push(opcode.localGet, length, opcode.i32Const, sampleShift, opcode.i32Shl)
    code.push(opcode.localGet, end, opcode.i32Add, opcode.localSet, end)
  }
  const pageShift = [opcode.i32Const, ...encodeSigned(Math.log2(pageBytes))]

  code.push(...longOpcode.memorySize, globals.ownMemory, ...pageShift, opcode.i32Shl, opcode.localSet, end)
  for (const [index, delay] of delays.entries()) {
    checkSize(delay.maximum, index + 1, maxDelaySamples, startStatus.delaysTooLong)
    // The next power of two: 1 << (32 - clz(maximum - 1)). For 1, a shift by 0.
    code.push(opcode.i32Const, 1, opcode.i32Const, 32, opcode.localGet, maximum, ...toInteger)
    code.push(opcode.i32Const, 1, opcode.i32Sub, opcode.i32Clz, opcode.i32Sub, opcode.i32Shl, opcode.localSet, length)
    const { start, mask } = getRing(index, globals)
    code.push(opcode.localGet, end, opcode.globalSet, ...start)
    code.push(opcode.localGet, length, opcode.i32Const, 1, opcode.i32Sub, opcode.globalSet, ...mask)
    reserve()
  }
  const allocateTable = (index: number, table: IrTable) => {
    const number = delays.length + index + 1
    if (table.delays !== null) checkSize(table.length, number, maxDelaySamples, startStatus.delaysTooLong, table.delays)
    else if (!table.isConstant) checkSize(table.length, number, maxTableItems, startStatus.tablesTooLong)
    const { start, last } = getTable(index, globals)
    code.push(opcode.localGet, end, opcode.globalSet, ...start)
    if (table.isConstant) code.push(opcode.i32Const, ...encodeSigned(table.content!.length), opcode.localTee, length)
    else code.push(opcode.localGet, maximum, ...toInteger, opcode.localTee, length)
    code.push(opcode.i32Const, 1, opcode.i32Sub, opcode.globalSet, ...last)
    reserve()
  }
  // Those with an audio file are in the memory of the files.
  for (const [index, { file }] of tables.entries()) {
    if (file === null) continue
    const { start, last } = getTable(index, globals)
    if (file.count > 1) {
      // The files of a list can be anywhere in their memory, so the table is all of that.
      code.push(opcode.i32Const, 0, opcode.globalSet, ...start)
      code.push(...longOpcode.memorySize, fileMemory, opcode.i32Const, ...encodeSigned(Math.log2(pageBytes) - fileShift), opcode.i32Shl)
    } else {
      code.push(...loadFileField(file.first, 0), opcode.globalSet, ...start)
      code.push(...loadFileField(file.first, 1), opcode.i32Const, 1, opcode.i32Shl)
    }
    code.push(opcode.i32Const, 1, opcode.i32Sub, opcode.globalSet, ...last)
  }
  const writeTotal = (field: number) => code.push(opcode.i32Const, 0, opcode.localGet, total, ...toInteger, opcode.i32Store, ...integerAccess(globals, globals.totals + field * integerBytes))
  // First what counts as delays.
  for (const [index, table] of tables.entries()) if (table.delays !== null) allocateTable(index, table)
  writeTotal(0)
  code.push(...encodeConstant(0), opcode.localSet, total)
  for (const [index, table] of tables.entries()) if (table.delays === null && table.file === null) allocateTable(index, table)
  writeTotal(1)
  code.push(opcode.localGet, end, opcode.i32Const, ...encodeSigned(pageBytes - 1), opcode.i32Add, ...pageShift, opcode.i32ShrU)
  code.push(...longOpcode.memorySize, globals.ownMemory, opcode.i32Sub, ...longOpcode.memoryGrow, globals.ownMemory)
  code.push(opcode.i32Const, ...encodeSigned(-1), opcode.i32Eq)
  returnIf(startStatus.outOfMemory)
  generateMap(delays.length, tables.length, globals, code)
}

/** Loads one of the `fileFields` of an audio file. */
function loadFileField(file: number, field: number): number[] {
  return [opcode.i32Const, 0, opcode.i32Load, ...encodeAccess(2, 0, (file * fileFields + field) * integerBytes)]
}

/** Writes where the delays and tables are, for the host. */
function generateMap(delays: number, tables: number, globals: Layout, code: number[]): void {
  let address = globals.map
  const add = (value: number[]) => {
    code.push(opcode.i32Const, 0, ...value, opcode.i32Store, ...integerAccess(globals, address))
    address += integerBytes
  }
  /** The second global holds the number of samples minus 1. */
  const addPlace = (start: number[], last: number[]) => {
    add([opcode.globalGet, ...start])
    add([opcode.globalGet, ...last, opcode.i32Const, 1, opcode.i32Add])
  }
  for (let delay = 0; delay < delays; delay++) {
    const { start, mask } = getRing(delay, globals)
    addPlace(start, mask)
    add([opcode.i32Const, ...encodeSigned(globals.ownPositions.get(delay) ?? globals.position)])
  }
  for (let table = 0; table < tables; table++) {
    const { start, last } = getTable(table, globals)
    addPlace(start, last)
  }
}

/** What a load or a store of a sample carries whose address is on the stack. */
function sampleAccess({ ownMemory }: Globals): number[] {
  return encodeAccess(sampleShift, ownMemory, 0)
}

/** The same for an i32 with a known address, with 0 on the stack. */
function integerAccess({ ownMemory }: Globals, address: number): number[] {
  return encodeAccess(2, ownMemory, address)
}

/** The same for a state. */
function stateAccess({ ownMemory }: Globals, state: number): number[] {
  return encodeAccess(sampleShift, ownMemory, state * sampleBytes)
}

/** The encoded indices of the globals of a delay. */
function getRing(delay: number, { firstOfRings }: Globals): { start: number[]; mask: number[] } {
  const first = firstOfRings + 2 * delay
  return { start: encodeUnsigned(first), mask: encodeUnsigned(first + 1) }
}

/** The encoded indices of the globals of a table. */
function getTable(table: number, { firstOfTables }: Globals): { start: number[]; last: number[] } {
  const first = firstOfTables + 2 * table
  return { start: encodeUnsigned(first), last: encodeUnsigned(first + 1) }
}

/** Copies what the tables start with to their memory. A reset leaves out those with params, and those that never change. */
function generateContents(patch: IrPatch, globals: Globals, code: number[], isReset = false): void {
  for (const [data, { table, content }] of findContents(patch).entries()) {
    if (isReset && (patch.tables[table]!.params || patch.tables[table]!.isConstant)) continue
    code.push(opcode.globalGet, ...getTable(table, globals).start, opcode.i32Const, 0)
    code.push(opcode.i32Const, ...encodeSigned(content.length * sampleBytes), ...longOpcode.memoryInit, ...encodeUnsigned(data), globals.ownMemory)
  }
}

function generateReset(patch: IrPatch, globals: Globals): number[] {
  const code: number[] = []
  generateStateReset(patch, globals, code)
  /** The second global holds the number of samples minus 1. */
  const clear = (start: number[], last: number[]) => {
    code.push(opcode.globalGet, ...start, opcode.i32Const, 0)
    code.push(opcode.globalGet, ...last, opcode.i32Const, 1, opcode.i32Add, opcode.i32Const, sampleShift, opcode.i32Shl)
    code.push(...longOpcode.memoryFill, globals.ownMemory)
  }
  for (const index of patch.delays.keys()) {
    const { start, mask } = getRing(index, globals)
    clear(start, mask)
  }
  for (const [index, { content, file }] of patch.tables.entries()) {
    const { start, last } = getTable(index, globals)
    if (!content && file === null) clear(start, last)
  }
  generateContents(patch, globals, code, true)
  return code
}

function generateStateReset({ states }: IrPatch, globals: Globals, code: number[]): void {
  for (const [state, { type, initial }] of states.entries()) {
    code.push(opcode.i32Const, 0, ...types[type].encodeConstant(initial), types[type].store, ...stateAccess(globals, state))
  }
}

function generateSetTransport(globals: Globals): number[] {
  const code: number[] = []
  generateTransport([opcode.localGet, 0], [opcode.localGet, 1], [opcode.localGet, 2], globals, code)
  return code
}

/** Sets the transport. The first three are the code that gives each of the values. */
function generateTransport(tempo: number[], beats: number[], isPlaying: number[], globals: Globals, code: number[]): void {
  const { divide, encodeConstant } = types.sample
  code.push(...tempo, opcode.globalSet, ...encodeUnsigned(globals.tempo))
  code.push(...beats, opcode.globalSet, ...encodeUnsigned(globals.beats))
  code.push(...tempo, ...encodeConstant(60), divide, opcode.globalGet, ...encodeUnsigned(globals.sampleRate), divide)
  code.push(...encodeConstant(0), ...isPlaying, opcode.select, opcode.globalSet, ...encodeUnsigned(globals.beatStep))
}

function generateSetParam({ params, tables }: IrPatch, globals: Globals): number[] {
  const { encodeConstant, notEqual, min, max, store } = types.sample
  const id = 0
  const value = 1
  // Only NaN differs from itself.
  const code: number[] = [opcode.localGet, value, opcode.localGet, value, notEqual]
  code.push(opcode.if, emptyBlock, opcode.return, opcode.end)
  const pushLimited = (range: { min: number; max: number }) =>
    code.push(opcode.localGet, value, ...encodeConstant(range.min), max, ...encodeConstant(range.max), min)
  for (const [index, param] of params.entries()) {
    code.push(opcode.localGet, id, opcode.i32Const, ...encodeSigned(param.id), opcode.i32Eq)
    code.push(opcode.if, emptyBlock)
    pushLimited(param)
    code.push(opcode.globalSet, ...encodeUnsigned(globals.firstOfParams + index), opcode.end)
  }
  for (const [table, { params }] of tables.entries()) {
    if (!params) continue
    const { start, last } = getTable(table, globals)
    const index = [opcode.localGet, id, opcode.i32Const, ...encodeSigned(params.firstId), opcode.i32Sub]
    // Without a sign, a lower id gives a very large index.
    code.push(...index, opcode.globalGet, ...last, opcode.i32LeU, opcode.if, emptyBlock)
    code.push(...index, opcode.i32Const, sampleShift, opcode.i32Shl, opcode.globalGet, ...start, opcode.i32Add)
    pushLimited(params)
    code.push(store, ...sampleAccess(globals), opcode.end)
  }
  return code
}

/**
 * The statements for the whole block, and then a loop over the samples. `in` and `out` advance with it and point to the
 * current sample of channel 0, while `n` counts down.
 */
function generateProcess({ blockBody, body, delays }: IrPatch, globals: Layout): number[] {
  const hasDelays = delays.length > 0
  const code: number[] = []
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(sampleBytes), opcode.i32Mul)
  code.push(opcode.localSet, local.channelBytes)
  if (hasDelays) code.push(opcode.i32Const, 0, opcode.i32Load, ...integerAccess(globals, globals.position), opcode.localSet, local.position)
  for (const statement of blockBody) generateStatement(statement, globals, code)
  code.push(opcode.block, emptyBlock, opcode.loop, emptyBlock)
  code.push(opcode.localGet, local.n, opcode.i32Const, ...encodeSigned(0), opcode.i32LeS)
  code.push(opcode.brIf, 1)
  for (const statement of body) generateStatement(statement, globals, code)
  generateIncrement(local.in, sampleBytes, code)
  generateIncrement(local.out, sampleBytes, code)
  generateIncrement(local.n, -1, code)
  if (hasDelays) generateIncrement(local.position, 1, code)
  const beats = encodeUnsigned(globals.beats)
  code.push(opcode.globalGet, ...beats, opcode.globalGet, ...encodeUnsigned(globals.beatStep), types.sample.add, opcode.globalSet, ...beats)
  code.push(opcode.br, 0, opcode.end, opcode.end)
  if (hasDelays) code.push(opcode.i32Const, 0, opcode.localGet, local.position, opcode.i32Store, ...integerAccess(globals, globals.position))
  return code
}

function generateStatement(statement: IrStatement, globals: Layout, code: number[]): void {
  switch (statement.kind) {
    case 'setOutput':
      generateAddress(local.out, statement.channel, code)
      generateExpression(statement.value, globals, code)
      code.push(types[statement.value.type].store, ...sampleAccess(globals))
      break
    case 'setLocal':
      generateExpression(statement.value, globals, code)
      code.push(opcode.localSet, ...encodeUnsigned(local.firstOfPatch + statement.local))
      break
    case 'setState':
      code.push(opcode.i32Const, 0)
      generateExpression(statement.value, globals, code)
      code.push(types[statement.value.type].store, ...stateAccess(globals, statement.state))
      break
    case 'writeDelay': {
      generatePosition(statement.delay, globals, code)
      generateRingAddress(statement.delay, globals, code)
      generateExpression(statement.value, globals, code)
      code.push(types[statement.value.type].store, ...sampleAccess(globals))
      const ownPosition = globals.ownPositions.get(statement.delay)
      if (ownPosition === undefined) break
      code.push(opcode.i32Const, 0)
      generatePosition(statement.delay, globals, code)
      code.push(opcode.i32Const, 1, opcode.i32Add, opcode.i32Store, ...integerAccess(globals, ownPosition))
      break
    }
    case 'writeTable':
      generateItemAddress(statement.table, statement.index, globals, code)
      generateExpression(statement.value, globals, code)
      code.push(types[statement.value.type].store, ...sampleAccess(globals))
      break
    case 'if':
      generateCondition(statement.condition, globals, code)
      code.push(opcode.if, emptyBlock)
      for (const inner of statement.whenTrue) generateStatement(inner, globals, code)
      if (statement.whenFalse.length > 0) code.push(opcode.else)
      for (const inner of statement.whenFalse) generateStatement(inner, globals, code)
      code.push(opcode.end)
      break
    case 'repeat': {
      const { encodeConstant, add, lessThan } = types.sample
      const index = encodeUnsigned(local.firstOfPatch + statement.index)
      code.push(...encodeConstant(0), opcode.localSet, ...index, opcode.loop, emptyBlock)
      for (const inner of statement.body) generateStatement(inner, globals, code)
      code.push(opcode.localGet, ...index, ...encodeConstant(1), add, opcode.localTee, ...index)
      code.push(...encodeConstant(statement.count), lessThan, opcode.brIf, 0, opcode.end)
      break
    }
  }
}

/** The position at which a delay gets its next value. */
function generatePosition(delay: number, globals: Layout, code: number[]): void {
  const ownPosition = globals.ownPositions.get(delay)
  if (ownPosition === undefined) code.push(opcode.localGet, local.position)
  else code.push(opcode.i32Const, 0, opcode.i32Load, ...integerAccess(globals, ownPosition))
}

/** Turns the position on the stack into the address of its value. */
function generateRingAddress(delay: number, globals: Globals, code: number[]): void {
  const { start, mask } = getRing(delay, globals)
  code.push(opcode.globalGet, ...mask, opcode.i32And, opcode.i32Const, sampleShift, opcode.i32Shl)
  code.push(opcode.globalGet, ...start, opcode.i32Add)
}

/** The address of an item of a table. Whatever the index is, it is limited to those that the table has. `shift` stands for the size of an item. */
function generateItemAddress(table: number, index: IrExpression, globals: Layout, code: number[], shift = sampleShift): void {
  const { start, last } = getTable(table, globals)
  const indexLocal = encodeUnsigned(globals.indexLocal)
  generateExpression(index, globals, code)
  // The lesser one of the index and the last one.
  code.push(...types[index.type].toIndex, opcode.localTee, ...indexLocal, opcode.globalGet, ...last)
  code.push(opcode.localGet, ...indexLocal, opcode.globalGet, ...last, opcode.i32LeU, opcode.select)
  code.push(opcode.i32Const, shift, opcode.i32Shl, opcode.globalGet, ...start, opcode.i32Add)
}

function generateExpression(expression: IrExpression, globals: Layout, code: number[]): void {
  const type = types[expression.type]
  switch (expression.kind) {
    case 'constant':
      code.push(...type.encodeConstant(expression.value))
      break
    case 'input':
      generateAddress(local.in, expression.channel, code)
      code.push(type.load, ...sampleAccess(globals))
      break
    case 'sampleRate':
      code.push(opcode.globalGet, ...encodeUnsigned(globals.sampleRate))
      break
    case 'tempo':
      code.push(opcode.globalGet, ...encodeUnsigned(globals.tempo))
      break
    case 'beats':
      code.push(opcode.globalGet, ...encodeUnsigned(globals.beats))
      break
    case 'beatStep':
      code.push(opcode.globalGet, ...encodeUnsigned(globals.beatStep))
      break
    case 'fileInfo': {
      const { table, info, operand } = expression
      const { first, count } = globals.fileTables.get(table)!
      const field = (first * fileFields + fileInfoFields[info]) * integerBytes
      generateExpression(operand, globals, code)
      code.push(...types[operand.type].toInteger, opcode.i32Const, fileFields * integerBytes, opcode.i32Mul, opcode.i32Load, ...encodeAccess(2, 0, field))
      // From where the table starts, but not from its global, which is only set after the fixed values.
      if (info === 'start') code.push(...(count > 1 ? [] : [...loadFileField(first, 0), opcode.i32Sub]), opcode.i32Const, fileShift, opcode.i32ShrU)
      code.push(type.convertCondition)
      break
    }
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
      code.push(opcode.i32Const, 0, type.load, ...stateAccess(globals, expression.state))
      break
    case 'readDelay': {
      generatePosition(expression.delay, globals, code)
      generateExpression(expression.time, globals, code)
      code.push(...types[expression.time.type].toInteger, opcode.i32Sub)
      generateRingAddress(expression.delay, globals, code)
      code.push(type.load, ...sampleAccess(globals))
      break
    }
    case 'readTable':
      if (globals.fileTables.has(expression.table)) {
        generateItemAddress(expression.table, expression.index, globals, code, fileShift)
        code.push(opcode.f32Load, ...encodeAccess(fileShift, 0, 0), opcode.f64PromoteF32)
        break
      }
      generateItemAddress(expression.table, expression.index, globals, code)
      code.push(type.load, ...sampleAccess(globals))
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
function generateCondition(expression: IrExpression, globals: Layout, code: number[]): void {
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
