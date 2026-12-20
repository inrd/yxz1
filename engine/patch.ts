import { checkPatchExports, maxDelaySamples, startStatus, type ChannelCounts, type PatchExports } from '../runtime/abi'

/** Pairs of parameter id and value. */
export type ParamValues = ReadonlyArray<readonly [id: number, value: number]>

/** A compiled patch, ready to be instantiated. */
export interface PatchModule {
  module: WebAssembly.Module
  channels: ChannelCounts
  /** In the order of the patch, for messages about one that cannot be created. */
  delayNames?: readonly string[]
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

/** Has no outputs, so it plays nothing. */
export const silentPatch: Patch = { process: () => noOutputs, setParam: () => {}, reset: () => {} }
const noOutputs: readonly Float64Array[] = []

const pageSize = 65536

function checkStart(status: number, sampleRate: number, delayNames: readonly string[] = []): void {
  switch (status) {
    case startStatus.ok:
      return
    case startStatus.delaysTooLong:
      throw new Error(`At ${sampleRate} Hz, the delays are longer together than the ${maxDelaySamples} samples that a patch can have`)
    case startStatus.outOfMemory:
      throw new Error('There is not enough memory for the delays')
    default: {
      const name = delayNames[status - 1] ?? status
      throw new Error(`At ${sampleRate} Hz, the maximum of the delay "${name}" is not from 1 to ${maxDelaySamples} samples`)
    }
  }
}

/** A running instance of a compiled patch, with its I/O buffers. */
export class WasmPatch implements Patch {
  private readonly exports: PatchExports
  private readonly inPtr: number
  private readonly outPtr: number
  private readonly inputs: readonly Float64Array[]
  private readonly outputs: readonly Float64Array[]

  /** Throws if the patch cannot start, with a message for the user. */
  constructor(
    { module, channels, delayNames }: PatchModule,
    sampleRate: number,
    private readonly blockSize: number,
    params: ParamValues = [],
  ) {
    this.exports = checkPatchExports(new WebAssembly.Instance(module).exports)
    checkStart(this.exports.init(sampleRate), sampleRate, delayNames)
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
