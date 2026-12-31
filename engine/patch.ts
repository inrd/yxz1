import { checkPatchExports, maxDelaySamples, maxTableItems, startStatus, totalFields, type ChannelCounts, type PatchExports, type PatchMemory } from '../runtime/abi'
import { ButtonQueue } from './buttons'
import { createFileMemory } from './file-memory'
import type { KeptMemory } from './memory-copy'
import { ScopeWriter } from './scope-buffer'
import type { TransportState } from './transport'

/** Pairs of parameter id and value. */
export type ParamValues = ReadonlyArray<readonly [id: number, value: number]>

/** A compiled patch, ready to be instantiated. */
export interface PatchModule {
  module: WebAssembly.Module
  channels: ChannelCounts
  /**
   * How many channels the first input has if the inputs have names, so 2 for a pair. Only that one is fed then, because
   * the others are rarely the same signal. 0 if it is a gate, which is no sound, so nothing is fed. Missing if they have numbers.
   */
  firstInputSize?: 0 | 1 | 2
  /** What it can hand on to its next version, and take over from the one before. Missing if that is nothing. */
  memory?: PatchMemory
  /** In the order of the patch, for messages about one that cannot be created. */
  delayNames?: readonly string[]
  tableNames?: readonly string[]
  /** For each table that holds the delays of the bins of a `spectral`, how many. Null for the others. */
  tableDelays?: readonly (number | null)[]
  /** How many audio files it reads. Missing if it reads none. */
  fileCount?: number
  /** Their samples, from `createFileMemory`. Missing if none was picked, so that all are silent. */
  files?: WebAssembly.Memory
}

/** A signal source the crossfader can run. Signals are arrays of channels. */
export interface Patch {
  /** What it can hand on and take over. Missing if that is nothing. */
  readonly memory?: KeptMemory
  /**
   * Missing input channels are silent and extra ones are ignored. Returns one
   * buffer per output channel that can be heard, which the next call overwrites.
   */
  process(input: readonly Float32Array[]): readonly Float64Array[]
  setParam(id: number, value: number): void
  /** Presses or releases a button. The patch notices each press, even if the release follows before the next block. */
  setButton(id: number, isHeld: boolean): void
  /** Clears the signal state and keeps the parameters. */
  reset(): void
}

/** Has no outputs, so it plays nothing. */
export const silentPatch: Patch = { process: () => noOutputs, setParam: () => {}, setButton: () => {}, reset: () => {} }
const noOutputs: readonly Float64Array[] = []

const pageSize = 65536

/** A patch cannot start because it is over one of these limits, or because of a size that is not a number or below 1, which looks the same from outside. */
class MemoryLimitError extends Error {
  constructor(readonly limit: keyof MemorySize, message: string) {
    super(message)
  }
}

function checkStart(status: number, sampleRate: number, { delayNames = [], tableNames = [], tableDelays = [] }: PatchModule): void {
  switch (status) {
    case startStatus.ok:
      return
    case startStatus.delaysTooLong:
      throw new MemoryLimitError('delays', `At ${sampleRate} Hz, the delays are longer together than the ${maxDelaySamples} samples that a patch can have${tableDelays.some((count) => count !== null) ? '. One in the function of a "spectral" counts once for each bin' : ''}`)
    case startStatus.tablesTooLong:
      throw new MemoryLimitError('tables', `At ${sampleRate} Hz, the tables have more items together than the ${maxTableItems} that a patch can have`)
    case startStatus.outOfMemory:
      throw new Error('There is not enough memory for the delays and tables')
    default: {
      const index = status - 1 - delayNames.length
      const table = tableNames[index]
      const count = tableDelays[index]
      if (count) {
        throw new MemoryLimitError(
          'delays',
          `At ${sampleRate} Hz, the maximum of the delay "${table}" is not from 1 to ${Math.floor(maxDelaySamples / count)} frames, the most for a delay that each of ${count} bins has. In the function of a "spectral", times count frames, so convert them there`,
        )
      }
      if (table !== undefined) throw new MemoryLimitError('tables', `At ${sampleRate} Hz, the number of items of the table "${table}" is not from 1 to ${maxTableItems}`)
      const name = delayNames[status - 1] ?? status
      throw new MemoryLimitError('delays', `At ${sampleRate} Hz, the maximum of the delay "${name}" is not from 1 to ${maxDelaySamples} samples`)
    }
  }
}

/** How much of the memory for delays and tables a patch uses. Infinity stands for more than there can be. */
export interface MemorySize {
  /** In samples, as they count towards `maxDelaySamples`. */
  delays: number
  /** In items, as they count towards `maxTableItems`. */
  tables: number
}

function readMemorySize({ buffer, states }: KeptMemory): MemorySize {
  const [delays, tables] = new Int32Array(buffer, states * Float64Array.BYTES_PER_ELEMENT, totalFields)
  return { delays: delays!, tables: tables! }
}

