import { checkPatchExports, type ChannelCounts, type PatchExports } from '../runtime/abi'

/** Pairs of parameter id and value. */
export type ParamValues = ReadonlyArray<readonly [id: number, value: number]>

/** A compiled patch, ready to be instantiated. */
export interface PatchModule {
  module: WebAssembly.Module
  channels: ChannelCounts
}

/** A signal source the crossfader can run. Signals are arrays of channels. */
export interface Patch {
  /**
   * Missing input channels are silent and extra ones are ignored. Returns one
   * buffer per output channel, which the next call overwrites.
   */
  process(input: readonly Float32Array[]): readonly Float64Array[]
  setParam(id: number, value: number): void
  /** Clears the signal state and keeps the parameters. */
  reset(): void
}

const pageSize = 65536

/** A running instance of a compiled patch, with its I/O buffers. */
export class WasmPatch implements Patch {
  private readonly exports: PatchExports
  private readonly inPtr: number
  private readonly outPtr: number
  private readonly inputs: readonly Float64Array[]
  private readonly outputs: readonly Float64Array[]

  constructor(
    { module, channels }: PatchModule,
    sampleRate: number,
    private readonly blockSize: number,
    params: ParamValues = [],
  ) {
    this.exports = checkPatchExports(new WebAssembly.Instance(module).exports)
    this.exports.init(sampleRate)
    for (const [id, value] of params) this.exports.setParam(id, value)

    // Growing detaches existing views, so this comes after init.
    const { memory } = this.exports
    const channelBytes = blockSize * Float64Array.BYTES_PER_ELEMENT
    const bytes = (channels.inputs + channels.outputs) * channelBytes
    this.inPtr = memory.grow(Math.ceil(bytes / pageSize)) * pageSize
    this.outPtr = this.inPtr + channels.inputs * channelBytes
    const createViews = (ptr: number, count: number) =>
      Array.from(
        { length: count },
        (_, channel) => new Float64Array(memory.buffer, ptr + channel * channelBytes, blockSize),
      )
    this.inputs = createViews(this.inPtr, channels.inputs)
    this.outputs = createViews(this.outPtr, channels.outputs)
  }

  process(input: readonly Float32Array[]): readonly Float64Array[] {
    for (let channel = 0; channel < this.inputs.length; channel++) {
      const samples = input[channel]
      if (samples) this.inputs[channel]!.set(samples)
      else this.inputs[channel]!.fill(0)
    }
    this.exports.process(this.inPtr, this.outPtr, this.blockSize)
    return this.outputs
  }

  setParam(id: number, value: number): void {
    this.exports.setParam(id, value)
  }

  reset(): void {
    this.exports.reset()
  }
}
