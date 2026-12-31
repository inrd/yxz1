import arpeggio from './arpeggio.yxz1?raw'
import beat from './beat.yxz1?raw'
import beatRepeat from './beat-repeat.yxz1?raw'
import bucketBrigade from './bucket-brigade.yxz1?raw'
import busCompressor from './bus-compressor.yxz1?raw'
import chance from './chance.yxz1?raw'
import chip from './chip.yxz1?raw'
import chorus from './chorus.yxz1?raw'
import clock from './clock.yxz1?raw'
import complex from './complex.yxz1?raw'
import compressor from './compressor.yxz1?raw'
import crossfader from './crossfader.yxz1?raw'
import curveEnvelope from './curve-envelope.yxz1?raw'
import distortion from './distortion.yxz1?raw'
import divider from './divider.yxz1?raw'
import envelope from './envelope.yxz1?raw'
import eq from './eq.yxz1?raw'
import euclidean from './euclidean.yxz1?raw'
import filter from './filter.yxz1?raw'
import flanger from './flanger.yxz1?raw'
import fm from './fm.yxz1?raw'
import freeze from './freeze.yxz1?raw'
import gateSequencer from './gate-sequencer.yxz1?raw'
import gateShaper from './gate-shaper.yxz1?raw'
import grainCloud from './grain-cloud.yxz1?raw'
import granular from './granular.yxz1?raw'
import lfo from './lfo.yxz1?raw'
import limiter from './limiter.yxz1?raw'
import lowpassGate from './lowpass-gate.yxz1?raw'
import math from './math.yxz1?raw'
import merger from './merger.yxz1?raw'
import mixer from './mixer.yxz1?raw'
import multibandCompressor from './multiband-compressor.yxz1?raw'
import noise from './noise.yxz1?raw'
import noiseGate from './noise-gate.yxz1?raw'
import oscillator from './oscillator.yxz1?raw'
import pad from './pad.yxz1?raw'
import phaser from './phaser.yxz1?raw'
import pingPongDelay from './ping-pong-delay.yxz1?raw'
import pitchShifter from './pitch-shifter.yxz1?raw'
import plateReverb from './plate-reverb.yxz1?raw'
import quantizer from './quantizer.yxz1?raw'
import resonator from './resonator.yxz1?raw'
import roomReverb from './room-reverb.yxz1?raw'
import sampleAndSmooth from './sample-and-smooth.yxz1?raw'
import sampler from './sampler.yxz1?raw'
import scope from './scope.yxz1?raw'
import shiftRegister from './shift-register.yxz1?raw'
import shimmerReverb from './shimmer-reverb.yxz1?raw'
import spectralDelay from './spectral-delay.yxz1?raw'
import spectralShaper from './spectral-shaper.yxz1?raw'
import springReverb from './spring-reverb.yxz1?raw'
import stepSequencer from './step-sequencer.yxz1?raw'
import stereo from './stereo.yxz1?raw'
import strike from './strike.yxz1?raw'
import switcher from './switch.yxz1?raw'
import tapeDelay from './tape-delay.yxz1?raw'
import transientShaper from './transient-shaper.yxz1?raw'
import tremolo from './tremolo.yxz1?raw'
import vca from './vca.yxz1?raw'
import vocoder from './vocoder.yxz1?raw'

/**
 * Patches that play something by themselves, as sources for the patch of the user. They have no inputs. Their
 * params are not shown there: `pickParams` picks all of them at random, so the ranges in the code only have what
 * sounds good. A change to the params of a machine changes what the numbers that are already saved stand for.
 */
export const machines = { arpeggio, beat, pad }

export type MachineName = keyof typeof machines

export interface StandardMachine {
  code: string
  /** The number for `pickParams` that its values come from. Without one, it starts with the defaults in the code. */
  seed?: number
}

/**
 * The machines that every patch can use, by name: the same patches, with all of their params, and those that are
 * made for a patch, a clock, a divider, chance, a shift register, a quantizer, sample and smooth, an envelope, an LFO,
 * maths, a lowpass gate, a VCA, a filter, an EQ, a distortion, a resonator, oscillators, noise, instruments, effects, a mixer, a merger, a crossfader, a tool for stereo and a scope.
 * With the defaults in their code, the first ones would sound plain.
 */
export const standardMachines: ReadonlyMap<string, StandardMachine> = new Map([
  ['Arpeggio', { code: arpeggio, seed: 4 }],
  ['Beat', { code: beat, seed: 16 }],
  ['Beat Repeat', { code: beatRepeat }],
  ['Bucket Brigade', { code: bucketBrigade }],
  ['Bus Compressor', { code: busCompressor }],
  ['Chance', { code: chance }],
  ['Chip', { code: chip }],
  ['Chorus', { code: chorus }],
  ['Clock', { code: clock }],
  ['Complex', { code: complex }],
  ['Compressor', { code: compressor }],
  ['Crossfader', { code: crossfader }],
  ['Curve Envelope', { code: curveEnvelope }],
  ['Distortion', { code: distortion }],
  ['Divider', { code: divider }],
  ['Envelope', { code: envelope }],
  ['EQ', { code: eq }],
  ['Euclidean', { code: euclidean }],
  ['Filter', { code: filter }],
  ['Flanger', { code: flanger }],
  ['FM', { code: fm }],
  ['Freeze', { code: freeze }],
  ['Gate Sequencer', { code: gateSequencer }],
  ['Gate Shaper', { code: gateShaper }],
  ['Granular', { code: granular }],
  ['LFO', { code: lfo }],
  ['Limiter', { code: limiter }],
  ['Lowpass Gate', { code: lowpassGate }],
  ['Math', { code: math }],
  ['Merger', { code: merger }],
  ['Mixer', { code: mixer }],
  ['Multiband Compressor', { code: multibandCompressor }],
  ['Noise', { code: noise }],
  ['Noise Gate', { code: noiseGate }],
  ['Oscillator', { code: oscillator }],
  ['Pad', { code: pad, seed: 32 }],
  ['Phaser', { code: phaser }],
  ['Ping-Pong Delay', { code: pingPongDelay }],
  ['Pitch Shifter', { code: pitchShifter }],
  ['Plate Reverb', { code: plateReverb }],
  ['Quantizer', { code: quantizer }],
  ['Resonator', { code: resonator }],
  ['Room Reverb', { code: roomReverb }],
  ['Sample and Smooth', { code: sampleAndSmooth }],
  ['Scope', { code: scope }],
  ['Shift Register', { code: shiftRegister }],
  ['Shimmer Reverb', { code: shimmerReverb }],
  ['Spectral Delay', { code: spectralDelay }],
  ['Spectral Shaper', { code: spectralShaper }],
  ['Spring Reverb', { code: springReverb }],
  ['Step Sequencer', { code: stepSequencer }],
  ['Stereo', { code: stereo }],
  ['Strike', { code: strike }],
  ['Sampler', { code: sampler }],
  ['Grain Cloud', { code: grainCloud }],
  ['Switch', { code: switcher }],
  ['Tape Delay', { code: tapeDelay }],
  ['Transient Shaper', { code: transientShaper }],
  ['Tremolo', { code: tremolo }],
  ['VCA', { code: vca }],
  ['Vocoder', { code: vocoder }],
])

export function pickMachine(): MachineName {
  const names = Object.keys(machines) as MachineName[]
  return names[Math.floor(Math.random() * names.length)]!
}

export function isMachine(name: string): name is MachineName {
  return Object.hasOwn(machines, name)
}
