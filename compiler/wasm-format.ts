// The parts of the WebAssembly binary format in use.
// https://webassembly.github.io/spec/core/binary/

export const valueType = { i32: 0x7f, f64: 0x7c } as const

export const emptyBlock = 0x40

export const exportKind = { function: 0x00, memory: 0x02 } as const

export const opcode = {
  block: 0x02,
  loop: 0x03,
  if: 0x04,
  else: 0x05,
  end: 0x0b,
  br: 0x0c,
  brIf: 0x0d,
  return: 0x0f,
  select: 0x1b,
  localGet: 0x20,
  localSet: 0x21,
  localTee: 0x22,
  globalGet: 0x23,
  globalSet: 0x24,
  i32Load: 0x28,
  f32Load: 0x2a,
  f64Load: 0x2b,
  i32Store: 0x36,
  f64Store: 0x39,
  i32Const: 0x41,
  i64Const: 0x42,
  f64Const: 0x44,
  i32Eqz: 0x45,
  i32Eq: 0x46,
  i32LeS: 0x4c,
  i32LeU: 0x4d,
  f64Eq: 0x61,
  f64Ne: 0x62,
  f64Lt: 0x63,
  f64Gt: 0x64,
  f64Le: 0x65,
  f64Ge: 0x66,
  i32Clz: 0x67,
  i32Add: 0x6a,
  i32Sub: 0x6b,
  i32Mul: 0x6c,
  i32And: 0x71,
  i32Or: 0x72,
  i32Shl: 0x74,
  i32ShrU: 0x76,
  i64And: 0x83,
  i64Or: 0x84,
  i64Shl: 0x86,
  i64ShrU: 0x88,
  f64Abs: 0x99,
  f64Neg: 0x9a,
  f64Ceil: 0x9b,
  f64Floor: 0x9c,
  f64Sqrt: 0x9f,
  f64Add: 0xa0,
  f64Sub: 0xa1,
  f64Mul: 0xa2,
  f64Div: 0xa3,
  f64Min: 0xa4,
  f64Max: 0xa5,
  i32WrapI64: 0xa7,
  f64ConvertI32U: 0xb8,
  f64PromoteF32: 0xbb,
  i64ReinterpretF64: 0xbd,
  f64ReinterpretI64: 0xbf,
} as const

/** Instructions of more than one byte. */
export const longOpcode = {
  /** Gives 0 for NaN and the nearest end of the range for what is outside of it, instead of trapping. */
  i32TruncSatF64S: [0xfc, 0x02],
  i32TruncSatF64U: [0xfc, 0x03],
  // The index of the memory follows.
  memorySize: [0x3f],
  memoryGrow: [0x40],
  memoryFill: [0xfc, 0x0b],
  /** The index of the data comes before that of the memory. */
  memoryInit: [0xfc, 0x08],
} as const

const sectionId = { type: 1, import: 2, function: 3, memory: 5, global: 6, export: 7, code: 10, data: 11 } as const

/** LEB128, the variable-length encoding of integers. */
export function encodeUnsigned(value: number): number[] {
  const bytes: number[] = []
  while (value > 0x7f) {
    bytes.push((value & 0x7f) | 0x80)
    value >>>= 7
  }
  bytes.push(value)
  return bytes
}

/** Signed LEB128, for `i32.const`. */
export function encodeSigned(value: number): number[] {
  const bytes: number[] = []
  // The last byte holds 6 bits and the sign.
  while (value < -0x40 || value > 0x3f) {
    bytes.push((value & 0x7f) | 0x80)
    value >>= 7
  }
  bytes.push(value & 0x7f)
  return bytes
}

/** Signed LEB128 of 64 bits, for `i64.const`. */
export function encodeSigned64(bits: bigint): number[] {
  const bytes: number[] = []
  let value = BigInt.asIntN(64, bits)
  while (value < -0x40n || value > 0x3fn) {
    bytes.push(Number(value & 0x7fn) | 0x80)
    value >>= 7n
  }
  bytes.push(Number(value & 0x7fn))
  return bytes
}

export function encodeF64(value: number): number[] {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setFloat64(0, value, true)
  return [...bytes]
}

/** For ASCII names. */
export function encodeName(name: string): number[] {
  return encodeVector([...name].map((character) => [character.charCodeAt(0)]))
}

/** The alignment, as a power of two, the memory and the address that a load or a store carries. */
export function encodeAccess(alignment: number, memory: number, address: number): number[] {
  // The memory is only there with this bit.
  return memory === 0 ? [alignment, ...encodeUnsigned(address)] : [alignment | 0x40, ...encodeUnsigned(memory), ...encodeUnsigned(address)]
}

/** Imports a shared memory of any size. */
export function encodeSharedMemoryImport(module: string, name: string): number[] {
  return [...encodeName(module), ...encodeName(name), exportKind.memory, 0x03, ...encodeUnsigned(1), ...encodeUnsigned(65536)]
}

/** A sequence of encoded items, preceded by their number. */
export function encodeVector(items: readonly number[][]): number[] {
  return [...encodeUnsigned(items.length), ...items.flat()]
}

export function encodeFunctionType(params: readonly number[], results: readonly number[]): number[] {
  return [0x60, ...encodeVector(params.map((type) => [type])), ...encodeVector(results.map((type) => [type]))]
}

/** A global that functions can change. `initial` is the instruction that gives its first value. */
export function encodeMutableGlobal(type: number, initial: readonly number[]): number[] {
  return [type, 0x01, ...initial, opcode.end]
}

/** A function body, from its instructions without the final `end`. */
export function encodeBody(locals: readonly number[], code: readonly number[]): number[] {
  const body = [...encodeVector(locals.map((type) => [1, type])), ...code, opcode.end]
  return [...encodeUnsigned(body.length), ...body]
}

/** Sections have to be in the order of `sectionId`, with the data count before the code. */
export function encodeSection(name: keyof typeof sectionId, items: readonly number[][]): number[] {
  const content = encodeVector(items)
  return [sectionId[name], ...encodeUnsigned(content.length), ...content]
}

/** The number of items in the data section, which `memory.init` needs to be known before the code. */
export function encodeDataCount(count: number): number[] {
  const content = encodeUnsigned(count)
  return [12, ...encodeUnsigned(content.length), ...content]
}

/** An item of the data section that is only copied to the memory by `memory.init`. */
export function encodePassiveData(bytes: readonly number[]): number[] {
  return [0x01, ...encodeUnsigned(bytes.length), ...bytes]
}

export function encodeModule(sections: readonly number[][]): Uint8Array<ArrayBuffer> {
  const magic = [0x00, 0x61, 0x73, 0x6d]
  const version = [0x01, 0x00, 0x00, 0x00]
  return Uint8Array.from([magic, version, ...sections].flat())
}
