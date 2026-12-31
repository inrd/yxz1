import { countFiles } from '../runtime/abi'
import type { CompiledPatch } from '../compiler/compile'
import { getSize } from '../compiler/ports'
import type { PatchModule } from '../engine/patch'
import { isGateName } from '../graph/connections'

/** Makes what the engine plays of a patch, with the samples of its audio files, which are silent if they are missing. */
export async function createModule({ bytes, inputPorts, channels, memory, delayNames, tableNames, tableDelays, params }: CompiledPatch, files?: WebAssembly.Memory): Promise<PatchModule> {
  const firstInput = inputPorts?.[0]
  const firstInputSize = firstInput && (isGateName(firstInput.name) ? 0 : getSize(firstInput))
  const fileCount = countFiles(params)
  return { module: await WebAssembly.compile(bytes), channels, firstInputSize, memory, delayNames, tableNames, tableDelays, ...(fileCount > 0 && { fileCount, files }) }
}
