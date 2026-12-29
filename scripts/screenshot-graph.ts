import type { Graph } from '../graph/graph'

/**
 * What the readme shows of the patcher: a melody of an oscillator with drawn waves, shaped by a drawn envelope, and a bell. Now and then,
 * a moment of both is frozen and goes on below them.
 */
export const screenshotGraph: Graph = {
  instances: [
    { name: 'clock', machine: 'Clock', x: 0, y: 0, values: { noteLength: '1/16', swing: 0.15 } },
    { name: 'melody', machine: 'Step Sequencer', x: 0, y: 33, values: { length: 14 } },
    {
      name: 'rhythm',
      machine: 'Gate Sequencer',
      x: 34,
      y: 0,
      values: {
        rowA: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0],
        rowB: [0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0],
        rowC: [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0],
        lengthB: 13,
      },
    },
    { name: 'quantizer', machine: 'Quantizer', x: 34, y: 46, values: { scale: 'hiraJoshi', root: 45, range: 11 } },
    { name: 'chip', machine: 'Chip', x: 68, y: 0, values: { tune: -12, bits: 5, rateHz: 22000, level: 0 } },
    { name: 'drive', machine: 'Distortion', x: 68, y: 54, values: { kind: 'sine fold', drive: 12, bias: 0.2, toneHz: 6000, mix: 0.6 } },
    {
      name: 'shape',
      machine: 'Curve Envelope',
      x: 102,
      y: 0,
      values: { shape: [[0, 0], [0.03, 1], [0.25, 0.35, 4], [0.42, 0.8, -3], [0.62, 0.25, 2], [0.75, 0.4], [1, 0, 3]], hold: 0.25, loopStart: 0.03, lengthMs: 700 },
    },
    { name: 'filter', machine: 'Filter', x: 102, y: 45, values: { circuit: 'transistor ladder', cutoffHz: 500, resonance: 0.55 } },
    { name: 'bell', machine: 'FM', x: 102, y: 67, values: { ratio: 3.5, depth: 1.5, decayMs: 1400, level: 0.3 } },
    { name: 'mixer', machine: 'Mixer', x: 136, y: 0, values: { panA: -0.15, levelB: 0.6, panB: 0.35, softClip: 1 } },
    { name: 'freeze', machine: 'Freeze', x: 136, y: 38, values: { latch: 1, fadeMs: 400, blur: 0.15, drift: 0.3, mix: 0.55 } },
  ],
  cables: [
    { from: { instance: 'clock', port: 'gate' }, to: { instance: 'melody', port: 'clock' } },
    { from: { instance: 'clock', port: 'reset' }, to: { instance: 'melody', port: 'reset' } },
    { from: { instance: 'clock', port: 'gate' }, to: { instance: 'rhythm', port: 'clock' } },
    { from: { instance: 'clock', port: 'reset' }, to: { instance: 'rhythm', port: 'reset' } },
    { from: { instance: 'melody', port: 'value' }, to: { instance: 'quantizer', port: 'value' } },
    { from: { instance: 'rhythm', port: 'gateA' }, to: { instance: 'quantizer', port: 'gate' } },
    { from: { instance: 'rhythm', port: 'gateA' }, to: { instance: 'shape', port: 'gate' } },
    { from: { instance: 'rhythm', port: 'gateB' }, to: { instance: 'bell', port: 'gate' } },
    { from: { instance: 'rhythm', port: 'gateC' }, to: { instance: 'freeze', port: 'gate' } },
    { from: { instance: 'rhythm', port: 'gateD' }, to: { instance: 'drive', port: 'drive' }, amount: 0.4 },
    { from: { instance: 'quantizer', port: 'note' }, to: { instance: 'chip', port: 'note' } },
    { from: { instance: 'quantizer', port: 'note' }, to: { instance: 'bell', port: 'note' } },
    { from: { instance: 'shape', port: 'level' }, to: { instance: 'chip', port: 'level' }, amount: 0.6 },
    { from: { instance: 'shape', port: 'level' }, to: { instance: 'chip', port: 'morph' }, amount: 0.8 },
    { from: { instance: 'shape', port: 'level' }, to: { instance: 'filter', port: 'cutoffHz' }, amount: 0.3 },
    { from: { instance: 'chip', port: 'signal' }, to: { instance: 'drive', port: 'signal' } },
    { from: { instance: 'drive', port: 'signal' }, to: { instance: 'filter', port: 'signal' } },
    { from: { instance: 'filter', port: 'low' }, to: { instance: 'mixer', port: 'a' } },
    { from: { instance: 'bell', port: 'signal' }, to: { instance: 'mixer', port: 'b' } },
    { from: { instance: 'mixer', port: 'signal' }, to: { instance: 'freeze', port: 'signal' } },
    { from: { instance: 'freeze', port: 'signal' }, to: { instance: 'out', port: 'signal' } },
  ],
  input: { x: 0, y: 76 },
  output: { x: 136, y: 74 },
}
