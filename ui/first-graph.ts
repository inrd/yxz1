import type { Graph } from '../graph/graph'

/** What the patcher shows the first time: a melody that slowly changes, with an echo. All of it is in sight in a window of a common size. */
export const firstGraph: Graph = {
  instances: [
    { name: 'clock', machine: 'Clock', x: 0, y: 0, values: { noteLength: '1/8', swing: 0.15 } },
    { name: 'loop', machine: 'Shift Register', x: 0, y: 33, values: { length: 8, chance: 0.1, seed: 7 } },
    { name: 'quantizer', machine: 'Quantizer', x: 34, y: 0, values: { scale: 'minorPentatonic' } },
    { name: 'oscillator', machine: 'Complex', x: 34, y: 30, values: { fold: 6 } },
    { name: 'pluck', machine: 'Lowpass Gate', x: 68, y: 7, values: { decayMs: 900 } },
    { name: 'echo', machine: 'Ping-Pong Delay', x: 68, y: 43, values: { noteLength: '1/8 dotted', feedback: 0.5 } },
  ],
  cables: [
    { from: { instance: 'clock', port: 'gate' }, to: { instance: 'loop', port: 'clock' } },
    { from: { instance: 'clock', port: 'reset' }, to: { instance: 'loop', port: 'reset' } },
    { from: { instance: 'loop', port: 'value' }, to: { instance: 'quantizer', port: 'value' } },
    { from: { instance: 'loop', port: 'gate' }, to: { instance: 'quantizer', port: 'gate' } },
    { from: { instance: 'quantizer', port: 'note' }, to: { instance: 'oscillator', port: 'note' } },
    { from: { instance: 'loop', port: 'value' }, to: { instance: 'oscillator', port: 'fold' }, amount: 0.3 },
    { from: { instance: 'oscillator', port: 'signal' }, to: { instance: 'pluck', port: 'signal' } },
    { from: { instance: 'loop', port: 'gate' }, to: { instance: 'pluck', port: 'level' } },
    { from: { instance: 'pluck', port: 'signal' }, to: { instance: 'echo', port: 'signal' } },
    { from: { instance: 'echo', port: 'signal' }, to: { instance: 'out', port: 'signal' } },
  ],
  input: { x: 0, y: 63 },
  output: { x: 68, y: 0 },
}
