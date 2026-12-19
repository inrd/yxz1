import type { OutputStatus } from './guard'
import type { ParamValues, PatchModule } from './patch'

export const processorName = 'patch-host'

/** The host is stereo. */
export const hostChannels = 2

/** Sent from the main thread to the worklet. */
export type HostMessage =
  | { type: 'swap'; patch: PatchModule; params: ParamValues }
  | { type: 'setParam'; id: number; value: number }
  | { type: 'unmute' }

/** Sent from the worklet to the main thread. */
export type HostReport =
  /** A patch cannot be instantiated. */
  | { type: 'error'; message: string }
  | { type: 'output'; status: OutputStatus }
