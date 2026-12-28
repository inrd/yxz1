import type { CompiledPatch } from '../compiler/compile'
import { getSize } from '../compiler/ports'
import type { PatchModule } from '../engine/patch'

/** Makes what the engine plays of a patch. */
export async function createModule({ bytes, inputPorts, channels, memory, delayNames, tableNames, tableDelays }: CompiledPatch): Promise<PatchModule> {
  return { module: await WebAssembly.compile(bytes), channels, firstInputSize: inputPorts?.[0] && getSize(inputPorts[0]), memory, delayNames, tableNames, tableDelays }
}
