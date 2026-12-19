/**
 * The interface every compiled patch exports.
 *
 * `inPtr` and `outPtr` are byte offsets of planar f64 buffers in the patch's own
 * memory: `n` consecutive samples per channel, channels back to back, so channel
 * `c` starts at `c * n * 8` bytes from the pointer. A pointer to no channels must
 * not be accessed. The host places the buffers in pages it adds with
 * `memory.grow`, so a patch must leave its memory room to grow and must not grow
 * it itself after `init`.
 */
export interface PatchExports {
  memory: WebAssembly.Memory
  /** Called once, before anything else. Sets parameters to their defaults. */
  init(sampleRate: number): void
  process(inPtr: number, outPtr: number, n: number): void
  /** Unknown ids are ignored. */
  setParam(id: number, value: number): void
  /** Clears the signal state and keeps the parameters. */
  reset(): void
}

/**
 * How many channels a patch reads and writes. Either can be 0. Travels next to
 * the module, since the exports don't tell.
 */
export interface ChannelCounts {
  inputs: number
  outputs: number
}

const functionNames = ['init', 'process', 'setParam', 'reset'] as const

export function checkPatchExports(exports: WebAssembly.Exports): PatchExports {
  for (const name of functionNames) {
    if (typeof exports[name] !== 'function') {
      throw new Error(`Patch does not export the function "${name}"`)
    }
  }
  if (!(exports.memory instanceof WebAssembly.Memory)) {
    throw new Error('Patch does not export its memory')
  }
  return exports as unknown as PatchExports
}