/** A running instance of a compiled patch, with its I/O buffers. */
export class WasmPatch implements Patch {
  readonly memory?: KeptMemory
  private readonly exports: PatchExports
  private readonly inPtr: number
  private readonly outPtr: number
  /** Those that are fed. The others stay silent, as their memory starts. */
  private readonly inputs: readonly Float64Array[]
  /** Whether these are the two sides of a pair, which both get a mono source. */
  private readonly isPairFed: boolean
  private readonly outputs: readonly Float64Array[]
  /** What the scopes and the playheads show, or null if nothing does. */
  private readonly scopes: { signals: readonly Float64Array[]; playheads: readonly Float64Array[]; writer: ScopeWriter } | null
  private readonly buttons = new ButtonQueue((id, value) => this.setParam(id, value))

  /** Throws if the patch cannot start, with a message for the user. */
  constructor(
    patch: PatchModule,
    sampleRate: number,
    private readonly blockSize: number,
    params: ParamValues = [],
    /** Read before each block. Without one, the patch counts the beats by itself. */
    private readonly transport: TransportState | null = null,
    /** Where to write what the scopes and the playheads show. Without one, nothing does. */
    scopeBuffer: SharedArrayBuffer | null = null,
  ) {
    const { module, channels, firstInputSize } = patch
    this.isPairFed = firstInputSize === 2
    this.exports = checkPatchExports(new WebAssembly.Instance(module, patch.fileCount ? { files: { memory: patch.files ?? createFileMemory(Array(patch.fileCount).fill(null)) } } : {}).exports)
    checkStart(this.exports.init(sampleRate), sampleRate, patch)
    for (const [id, value] of params) this.exports.setParam(id, value)

    // Growing detaches existing views, so this comes after init.
    const { memory } = this.exports
    const channelBytes = blockSize * Float64Array.BYTES_PER_ELEMENT
    const bytes = (channels.inputs + channels.outputs + (channels.cv ?? 0) + (channels.scopes ?? 0) + (channels.playheads ?? 0)) * channelBytes
    this.inPtr = memory.grow(Math.ceil(bytes / pageSize)) * pageSize
    this.outPtr = this.inPtr + channels.inputs * channelBytes
    if (patch.memory) this.memory = { ...patch.memory, buffer: memory.buffer }
    const createViews = (ptr: number, count: number) =>
      Array.from(
        { length: count },
        (_, channel) => new Float64Array(memory.buffer, ptr + channel * channelBytes, blockSize),
      )
    this.inputs = createViews(this.inPtr, firstInputSize ?? channels.inputs)
    this.outputs = createViews(this.outPtr, channels.outputs)
    const scopesPtr = this.outPtr + (channels.outputs + (channels.cv ?? 0)) * channelBytes
    const playheadsPtr = scopesPtr + (channels.scopes ?? 0) * channelBytes
    this.scopes = scopeBuffer && {
      signals: createViews(scopesPtr, channels.scopes ?? 0),
      playheads: createViews(playheadsPtr, channels.playheads ?? 0),
      writer: new ScopeWriter(scopeBuffer),
    }
  }

  process(input: readonly Float32Array[]): readonly Float64Array[] {
    for (let channel = 0; channel < this.inputs.length; channel++) {
      const samples = input[channel] ?? (this.isPairFed ? input[0] : undefined)
      if (samples) this.inputs[channel]!.set(samples)
      else this.inputs[channel]!.fill(0)
    }
    const { transport } = this
    if (transport) this.exports.setTransport(transport.tempo, transport.beats, transport.isPlaying ? 1 : 0)
    this.exports.process(this.inPtr, this.outPtr, this.blockSize)
    if (this.scopes) this.scopes.writer.write(this.scopes.signals, this.scopes.playheads)
    this.buttons.finishBlock()
    return this.outputs
  }

  setParam(id: number, value: number): void {
    this.exports.setParam(id, value)
  }

  setButton(id: number, isHeld: boolean): void {
    this.buttons.set(id, isHeld)
  }

  reset(): void {
    this.exports.reset()
  }
}

/**
 * Runs a patch for a block on an instance of its own, which is then dropped. Browsers compile a function when it is first called, and share
 * the result between all instances of the module, so that the audio thread need not wait for it. Nearly all of a patch is
 * a single function, so this includes the branches that did not run. Returns how large its delays and tables are, or null if it cannot start for another reason.
 */
export function warmUp(patch: PatchModule, sampleRate: number, blockSize: number, params: ParamValues): MemorySize | null {
  try {
    const instance = new WasmPatch(patch, sampleRate, blockSize, params)
    instance.process([])
    return instance.memory ? readMemorySize(instance.memory) : null
  } catch (error) {
    // Whoever plays it gets the same error, and reports it.
    return error instanceof MemoryLimitError ? { delays: 0, tables: 0, [error.limit]: Infinity } : null
  }
}
