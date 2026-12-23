import { join } from 'node:path'
import { assembleWat, assembleWatSource } from '../scripts/wat'
import type { Patch, PatchModule } from './patch'
import { patchChannels } from './patches/channels'

/** Compiles one of the hand-written patches. */
export async function compilePatch(name: keyof typeof patchChannels): Promise<PatchModule> {
  const bytes = await assembleWat(join(import.meta.dir, `patches/${name}.wat`))
  return { module: await WebAssembly.compile(bytes), channels: patchChannels[name] }
}

/** Has one output channel per value. */
export class ConstantPatch implements Patch {
  readonly params: Array<[number, number]> = []
  resets = 0
  private readonly outputs: Float64Array[]

  constructor(blockSize: number, ...values: number[]) {
    this.outputs = values.map((value) => new Float64Array(blockSize).fill(value))
  }

  process(): Float64Array[] {
    return this.outputs
  }

  setParam(id: number, value: number): void {
    this.params.push([id, value])
  }

  setButton(id: number, isHeld: boolean): void {
    this.setParam(id, isHeld ? 1 : 0)
  }

  reset(): void {
    this.resets++
  }
}

/** A patch whose output channels are copies of the given input channels. */
export async function createCopyPatch(inputs: number, sources: readonly number[]): Promise<PatchModule> {
  const address = (pointer: string, channel: number) =>
    `(i32.add (local.get ${pointer}) (i32.mul (i32.const ${8 * channel}) (local.get $n)))`
  const copies = sources.map(
    (source, output) =>
      `(memory.copy ${address('$out', output)} ${address('$in', source)}
        (i32.mul (i32.const 8) (local.get $n)))`,
  )
  const bytes = await assembleWatSource(`(module
    (memory (export "memory") 0)
    (func (export "init") (param f64) (result i32) (i32.const 0))
    (func (export "setParam") (param i32 f64))
    (func (export "setTransport") (param f64 f64 i32))
    (func (export "reset"))
    (func (export "process") (param $in i32) (param $out i32) (param $n i32)
      ${copies.join('\n')}))`)
  return { module: await WebAssembly.compile(bytes), channels: { inputs, outputs: sources.length } }
}

/** The first output channel of a patch run without input, as the audio output would receive it. */
export function render(patch: Patch, blocks: number, blockSize: number): Float32Array {
  const output = new Float32Array(blocks * blockSize)
  for (let block = 0; block < blocks; block++) {
    output.set(patch.process([])[0]!, block * blockSize)
  }
  return output
}
