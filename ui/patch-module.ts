import type { CompiledPatch } from '../compiler/compile'
import { getSize } from '../compiler/ports'
import type { PatchModule } from '../engine/patch'
import { isGateName } from '../graph/connections'

/** Makes what the engine plays of a patch. */
export async function createModule({ bytes, inputPorts, channels, memory, delayNames, tableNames, tableDelays }: CompiledPatch): Promise<PatchModule> {
  const firstInput = inputPorts?.[0]
  const firstInputSize = firstInput && (isGateName(firstInput.name) ? 0 : getSize(firstInput))
  return { module: await WebAssembly.compile(bytes), channels, firstInputSize, memory, delayNames, tableNames, tableDelays }
}
