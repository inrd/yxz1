import type { Patch } from './patch'

/** Runs a patch for a number of blocks, as the audio output would receive it. */
export function render(patch: Patch, blocks: number, blockSize: number): Float32Array {
  const output = new Float32Array(blocks * blockSize)
  for (let block = 0; block < blocks; block++) {
    output.set(patch.process(undefined), block * blockSize)
  }
  return output
}
