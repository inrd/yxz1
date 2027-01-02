import type { Graph } from '../graph/graph'

/** What the patcher shows the first time: a low melody that slowly changes, on soft keys in a reverb. All of it is in sight in a window of a common size. */
export const firstGraph: Graph = {
  instances: [
    { name: 'clock', machine: 'Clock', x: 0, y: 0, values: { noteLength: '1/8', swing: 0.12 } },
    { name: 'loop', machine: 'Shift Register', x: 0, y: 33, values: { length: 16, chance: 0.04, seed: 90 } },
    { name: 'quantizer', machine: 'Quantizer', x: 34, y: 0, values: { scale: 'dorian', root: 45, range: 9 } },
    { name: 'keys', machine: 'FM', x: 34, y: 30, values: { ratio: 1, depth: 2.2, attackMs: 4, decayMs: 2200, depthMs: 700, level: 0.36 } },
    { name: 'reverb', machine: 'Plate Reverb', x: 68, y: 7, values: { decay: 3, damping: 0.45, mix: 0.3 } },
  ],
  cables: [
    { from: { instance: 'clock', port: 'gate' }, to: { instance: 'loop', port: 'clock' } },
    { from: { instance: 'clock', port: 'reset' }, to: { instance: 'loop', port: 'reset' } },
    { from: { instance: 'loop', port: 'value' }, to: { instance: 'quantizer', port: 'value' } },
    { from: { instance: 'loop', port: 'gate' }, to: { instance: 'quantizer', port: 'gate' } },
    { from: { instance: 'quantizer', port: 'note' }, to: { instance: 'keys', port: 'note' } },
    { from: { instance: 'loop', port: 'gate' }, to: { instance: 'keys', port: 'gate' } },
    { from: { instance: 'loop', port: 'value' }, to: { instance: 'keys', port: 'depth' }, amount: 0.15 },
    { from: { instance: 'keys', port: 'signal' }, to: { instance: 'reverb', port: 'signal' } },
    { from: { instance: 'reverb', port: 'signal' }, to: { instance: 'out', port: 'signal' } },
  ],
  input: { x: 0, y: 65 },
  output: { x: 68, y: 0 },
}
