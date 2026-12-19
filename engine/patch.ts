import { checkPatchExports, type PatchExports } from '../runtime/abi'

/** Pairs of parameter id and value. */
export type ParamValues = ReadonlyArray<readonly [id: number, value: number]>

/** A signal source the crossfader can run. */
export interface Patch {
  /** Returns a buffer that is overwritten by the next call. */
  process(input: Float32Array | undefined): Float64Array
  setParam(id: number, value: number): void
}

const pageSize = 65536

/** A running instance of a compiled patch, with its I/O buffers. */
export class WasmPatch implements Patch {
  private readonly exports: PatchExports
  private readonly input: Float64Array
  private readonly output: Float64Array

  constructor(
    module: WebAssembly.Module,
    sampleRate: number,
    private readonly blockSize: number,
    params: ParamValues = [],
  ) {
    this.exports = checkPatchExports(new WebAssembly.Instance(module).exports)
    this.exports.init(sampleRate)
    for (const [id, value] of params) this.exports.setParam(id, value)

    // Growing detaches existing views, so this comes after init.
    const { memory } = this.exports
    const bytes = blockSize * Float64Array.BYTES_PER_ELEMENT
    const inPtr = memory.grow(Math.ceil((2 * bytes) / pageSize)) * pageSize
    this.input = new Float64Array(memory.buffer, inPtr, blockSize)
    this.output = new Float64Array(memory.buffer, inPtr + bytes, blockSize)
  }

  process(input: Float32Array | undefined): Float64Array {
    if (input) this.input.set(input)
    else this.input.fill(0)
    this.exports.process(this.input.byteOffset, this.output.byteOffset, this.blockSize)
    return this.output
  }

  setParam(id: number, value: number): void {
    this.exports.setParam(id, value)
  }
}
