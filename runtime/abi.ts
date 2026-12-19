/**
 * The interface every compiled patch exports.
 *
 * Audio is mono. `inPtr` and `outPtr` are byte offsets of `n` consecutive f64
 * samples in the patch's own memory. The host places these buffers in pages it
 * adds with `memory.grow`, so a patch must leave its memory room to grow and
 * must not grow it itself after `init`.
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
