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
  /**
   * Called once, before anything else. Sets the params to their defaults. Returns a
   * `startStatus`, or n if the nth delay, counted from 1, has a maximum outside of its limits.
   * Nothing else may be called unless it is `ok`.
   */
  init(sampleRate: number): number
  process(inPtr: number, outPtr: number, n: number): void
  /** Unknown ids are ignored. Compiled patches also ignore NaN and limit the value to the param's range. */
  setParam(id: number, value: number): void
  /** Clears the signal state and keeps the params. */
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

/**
 * A value that can be set from outside while the patch runs. All numbers are
 * finite, `min` is below `max` and `default` within them. Travels next to the
 * module too. `params.ts` computes what `mid` and `step` stand for.
 */
export interface ParamInfo {
  /** What `setParam` takes. Counted from 0 in the order of the source, so another patch may use it for another param. */
  id: number
  /** Unique within the patch. */
  name: string
  min: number
  max: number
  default: number
  /**
   * The value in the middle of the travel of a knob, between `min` and `max`. Without it, the knob is linear.
   * Only for what shows the param: `setParam` always takes the value itself.
   */
  mid?: number
  /**
   * The distance between the values that it can have, counted from `min`. `max` and `default` fall on a step,
   * apart from rounding errors. `setParam` does not check this, so the host has to set such values only.
   */
  step?: number
}

export const startStatus = {
  ok: 0,
  /** The delays are longer than `maxDelaySamples` together. */
  delaysTooLong: -1,
  outOfMemory: -2,
} as const

/**
 * How long the delays of a patch can be together, in samples. Takes 80 MB, or up to twice that
 * if the lengths of the buffers are rounded up to powers of two. At 48000 Hz it is about 3.5 minutes.
 */
export const maxDelaySamples = 10_000_000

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
