import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { WasmPatch, type ParamValues } from '../engine/patch'
import { standardLibs } from '../libs'
import { machines } from '.'
import { pickParams } from './pick-params'

const blockSize = 128

function prepare(source: string) {
  const { patch, diagnostics } = compile(source, standardLibs)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { bytes, params, ...rest } = patch!
  const module = { module: new WebAssembly.Module(bytes), ...rest }
  const play = (values: ParamValues, seconds: number, sampleRate = 48000) => {
    const instance = new WasmPatch(module, sampleRate, blockSize, values)
    const samples = new Float64Array(Math.ceil((seconds * sampleRate) / blockSize) * blockSize)
    for (let i = 0; i < samples.length; i += blockSize) samples.set(instance.process([])[0]!, i)
    return samples
  }
  return { params, channels: patch!.channels, play }
}

const getPeak = (samples: Float64Array) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)
const getLevel = (samples: Float64Array) => 10 * Math.log10(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)

describe.each(Object.entries(machines))('%s', (_, source) => {
  const { params, channels, play } = prepare(source)

  test('has no inputs and a single output', () => {
    expect(channels).toEqual({ inputs: 0, outputs: 1 })
  })

  test('is neither too loud nor too quiet for many random results', () => {
    for (let seed = 0; seed < 60; seed++) {
      const samples = play(pickParams(params, seed), 4)
      const context = `seed ${seed}`
      // NaN fails this too.
      expect(getPeak(samples), context).toBeLessThan(1)
      expect(getLevel(samples), context).toBeGreaterThan(-36)
      expect(getLevel(samples), context).toBeLessThan(-9)
    }
  })

  test('starts and stays within full scale at any usual sample rate', () => {
    for (const sampleRate of [22050, 44100, 96000, 192000]) {
      for (let seed = 0; seed < 10; seed++) expect(getPeak(play(pickParams(params, seed), 2, sampleRate))).toBeLessThanOrEqual(1)
    }
  })

  test('plays the same for the same seed, and something else for another', () => {
    expect(play(pickParams(params, 1), 1)).toEqual(play(pickParams(params, 1), 1))
    expect(play(pickParams(params, 2), 1)).not.toEqual(play(pickParams(params, 1), 1))
  })
})

test('the arpeggio plays the notes of its chords', () => {
  const { params, play } = prepare(machines.arpeggio)
  const settings: Record<string, string | number> = {
    // Two steps per second.
    bpm: 120, stepsPerBeat: 2, stepsPerChord: 8, root: 48, scale: 'major', chords: 1, direction: 'upDown', size: 3,
    density: 1, wave: 'saw', detune: 0, resonance: 0.7, decayMs: 700,
  }
  const values = params.flatMap((param): Array<[number, number]> => {
    if (param.isButton) return []
    const value = settings[param.name]
    if (param.items) return param.items.map((item) => [item.id, Number(value ?? item.default)])
    if (param.choices) return [[param.id, value === undefined ? param.default : param.choices.indexOf(String(value))]]
    return [[param.id, Number(value ?? param.default)]]
  })
  const samples = play(values, 1.5)
  const notes = [0, 1, 2, 3, 4].map((step) => findNote(samples.subarray((step * 0.25 + 0.05) * 48000, (step * 0.25 + 0.2) * 48000)))
  // D minor, up and down: the chord on the second note of C major.
  expect(notes).toEqual([50, 53, 57, 53, 50])
})

/** The note whose period fits best, from C2 to C6. */
function findNote(samples: Float64Array): number {
  let best = { note: 0, difference: Infinity }
  // From the highest one down, so that a note wins over those with several of its periods.
  for (let note = 84; note >= 36; note--) {
    const period = Math.round(48000 / (440 * 2 ** ((note - 69) / 12)))
    let difference = 0
    for (let i = 0; i < 4800; i++) difference += Math.abs(samples[i]! - samples[i + period]!)
    if (difference < best.difference * 0.8) best = { note, difference }
  }
  return best.note
}
