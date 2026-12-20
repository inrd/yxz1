import { hostChannels } from '../engine/messages'
import { readableLength, type SignalReader } from '../engine/signal-ring'
import type { Display } from './display'

export interface Visualizer {
  /** Shows a signal from now on. */
  start(signal: SignalReader, sampleRate: number): void
  /** Goes back to the state at rest. */
  stop(): void
}

/** Reads a signal once for every animation frame, and shows it on all displays. */
export function createVisualizer(displays: readonly Display[]): Visualizer {
  const samples = Array.from({ length: hostChannels }, () => new Float32Array(readableLength))
  let request = 0

  return {
    start(signal, sampleRate) {
      let lastTime = performance.now()
      let lastPosition = signal.position

      function update(time: number): void {
        const { position } = signal
        for (const [channel, target] of samples.entries()) signal.read(channel, position, target)
        const newSamples = Math.min((position - lastPosition) | 0, readableLength)
        const seconds = Math.max(time - lastTime, 0) / 1000
        lastTime = time
        lastPosition = position
        for (const display of displays) display.show({ samples, newSamples, sampleRate, seconds })
        request = requestAnimationFrame(update)
      }

      cancelAnimationFrame(request)
      request = requestAnimationFrame(update)
    },
    stop() {
      cancelAnimationFrame(request)
      for (const display of displays) display.show()
    },
  }
}
