import type { OutputStatus } from './guard'
import type { ParamValues, PatchModule } from './patch'
import type { TransportSettings } from './transport'

export const processorName = 'patch-host'

/** Plays a machine, a patch without inputs that ships with the app, as a source for the other one. */
export const machineProcessorName = 'machine-host'

/** The host is stereo. */
export const hostChannels = 2

/** The default Web Audio render quantum, in samples. */
export const blockSize = 128

/** Given to the worklet when it is created. */
export interface HostOptions {
  /** The memory of the ring buffer that the output is written to, for display. */
  signal: SharedArrayBuffer
}

/** Sent from the main thread to the worklet. */
export type HostMessage =
  /**
   * The number counts the swaps, to tell which one a report is about. If the patch cannot start,
   * the previous one goes on, or there is silence. What the scopes show goes into memory of its own, so that a
   * patch that fades out does not get into the way of the next one. With `keepsMemory`, the machines go on from what
   * they keep in the previous one, as far as they are the same.
   */
  | { type: 'swap'; number: number; patch: PatchModule; params: ParamValues; otherwise: 'previous' | 'silence'; keepsMemory: boolean; scopes: SharedArrayBuffer | null }
  /** Fades out the patch, until the next swap. */
  | { type: 'silence' }
  /** All of them together, with no block in between, because those of a curve only make sense together. */
  | { type: 'setParams'; params: ParamValues }
  | { type: 'setButton'; id: number; isHeld: boolean }
  | { type: 'unmute' }
  /** For the machines too. Applies from this sample on. */
  | { type: 'setTransport'; settings: TransportSettings; frame: number }
  /** Writes what is played to the memory of a recording from now on, until that ends. */
  | { type: 'record'; buffer: SharedArrayBuffer }

/** Sent to the worklet that plays machines. The message back, if one cannot start, is a string that says why. */
export type MachineMessage =
  /** Crossfades to a machine with these params. */
  | { type: 'swap'; patch: PatchModule; params: ParamValues }
  /** Fades out, until the next swap. */
  | { type: 'silence' }

/** Sent from the worklet to the main thread. */
export type HostReport =
  /** A patch cannot start. */
  | { type: 'patchError'; number: number; message: string }
  | { type: 'output'; status: OutputStatus }
