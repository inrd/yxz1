// The parts of AudioWorkletGlobalScope in use, which the DOM types leave out.

declare const sampleRate: number

/** The number of the first sample of the current block, or between two blocks, of the next one. */
declare const currentFrame: number

declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

declare function registerProcessor(
  name: string,
  processor: new (options: { processorOptions: any }) => AudioWorkletProcessor & {
    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean
  },
): void
