import type { ParamValues } from './patch'

export const processorName = 'patch-host'

/** Sent from the main thread to the worklet. */
export type HostMessage =
  | { type: 'swap'; module: WebAssembly.Module; params: ParamValues }
  | { type: 'setParam'; id: number; value: number }

/** Sent from the worklet when a patch cannot be instantiated. */
export interface HostError {
  type: 'error'
  message: string
}
