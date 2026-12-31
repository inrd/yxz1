import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { getSize } from '../compiler/ports'
import { describeDiagnostics } from '../compiler/test-utils'
import { MemoryCopy } from '../engine/memory-copy'
import { WasmPatch, type ParamValues } from '../engine/patch'
import { createScopeBuffer, ScopeReader } from '../engine/scope-buffer'
import { Transport, type TransportSettings } from '../engine/transport'
import { standardLibs } from '../libs'
import type { CurvePoint, ParamInfo } from '../runtime/abi'
import { getCurveHeight, listCurveNumbers } from '../runtime/param-curves'
import { machines, standardMachines } from '.'
import { pickParams } from './pick-params'

const blockSize = 128

/** What to set the transport to, and from which second on. */
type Change = readonly [seconds: number, settings: TransportSettings]

const playAt = (tempo: number, seconds = 0): Change => [seconds, { tempo, isPlaying: true }]
const stopAt = (seconds: number): Change => [seconds, { tempo: 120, isPlaying: false }]

function prepare(source: string) {
  const { patch, diagnostics } = compile(source, standardLibs)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { bytes, params, ...rest } = patch!
  const module = { module: new WebAssembly.Module(bytes), ...rest }
  /** Plays from the first beat on at 120 bpm, unless the changes say something else. */
  const play = (values: ParamValues, seconds: number, { sampleRate = 48000, changes = [playAt(120)] }: { sampleRate?: number; changes?: Change[] } = {}) => {
    const transport = new Transport(sampleRate)
    const instance = new WasmPatch(module, sampleRate, blockSize, values, transport)
    const samples = new Float64Array(Math.ceil((seconds * sampleRate) / blockSize) * blockSize)
    let done = 0
    for (let i = 0; i < samples.length; i += blockSize) {
      for (; done < changes.length && changes[done]![0] * sampleRate <= i; done++) transport.set(changes[done]![1], i)
      transport.moveTo(i)
      samples.set(instance.process([])[0]!, i)
    }
    return samples
  }
  return { params, channels: patch!.channels, play }
}

/** Ports that are no pairs. */
const single = (...names: string[]) => names.map((name) => ({ name, isPair: false }))

const getPeak = (samples: Float64Array) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)
const getLevel = (samples: Float64Array) => 10 * Math.log10(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)

test.each(Array.from(standardMachines, ([name, { code }]) => [name, code] as const))('the machine %s has names for all that connects it, and "signal" for its sound', (name, code) => {
  const { channels, inputPorts, outputPorts } = compile(code, standardLibs).patch!
  expect(channels.inputs > 0).toBe(inputPorts !== null)
  expect(outputPorts).not.toBeNull()
  // The filter gives three sounds at once.
  if (channels.outputs > 0) expect(outputPorts![0]!.name).toBe(name === 'Filter' ? 'low' : 'signal')
})

describe.each(Object.entries(machines))('%s', (_, source) => {
  const { params, channels, play } = prepare(source)

  test('has no inputs and a single output', () => {
    expect(channels).toEqual({ inputs: 0, outputs: 1 })
  })

  // In groups, so that none of them takes long.
  test.each([0, 10, 20, 30, 40, 50])('is neither too loud nor too quiet for ten random results from seed %d on', (first) => {
    for (let seed = first; seed < first + 10; seed++) {
      const samples = play(pickParams(params, seed), 4)
      const context = `seed ${seed}`
      // NaN fails this too.
      expect(getPeak(samples), context).toBeLessThan(1)
      expect(getLevel(samples), context).toBeGreaterThan(-36)
      expect(getLevel(samples), context).toBeLessThan(-9)
    }
  })

  test.each([22050, 44100, 96000, 192000].flatMap((sampleRate) => [[sampleRate, 0], [sampleRate, 5]] as const))(
    'starts and stays within full scale at %d Hz for five random results from seed %d on',
    (sampleRate, first) => {
      for (let seed = first; seed < first + 5; seed++) {
        expect(getPeak(play(pickParams(params, seed), 2, { sampleRate })), `seed ${seed}`).toBeLessThanOrEqual(1)
      }
    },
  )

  test.each([40, 240])('stays within full scale at %d bpm', (tempo) => {
    for (let seed = 0; seed < 10; seed++) expect(getPeak(play(pickParams(params, seed), 4, { changes: [playAt(tempo)] })), `seed ${seed}`).toBeLessThan(1)
  })

  test('is silent until the beats start, and fades out when they stop', () => {
    for (let seed = 0; seed < 5; seed++) {
      const samples = play(pickParams(params, seed), 6, { changes: [playAt(120, 1), stopAt(3.1)] })
      expect(getPeak(samples.subarray(0, 48000)), `seed ${seed}`).toBe(0)
      expect(getPeak(samples.subarray(48000, 3 * 48000)), `seed ${seed}`).toBeGreaterThan(0.01)
      // The longest sound is a metal that rings.
      expect(getPeak(samples.subarray(5.5 * 48000)), `seed ${seed}`).toBeLessThan(1e-4)
    }
  })

  test('plays the same for the same seed, and something else for another', () => {
    expect(play(pickParams(params, 1), 1)).toEqual(play(pickParams(params, 1), 1))
    expect(play(pickParams(params, 2), 1)).not.toEqual(play(pickParams(params, 1), 1))
  })
})

/** The value of each param: the one in the settings, for all items of a table alike, or else its default. */
function applySettings(params: readonly ParamInfo[], settings: Record<string, string | number>): ParamValues {
  return params.flatMap((param): Array<[number, number]> => {
    if (param.isButton || param.points || param.isScope || param.isFile) return []
    const value = settings[param.name]
    if (param.items) return param.items.map((item) => [item.id, Number(value ?? item.default)])
    if (param.choices) return [[param.id, value === undefined ? param.default : param.choices.indexOf(String(value))]]
    return [[param.id, Number(value ?? param.default)]]
  })
}

test('the arpeggio plays the notes of its chords', () => {
  const { params, play } = prepare(machines.arpeggio)
  const settings: Record<string, string | number> = {
    // Four steps per second.
    stepsPerBeat: 2, beatsPerChord: 4, root: 48, scale: 'major', chords: 1, direction: 'upDown', size: 3,
    density: 1, wave: 'saw', detune: 0, resonance: 0.7, decayMs: 700,
  }
  const samples = play(applySettings(params, settings), 1.5)
  const notes = [0, 1, 2, 3, 4].map((step) => findNote(samples.subarray((step * 0.25 + 0.05) * 48000, (step * 0.25 + 0.2) * 48000)))
  // D minor, up and down: the chord on the second note of C major.
  expect(notes).toEqual([50, 53, 57, 53, 50])
})

test.each<{ beat: string; expected: number[] }>([
  { beat: 'straight', expected: [0, 4, 12, 16, 20, 28] },
  { beat: 'half', expected: [0, 8, 16, 24] },
  { beat: 'broken', expected: [0, 10, 16, 26] },
])('the beat always has the main hits of its $beat pattern', ({ beat, expected }) => {
  const { params, play } = prepare(machines.beat)
  // The highest numbers leave out every hit that is up to chance. A step takes 6000 samples.
  const settings = {
    swing: 0, kicks: 1, snares: 1, metals: 1, blips: 1, rolls: 1, beat,
    kickDensity: 0.3, snareDensity: 0.2, metalDensity: 0.4, blipDensity: 0.15, kickDecayMs: 60, snareDecayMs: 25,
  }
  const samples = play(applySettings(params, settings), 4)
  const levels = Array.from({ length: 32 }, (_, step) => getLevel(samples.subarray(step * 6000, step * 6000 + 2400)))
  expect(levels.flatMap((level, step) => (level > -25 ? [step] : []))).toEqual(expected)
})

test('the pad holds the notes of its chord', () => {
  const { params, play } = prepare(machines.pad)
  const settings = {
    barsPerChord: 4, root: 45, scale: 'major', chords: 1, voicing: 'close', tops: 0, spread: 0.3, attack: 0.15, release: 0.2,
    wave: 'fm', detune: 0, ratio: 1, depth: 0.3, brightness: 7, motion: 0.1,
  }
  const samples = play(applySettings(params, settings), 4).subarray(2 * 48000)
  const notes = Array.from({ length: 24 }, (_, i) => 47 + i)
  const levels = notes.map((note) => getNoteLevel(samples, note))
  const loudest = Math.max(...levels)
  // B minor with a seventh, the chord on the second note of A major, over its root an octave below.
  expect(notes.filter((_, i) => levels[i]! > loudest - 20)).toEqual([47, 59, 62, 66, 69])
})

/** Where hits start in the samples, in seconds: where a sound comes after a silence. */
function findStarts(samples: Float64Array): number[] {
  const starts: number[] = []
  let lastLoud = -Infinity
  samples.forEach((sample, i) => {
    if (Math.abs(sample) < 0.002) return
    if (i - lastLoud > 480) starts.push(i / 48000)
    lastLoud = i
  })
  return starts
}

function expectStarts(samples: Float64Array, expected: number[]): void {
  const starts = findStarts(samples)
  expect(starts).toHaveLength(expected.length)
  // A sound takes a moment to get above the threshold, and the transport changes with the next block.
  for (const [i, start] of starts.entries()) expect(Math.abs(start - expected[i]!)).toBeLessThan(0.006)
}

describe('the steps of the arpeggio', () => {
  const { params, play } = prepare(machines.arpeggio)
  const values = applySettings(params, { stepsPerBeat: 2, density: 1, decayMs: 150, wave: 'fm' })

  test('follow the tempo, also when it changes', () => {
    // Eighth notes at 60 bpm, and from the third beat on at 120.
    expectStarts(play(values, 3, { changes: [playAt(60), playAt(120, 2)] }), [0, 0.5, 1, 1.5, 2, 2.25, 2.5, 2.75])
  })

  test('start again at the first one, also when the beats have not got any further', () => {
    const changes = [playAt(60), stopAt(0.3), playAt(60, 1), stopAt(1.7), playAt(60, 2.2)]
    expectStarts(play(values, 2.5, { changes }), [0, 1, 1.5, 2.2])
  })
})

describe('the hits of the beat', () => {
  const { params, play } = prepare(machines.beat)
  // Only the metal plays, on every step.
  const settings = { beat: 'half', kickDecayMs: 60, kicks: 1, snares: 1, blips: 1, metals: 0.2, rolls: 1, kickDensity: 0.3, snareDensity: 0.2, metalDensity: 1, blipDensity: 0.15, metalDecayMs: 6, metalHiss: 0 }
  /** The seconds of some steps without the main hits of the kick and the snare, which would cover the metal. */
  const listen = (values: Record<string, number>, tempo: number) =>
    findStarts(play(applySettings(params, { ...settings, ...values }), 1.9 * (60 / tempo), { changes: [playAt(tempo)] }))

  test.each([60, 100])('swing in time at %d bpm', (tempo) => {
    const starts = listen({ swing: 0.3 }, tempo)
    const stepSeconds = 60 / tempo / 4
    for (const step of [3, 4, 5, 6, 7]) {
      const expected = (step + (step % 2) * 0.3) * stepSeconds
      expect(starts.some((start) => Math.abs(start - expected) < 0.003), `step ${step}`).toBe(true)
    }
  })

  test('divide a step evenly in a roll', () => {
    const starts = listen({ swing: 0, rolls: 0, rollSizes: 1, rollSlope: 0 }, 40)
    // Three hits per step, which takes 0.375 s.
    for (let hit = 9; hit < 21; hit++) {
      expect(starts.some((start) => Math.abs(start - hit * 0.125) < 0.003), `hit ${hit}`).toBe(true)
    }
  })

  // The metal repeats after five steps and leaves out one of them, so its place in the pattern can be heard.
  const table = params.find((param) => param.name === 'metals')!
  const unevenValues = [...applySettings(params, { ...settings, swing: 0.2, metalLength: 5 }), [table.items![2]!.id, 1] as const]
  /** The hits in the first two seconds from the given one on, which are two beats. */
  const findUnevenStarts = (from: number, changes: Change[]) => findStarts(play(unevenValues, from + 1.9, { changes }).subarray(from * 48000))
  const firstStarts = findUnevenStarts(0, [playAt(60)])

  test.each<{ title: string; from: number; changes: Change[] }>([
    { title: 'start again at the first one', from: 4, changes: [playAt(60), stopAt(2.4), playAt(60, 4)] },
    { title: 'repeat after four bars', from: 16, changes: [playAt(60)] },
  ])('$title', ({ from, changes }) => {
    const starts = findUnevenStarts(from, changes)
    expect(starts.length).toBeGreaterThan(3)
    expect(starts).toHaveLength(firstStarts.length)
    for (const [i, start] of starts.entries()) expect(Math.abs(start - firstStarts[i]!)).toBeLessThan(0.004)
  })
})

describe('the pad', () => {
  const { params, play } = prepare(machines.pad)
  // A low sine, so that a click would stand out as a jump between two samples.
  const settings = { root: 36, scale: 'major', chords: 0, tops: 0, voicing: 'open', wave: 'fm', depth: 0.3, ratio: 1, detune: 0.04, brightness: 7 }
  const getLargestStep = (samples: Float64Array) => samples.reduce((largest, sample, i) => (i ? Math.max(largest, Math.abs(sample - samples[i - 1]!)) : 0), 0)

  test('does not click when the beats stop, start again or change their tempo', () => {
    const values = applySettings(params, settings)
    const smooth = getLargestStep(play(values, 5))
    // Starting again right after a stop is the hardest, because the notes have not faded out yet.
    const samples = play(values, 5, { changes: [playAt(120), stopAt(1.5), playAt(120, 1.6), playAt(240, 3), playAt(40, 3.5), stopAt(4), playAt(120, 4.05)] })
    expect(getLargestStep(samples)).toBeLessThan(smooth * 1.5)
  })

  test('changes its chord after whole bars', () => {
    // The first chord is on C and all others on E, so that the lowest note tells them apart.
    const values = applySettings(params, { ...settings, barsPerChord: 2, attack: 0.15, release: 0.2, spread: 0.3 })
    const table = params.find((param) => param.name === 'chords')!
    const chords = [0, 2, 2, 2].map((step, i): [number, number] => [table.items![i]!.id, step])
    const listen = (tempo: number, bars: number) => {
      const barSeconds = 240 / tempo
      const samples = play([...values, ...chords], (bars + 0.5) * barSeconds, { changes: [playAt(tempo)] }).subarray((bars - 0.5) * barSeconds * 48000)
      return getNoteLevel(samples, 36) - getNoteLevel(samples, 40)
    }
    for (const tempo of [120, 240]) {
      expect(listen(tempo, 1), `${tempo} bpm`).toBeGreaterThan(10)
      expect(listen(tempo, 3), `${tempo} bpm`).toBeLessThan(-10)
      expect(listen(tempo, 9), `${tempo} bpm`).toBeGreaterThan(10)
    }
  })
})

describe('the FM machine', () => {
  const { code } = standardMachines.get('FM')!
  /** What a patch plays with it. The code is put in place of the machine, with what the patch sets. */
  const playFm = (settings: string, seconds: number, sampleRate = 48000) => {
    const source = `const fm = useMachine('FM'); out = fm({ ${settings} }).signal;`
    const sources = new Map([['FM', code]])
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const transport = new Transport(sampleRate)
    transport.set({ tempo: 120, isPlaying: true }, 0)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, blockSize, [], transport)
    const samples = new Float64Array(Math.ceil((seconds * sampleRate) / blockSize) * blockSize)
    for (let i = 0; i < samples.length; i += blockSize) {
      transport.moveTo(i)
      samples.set(instance.process([])[0]!, i)
    }
    return samples
  }

  test('is silent until it is played, and once the note has ended', () => {
    expect(getPeak(playFm('', 0.5))).toBe(0)
    const samples = playFm('play: beats < 0.1, decayMs: 200', 1)
    expect(getPeak(samples.subarray(0, 4800))).toBeGreaterThan(0.2)
    expect(getPeak(samples.subarray(12000))).toBe(0)
  })

  test('a gate plays it like the button, and both together are one', () => {
    const settings = 'note: 50, decayMs: 300'
    const expected = playFm(`play: fract(beats) < 0.1, ${settings}`, 1)
    expect(getPeak(expected)).toBeGreaterThan(0.2)
    expect(playFm(`gate: fract(beats) < 0.1 ? 0.3 : -1, ${settings}`, 1)).toEqual(expected)
    expect(playFm(`gate: fract(beats) < 0.1, play: fract(beats) < 0.05, ${settings}`, 1)).toEqual(expected)
    expect(getPeak(playFm(`gate: 0 / 0, ${settings}`, 0.5))).toBe(0)
  })

  test('plays the note', () => {
    for (const note of [45, 57, 60]) expect(findNote(playFm(`play: 1, note: ${note}`, 0.5).subarray(2400))).toBe(note)
  })

  test('starts each note in the same way once the last one has ended', () => {
    // A note every 24000 samples, whose pitch does not fit into that.
    const samples = playFm('play: fract(beats) < 0.1, note: 50.3, ratio: 1.41, feedback: 1, decayMs: 300, depthMs: 200', 1)
    expect(samples.slice(24000, 40000)).toEqual(samples.slice(0, 16000))
  })

  test('does not click when a note comes before the end of the last one', () => {
    const getStep = (samples: Float64Array) => samples.reduce((step, sample, i) => (i ? Math.max(step, Math.abs(sample - samples[i - 1]!)) : 0), 0)
    const settings = 'note: 36, depth: 0, attackMs: 5, decayMs: 4000'
    expect(getStep(playFm(`play: fract(beats * 4) < 0.5, ${settings}`, 1))).toBeLessThan(getStep(playFm(`play: 1, ${settings}`, 1)) * 1.3)
  })

  test.each([22050, 48000, 192000])('stays within full scale at %d Hz, at the ends of its knobs', (sampleRate) => {
    for (const note of [24, 96]) {
      for (const ratio of [0.25, 12]) {
        for (const feedback of [0, 2]) {
          const samples = playFm(`play: 1, level: 1, depth: 12, note: ${note}, ratio: ${ratio}, feedback: ${feedback}`, 0.5, sampleRate)
          expect(getPeak(samples)).toBeGreaterThan(0.8)
          expect(getPeak(samples)).toBeLessThanOrEqual(1)
        }
      }
    }
  })
})

describe('the machine Strike', () => {
  const { code } = standardMachines.get('Strike')!
  const { params, play } = prepare(code)
  const buttons = params.flatMap((param): Array<[number, number]> => (param.isButton ? [[param.id, 1]] : []))
  const sources = new Map([['Strike', code]])
  const materials = ['wood', 'metal', 'glass', 'bell', 'skin', 'string']
  /** What a patch plays, in which "strike" is the machine. At 120 bpm, a beat is half a second. */
  const playPatch = (source: string, seconds: number, sampleRate = 48000) => {
    const text = `const strike = useMachine('Strike'); ${source}`
    const { patch, diagnostics } = compile(text, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(text, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const transport = new Transport(sampleRate)
    transport.set({ tempo: 120, isPlaying: true }, 0)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, blockSize, [], transport)
    const samples = new Float64Array(Math.ceil((seconds * sampleRate) / blockSize) * blockSize)
    for (let i = 0; i < samples.length; i += blockSize) {
      transport.moveTo(i)
      samples.set(instance.process([])[0]!, i)
    }
    return samples
  }
  const playStrike = (settings: string, seconds: number, sampleRate?: number) => playPatch(`out = strike({ ${settings} }).signal;`, seconds, sampleRate)
  const getDifference = (samples: Float64Array, others: Float64Array) => getPeak(samples.map((sample, i) => sample - others[i]!))

  test('is silent until it is played, and once the note has faded out', () => {
    expect(getPeak(playStrike('', 0.5))).toBe(0)
    for (const material of materials) {
      const samples = playStrike(`play: beats >= 0.5 && beats < 0.6, material: '${material}', decay: 0.1`, 3)
      expect(getPeak(samples.subarray(0, 12000)), material).toBe(0)
      expect(getPeak(samples.subarray(12000, 16800)), material).toBeGreaterThan(0.05)
      expect(getPeak(samples.subarray(120000)), material).toBe(0)
    }
  })

  test('a gate plays it like the button, and both together are one', () => {
    const expected = playStrike('play: fract(beats) < 0.1', 1)
    expect(getPeak(expected)).toBeGreaterThan(0.1)
    expect(playStrike('gate: fract(beats) < 0.6 ? 0.3 : -1', 1)).toEqual(expected)
    expect(playStrike('gate: fract(beats) < 0.1, play: fract(beats) < 0.05', 1)).toEqual(expected)
    expect(getPeak(playStrike('gate: 0 / 0', 0.5))).toBe(0)
  })

  test('sounds like the functions of the lib, with the decay and the damping that suit each material', () => {
    for (const material of materials) {
      const call = material === 'string' ? 'pluck(trig, 220)' : `strike(trig, 220, { material: '${material}' })`
      const source = `const { ${call.split('(')[0]} } = useLib('std_physical'); const { gateTrig } = useLib('std_seq'); const trig = gateTrig(beats < 0.1); out.signal = ${call} * 0.5;`
      const samples = playStrike(`play: beats < 0.1, note: 57, strength: 1, level: 0.5, material: '${material}'`, 0.5)
      expect(getPeak(samples), material).toBeGreaterThan(0.1)
      expect(getDifference(samples, prepare(source).play([], 0.5)), material).toBeLessThan(1e-12)
    }
  })

  test('plays the note, moved by "tune"', () => {
    for (const material of ['wood', 'metal', 'string']) {
      for (const [note, tune] of [[45, 0], [57, 0], [57, 12], [60, -7]] as const) {
        const samples = playStrike(`play: 1, material: '${material}', note: ${note}, tune: ${tune}, hardness: 0`, 0.5)
        expect(findNote(samples.subarray(4800)), `${material}, ${note}, ${tune}`).toBe(note + tune)
      }
    }
  })

  test('a softer note is quieter and darker, and one without strength is none', () => {
    // How much of the sound changes from sample to sample.
    const getBrightness = (samples: Float64Array) => getLevel(samples.subarray(1).map((sample, i) => sample - samples[i]!)) - getLevel(samples)
    for (const material of materials) {
      const [soft, hard] = [0.3, 1].map((strength) => playStrike(`play: 1, material: '${material}', strength: ${strength}`, 0.1)) as [Float64Array, Float64Array]
      expect(getLevel(hard) - getLevel(soft), material).toBeGreaterThan(8)
      expect(getBrightness(hard) - getBrightness(soft), material).toBeGreaterThan(0.5)
    }
    expect(getPeak(playStrike('play: 1, strength: 0', 0.2))).toBe(0)
  })

  test('takes the strength, the pitch and the material when the gate opens, and keeps them', () => {
    const moving = "play: 1, note: beats < 0.01 ? 57 : 80, strength: beats < 0.01 ? 0.8 : 0.1, material: beats < 0.01 ? 'glass' : 'string'"
    expect(playStrike(moving, 0.5)).toEqual(playStrike("play: 1, note: 57, strength: 0.8, material: 'glass'", 0.5))
  })

  test('four notes ring together, and one more stops the oldest', () => {
    // The notes of a patch, a quarter of a beat apart, which is 6000 samples. A note without strength does not count.
    const playNotes = (strengths: readonly number[]) => playPatch(
      `const step = floor(beats * 4); const notes = [45, 52, 57, 64, 69]; const strengths = [${strengths}, 0];
      out = strike({ note: notes[min(step, 4)], material: step == 1 ? 'string' : 'metal', strength: strengths[min(step, ${strengths.length})], gate: fract(beats * 4) < 0.5 }).signal;`,
      1,
    )
    const add = (all: Float64Array[]) => all[0]!.map((_, i) => all.reduce((sum, samples) => sum + samples[i]!, 0))
    const alone = [0, 1, 2, 3, 4].map((step) => playNotes([0, 0, 0, 0, 0].map((_, i) => (i === step ? 0.7 : 0))))
    for (const samples of alone) expect(getPeak(samples)).toBeGreaterThan(0.1)
    expect(getDifference(playNotes([0.7, 0.7, 0.7, 0.7, 0]), add(alone.slice(0, 4)))).toBeLessThan(1e-12)
    const all = playNotes([0.7, 0.7, 0.7, 0.7, 0.7])
    expect(getDifference(all.subarray(0, 24000), add(alone.slice(0, 4)).subarray(0, 24000))).toBeLessThan(1e-12)
    // What is left of the first one has faded out after 20 ms.
    expect(getDifference(all.subarray(24960), add(alone.slice(1)).subarray(24960))).toBeLessThan(1e-7)
  })

  test('does not click when a note stops another, also one of another material', () => {
    // Low and soft, so that a jump stands out.
    const settings = 'note: 24, hardness: 0, position: 0.5, strength: 1, decay: 4'
    const getStep = (samples: Float64Array) => getPeak(samples.subarray(1).map((sample, i) => sample - samples[i]!))
    for (const [material, next] of [['skin', 'skin'], ['skin', 'string'], ['string', 'wood']]) {
      const alone = getStep(playStrike(`play: 1, material: '${material}', ${settings}`, 0.5)) + getStep(playStrike(`play: 1, material: '${next}', ${settings}`, 0.5))
      // The first four ring on, and each further one stops one of them.
      const samples = playStrike(`play: fract(beats * 8) < 0.5, material: beats < 0.5 ? '${material}' : '${next}', ${settings}`, 0.5)
      expect(getStep(samples), `${material}, ${next}`).toBeLessThan(alone * 2.5)
    }
  })

  test.each([22050, 48000, 192000].flatMap((sampleRate) => materials.map((material) => [sampleRate, material] as const)))(
    'a note stays within full scale at %d Hz, at the ends of the knobs, with %s',
    (sampleRate, material) => {
      for (const [note, tune] of [[24, -36], [24, 0], [96, 0], [96, 36]] as const) {
        for (const hardness of [0, 1]) {
          for (const [position, decay, damping] of [[0.01, 4, -1], [0.5, 0.05, 1], [0.15, 4, 1]] as const) {
            const settings = { material, note, tune, hardness, position, decay, damping, strength: 1, level: 1 }
            const samples = play([...applySettings(params, settings), ...buttons], 0.1, { sampleRate })
            const context = JSON.stringify(settings)
            expect(getPeak(samples), context).toBeGreaterThan(0.01)
            expect(getPeak(samples), context).toBeLessThanOrEqual(1)
          }
        }
      }
    },
  )

  test.each(materials)('fast notes stay within full scale with the default strength and level, with %s', (material) => {
    for (const note of [45, 69, 96]) {
      for (const rate of [4, 40]) {
        const settings = `material: '${material}', note: ${note}, decay: 4, gate: fract(beats * ${rate}) < 0.5`
        expect(getPeak(playStrike(settings, 1)), settings).toBeLessThanOrEqual(1)
      }
    }
  })

  test('goes on after NaN and infinities in every knob', () => {
    const knobs = { note: 57, tune: 0, strength: 0.7, hardness: 0.5, position: 0.15, decay: 0.1, damping: 0, level: 0.4 }
    const expected = playStrike('play: beats >= 1, decay: 0.1', 1)
    expect(getPeak(expected)).toBeGreaterThan(0.1)
    for (const [name, usual] of Object.entries(knobs)) {
      for (const bad of ['0 / 0', '1 / 0', '-1 / 0']) {
        const settings = `${name === 'decay' ? '' : 'decay: 0.1, '}${name}: beats < 0.2 ? ${bad} : ${usual}`
        const samples = playStrike(`play: beats < 0.1 || beats >= 1, ${settings}`, 1)
        expect(samples.every(Number.isFinite), settings).toBe(true)
        expect(getPeak(samples), settings).toBeLessThanOrEqual(1)
        // The second note starts after a beat, while the first one may still ring.
        const first = playStrike(`play: beats < 0.1, ${settings}`, 1)
        expect(getDifference(samples.map((sample, i) => sample - first[i]!).subarray(24000), expected.subarray(24000)), settings).toBeLessThan(1e-6)
      }
    }
  })
})

describe('the complex oscillator', () => {
  const { code } = standardMachines.get('Complex')!
  const { params, channels, play } = prepare(code)
  const plain = { level: 1, pitchMod: 0, levelMod: 0, foldMod: 0, bias: 0 }
  const playWith = (settings: Record<string, string | number>, seconds = 0.5, sampleRate = 48000) => play(applySettings(params, settings), seconds, { sampleRate })
  /** Turns the sync on at a block, and gives what follows from there on. */
  const syncAt = (block: number, settings: Record<string, string | number>) => {
    const { patch } = compile(code, standardLibs)
    const { bytes, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, applySettings(params, settings), new Transport(48000))
    const playBlocks = (count: number) => Float64Array.from(Array.from({ length: count }, () => [...instance.process([])[0]!]).flat())
    playBlocks(block)
    for (const [id, value] of applySettings(params, { ...settings, sync: 1 })) instance.setParam(id, value)
    return playBlocks(200)
  }

  test('has no inputs and a single output, and sounds without anything to play it', () => {
    expect(channels).toEqual({ inputs: 0, outputs: 1 })
    expect(getLevel(playWith({}, 2).subarray(48000))).toBeGreaterThan(-20)
  })

  test('is a pure sine without folding and modulation, as long as it is quiet enough', () => {
    const samples = playWith({ ...plain, fold: 0, note: 69 }).subarray(4800)
    const [first, third] = [69, 69 + 12 * Math.log2(3)].map((note) => getNoteLevel(samples, note)) as [number, number]
    // The curve is already a little round for a sine at full scale.
    expect(third - first).toBeLessThan(-25)
  })

  test('gets brighter with the fold', () => {
    const measure = (fold: number) => getNoteLevel(playWith({ ...plain, fold, note: 45 }).subarray(4800), 45 + 12 * Math.log2(9))
    expect(measure(20) - measure(0)).toBeGreaterThan(40)
  })

  test.each(['sine', 'triangle', 'pulse'])('stays in tune when a %s moves it, also through 0', (wave) => {
    for (const note of [45, 57]) {
      for (const pitchMod of [0.5, 3]) {
        expect(findNote(playWith({ note, wave, ratio: 1, pitchMod, foldMod: 6, levelMod: 1 }).subarray(4800)), `${note}, ${pitchMod}`).toBe(note)
      }
    }
  })

  test('each amount adds the frequencies of the second oscillator, at a ratio or in Hz', () => {
    for (const tuning of [{ tuning: 'ratio', ratio: 1.5, modHz: 50 }, { tuning: 'hz', ratio: 5, modHz: 660 }]) {
      const measure = (settings: Record<string, number>) => getNoteLevel(playWith({ ...plain, ...tuning, note: 69, fold: 6, ...settings }).subarray(4800), 69 + 12 * Math.log2(2.5))
      expect(measure({})).toBeLessThan(-90)
      for (const amount of [{ pitchMod: 1 }, { levelMod: 1 }, { foldMod: 6 }] as Array<Record<string, number>>) expect(measure(amount), JSON.stringify(amount)).toBeGreaterThan(-45)
    }
  })

  test('has the pitch of the second oscillator with sync', () => {
    expect(findNote(playWith({ ...plain, note: 52.3, tuning: 'hz', modHz: 220, sync: 1 }).subarray(4800))).toBe(57)
  })

  test('sounds the same whenever the sync is turned on', () => {
    const settings = { note: 50.3, ratio: 1.41, wave: 'pulse', pitchMod: 1, foldMod: 6, levelMod: 0.5 }
    // Without the start, where the filters still know what was before.
    const [first, ...others] = [50, 87, 121].map((block) => syncAt(block, settings).subarray(19200))
    for (const other of others) other.forEach((sample, i) => expect(Math.abs(sample - first![i]!)).toBeLessThan(1e-4))
  })

  test('has no constant offset, whatever moves in time with the sine', () => {
    for (const settings of [{ levelMod: 1 }, { foldMod: 12 }, { pitchMod: 2 }]) {
      // 110 periods of the note in a second.
      const samples = playWith({ ...plain, ...settings, note: 45, ratio: 1 }, 3).subarray(-48000)
      expect(Math.abs(samples.reduce((sum, sample) => sum + sample, 0) / samples.length)).toBeLessThan(1e-3)
    }
  })

  test.each([22050, 48000, 192000])('stays within full scale at %d Hz with the default level, at the ends of its knobs', (sampleRate) => {
    for (const note of [24, 96]) {
      for (const wave of ['sine', 'pulse']) {
        for (const sync of [0, 1]) {
          for (const amounts of [{ pitchMod: 8, foldMod: 12, levelMod: 0 }, { pitchMod: 0, foldMod: 0, levelMod: 1 }]) {
            const samples = playWith({ note, wave, sync, bias: 1, fold: 12, ...amounts }, 0.1, sampleRate)
            expect(getPeak(samples)).toBeGreaterThan(0.1)
            expect(getPeak(samples)).toBeLessThan(0.8)
          }
        }
      }
    }
  })

  test('has little aliasing where a pulse moves everything in a high note', () => {
    // All of it repeats every 9600 samples, and what belongs to the sound is a multiple of the note.
    const note = 69 + 12 * Math.log2(1765 / 440)
    const samples = playWith({ note, wave: 'pulse', ratio: 3, pitchMod: 2, foldMod: 6, levelMod: 1, fold: 12 }, 0.6).subarray(-9600)
    const power = (bin: number) => {
      let re = 0
      let im = 0
      samples.forEach((sample, i) => {
        re += sample * Math.cos((2 * Math.PI * bin * i) / 9600)
        im += sample * Math.sin((2 * Math.PI * bin * i) / 9600)
      })
      return re * re + im * im
    }
    const sum = (isHarmonic: boolean) => Array.from({ length: 3999 }, (_, i) => i + 1).reduce((total, bin) => ((bin % 353 === 0) === isHarmonic ? total + power(bin) : total), 0)
    expect(10 * Math.log10(sum(false) / sum(true))).toBeLessThan(-60)
  })
})

describe('the oscillator', () => {
  const { code } = standardMachines.get('Oscillator')!
  const { params, channels, play } = prepare(code)
  const sources = new Map([['Oscillator', code]])
  const waves = ['sine', 'triangle', 'saw', 'pulse']
  const playWith = (settings: Record<string, string | number>, seconds = 0.5, sampleRate = 48000) => play(applySettings(params, settings), seconds, { sampleRate })
  /** Plays a patch in which "oscillator" and "other" are two of them. */
  const playPatch = (source: string, seconds = 0.5) => {
    const text = `const oscillator = useMachine('Oscillator'); ${source.includes('other(') ? "const other = useMachine('Oscillator');" : ''} ${source}`
    const { patch, diagnostics } = compile(text, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(text, diagnostics)).toEqual([])
    const { bytes, params: _, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, [], new Transport(48000))
    const samples = new Float64Array(Math.ceil((seconds * 48000) / blockSize) * blockSize)
    for (let i = 0; i < samples.length; i += blockSize) samples.set(instance.process([])[0]!, i)
    return samples
  }
  /** How loud all is that is no multiple of a frequency, against all that is one, in dB. Both repeat every 9600 samples. */
  const measureAliasing = (samples: Float64Array, hz: number) => {
    const last = samples.subarray(-9600)
    const powers = [0, 0]
    for (let bin = 1; bin < 4000; bin++) {
      // The same as a sum with a sine and a cosine, but much faster.
      const turn = 2 * Math.cos((2 * Math.PI * bin) / 9600)
      let one = 0
      let two = 0
      for (const sample of last) [one, two] = [sample + turn * one - two, one]
      powers[Number(bin % (hz / 5) === 0)]! += one * one + two * two - turn * one * two
    }
    return 10 * Math.log10(powers[0]! / powers[1]!)
  }
  const toNote = (hz: number) => 69 + 12 * Math.log2(hz / 440)

  test('has inputs for the sync and for FM and a single output, and sounds without anything to play it', () => {
    expect(channels).toEqual({ inputs: 2, outputs: 1 })
    expect(compile(code, standardLibs).patch!.inputPorts).toEqual(single('sync', 'fm'))
    expect(getLevel(playWith({}, 1).subarray(24000))).toBeGreaterThan(-20)
  })

  test.each(waves)('plays the note with a %s, moved by "tune"', (wave) => {
    for (const [note, tune] of [[45, 0], [69, 0], [57, 12], [60, -7]] as const) {
      expect(findNote(playWith({ wave, note, tune, width: 0.3 }).subarray(4800)), `${note}, ${tune}`).toBe(note + tune)
    }
  })

  test('follows the level, down to silence', () => {
    for (const wave of waves) {
      const [loud, quiet] = [0.8, 0.4].map((level) => getLevel(playWith({ wave, level }).subarray(4800))) as [number, number]
      expect(loud - quiet, wave).toBeCloseTo(20 * Math.log10(2), 6)
      expect(getPeak(playWith({ wave, level: 0 })), wave).toBe(0)
    }
  })

  test('has only odd overtones as a square and as an even triangle, and the others with another width', () => {
    for (const wave of ['triangle', 'pulse']) {
      const measure = (width: number) => getNoteLevel(playWith({ wave, width, note: 57 }).subarray(4800), 69)
      expect(measure(0.2) - measure(0.5), wave).toBeGreaterThan(40)
    }
  })

  test.each([22050, 48000, 192000])('stays within full scale at %d Hz with the default level, at the ends of its knobs', (sampleRate) => {
    for (const wave of waves) {
      for (const width of [0.05, 0.5, 0.95]) {
        for (const [note, tune] of [[24, -36], [24, 0], [96, 36]] as const) {
          expect(getPeak(playWith({ wave, width, note, tune }, 0.3, sampleRate)), `${wave}, ${width}, ${note}`).toBeLessThan(0.8)
        }
      }
    }
  })

  test.each([['sine', -100], ['triangle', -55], ['saw', -33], ['pulse', -36]] as const)('has little aliasing in a high note of a %s', (wave, limit) => {
    expect(measureAliasing(playWith({ wave, note: toNote(1765) }), 1765)).toBeLessThan(limit)
  })

  // A restart on the sample is above -20 dB for all of them.
  test.each([['sine', -42], ['triangle', -45], ['saw', -27], ['pulse', -29]] as const)('takes the pitch of the oscillator at the sync with a %s, with little aliasing', (wave, limit) => {
    for (const master of ['sine', 'triangle', 'saw']) {
      const play = (hz: number) => playPatch(`
        const first = oscillator({ note: ${toNote(hz)}, wave: '${master}' }).signal;
        out = other({ note: ${toNote(hz)}, tune: 16.5, wave: '${wave}', sync: first }).signal;`)
      expect(findNote(play(220).subarray(4800)), master).toBe(57)
      expect(measureAliasing(play(1765), 1765), master).toBeLessThan(limit)
    }
  })

  test('starts over with a gate at the sync', () => {
    // 100 Hz is no fraction of 441 Hz.
    const samples = playPatch(`const { phasor } = useLib('std_osc'); out = oscillator({ note: ${toNote(441)}, sync: phasor(100) < 0.5 }).signal;`)
    const last = samples.subarray(-960)
    for (let i = 0; i < 480; i++) expect(last[i + 480]).toBeCloseTo(last[i]!, 6)
  })

  test('bends its pitch in Hz with what comes in at "fm", also backwards', () => {
    for (const pitchMod of [0.5, 1, 8]) {
      const samples = playPatch(`
        const { sine } = useLib('std_osc');
        out = oscillator({ note: ${toNote(400)}, wave: 'sine', level: 1, fm: 0.5 * sine(200), pitchMod: ${pitchMod} }).signal;`)
      // The same highpass as in the machine, so that only the pitch counts.
      const r = 1 - (2 * Math.PI * 10) / 48000
      let [phase, lastX, y] = [0, 0, 0]
      const differences = samples.map((sample, i) => {
        const x = Math.sin(2 * Math.PI * phase)
        phase += (400 * (1 + pitchMod * 0.5 * Math.sin((2 * Math.PI * 200 * i) / 48000))) / 48000
        y = x - lastX + r * y
        lastX = x
        return sample - y
      })
      expect(getPeak(differences), `${pitchMod}`).toBeLessThan(1e-6)
    }
  })

  test.each(waves)('keeps its pitch with the deepest FM from another one, and aliases little, with a %s', (wave) => {
    const samples = playPatch(`const first = oscillator({ note: ${toNote(220)}, wave: 'sine' }).signal; out = other({ note: ${toNote(220)}, wave: '${wave}', fm: first, pitchMod: 8 }).signal;`)
    // What repeats at 220 Hz is in tune, with all of its overtones.
    expect(measureAliasing(samples, 220)).toBeLessThan(-40)
  })

  test('gives the same with nothing at "fm", whatever its depth is', () => {
    for (const wave of waves) expect(playWith({ wave, pitchMod: 8 }), wave).toEqual(playWith({ wave, pitchMod: 0 }))
  })

  test('has no constant offset with a sync, whatever it cuts off', () => {
    for (const wave of waves) {
      const samples = playPatch(`out = other({ note: 45, tune: 7.3, wave: '${wave}', sync: oscillator({ note: 45 }).signal }).signal;`, 3).subarray(-48000)
      expect(Math.abs(samples.reduce((sum, sample) => sum + sample, 0) / samples.length), wave).toBeLessThan(1e-3)
    }
  })

  test('changes its wave, its width and its level without a click', () => {
    // The largest step in the course of a sine or a triangle, which have no jumps of their own.
    const measureStep = (samples: Float64Array) => samples.reduce((step, sample, i) => (i > 0 ? Math.max(step, Math.abs(sample - samples[i - 1]!)) : 0), 0)
    const isLate = "const { phasor } = useLib('std_osc'); const isLate = phasor(5) > 0.5;"
    const steady = measureStep(playPatch("out = oscillator({ wave: 'triangle', width: 0.2 }).signal;"))
    for (const change of ["wave: isLate ? 'sine' : 'triangle'", "wave: 'triangle', width: isLate ? 0.2 : 0.5", "wave: 'triangle', level: isLate ? 0.3 : 0"]) {
      expect(measureStep(playPatch(`${isLate} out = oscillator({ ${change} }).signal;`)), change).toBeLessThan(steady * 1.2)
    }
  })

  test('goes on after a signal that is no number', () => {
    const samples = playPatch(`
      const { phasor } = useLib('std_osc');
      const bad = phasor(1) > 0.1 && phasor(1) < 0.2 ? 0 / 0 : 0;
      out = oscillator({ note: 57 + bad, tune: bad, width: 0.5 + bad, level: 0.3 + bad, sync: bad, fm: bad, pitchMod: 1 + bad, wave: 'pulse' }).signal;`)
    expect(findNote(samples.subarray(14400))).toBe(57)
  })
})

describe('the chip', () => {
  const { code } = standardMachines.get('Chip')!
  const { params, channels, play } = prepare(code)
  const sources = new Map(['Chip', 'Oscillator'].map((name) => [name, standardMachines.get(name)!.code]))
  type ChipSettings = Record<string, number | readonly number[]>
  /** Settings with a list for a wave, or a number for all of its sliders. */
  const toValues = (settings: ChipSettings): ParamValues => {
    const values = new Map(applySettings(params, Object.fromEntries(Object.entries(settings).filter(([, value]) => typeof value === 'number')) as Record<string, number>))
    for (const { name, items } of params) {
      const drawn = settings[name]
      if (typeof drawn === 'object') items!.forEach(({ id }, i) => values.set(id, drawn[i]!))
    }
    return [...values]
  }
  const playWith = (settings: ChipSettings, seconds = 0.5, sampleRate = 48000) => play(toValues(settings), seconds, { sampleRate })
  /** Plays a patch in which "chip" and "oscillator" are machines. */
  const playPatch = (source: string, seconds = 0.5) => {
    const text = `const chip = useMachine('Chip'); ${source.includes('oscillator(') ? "const oscillator = useMachine('Oscillator');" : ''} ${source}`
    const { patch, diagnostics } = compile(text, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(text, diagnostics)).toEqual([])
    const { bytes, params: _, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, [], new Transport(48000))
    const samples = new Float64Array(Math.ceil((seconds * 48000) / blockSize) * blockSize)
    for (let i = 0; i < samples.length; i += blockSize) samples.set(instance.process([])[0]!, i)
    return samples
  }
  const toNote = (hz: number) => 69 + 12 * Math.log2(hz / 440)
  /** What was there before the highpass against a constant offset. */
  const undoHighpass = (samples: Float64Array) => {
    const r = 1 - (2 * Math.PI * 10) / 48000
    let sum = 0
    return samples.map((sample, i) => (sum += sample - (i > 0 ? r * samples[i - 1]! : 0)))
  }
  // Each slider lasts for 10 samples at 150 Hz.
  const slow = { note: toNote(150), level: 1, rateHz: 48000 }
  /** The middle of each slider in the second cycle. */
  const readSliders = (settings: ChipSettings) => {
    const samples = undoHighpass(playWith({ ...slow, ...settings }, 0.05))
    return Array.from({ length: 32 }, (_, i) => samples[320 + i * 10 + 5]!)
  }
  const expectClose = (values: readonly number[], expected: readonly number[]) => {
    expect(values).toHaveLength(expected.length)
    values.forEach((value, i) => expect(value, `${i}`).toBeCloseTo(expected[i]!, 9))
  }
  /** Any heights that 8 bits can keep, and that few bits cannot. */
  const drawn = Array.from({ length: 32 }, (_, i) => (((i * 37) % 255) - 127) / 128)
  const other = drawn.toReversed()
  const round = (value: number, bits: number) => Math.floor(value * 2 ** (bits - 1) + 0.5) / 2 ** (bits - 1)

  test('has an input for the sync and a single output, and sounds without anything to play it', () => {
    expect(channels).toEqual({ inputs: 1, outputs: 1 })
    expect(getLevel(playWith({}, 1).subarray(24000))).toBeGreaterThan(-20)
  })

  test('plays the note, moved by "tune"', () => {
    for (const morph of [0, 1]) {
      for (const [note, tune] of [[45, 0], [57, 0], [57, 12], [60, -7]] as const) {
        expect(findNote(playWith({ note, tune, morph, rateHz: 48000 }).subarray(4800)), `${note}, ${tune}, ${morph}`).toBe(note + tune)
      }
    }
  })

  test('follows the level, down to silence', () => {
    const [loud, quiet] = [0.8, 0.4].map((level) => getLevel(playWith({ level }).subarray(4800))) as [number, number]
    expect(loud - quiet).toBeCloseTo(20 * Math.log10(2), 6)
    expect(getPeak(playWith({ level: 0 }))).toBe(0)
  })

  test('plays each wave as it is drawn, and holds each slider', () => {
    expectClose(readSliders({ waveA: drawn, waveB: other, bits: 8 }), drawn)
    expectClose(readSliders({ waveA: drawn, waveB: other, bits: 8, morph: 1 }), other)
    const samples = undoHighpass(playWith({ ...slow, waveA: drawn, bits: 8 }, 0.05))
    for (let i = 0; i < 32; i++) expect(samples[320 + i * 10 + 2]).toBeCloseTo(samples[320 + i * 10 + 8]!, 9)
  })

  test('keeps the waves of the code whole with 4 bits', () => {
    for (const [name, morph] of [['waveA', 0], ['waveB', 1]] as const) {
      expectClose(readSliders({ morph }), params.find((param) => param.name === name)!.items!.map((item) => item.default))
    }
  })

  test('goes in straight lines from slider to slider with "soft"', () => {
    const next = [...drawn.slice(1), drawn[0]!]
    // Halfway, as close as 8 bits get.
    readSliders({ waveA: drawn, bits: 8, soft: 1 }).forEach((value, i) => expect(Math.abs(value - (drawn[i]! + next[i]!) / 2), `${i}`).toBeLessThan(1 / 256 + 1e-9))
  })

  test('rounds the heights to the bits, also those between the two waves', () => {
    for (const bits of [2, 3, 4, 6]) {
      expectClose(readSliders({ waveA: drawn, bits }), drawn.map((value) => round(value, bits)))
      // 0.3 leaves no height right between two steps.
      expectClose(readSliders({ waveA: drawn, waveB: other, bits, morph: 0.3 }), drawn.map((value, i) => round(value * 0.7 + other[i]! * 0.3, bits)))
    }
  })

  test('only takes a new height as often as "rateHz" says', () => {
    for (const rateHz of [500, 2000, 8000]) {
      const samples = undoHighpass(playWith({ ...slow, note: 60, waveA: drawn, bits: 8, rateHz }))
      const changes = samples.reduce((count, sample, i) => count + Number(i > 0 && Math.abs(sample - samples[i - 1]!) > 1e-6), 0)
      const most = (rateHz * samples.length) / 48000
      expect(changes, `${rateHz}`).toBeLessThanOrEqual(most)
      expect(changes, `${rateHz}`).toBeGreaterThan(most * 0.8)
    }
  })

  test('adds tones beside the overtones with a low "rateHz"', () => {
    // A cycle of 480 Hz has 100 samples, so at the full rate there is nothing beside its overtones. At 3000 Hz, they come back at multiples of 120 Hz.
    const measure = (rateHz: number) => getNoteLevel(playWith({ note: toNote(480), rateHz }).subarray(4800), toNote(360))
    expect(measure(48000)).toBeLessThan(-80)
    expect(measure(3000)).toBeGreaterThan(-60)
  })

  test('has no constant offset, also with a wave on one side of 0 and with a sync', () => {
    const uneven = playWith({ waveA: drawn.map((value) => Math.abs(value)) }, 3)
    const synced = playPatch(`out = chip({ tune: 7.3, sync: oscillator({ note: 45 }).signal }).signal;`, 3)
    for (const samples of [uneven, synced]) {
      const last = samples.subarray(-48000)
      expect(Math.abs(last.reduce((sum, sample) => sum + sample, 0) / last.length)).toBeLessThan(1e-3)
    }
    expect(getPeak(playWith({ waveA: 1 }, 3).subarray(-4800))).toBeLessThan(1e-6)
  })

  test.each([22050, 48000, 192000])('stays within full scale at %d Hz with the default level, whatever is drawn', (sampleRate) => {
    const narrow = drawn.map((_, i) => (i === 0 ? -1 : 1))
    for (const waveA of [narrow, narrow.map((value) => -value), drawn]) {
      for (const [note, tune] of [[24, -36], [24, 0], [96, 36]] as const) {
        for (const rateHz of [500, 48000]) {
          expect(getPeak(playWith({ waveA, note, tune, rateHz }, 0.3, sampleRate)), `${note}, ${tune}, ${rateHz}`).toBeLessThan(0.8)
        }
      }
    }
  })

  test('takes the pitch of the oscillator at the sync', () => {
    for (const wave of ['sine', 'triangle', 'saw', 'pulse']) {
      const samples = playPatch(`out = chip({ note: 57, tune: 16.5, rateHz: 48000, sync: oscillator({ note: 57, wave: '${wave}' }).signal }).signal;`)
      expect(findNote(samples.subarray(4800)), wave).toBe(57)
    }
  })

  test('changes its level without a click', () => {
    const measureStep = (samples: Float64Array) => samples.reduce((step, sample, i) => (i > 0 ? Math.max(step, Math.abs(sample - samples[i - 1]!)) : 0), 0)
    const isLate = "const { phasor } = useLib('std_osc'); const isLate = phasor(5) > 0.5;"
    const steady = measureStep(playPatch('out = chip({ soft: 1, bits: 8 }).signal;'))
    expect(measureStep(playPatch(`${isLate} out = chip({ soft: 1, bits: 8, level: isLate ? 0.3 : 0 }).signal;`))).toBeLessThan(steady * 1.2)
  })

  test('goes on after a signal that is no number', () => {
    const samples = playPatch(`
      const { phasor } = useLib('std_osc');
      const bad = phasor(1) > 0.1 && phasor(1) < 0.2 ? 0 / 0 : 0;
      out = chip({ note: 57 + bad, tune: bad, morph: bad, soft: bad, bits: 4 + bad, rateHz: 48000 + bad, level: 0.3 + bad, sync: bad }).signal;`)
    expect(samples.every(Number.isFinite)).toBe(true)
    expect(findNote(samples.subarray(14400))).toBe(57)
  })
})

/** The knobs and menus of a machine, by name. */
type Settings = Record<string, string | number>

describe('the noise', () => {
  const { code } = standardMachines.get('Noise')!
  const { params, channels, play } = prepare(code)
  const sources = new Map([['Noise', code]])
  const colors = ['white', 'pink', 'brown']
  const sounds = [...colors, 'crackle']
  const playWith = (settings: Record<string, string | number>, seconds = 0.5, sampleRate = 48000) => play(applySettings(params, settings), seconds, { sampleRate })
  /** Plays a patch in which "hiss" is one of them, and gives all of its channels. It always has the same numbers. */
  const playPatch = (source: string, seconds = 0.5) => {
    const text = `const hiss = useMachine('Noise'); ${source}`
    const { patch, diagnostics } = compile(text, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(text, diagnostics)).toEqual([])
    const { bytes, params: _, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, [], new Transport(48000))
    const outputs = Array.from({ length: patch!.channels.outputs }, () => new Float64Array(Math.ceil((seconds * 48000) / blockSize) * blockSize))
    for (let i = 0; i < outputs[0]!.length; i += blockSize) instance.process([]).forEach((samples, channel) => outputs[channel]!.set(samples, i))
    return outputs
  }
  /** How loud it is around a frequency, in dB: the mean of eleven bins of 10 Hz, over the whole time. */
  const measureAt = (samples: Float64Array, hz: number, sampleRate = 48000) => {
    const size = sampleRate / 10
    const window = Float64Array.from({ length: size }, (_, i) => 1 - Math.cos((2 * Math.PI * i) / size))
    let power = 0
    for (let bin = hz / 10 - 5; bin <= hz / 10 + 5; bin++) {
      const turn = 2 * Math.cos((2 * Math.PI * bin) / size)
      for (let start = 0; start + size <= samples.length; start += size) {
        let [one, two] = [0, 0]
        for (let i = 0; i < size; i++) [one, two] = [samples[start + i]! * window[i]! + turn * one - two, one]
        power += one * one + two * two - turn * one * two
      }
    }
    return 10 * Math.log10(power / (samples.length * size))
  }
  /** Where the clicks start: anywhere but in the fading of the last one. */
  const findClicks = (samples: Float64Array, sampleRate = 48000) => {
    const keep = Math.exp((-2 * Math.PI * 2000) / sampleRate)
    return Array.from(samples.keys()).filter((i) => i > 0 && Math.abs(samples[i]! - samples[i - 1]! * keep) > 1e-6)
  }

  test('has no inputs and a single output, and sounds without anything to play it', () => {
    expect(channels).toEqual({ inputs: 0, outputs: 1 })
    expect(getLevel(playWith({}))).toBeGreaterThan(-20)
  })

  test.each([['white', 0], ['pink', 3], ['brown', 6]] as const)('falls with %s by %d dB per octave', (color, slope) => {
    const samples = playWith({ color }, 10)
    const [low, middle, high] = [200, 1600, 6400].map((hz) => measureAt(samples, hz)) as [number, number, number]
    expect(Math.abs(low - middle - 3 * slope)).toBeLessThan(1)
    expect(Math.abs(middle - high - 2 * slope)).toBeLessThan(1)
  })

  test.each([22050, 48000, 192000])('has about the same level with each color at %d Hz, that of the oscillator, and stays within full scale', (sampleRate) => {
    const oscillator = getLevel(prepare(standardMachines.get('Oscillator')!.code).play([], 1).subarray(4800))
    for (const color of colors) {
      expect(Math.abs(getLevel(playWith({ color }, 10, sampleRate)) - oscillator), color).toBeLessThan(1)
      expect(getPeak(playWith({ color, level: 1 }, 10, sampleRate)), color).toBeLessThanOrEqual(1)
    }
    for (const density of [0.5, 5000]) expect(getPeak(playWith({ color: 'crackle', density, level: 1 }, 10, sampleRate)), `${density}`).toBeLessThanOrEqual(1)
  })

  test('has no constant offset', () => {
    // The lowest part of pink noise is so slow that its mean over this time still wanders a little.
    for (const color of sounds) {
      const samples = playWith({ color, density: 5000 }, 20)
      expect(Math.abs(samples.reduce((sum, sample) => sum + sample, 0) / samples.length), color).toBeLessThan(0.01)
    }
  })

  test('crackles as often as "density" says, at random times, up and down, and is silent in between', () => {
    for (const density of [5, 100, 1000]) {
      const samples = playWith({ color: 'crackle', density }, 20)
      const clicks = findClicks(samples)
      const count = density * 20
      // Four times the usual deviation of random events.
      expect(Math.abs(clicks.length - count), `${density}`).toBeLessThan(4 * Math.sqrt(count))
      expect(Math.abs(clicks.filter((i) => samples[i]! > 0).length - clicks.length / 2), `${density}`).toBeLessThan(2 * Math.sqrt(count))
      // Gaps between random events are spread as widely as they are long.
      const gaps = clicks.slice(1).map((click, i) => click - clicks[i]!)
      const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length
      const deviation = Math.sqrt(gaps.reduce((sum, gap) => sum + (gap - mean) ** 2, 0) / gaps.length)
      expect(Math.abs(deviation / mean - 1), `${density}`).toBeLessThan(0.25)
    }
    const quiet = playWith({ color: 'crackle', density: 5 }, 20)
    expect(quiet.filter((sample) => Math.abs(sample) < 1e-4).length / quiet.length).toBeGreaterThan(0.98)
  })

  test('a crackle sounds the same at any sample rate', () => {
    const measure = (sampleRate: number) => {
      const samples = playWith({ color: 'crackle', density: 1000 }, 10, sampleRate)
      return [200, 1600, 6400].map((hz) => measureAt(samples, hz, sampleRate))
    }
    const [one, two] = [measure(48000), measure(192000)]
    one.forEach((level, i) => expect(Math.abs(level - two[i]!)).toBeLessThan(1.5))
  })

  test('the colors ignore "density"', () => {
    for (const color of colors) expect(playWith({ color, density: 5000 }), color).toEqual(playWith({ color, density: 0.5 }))
  })

  test('follows the level, down to silence', () => {
    for (const color of sounds) {
      const [loud, quiet] = [0.8, 0.4].map((level) => getLevel(playWith({ color, level, density: 1000 }))) as [number, number]
      expect(loud - quiet, color).toBeCloseTo(20 * Math.log10(2), 6)
      expect(getPeak(playWith({ color, level: 0 })), color).toBe(0)
    }
  })

  test('fades from one color to another, and to another level', () => {
    const [from, to] = ['white', 'brown'].map((color) => playPatch(`out = hiss({ color: '${color}' }).signal;`)[0]!) as [Float64Array, Float64Array]
    const isLate = "const { phasor } = useLib('std_osc'); const isLate = phasor(5) > 0.5;"
    const change = playPatch(`${isLate} out = hiss({ color: isLate ? 'brown' : 'white' }).signal;`)[0]!
    const level = playPatch(`${isLate} out = hiss({ color: 'white', level: isLate ? 0.7 : 0.1 }).signal;`)[0]!
    /** The largest step from one sample to the next of the amount by which something has changed. Skips what is too small to tell. */
    const measureStep = (amounts: number[]) => {
      let [step, last] = [0, amounts.findIndex((amount) => !Number.isNaN(amount))]
      for (let i = last + 1; i < amounts.length; i++) {
        if (Number.isNaN(amounts[i]!)) continue
        step = Math.max(step, Math.abs(amounts[i]! - amounts[last]!) / (i - last))
        last = i
      }
      return step
    }
    const amounts = Array.from(change, (sample, i) => (Math.abs(to[i]! - from[i]!) < 0.01 ? NaN : (sample - from[i]!) / (to[i]! - from[i]!)))
    const gains = Array.from(level, (sample, i) => (Math.abs(from[i]!) < 0.01 ? NaN : sample / from[i]!))
    // All the way there and back, in steps that take many samples.
    for (const values of [amounts, gains]) {
      const known = values.filter((value) => !Number.isNaN(value))
      expect(Math.max(...known) - Math.min(...known)).toBeGreaterThan(0.8)
      expect(measureStep(values)).toBeLessThan(0.01)
    }
  })

  test('two of them play noises of their own', () => {
    for (const color of sounds) {
      const [left, right] = playPatch(`const other = useMachine('Noise'); const a = hiss({ color: '${color}', density: 1000 }).signal; const b = other({ color: '${color}', density: 1000 }).signal; out = [a, b];`, 10) as [Float64Array, Float64Array]
      const both = left.reduce((sum, sample, i) => sum + sample * right[i]!, 0)
      const power = left.reduce((sum, sample) => sum + sample * sample, 0)
      expect(Math.abs(both / power), color).toBeLessThan(0.1)
    }
  })

  test('goes on after NaN and infinities in every knob', () => {
    for (const color of sounds) {
      for (const bad of ['0 / 0', '1 / 0', '-1 / 0']) {
        const [samples] = playPatch(`const { phasor } = useLib('std_osc'); const bad = phasor(1) > 0.1 && phasor(1) < 0.2 ? ${bad} : 0; out = hiss({ color: '${color}', density: 1000 + bad, level: 0.7 + bad }).signal;`, 1)
        const last = samples!.subarray(-24000)
        expect(getPeak(last), `${color}, ${bad}`).toBeLessThanOrEqual(0.7)
        expect(getLevel(last), `${color}, ${bad}`).toBeGreaterThan(-30)
      }
    }
  })
})

const effects = new Map<string, ReturnType<typeof compileEffect>>()

function compileEffect(source: string) {
  const { patch, diagnostics } = compile(source, standardLibs)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { bytes, params, ...rest } = patch!
  return { params, module: { module: new WebAssembly.Module(bytes), ...rest } }
}

/**
 * What a stereo effect makes of two inputs, whose length is a number of blocks. `move` gives the knobs to turn before
 * a block. The beats stand still unless `isPlaying` is set.
 */
function playEffect(source: string, inputs: readonly Float32Array[], settings: Settings = {}, move?: (block: number) => Record<string, number>, isPlaying = false): [Float64Array, Float64Array] {
  // Kept, as most tests play the same one with many settings.
  if (!effects.has(source)) effects.set(source, compileEffect(source))
  const { params, module } = effects.get(source)!
  const transport = new Transport(48000)
  transport.set({ tempo: 120, isPlaying }, 0)
  const instance = new WasmPatch(module, 48000, blockSize, applySettings(params, settings), transport)
  const outputs = inputs.map((input) => new Float64Array(input.length))
  for (let i = 0; i < inputs[0]!.length; i += blockSize) {
    const moved = move?.(i / blockSize) ?? {}
    for (const param of params) if ('id' in param && param.name in moved) instance.setParam(param.id, moved[param.name]!)
    transport.moveTo(i)
    const results = instance.process(inputs.map((input) => input.subarray(i, i + blockSize)))
    // There can be more inputs than outputs.
    results.forEach((result, channel) => outputs[channel]!.set(result, i))
  }
  return outputs as [Float64Array, Float64Array]
}

const readEffect = (name: string) => standardMachines.get(name)!.code
const toGain = (db: number) => 10 ** (db / 20)
/** Hits of noise that fade out, four in a second. */
const createHits = (gain: number, blocks = 100) => Float32Array.from({ length: blocks * blockSize }, (_, i) => gain * Math.exp(-(i % 12000) / 2000) * Math.sin(i * i * 1.7))

// The tests of the libs cover the functions that these are made of.
test.each(['Beat Repeat', 'Bucket Brigade', 'Bus Compressor', 'Chorus', 'Compressor', 'Distortion', 'EQ', 'Flanger', 'Freeze', 'Granular', 'Limiter', 'Multiband Compressor', 'Noise Gate', 'Phaser', 'Ping-Pong Delay', 'Pitch Shifter', 'Plate Reverb', 'Resonator', 'Room Reverb', 'Shimmer Reverb', 'Spectral Delay', 'Spectral Shaper', 'Spring Reverb', 'Tape Delay', 'Transient Shaper', 'Tremolo'])(
  'the machine %s is a stereo effect that keeps silence silent and stays finite at the ends of its knobs',
  (name) => {
    const source = readEffect(name)
    const { params, channels, inputPorts, outputPorts } = compile(source, standardLibs).patch!
    const signal = [{ name: 'signal', isPair: true }]
    // Only these have something else to go in, after the sound.
    const gates = ['Beat Repeat', 'Freeze'].includes(name) ? single('gate') : []
    // The two signals of their scopes.
    expect(channels).toEqual({ inputs: 2 + gates.length, outputs: 2, ...(['EQ', 'Freeze', 'Spectral Delay', 'Spectral Shaper'].includes(name) ? { scopes: 2 } : {}) })
    expect(inputPorts).toEqual([...signal, ...gates])
    expect(outputPorts).toEqual(signal)
    const silence = new Float32Array(20 * blockSize)
    const loud = createHits(1, 40)
    loud[2000] = 1e6
    // All knobs at one end, or a single one there and the others at their defaults.
    const ends = params.flatMap((param): Array<[name: string, min: string | number, max: string | number]> => {
      if (param.choices) return [[param.name, param.choices[0]!, param.choices.at(-1)!]]
      return 'min' in param ? [[param.name, param.min, param.max]] : []
    })
    expect(ends).toHaveLength(params.filter((param) => !param.isButton && !param.isScope).length)
    const [lowest, highest] = [Object.fromEntries(ends.map(([name, min]) => [name, min])), Object.fromEntries(ends.map(([name, , max]) => [name, max]))]
    const all: Settings[] = [{}, lowest, highest, ...ends.flatMap(([name, min, max]) => [{ [name]: min }, { [name]: max }])]
    for (const settings of all) {
      const context = JSON.stringify(settings)
      for (const output of playEffect(source, [silence, silence], settings)) expect(getPeak(output), context).toBe(0)
      for (const output of playEffect(source, [loud, loud.toReversed()], settings)) expect(output.every(Number.isFinite), context).toBe(true)
    }
  },
)

describe('the beat repeat', () => {
  const source = readEffect('Beat Repeat')
  // Each sample is unlike the ones around it, and each side is different.
  const inputs = [createHits(1, 600), createHits(1, 600).toReversed()]
  /** Whether the output is what the input was some samples ago, from one sample to another. */
  const isInput = (outputs: Float64Array[], from: number, to: number, ago = 0) =>
    outputs.every((output, channel) => output.subarray(from, to).every((y, i) => y === inputs[channel]![from + i - ago]))
  const pressFrom = (first: number) => (block: number) => ({ repeat: block < first ? 0 : 1 })
  // The fade to the next round, which comes before it.
  const fade = 144

  test('leaves the input as it is with a chance of 0, and repeats every time with a chance of 1', () => {
    expect(isInput(playEffect(source, inputs, { chance: 0 }, undefined, true), 0, 76800)).toBe(true)
    const outputs = playEffect(source, inputs, { chance: 1, every: 1, duration: 0.5 }, undefined, true)
    for (const beat of [0, 24000, 48000]) {
      expect(isInput(outputs, beat, beat + 6000 - fade)).toBe(true)
      expect(isInput(outputs, beat + 6000, beat + 12000 - fade, 6000)).toBe(true)
      expect(isInput(outputs, beat + 12000, beat + 24000)).toBe(true)
    }
  })

  test.each([
    // Just before the line at 12000, and just after it.
    ['on the grid', true, 90, 12000],
    ['on the grid', true, 97, 12000],
    ['at once', false, 97, 97 * blockSize],
  ])('repeats the piece in time, and starts %s with Play on: %p, for a press in block %d', (_, isPlaying, block, start) => {
    const outputs = playEffect(source, inputs, { chance: 0, noteLength: '1/16' }, pressFrom(block), isPlaying)
    expect(isInput(outputs, 0, start + 6000 - fade)).toBe(true)
    for (let round = 1; round < 9; round++) {
      const place = start + round * 6000
      expect(isInput(outputs, place, place + 6000 - fade, round * 6000), `round ${round}`).toBe(true)
    }
  })

  test('repeats while its gate is open, as with the button', () => {
    const gate = new Float32Array(inputs[0]!.length).fill(-1).fill(0.2, 97 * blockSize, 300 * blockSize)
    const settings = { chance: 0, noteLength: '1/16' }
    const [left, right] = playEffect(source, inputs, settings, (block) => ({ repeat: block >= 97 && block < 300 ? 1 : 0 }), true)
    const outputs = playEffect(source, [...inputs, gate], settings, undefined, true)
    expect([left, right]).toEqual([outputs[0], outputs[1]])
    expect(isInput([left, right], 0, 76800)).toBe(false)
  })

  test.each([0, 1])('does not click when the length changes, with reverse at %d', (reverse) => {
    const tone = Float32Array.from({ length: 1000 * blockSize }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / 48000))
    const [output] = playEffect(source, [tone, tone], { chance: 0, reverse }, (block) => ({ repeat: block < 50 ? 0 : 1, noteLength: Math.floor(block / 23) % 7 }))
    expect(getPeak(output)).toBeLessThan(0.501)
    // A click has steep steps, which a low tone does not have.
    const steps = output.subarray(1).map((y, i) => y - output[i]!)
    expect(getPeak(steps.subarray(1).map((step, i) => step - steps[i]!))).toBeLessThan(0.002)
  })
})

test('the ping-pong delay takes its time from the note length with sync, and from the knob in ms without', () => {
  const source = readEffect('Ping-Pong Delay')
  const { choices } = compile(source, standardLibs).patch!.params.find(({ name }) => name === 'noteLength')!
  const input = new Float32Array(400 * blockSize).fill(1, 0, 1)
  /** The number of samples before the first repeat. */
  const findTime = (settings: Settings) => playEffect(source, [input, input], { ...settings, mix: 1 })[0].findIndex((value) => value !== 0)
  // At 120 beats per minute, from short to long.
  const beats = [1 / 4, 1 / 3, 3 / 8, 1 / 2, 2 / 3, 3 / 4, 1, 4 / 3, 3 / 2, 2]
  expect(choices!.map((noteLength) => findTime({ sync: 1, noteLength, timeMs: 100 }))).toEqual(beats.map((length) => length * 24000))
  for (const noteLength of ['1/16', '1/2']) expect(findTime({ sync: 0, noteLength, timeMs: 100 })).toBe(4800)
})

describe.each(['Beat Repeat', 'Bucket Brigade', 'Ping-Pong Delay', 'Tape Delay'])('a patch that moves the note length of the %s', (name) => {
  const codes = new Map(Array.from(standardMachines, ([name, { code }]) => [name, code]))
  const input = createHits(0.5, 400)
  /** `count` counts the samples from 0. Without a length, it stays a menu, which is turned to a choice before each block. */
  const playWith = (noteLength: string | null, choose?: (block: number) => string) => {
    // The button is for the only machine that has one.
    const settings = ['signal: [in[0], in[1]]', ...(noteLength === null ? [] : [`noteLength: ${noteLength}`]), ...(name === 'Beat Repeat' ? ['repeat: 1'] : [])]
    const source = `const z = createZbuf(); z.write(z.read() + 1); const count = z.read(); out[2] = count;
      const machine = useMachine('${name}'); out = machine({ ${settings.join(', ')} }).signal;`
    const { patch, diagnostics } = compile(source, standardLibs, { standardLibs, machines: codes, standardMachines: codes })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, params, ...rest } = patch!
    const menu = params.find(({ name }) => name === 'machine.noteLength')
    expect(menu === undefined).toBe(noteLength !== null)
    const transport = new Transport(48000)
    transport.set({ tempo: 120, isPlaying: true }, 0)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, [], transport)
    const output = new Float64Array(input.length)
    for (let i = 0; i < input.length; i += blockSize) {
      transport.moveTo(i)
      const block = input.subarray(i, i + blockSize)
      if (choose && menu?.choices) instance.setParam(menu.id, menu.choices.indexOf(choose(i / blockSize)))
      output.set(instance.process([block, block])[0]!, i)
    }
    return output
  }

  test('gets the same as if its menu was turned', () => {
    const turned = playWith(null, (block) => (block % 80 < 40 ? '1/4' : '1/16'))
    const picked = playWith(`wrap(count, 0, ${80 * blockSize}) < ${40 * blockSize} ? '1/4' : '1/16'`)
    expect(picked.every((y, i) => y === turned[i])).toBe(true)
  })

  test.each(['count', 'count / 9600'])('stays at a normal level with %s as the index', (index) => {
    const output = playWith(`['1/4', '1/16', '1/8 triplet'][${index}]`)
    expect(output.every(Number.isFinite)).toBe(true)
    expect(getPeak(output)).toBeLessThan(1)
    expect(getPeak(output)).toBeGreaterThan(0.1)
  })
})

describe('the pitch shifter', () => {
  const source = readEffect('Pitch Shifter')

  test('shifts a sound once more with each round of the feedback', () => {
    const input = Float32Array.from({ length: 200 * blockSize }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 300 * i) / 48000))
    // Of a whole band, as the fades of the shifter spread a tone.
    const getLevel = (output: Float64Array, hz: number) => {
      let power = 0
      for (let near = hz * 0.75; near <= hz * 1.25; near += 10) {
        const [re, im] = [Math.cos, Math.sin].map((wave) => output.subarray(-4800).reduce((sum, y, i) => sum + y * wave((2 * Math.PI * near * i) / 48000), 0))
        power += re! * re! + im! * im!
      }
      return Math.sqrt(power) / 2400
    }
    const play = (feedback: number) => playEffect(source, [input, input], { mix: 1, semitones: 12, feedback })[0]!
    const [once, more] = [play(0), play(0.9)]
    for (const hz of [1200, 2400]) {
      expect(getLevel(once, hz)).toBeLessThan(0.01)
      expect(getLevel(more, hz)).toBeGreaterThan(0.05)
    }
  })

  test('is a plain pitch shifter without feedback', () => {
    const inputs = [createHits(0.5), createHits(0.3).toReversed()]
    const plain = "const { pitchShift } = useLib('std_delays'); const y = pitchShift([in[0], in[1]], 7.5, { mix: 0.5 }); out[0] = y[0]; out[1] = y[1];"
    expect(playEffect(source, inputs, { semitones: 7, cents: 50, feedback: 0 })).toEqual(playEffect(plain, inputs))
  })
})

test.each([['Room Reverb', 'room', 'size'], ['Plate Reverb', 'plate', 'size'], ['Spring Reverb', 'spring', 'tension'], ['Shimmer Reverb', 'shimmer', 'size']])('the %s takes its decay in seconds and its predelay in ms', (name, reverb, option) => {
  const inputs = [createHits(0.5), createHits(0.3).toReversed()]
  const plain = `const r = useLib('std_reverbs'); const y = r.${reverb}([in[0], in[1]], { decay: 24000, ${option}: 0.4, predelay: 960, mix: 0.5 }); out[0] = y[0]; out[1] = y[1];`
  expect(playEffect(readEffect(name), inputs, { decay: 0.5, [option]: 0.4, predelayMs: 20, mix: 0.5 })).toEqual(playEffect(plain, inputs))
})

test('the shimmer reverb adds up its semitones and cents', () => {
  const inputs = [createHits(0.5), createHits(0.3).toReversed()]
  const plain = "const r = useLib('std_reverbs'); const y = r.shimmer([in[0], in[1]], { semitones: 6.5, feedback: 1 }); out[0] = y[0]; out[1] = y[1];"
  expect(playEffect(readEffect('Shimmer Reverb'), inputs, { semitones: 7, cents: -50, feedback: 1 })).toEqual(playEffect(plain, inputs))
})

describe.each<[name: string, settings: Settings, options: string]>([
  ['Phaser', { lowHz: 300, highHz: 3000, stages: '6', feedback: -0.5, spread: 0.1, mix: 0.4 }, 'low: 300, high: 3000, stages: 6, feedback: -0.5, spread: 0.1, mix: 0.4'],
  ['Flanger', { lowHz: 100, highHz: 3000, feedback: -0.5, spread: 0.1, mix: 0.4 }, 'low: 100, high: 3000, feedback: -0.5, spread: 0.1, mix: 0.4'],
  ['Chorus', { timeMs: 10, depth: 0.6, spread: 0.1, mix: 0.4 }, 'time: 480, depth: 0.6, spread: 0.1, mix: 0.4'],
  ['Tremolo', { depth: 0.6, spread: 0.1 }, 'depth: 0.6, spread: 0.1'],
])('the machine %s', (name, settings, options) => {
  const inputs = [createHits(0.5, 400), createHits(0.3, 400).toReversed()]
  const playPlain = (options: string, isPlaying = false) => {
    const plain = `const m = useLib('std_modulation'); const y = m.${name.toLowerCase()}([in[0], in[1]], { ${options} }); out[0] = y[0]; out[1] = y[1];`
    return playEffect(plain, inputs, {}, undefined, isPlaying)
  }

  test('has the defaults of its function', () => {
    expect(playEffect(readEffect(name), inputs)).toEqual(playPlain(''))
  })

  test('swings at its rate, or with sync by the note length', () => {
    const play = (more: Settings) => playEffect(readEffect(name), inputs, { ...settings, ...more }, undefined, true)
    expect(play({ sync: 0, rateHz: 3, noteLength: '1/8' })).toEqual(playPlain(`hz: 3, ${options}`))
    for (const [noteLength, beats] of [['1/8 triplet', '1 / 3'], ['1/2', '2'], ['1 bar', '4'], ['8 bars', '32']] as const) {
      expect(play({ sync: 1, rateHz: 3, noteLength })).toEqual(playPlain(`hz: 0, phase: beats / (${beats}), ${options}`, true))
    }
  })
})

test('the phaser fades to the dry sound and back when the number of stages changes', () => {
  const tone = Float32Array.from({ length: 400 * blockSize }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / 48000))
  const play = (stages: string, move?: (block: number) => Record<string, number>) => playEffect(readEffect('Phaser'), [tone, tone], { stages, feedback: 0.9 }, move)[0]
  const change = 200 * blockSize
  const output = play('4', (block) => ({ stages: block < 200 ? 1 : 4 }))
  expect(output.subarray(0, change)).toEqual(play('4').subarray(0, change))
  // 10 ms later, only the input is left.
  expect(output[change + 480]).toBeCloseTo(tone[change + 480]!, 2)
  // Once all has settled, it is the one with twelve stages, whose LFO has gone on.
  const later = play('12').subarray(-20 * blockSize)
  expect(getPeak(output.subarray(-20 * blockSize).map((y, i) => y - later[i]!))).toBeLessThan(0.001)
  // A click has steep steps, which a low tone does not have.
  const steps = output.subarray(1).map((y, i) => y - output[i]!)
  expect(getPeak(steps.subarray(1).map((step, i) => step - steps[i]!).subarray(change - 1000))).toBeLessThan(0.002)
})

describe('the granular machine', () => {
  const source = readEffect('Granular')
  const inputs = [createHits(0.5, 400), createHits(0.3, 400).toReversed()]
  /** The function by itself, with a "step" of so many beats. */
  const playPlain = (options: string, isPlaying = false, beats = '1') => {
    const plain = `const { grains } = useLib('std_granular'); const { stepTrig } = useLib('std_seq'); const step = stepTrig(beats / (${beats})); const wet = grains([in[0], in[1]], { ${options} }); out[0] = wet[0] + 0 * step; out[1] = wet[1];`
    return playEffect(plain, inputs, {}, undefined, isPlaying)
  }

  test('has the defaults of its function', () => {
    expect(playEffect(source, inputs)).toEqual(playPlain('maxTime: secToSamples(6)'))
  })

  test('passes its knobs on', () => {
    const settings = { rateHz: 50, jitter: 0.3, timeMs: 100, scatterMs: 50, lengthMs: 60, window: 'tukey', semitones: 7, cents: -50, detune: 0.5, width: 0.4, mix: 0.8 }
    const options = "hz: 50, jitter: 0.3, time: 4800, scatter: 2400, length: 2880, window: 'tukey', semitones: 6.5, detune: 0.5, width: 0.4, mix: 0.8, maxTime: secToSamples(6)"
    expect(playEffect(source, inputs, settings)).toEqual(playPlain(options))
  })

  test('starts a grain with each note length while it is synced, and none while the beats stand still', () => {
    for (const [noteLength, beats] of [['1/64', '1 / 16'], ['1/16 triplet', '1 / 6'], ['1/8', '1 / 2'], ['1 bar', '4']] as const) {
      const synced = playEffect(source, inputs, { sync: 1, noteLength, mix: 1 }, undefined, true)
      expect(synced).toEqual(playPlain('hz: 0, trig: step, mix: 1, maxTime: secToSamples(6)', true, beats))
    }
    for (const side of playEffect(source, inputs, { sync: 1, mix: 1 })) expect(getPeak(side)).toBe(0)
  })

  test('the feedback makes a cloud last longer, but never gets too loud', () => {
    // A second of a loud tone, and then silence.
    const tone = Float32Array.from({ length: 1600 * blockSize }, (_, i) => (i < 48000 ? Math.sin((2 * Math.PI * 110 * i) / 48000) : 0))
    const last = (settings: Settings) => getPeak(playEffect(source, [tone, tone], { mix: 1, rateHz: 40, ...settings })[0].subarray(-48000))
    expect(last({ feedback: 0 })).toBe(0)
    expect(last({ feedback: 0.8 })).toBeGreaterThan(0.01)
    const dense: Settings[] = [{ scatterMs: 0 }, { scatterMs: 0, lengthMs: 1000, rateHz: 200 }, { semitones: 12 }, { width: 0, jitter: 0, scatterMs: 10 }]
    for (const settings of dense) {
      // From +12 dB on, the output would be muted.
      for (const side of playEffect(source, [tone, tone], { mix: 1, feedback: 0.95, ...settings })) expect(getPeak(side)).toBeLessThan(toGain(12))
    }
  })
})

describe('the tape delay', () => {
  const source = readEffect('Tape Delay')
  const steady = { wow: 0, flutter: 0, mix: 1 }

  test.each<[Settings, number]>([[{ sync: 1, noteLength: '1/16', timeMs: 100 }, 6000], [{ sync: 0, noteLength: '1/16', timeMs: 100 }, 4800]])(
    'repeats in time with %j',
    (settings, time) => {
      const input = new Float32Array(200 * blockSize).fill(0.1, 0, 1)
      const [output] = playEffect(source, [input, input], { ...steady, highCut: 20000, ...settings })
      for (const repeat of [1, 2, 3]) {
        const part = output.subarray((repeat - 0.5) * time, (repeat + 0.5) * time)
        expect(Math.abs(part.indexOf(getPeak(part)) - time / 2)).toBeLessThanOrEqual(1)
      }
    },
  )

  test.each([0, 15, 24])('goes on by itself at the highest feedback with a drive of %d, without getting loud, and fades once it is turned down', (drive) => {
    // A hit, and then 8 s of silence.
    const input = new Float32Array(3000 * blockSize)
    input.set(createHits(1, 90))
    const [output] = playEffect(source, [input, input], { mix: 1, drive, sync: 0, timeMs: 50, feedback: 1.2 }, (block) => ({ feedback: block < 2000 ? 1.2 : 0.6 }))
    expect(getPeak(output)).toBeLessThan(1.5)
    expect(getLevel(output.subarray(1900 * blockSize, 2000 * blockSize))).toBeGreaterThan(-30)
    expect(getPeak(output.subarray(2900 * blockSize))).toBeLessThan(1e-4)
  })

  test('does not click or get louder when the time jumps', () => {
    const input = Float32Array.from({ length: 1500 * blockSize }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 200 * i) / 48000))
    // Long enough for the tape to follow in part, and then back again.
    const [output] = playEffect(source, [input, input], { mix: 1, sync: 0 }, (block) => ({ timeMs: block % 200 < 100 ? 250 : 20 }))
    expect(getPeak(output)).toBeLessThan(0.6)
    // A click has steep steps, which a low tone and its first overtones do not.
    const steps = output.subarray(1).map((y, i) => y - output[i]!)
    expect(getPeak(steps.subarray(1).map((step, i) => step - steps[i]!))).toBeLessThan(0.02)
  })
})

describe('the bucket brigade', () => {
  const source = readEffect('Bucket Brigade')
  const createTone = (hz: number, gain: number, blocks: number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / 48000))

  test.each([20, 100, 400])('repeats in time with %d ms', (timeMs) => {
    const time = timeMs * 48
    const input = new Float32Array(500 * blockSize).fill(0.1, 0, 1)
    const [output] = playEffect(source, [input, input], { mix: 1, sync: 0, timeMs, hiss: 0 })
    for (const repeat of [1, 2, 3]) {
      const part = output.subarray((repeat - 0.5) * time, (repeat + 0.5) * time)
      // The clock does not tick in time with the samples.
      expect(Math.abs(part.indexOf(getPeak(part)) - time / 2)).toBeLessThanOrEqual(5)
    }
  })

  test('gets darker with longer times', () => {
    const input = createTone(3000, 0.1, 500)
    const levels = [50, 250, 600].map((timeMs) => getLevel(playEffect(source, [input, input], { mix: 1, sync: 0, timeMs, hiss: 0, feedback: 0 })[0].subarray(-12800)))
    expect(levels[1]!).toBeLessThan(levels[0]! - 1)
    expect(levels[2]!).toBeLessThan(levels[1]! - 10)
  })

  test('hisses with a sound, and not without', () => {
    const input = new Float32Array(1000 * blockSize)
    input.set(createTone(200, 0.3, 250))
    const [clean, noisy] = [0, 1].map((hiss) => playEffect(source, [input, input], { mix: 1, sync: 0, timeMs: 50, hiss })[0]) as [Float64Array, Float64Array]
    const difference = noisy.map((y, i) => y - clean[i]!)
    expect(getLevel(difference.subarray(100 * blockSize, 200 * blockSize))).toBeGreaterThan(-60)
    expect(getPeak(noisy.subarray(-100 * blockSize))).toBeLessThan(1e-6)
  })

  test('goes on by itself at the highest feedback without getting loud, and fades once it is turned down', () => {
    // A hit, and then 8 s of silence.
    const input = new Float32Array(3000 * blockSize)
    input.set(createHits(1, 90))
    const [output] = playEffect(source, [input, input], { mix: 1, sync: 0, timeMs: 50 }, (block) => ({ feedback: block < 2000 ? 1.2 : 0.6 }))
    expect(getPeak(output)).toBeLessThan(1.5)
    expect(getLevel(output.subarray(1900 * blockSize, 2000 * blockSize))).toBeGreaterThan(-30)
    expect(getPeak(output.subarray(2900 * blockSize))).toBeLessThan(1e-4)
  })

  test('does not click or get louder when the time jumps', () => {
    const input = createTone(200, 0.3, 1500)
    const [output] = playEffect(source, [input, input], { mix: 1, sync: 0, hiss: 0 }, (block) => ({ timeMs: block % 200 < 100 ? 250 : 60 }))
    expect(getPeak(output)).toBeLessThan(0.8)
    // A click has steep steps, which a low tone does not have, also when it comes out higher.
    const steps = output.subarray(1).map((y, i) => y - output[i]!)
    expect(getPeak(steps.subarray(1).map((step, i) => step - steps[i]!))).toBeLessThan(0.05)
  })
})

test('the limiter keeps its ceiling with its gain up', () => {
  const input = createHits(1)
  for (const ceiling of [-20, 0]) {
    for (const output of playEffect(readEffect('Limiter'), [input, input.toReversed()], { gain: 36, ceiling })) {
      expect(getPeak(output)).toBeLessThanOrEqual(toGain(ceiling) * (1 + 1e-12))
      expect(getPeak(output)).toBeGreaterThan(toGain(ceiling) * 0.9)
    }
  }
})

describe('the saturation of the bus compressor', () => {
  const source = readEffect('Bus Compressor')

  test.each([0, 0.5, 1])('sounds like the function alone when it is off, with a mix of %d', (mix) => {
    const inputs = [createHits(0.5), createHits(0.3).toReversed()]
    // Through the same filters, so that it is as late.
    const plain = `const { compressBus } = useLib('std_dynamics'); const y = compressBus([in[0], in[1]], { threshold: -32, ratio: 4, makeup: 4, mix: ${mix} }); oversample (4) { out[0] = y[0]; out[1] = y[1]; }`
    const expected = playEffect(plain, inputs)
    playEffect(source, inputs, { drive: 0, lowCut: 0, mix }).forEach((output, channel) => {
      expect(getPeak(output.map((y, i) => y - expected[channel]![i]!))).toBeLessThan(1e-9)
    })
  })

  test('delays by 32 samples, whether it is on or off, and for any mix', () => {
    // Too quiet for the threshold, and for the saturation to bend it.
    const input = Float32Array.from({ length: 100 * blockSize }, (_, i) => [50, 440, 3000, 15000].reduce((sum, hz) => sum + 1e-4 * Math.sin((2 * Math.PI * hz * i) / 48000), 0))
    for (const drive of [0, 18]) {
      for (const mix of [0, 0.5, 1]) {
        const [output] = playEffect(source, [input, input], { drive, mix, makeup: 0 })
        const differences = output.subarray(4800).map((y, i) => y - input[4800 + i - 32]!)
        expect(getPeak(differences), `drive ${drive}, mix ${mix}`).toBeLessThan(1e-7)
      }
    }
  })
})

describe('the distortion', () => {
  const source = readEffect('Distortion')
  const kinds = ['soft clip', 'hard clip', 'saturation', 'sine fold', 'triangle fold'] as const
  const fill = (blocks: number, getValue: (i: number) => number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => getValue(i))
  const sine = (blocks: number, hz: number, gain: number) => fill(blocks, (i) => gain * Math.sin((2 * Math.PI * hz * i) / 48000))
  const saw = (hz: number, i: number) => 2 * (((hz * i) / 48000) % 1) - 1
  const playOne = (input: Float32Array, settings: Settings, move?: (block: number) => Record<string, number>) => playEffect(source, [input, input], settings, move)[0]
  /** How far the output is from the input 32 samples before, at most, from one sample on. */
  const getDifference = (output: Float64Array, input: Float32Array, from = 32) => getPeak(output.subarray(from).map((y, i) => y - input[from + i - 32]!))
  /** How far a signal is from a straight line at each sample, at most. A click shows there. */
  const getKink = (samples: Float64Array) => samples.reduce((most, y, i) => (i < 2 ? 0 : Math.max(most, Math.abs(y - 2 * samples[i - 1]! + samples[i - 2]!))), 0)

  test.each(kinds)('%s keeps about the level of a tone, a chord and hits, whatever the drive is', (kind) => {
    const tone = sine(150, 110, 0.4)
    const chord = fill(150, (i) => 0.17 * (saw(110, i) + saw(138.6, i) + saw(164.8, i)))
    for (const drive of [0, 6, 12, 18, 24, 36]) {
      for (const [name, input] of Object.entries({ tone, chord, hits: createHits(0.6, 150) })) {
        const change = getLevel(playOne(input, { kind, drive }).subarray(4800)) - getLevel(Float64Array.from(input.subarray(4800)))
        expect(Math.abs(change), `${name} with ${drive} dB`).toBeLessThan(name === 'hits' && drive > 18 ? 7 : 5.5)
      }
    }
  })

  test.each<[string, string, string, number]>([
    ['soft clip', 'softClip', '', 4],
    ['hard clip', 'hardClip', '', 8],
    ['saturation', 'saturate', '', 4],
    ['sine fold', 'wavefold', '', 4],
    ['triangle fold', 'wavefold', ", type: 'triangle'", 8],
  ])('%s is %s of the lib, apart from the level, on each side by itself', (kind, name, options, steps) => {
    const inputs = [createHits(0.5), createHits(0.3).toReversed()]
    const plain = `const { ${name} } = useLib('std_shapers');
      let left = 0; let right = 0;
      oversample (${steps}) { left = ${name}(in[0], { drive: 12, bias: 0.4${options} }); right = ${name}(in[1], { drive: 12, bias: 0.4${options} }); }
      out[0] = left; out[1] = right;`
    const expected = playEffect(plain, inputs)
    playEffect(source, inputs, { kind, drive: 12, bias: 0.4 }).forEach((output, channel) => {
      const makeup = getPeak(output) / getPeak(expected[channel]!)
      expect(makeup).toBeGreaterThan(0.2)
      expect(getPeak(output.map((y, i) => y - expected[channel]![i]! * makeup))).toBeLessThan(1e-9)
    })
  })

  test('is the input, 32 samples late, with a mix of 0, and with a hard clip that has nothing to do', () => {
    const input = createHits(0.9)
    for (const kind of kinds) expect(getDifference(playOne(input, { kind, drive: 36, bias: 1, bits: 1, toneHz: 200, mix: 0 }), input)).toBe(0)
    // Below 20 kHz, where the filters are flat.
    const tones = fill(100, (i) => [50, 440, 3000, 15000].reduce((sum, hz) => sum + 0.1 * Math.sin((2 * Math.PI * hz * i) / 48000), 0))
    for (const mix of [0.5, 1]) expect(getDifference(playOne(tones, { kind: 'hard clip', drive: 0, mix }), tones, 4800)).toBeLessThan(1e-4)
  })

  test.each(kinds)('%s cancels nothing with a mix of 0.5', (kind) => {
    // Too quiet for a curve to bend it, so anything missing would be a comb.
    const tones = fill(100, (i) => [50, 440, 3000, 15000].reduce((sum, hz) => sum + 1e-4 * Math.sin((2 * Math.PI * hz * i) / 48000), 0))
    for (const mix of [0.5, 1]) expect(getDifference(playOne(tones, { kind, drive: 0, mix }), tones, 4800), `${mix}`).toBeLessThan(1e-7)
  })

  /** What is below 20 kHz and no harmonic, relative to the harmonics, in dB, for a sine of about 5 kHz. */
  const measureAliasing = (settings: Settings) => {
    const [length, periods] = [2048, 213]
    const values = playOne(sine(80, (48000 * periods) / length, 0.5), settings).subarray(-length)
    let [harmonics, others] = [0, 0]
    for (let k = 1; k < (20000 * length) / 48000; k++) {
      let [re, im] = [0, 0]
      values.forEach((value, i) => {
        const angle = (2 * Math.PI * ((k * i) % length)) / length
        re += value * Math.cos(angle)
        im += value * Math.sin(angle)
      })
      if (k % periods === 0) harmonics += re * re + im * im
      else others += re * re + im * im
    }
    return 10 * Math.log10(others / harmonics)
  }

  test.each<[kind: string, limit: number]>([['soft clip', -65], ['hard clip', -55], ['saturation', -85], ['sine fold', -90], ['triangle fold', -40]])(
    '%s has little aliasing, unless the sample rate is lowered',
    (kind, limit) => {
      expect(measureAliasing({ kind, drive: 18 })).toBeLessThan(limit)
      expect(measureAliasing({ kind, drive: 18, rateHz: 7000 })).toBeGreaterThan(-10)
    },
  )

  test('crushes to steps of the curve, and holds samples', () => {
    const input = sine(100, 100, 0.9)
    // Without a drive, nothing makes up for a level. 3 bits are steps of 0.25.
    const rounded = playOne(input, { kind: 'hard clip', drive: 0, bits: 3 })
    expect(rounded.every((y) => Math.abs(y * 4 - Math.round(y * 4)) < 1e-9)).toBe(true)
    expect(new Set(Array.from(rounded, (y) => Math.round(y * 4))).size).toBe(9)
    const held = playOne(input, { kind: 'hard clip', drive: 0, rateHz: 4800 })
    expect(held.filter((y, i) => i > 4800 && y !== held[i - 1]).length).toBeLessThanOrEqual(Math.ceil((held.length - 4800) / 10))
  })

  test('the tone takes highs away, and nothing at the top', () => {
    const settings = { kind: 'hard clip', drive: 0 }
    const [low, high] = [sine(100, 100, 0.5), sine(100, 6000, 0.5)]
    const getChange = (input: Float32Array, toneHz: number) => getLevel(playOne(input, { ...settings, toneHz }).subarray(4800)) - getLevel(playOne(input, settings).subarray(4800))
    expect(getChange(high, 1000)).toBeLessThan(-14)
    expect(Math.abs(getChange(low, 1000))).toBeLessThan(0.1)
    expect(getDifference(playOne(high, { ...settings, toneHz: 20000 }), high, 4800)).toBeLessThan(1e-3)
  })

  test('does not click when a knob or the kind changes', () => {
    const input = sine(150, 110, 0.4)
    /** The kinks around a change, against those of the sound before and after it, or the corners of a fade. */
    const compare = (from: Settings, to: Record<string, number>, after: Settings) => {
      const changed = getKink(playOne(input, from, (block) => (block < 75 ? {} : to)).subarray(4800))
      return changed / Math.max(1e-3, getKink(playOne(input, from).subarray(4800)), getKink(playOne(input, after).subarray(4800)))
    }
    for (const from of kinds) {
      for (const to of kinds) {
        if (from !== to) expect(compare({ kind: from, drive: 12 }, { kind: kinds.indexOf(to) }, { kind: to, drive: 12 }), `${from} to ${to}`).toBeLessThan(1.3)
      }
    }
    const plain: Settings = { kind: 'saturation', drive: 12 }
    for (const [name, value] of Object.entries({ drive: 24, bias: 1, toneHz: 500, mix: 0 })) {
      expect(compare(plain, { [name]: value }, { ...plain, [name]: value }), name).toBeLessThan(1.5)
    }
  })

  test('a kind that comes back brings nothing of what it played before', () => {
    // A loud sound, and then silence while another kind plays.
    const input = fill(120, (i) => (i < 40 * blockSize ? 0.9 * Math.sin(i / 20) : 0))
    const output = playOne(input, { kind: 'hard clip' }, (block) => (block < 35 || block >= 80 ? { kind: 1 } : { kind: 0 }))
    expect(getPeak(output.subarray(78 * blockSize))).toBeLessThan(1e-6)
  })

  test('goes on after NaN and infinities, in the sound and in every knob', () => {
    const sources = new Map([['Distortion', source]])
    const { patch, diagnostics } = compile(
      `const distortion = useMachine('Distortion');
      const bad = in[1] > 0 ? 0 / in[2] : 0;
      out = distortion({ signal: [in[0] + bad, in[1] > 0 ? 1 / in[2] : in[0]], drive: 12 + bad, bias: 0.3 + bad, bits: 6 + bad, rateHz: 9000 + bad, toneHz: 4000 + bad, mix: 0.9 + bad }).signal;`,
      standardLibs, { machines: sources, standardLibs, standardMachines: sources },
    )
    expect(diagnostics).toEqual([])
    const { bytes, params, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, applySettings(params, {}), new Transport(48000))
    const input = sine(200, 110, 0.4)
    for (let block = 0; block < 200; block++) {
      const outputs = instance.process([input.subarray(block * blockSize, (block + 1) * blockSize), new Float32Array(blockSize).fill(Number(block === 50)), new Float32Array(blockSize)])
      for (const output of outputs) {
        expect(output.every(Number.isFinite), `${block}`).toBe(true)
        if (block > 150) expect(getPeak(output as Float64Array)).toBeGreaterThan(0.02)
      }
    }
  })
})

describe('the resonator', () => {
  const { code } = standardMachines.get('Resonator')!
  const sources = new Map([['Resonator', code]])
  const materials = ['wood', 'metal', 'glass', 'bell', 'skin', 'string']
  const hits = 'fract(beats * 2) < 0.02 ? noise() * 0.8 : 0'
  const sine = (hz: number) => `sin(2 * pi * ${hz} * beats / 2) * 0.5`
  /** What a patch plays, in which "resonator" is the machine. At 120 bpm, a beat is half a second. */
  const playPatch = (source: string, seconds: number, sampleRate = 48000): [Float64Array, Float64Array] => {
    const text = source.includes('resonator') ? `const resonator = useMachine('Resonator'); ${source}` : source
    const { patch, diagnostics } = compile(text, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(text, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const transport = new Transport(sampleRate)
    transport.set({ tempo: 120, isPlaying: true }, 0)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, blockSize, [], transport)
    const outputs = [0, 1].map(() => new Float64Array(Math.ceil((seconds * sampleRate) / blockSize) * blockSize)) as [Float64Array, Float64Array]
    for (let i = 0; i < outputs[0].length; i += blockSize) {
      transport.moveTo(i)
      instance.process([]).forEach((block, side) => outputs[side]?.set(block, i))
    }
    return outputs
  }
  const ring = (signal: string, settings: string, seconds: number, sampleRate?: number) =>
    playPatch(`const x = ${signal}; out = resonator({ signal: x, ${settings} }).signal;`, seconds, sampleRate)[0]
  /** The largest second difference, which is small for a low tone without a click. */
  const getBend = (samples: Float64Array) => getPeak(samples.subarray(2).map((y, i) => y - 2 * samples[i + 1]! + samples[i]!))

  test('rings at the note, moved by "tune"', () => {
    for (const material of materials) {
      for (const [note, tune] of [[45, 0], [57, 0], [57, 12], [60, -7]] as const) {
        // Above the clang of the bell and the skin, which are louder than the note at first.
        const samples = ring('beats < 0.02 ? noise() : 0', `material: '${material}', note: ${note}, tune: ${tune}, damping: 1, position: 0.3`, 0.6).subarray(9600)
        const levels = [-3, -2, -1, 0, 1, 2, 3].map((step) => getNoteLevel(samples, note + tune + step))
        expect(levels.indexOf(Math.max(...levels)) - 3, `${material}, ${note}, ${tune}`).toBe(0)
      }
    }
  })

  test.each([22050, 48000, 192000].flatMap((sampleRate) => materials.map((material) => [sampleRate, material] as const)))(
    'stays at a sensible level at %d Hz with noise and with a tone at the resonance, at the ends of its knobs, with %s',
    (sampleRate, material) => {
      for (const [note, tune] of [[24, -36], [57, 0], [96, 36]] as const) {
        const hz = Math.max(20, 440 * 2 ** ((note + tune - 69) / 12))
        for (const [position, decay, damping] of [[0.01, 4, -1], [0.5, 0.05, 1], [0.15, 1, 0]] as const) {
          const settings = `material: '${material}', note: ${note}, tune: ${tune}, position: ${position}, decay: ${decay}, damping: ${damping}, level: 1`
          for (const signal of ['noise()', sine(hz)]) {
            const samples = ring(signal, settings, 0.5, sampleRate)
            const context = `${settings}, ${signal}`
            expect(getPeak(samples), context).toBeGreaterThan(0.005)
            expect(getPeak(samples), context).toBeLessThan(2)
          }
        }
      }
    },
  )

  test('a steady sound does not pile up, and what rings then fades as it does after a short one', () => {
    for (const material of materials) {
      const samples = ring(`beats < 4 ? ${sine(220)} : 0`, `material: '${material}', level: 1`, 3)
      expect(getPeak(samples.subarray(0, 96000)), material).toBeGreaterThan(0.5)
      expect(getPeak(samples.subarray(0, 96000)), material).toBeLessThan(1.5)
      expect(getLevel(samples.subarray(120000)), material).toBeLessThan(getLevel(samples.subarray(72000, 96000)) - 5)
    }
  })

  test('hits keep their dynamics', () => {
    for (const material of materials) {
      const [soft, loud] = [0.1, 0.5].map((gain) => getLevel(ring(`beats < 0.04 ? noise() * ${gain} : 0`, `material: '${material}'`, 0.5))) as [number, number]
      expect(loud - soft, material).toBeGreaterThan(material === 'string' ? 12 : 13)
      expect(loud - soft, material).toBeLessThan(14)
    }
  })

  test('each side rings by itself', () => {
    const [left, right] = playPatch(`const x = ${hits}; out = resonator({ signal: [x, 0] }).signal;`, 0.5)
    expect(getPeak(left)).toBeGreaterThan(0.05)
    expect(getPeak(right)).toBe(0)
  })

  test('the mix brings back the sound as it is', () => {
    const play = (mix: number) => ring(hits, `mix: ${mix}, material: 'string'`, 0.5)
    const dry = playPatch(`const x = ${hits}; out = [x, x];`, 0.5)[0]
    const [off, half, full] = [0, 0.5, 1].map(play) as [Float64Array, Float64Array, Float64Array]
    expect(off).toEqual(dry)
    expect(getPeak(half.map((y, i) => y - (dry[i]! + full[i]!) / 2))).toBeLessThan(1e-12)
  })

  const still = [{ note: 'beats < 2 ? 33 : 40' }, { note: 'beats < 2 ? 33 : 28' }, { position: 'beats < 2 ? 0.5 : 0.1' }, { decay: 'beats < 2 ? 1 : 0.05' },
    { damping: 'beats < 2 ? 1 : -1' }, { level: 'beats < 2 ? 0.7 : 0' }, { mix: 'beats < 2 ? 1 : 0' }] as Array<Record<string, string>>
  test.each(['metal', 'string'].flatMap((from) => [
    { from, title: 'the note or a knob', changes: still },
    { from, title: 'the material', changes: materials.map((material): Record<string, string> => ({ material: `beats < 2 ? '${from}' : '${material}'` })) },
  ]))('does not click when $title changes, with $from', ({ from, changes }) => {
    // A low note without overtones, so that a jump would stand out, also while it is held.
    const base = { note: '33', position: '0.5', damping: '1', material: `'${from}'` }
    for (const signal of [`beats < 1 ? ${sine(55)} : 0`, sine(55)]) {
      const play = (settings: Record<string, string>) => ring(signal, Object.entries({ ...base, ...settings }).map(([name, value]) => `${name}: ${value}`).join(', '), 1.5).subarray(36000)
      expect(getPeak(play({}))).toBeGreaterThan(0.3)
      for (const change of changes) expect(getBend(play(change)), `${signal}, ${JSON.stringify(change)}`).toBeLessThan(0.006)
    }
  })

  test('has nothing old in it when a material comes back', () => {
    // The string rings, then the bell for a second without anything going in, and then the string again.
    const samples = ring("beats < 0.5 ? noise() : 0", "material: beats < 1 || beats >= 3 ? 'string' : 'bell'", 2)
    expect(getPeak(samples.subarray(12000, 24000))).toBeGreaterThan(0.1)
    expect(getPeak(samples.subarray(72000))).toBeLessThan(1e-6)
  })

  test('goes on after NaN and infinities in every knob and in the sound', () => {
    const knobs = { note: 57, tune: 0, position: 0.15, decay: 0.1, damping: 0, mix: 1, level: 0.7 }
    for (const material of ['wood', 'string']) {
      const late = (sound: string, settings: string) => ring(sound, `material: '${material}', ${settings}`, 2)
      const expected = late(hits, 'decay: 0.1').subarray(48000)
      expect(getPeak(expected)).toBeGreaterThan(0.05)
      const all = [
        ...['0 / 0', '1 / 0', '-1 / 0'].map((bad) => [`beats < 0.2 ? ${bad} : ${hits}`, 'decay: 0.1'] as const),
        ...Object.entries(knobs).flatMap(([name, usual]) => ['0 / 0', '1 / 0'].map((bad) => [hits, `${name === 'decay' ? '' : 'decay: 0.1, '}${name}: beats < 0.2 ? ${bad} : ${usual}`] as const)),
      ]
      for (const [sound, settings] of all) {
        const samples = late(sound, settings)
        expect(samples.every(Number.isFinite), `${sound}, ${settings}`).toBe(true)
        expect(getLevel(samples.subarray(48000)), `${sound}, ${settings}`).toBeCloseTo(getLevel(expected), 0)
      }
    }
  })
})

describe('the freeze', () => {
  const source = readEffect('Freeze')
  const size = 4096
  const seconds = (count: number) => Math.ceil((count * 48000) / blockSize) * blockSize
  const fill = (length: number, getValue: (i: number) => number) => Float32Array.from({ length }, (_, i) => getValue(i))
  const sine = (hz: number, i: number) => Math.sin((2 * Math.PI * hz * i) / 48000)
  /** Open between each pair of samples. */
  const openAt = (length: number, ...ranges: Array<readonly [from: number, to: number]>) => fill(length, (i) => Number(ranges.some(([from, to]) => i >= from && i < to)))
  const freeze = (inputs: readonly [Float32Array, Float32Array], gate: Float32Array, settings: Settings = {}, move?: (block: number) => Record<string, number>) =>
    // It gives as many outputs as there are inputs.
    playEffect(source, [...inputs, gate], settings, move).slice(0, 2) as [Float64Array, Float64Array]
  const getSlice = (samples: Float64Array, from: number, to: number) => samples.subarray(Math.round(from * 48000), Math.round(to * 48000))
  const getKink = (samples: Float64Array) => samples.reduce((most, y, i) => (i < 2 ? 0 : Math.max(most, Math.abs(y - 2 * samples[i - 1]! + samples[i - 2]!))), 0)
  /** The strength of a frequency, in dB. A sine at full scale gives about -6. */
  const getTone = (samples: Float64Array, hz: number) => getNoteLevel(samples, 69 + 12 * Math.log2(hz / 440))
  const [hz, other] = [220.7, 415.3]
  const length = seconds(3)
  const tone = fill(length, (i) => 0.4 * sine(hz, i))
  // Another tone after a second.
  const change = fill(length, (i) => 0.4 * sine(i < 48000 ? hz : other, i))
  const silence = new Float32Array(length)

  test.each([0, 0.5, 1])('is the input, 4096 samples late, while the gate is closed, with a mix of %d and whatever the other knobs do', (mix) => {
    const inputs = [createHits(0.9, 200), createHits(0.5, 200).toReversed()] as const
    const outputs = freeze(inputs, new Float32Array(inputs[0].length), { mix, blur: 1, drift: 1 })
    outputs.forEach((output, channel) => {
      expect(getPeak(output.subarray(0, size))).toBeLessThan(1e-12)
      expect(getPeak(output.subarray(size).map((y, i) => y - inputs[channel]![i]!))).toBeLessThan(1e-12)
    })
  })

  test('without "thru", only the frozen sound is heard', () => {
    const [output] = freeze([tone, tone], openAt(length, [48000, 96000]), { thru: 0 })
    expect(getPeak(getSlice(output, 0, 1))).toBe(0)
    expect(getLevel(getSlice(output, 1.3, 2))).toBeCloseTo(-11, 1)
    expect(getPeak(getSlice(output, 2.4, 3))).toBe(0)
  })

  test('a frozen tone keeps its pitch and its level for half a minute, on each side, without the input', () => {
    const long = seconds(30)
    const input = [0.4, 0.1].map((gain) => fill(long, (i) => (i < 60000 ? gain * sine(hz, i) : 0)))
    const outputs = freeze([input[0]!, input[1]!], openAt(long, [48000, long]))
    outputs.forEach((output, channel) => {
      const level = 20 * Math.log10([0.4, 0.1][channel]!)
      for (const from of [2, 10, 20, 29]) {
        const part = getSlice(output, from, from + 1)
        expect(Math.abs(getLevel(part) - level + 3.01), `${from} s`).toBeLessThan(0.05)
        // Nothing but the tone itself.
        expect(Math.abs(getTone(part, hz) - level + 6.02), `${from} s`).toBeLessThan(0.05)
      }
    })
  })

  test('a frozen chord and noise are about as loud as they were, and stay so', () => {
    const saw = (hz: number, i: number) => 2 * (((hz * i) / 48000) % 1) - 1
    const long = seconds(10)
    for (const [name, input] of Object.entries({
      chord: fill(long, (i) => 0.17 * (saw(110, i) + saw(138.6, i) + saw(164.8, i))),
      noise: fill(long, (i) => 0.3 * Math.sin(i * i * 1.7)),
    })) {
      for (const blur of [0, 1]) {
        const [output] = freeze([input, input], openAt(long, [48000, long]), { blur })
        for (const from of [2, 5, 8]) {
          const difference = getLevel(getSlice(output, from, from + 2)) - getLevel(Float64Array.from(input))
          expect(Math.abs(difference), `${name}, ${blur}, ${from} s`).toBeLessThan(2)
        }
      }
    }
  })

  test('both sides keep their place, also with blur and drift', () => {
    const long = seconds(10)
    const input = fill(long, (i) => 0.15 * (sine(220, i) + sine(277.2, i) + sine(329.6, i)))
    const outputs = freeze([input, input.map((x) => -0.5 * x)], openAt(long, [48000, long]), { blur: 0.7, drift: 0.7, fadeMs: 1000 })
    expect(getLevel(getSlice(outputs[0], 5, 10))).toBeGreaterThan(-30)
    expect(getPeak(outputs[1].map((y, i) => y + 0.5 * outputs[0][i]!))).toBeLessThan(1e-6)
  })

  test('catches the start of a drum on the same beat as the gate', () => {
    const at = 48000
    const drum = fill(length, (i) => (i < at ? 0 : 0.8 * Math.exp((at - i) / 3000) * sine(150, i - at)))
    const [output] = freeze([drum, drum], openAt(length, [at, at + 1]), { latch: 1 })
    expect(getLevel(getSlice(output, 2, 3))).toBeGreaterThan(getLevel(Float64Array.from(drum.subarray(at - size / 2, at + size / 2))) - 3)
  })

  test.each([1, 4800, 12000])('catches a new moment with each gate of %d samples, and goes on with it with "latch"', (width) => {
    // Neither gate is at the start of a frame.
    const gates = openAt(length, [24100, 24100 + width], [72300, 72300 + width])
    const [output] = freeze([change, change], gates, { latch: 1 })
    const [first, second] = [getSlice(output, 1.1, 1.5), getSlice(output, 2, 3)]
    expect(getTone(first, hz)).toBeGreaterThan(-14.2)
    expect(getTone(first, other)).toBeLessThan(-60)
    expect(getTone(second, other)).toBeGreaterThan(-14.2)
    expect(getTone(second, hz)).toBeLessThan(-60)
  })

  test('goes back to the sound when the gate closes, when "latch" is off again, or when the button is let go', () => {
    const button = freeze([change, change], silence, {}, (block) => ({ freeze: block >= 190 && block < 560 ? 1 : 0 }))
    const gated = freeze([change, change], openAt(length, [190 * blockSize, 560 * blockSize]))
    expect(getPeak(button[0].map((y, i) => y - gated[0][i]!))).toBe(0)
    const latched = freeze([change, change], openAt(length, [24000, 24001]), {}, (block) => ({ latch: block < 560 ? 1 : 0 }))
    for (const [output] of [button, latched]) {
      expect(getTone(getSlice(output, 1.2, 1.5), hz)).toBeGreaterThan(-14.2)
      expect(getPeak(getSlice(output, 2, 3).map((y, i) => y - change[96000 - size + i]!))).toBeLessThan(1e-9)
    }
  })

  test('fades over from one frozen sound to the next for as long as the knob says, at an even level', () => {
    const [output] = freeze([change, change], openAt(length, [24000, 24001], [57600, 57601]), { latch: 1, fadeMs: 1000 })
    // Half of the way.
    const middle = getSlice(output, 1.65, 1.85)
    for (const pitch of [hz, other]) expect(Math.abs(getTone(middle, pitch) + 14 + 3)).toBeLessThan(1.5)
    for (let from = 1; from < 2.8; from += 0.1) expect(Math.abs(getLevel(getSlice(output, from, from + 0.1)) + 11), `${from}`).toBeLessThan(1)
    expect(getTone(getSlice(output, 2.4, 2.9), hz)).toBeLessThan(-60)
  })

  test.each([0, 100])('does not click with a fade of %d ms, at a gate, between two and at the end', (fadeMs) => {
    // A single tone, and one that has changed while the sound was held, but nothing that jumps itself.
    const slide = fill(length, (i) => 0.4 * Math.sin((2 * Math.PI * (hz * i + (0.5 * 60 * i * i) / 48000)) / 48000))
    const highest = 0.4 * (2 * Math.PI * (hz + 60 * 3) / 48000) ** 2
    for (const settings of <Settings[]>[{ fadeMs }, { fadeMs, thru: 0 }, { fadeMs, latch: 1 }, { fadeMs, thru: 0, latch: 1 }]) {
      const [output] = freeze([slide, slide], openAt(length, [40000, 52000], [60000, 60001], [61500, 61501], [80000, 95000]), settings)
      expect(getKink(output.subarray(2 * size)), JSON.stringify(settings)).toBeLessThan(1.5 * highest)
    }
  })

  test('freezes silence as silence, and what was frozen before is gone', () => {
    const input = fill(length, (i) => (i < 48000 ? tone[i]! : 0))
    const [output] = freeze([input, input], openAt(length, [24000, 24001], [72000, 72001]), { latch: 1, drift: 1, blur: 1 })
    expect(getLevel(getSlice(output, 1.2, 1.5))).toBeGreaterThan(-20)
    expect(getPeak(getSlice(output, 2, 3))).toBe(0)
  })

  test('changes with "drift", but only what is frozen', () => {
    const long = seconds(12)
    const chord = fill(long, (i) => 0.1 * (sine(220, i) + sine(277.2, i) + sine(329.6, i)))
    const listLevels = (drift: number) => {
      const [output] = freeze([chord, chord], openAt(long, [24000, long]), { drift })
      return Array.from({ length: 10 }, (_, i) => getTone(getSlice(output, i + 1.5, i + 2.5), 277.2))
    }
    const getRange = (levels: number[]) => Math.max(...levels) - Math.min(...levels)
    expect(getRange(listLevels(0))).toBeLessThan(0.1)
    expect(getRange(listLevels(1))).toBeGreaterThan(6)
  })

  test('goes on after NaN and infinities, in the sound, the gate and every knob', () => {
    const sources = new Map([['Freeze', source]])
    const { patch, diagnostics } = compile(
      `const freeze = useMachine('Freeze');
      const bad = in[1] > 0 ? 0 / in[2] : 0;
      out = freeze({ signal: [in[0] + bad, in[1] > 0 ? 1 / in[2] : in[0]], gate: in[3] + bad, latch: bad, thru: 1 + bad, fadeMs: 50 + bad, blur: 0.2 + bad, drift: 0.2 + bad, mix: 0.9 + bad }).signal;`,
      standardLibs, { machines: sources, standardLibs, standardMachines: sources },
    )
    expect(diagnostics).toEqual([])
    const { bytes, params, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, applySettings(params, {}), new Transport(48000))
    // Over more than a frame, once while the sound passes and once while it is frozen.
    const isBad = (block: number) => (block > 100 && block < 140) || (block > 400 && block < 440)
    for (let block = 0; block < 900; block++) {
      const constant = (value: number) => new Float32Array(blockSize).fill(value)
      const outputs = instance.process([tone.subarray(block * blockSize, (block + 1) * blockSize), constant(Number(isBad(block))), constant(0), constant(Number(block > 350 && block < 600))])
      for (const output of outputs) {
        expect(output.every(Number.isFinite), `${block}`).toBe(true)
        if ((block > 200 && block < 390) || block > 700) expect(getPeak(output as Float64Array), `${block}`).toBeGreaterThan(0.3)
      }
    }
  })
})

describe('the spectral delay', () => {
  const source = readEffect('Spectral Delay')
  const size = 2048
  const hop = size / 4
  const seconds = (count: number) => Math.ceil((count * 48000) / blockSize) * blockSize
  const fill = (length: number, getValue: (i: number) => number) => Float32Array.from({ length }, (_, i) => getValue(i))
  const sine = (hz: number, i: number) => Math.sin((2 * Math.PI * hz * i) / 48000)
  /** A tone that swells and fades within 100 ms, around this sample. */
  const createBurst = (length: number, hz: number, middle: number) =>
    fill(length, (i) => (Math.abs(i - middle) < 2400 ? 0.25 * (1 + Math.cos((Math.PI * (i - middle)) / 2400)) * sine(hz, i) : 0))
  const getEnergy = (samples: Float64Array) => samples.reduce((sum, y) => sum + y * y, 0)
  /** The middle of the energy between two samples, and how far it reaches around that. */
  const findMiddle = (samples: Float64Array, from: number, to: number) => {
    const part = samples.subarray(from, to)
    const energy = getEnergy(part)
    const middle = part.reduce((sum, y, i) => sum + i * y * y, 0) / energy
    const width = Math.sqrt(part.reduce((sum, y, i) => sum + (i - middle) ** 2 * y * y, 0) / energy)
    return { middle: from + middle, width, energy }
  }
  const even: Settings = { sync: 0, lowMs: 300, highMs: 300, mix: 1 }

  test('with a mix of 0, is the input, 2048 samples late, whatever the other knobs do', () => {
    const inputs = [createHits(0.9, 200), createHits(0.5, 200).toReversed()]
    playEffect(source, inputs, { mix: 0, scatter: 1, feedback: 0.95 }).forEach((output, channel) => {
      expect(getPeak(output.subarray(0, size))).toBeLessThan(1e-12)
      expect(getPeak(output.subarray(size).map((y, i) => y - inputs[channel]![i]!))).toBeLessThan(1e-12)
    })
  })

  test('with the same time for all, each repeat is the input again, only quieter', () => {
    const input = createHits(0.9, 600).map((x, i) => (i < 9600 ? x : 0))
    const [output] = playEffect(source, [input, input], { ...even, feedback: 0.5 })
    // The nearest number of whole frames.
    const time = Math.round(14400 / hop) * hop
    for (let repeat = 1; repeat < 4; repeat++) {
      const part = output.subarray(size + repeat * time, size + (repeat + 1) * time)
      expect(getPeak(part.map((y, i) => y - input[i]! * 0.5 ** (repeat - 1))), `${repeat}`).toBeLessThan(1e-9)
    }
  })

  // The beats go at 120 bpm.
  test.each<{ hz: number; settings: Settings; expected: number }>([
    { hz: 60, settings: { sync: 0, lowMs: 200, highMs: 600 }, expected: 9600 },
    { hz: 12000, settings: { sync: 0, lowMs: 200, highMs: 600 }, expected: 28800 },
    { hz: 1000, settings: { sync: 0, lowMs: 200, highMs: 600 }, expected: 19200 },
    { hz: 60, settings: { sync: 0, lowMs: 600, highMs: 200 }, expected: 28800 },
    { hz: 12000, settings: { sync: 0, lowMs: 600, highMs: 200 }, expected: 9600 },
    { hz: 60, settings: { sync: 1, lowLength: '1/8', highLength: '1/4 dotted' }, expected: 12000 },
    { hz: 12000, settings: { sync: 1, lowLength: '1/8', highLength: '1/4 dotted' }, expected: 36000 },
    { hz: 12000, settings: { sync: 1, lowLength: '1/2', highLength: '1/8 triplet' }, expected: 8000 },
    { hz: 60, settings: { sync: 1, lowLength: '1/2', highLength: '1/8 triplet' }, expected: 48000 },
  ])('repeats $hz Hz after $expected samples with $settings', ({ hz, settings, expected }) => {
    const at = 6000
    const burst = createBurst(seconds(3), hz, at)
    const [output] = playEffect(source, [burst, burst], { ...settings, feedback: 0.5, mix: 1 }, undefined, true)
    for (const repeat of [1, 2]) {
      const goal = at + size + repeat * expected
      const { middle, energy } = findMiddle(output, goal - 3900, goal + 3900)
      // Within half a frame step for each repeat, and a little for the bins around the tone, whose times differ.
      expect(Math.abs(middle - goal), `${repeat}`).toBeLessThanOrEqual((repeat * hop) / 2 + 100)
      // Between the two ends, neighboring bins have different times, so parts of a tone cancel each other.
      const loss = hz === 1000 ? 6 : 1.5
      expect(10 * Math.log10(energy / getEnergy(Float64Array.from(burst))), `${repeat}`).toBeGreaterThan(-loss - 6.02 * (repeat - 1))
    }
  })

  test('never repeats later than after 3 seconds', () => {
    const { patch } = compile(source, standardLibs)
    const { bytes, params, ...rest } = patch!
    const transport = new Transport(48000)
    transport.set({ tempo: 40, isPlaying: true }, 0)
    const settings = applySettings(params, { lowLength: '1/2', highLength: '1/2', scatter: 1, feedback: 0, mix: 1 })
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, settings, transport)
    const input = createHits(0.9, 1400).map((x, i) => (i < 9600 ? x : 0))
    const output = new Float64Array(input.length)
    for (let i = 0; i < input.length; i += blockSize) {
      transport.moveTo(i)
      const block = input.subarray(i, i + blockSize)
      output.set(instance.process([block, block])[0]!, i)
    }
    expect(getPeak(output.subarray(2.5 * 48000, 3.2 * 48000))).toBeGreaterThan(0.01)
    // The last frame of the input can start right before its end.
    expect(getPeak(output.subarray(3 * 48000 + 9600 + 2 * size))).toBe(0)
  })

  test.each([0, 1])('each repeat is quieter by the feedback, also at the top of its knob, with a scatter of %d', (scatter) => {
    const length = seconds(12)
    const input = fill(length, (i) => (i < 9600 ? 0.5 * Math.sin(i * i * 1.7) : 0))
    const listLevels = (feedback: number) => {
      const [output] = playEffect(source, [input, input], { ...even, scatter, feedback })
      return Array.from({ length: 11 }, (_, i) => getLevel(output.subarray((i + 1) * 48000, (i + 2) * 48000)))
    }
    const slow = listLevels(0.95)
    slow.forEach((level, i) => {
      if (i > 0) expect(level, `${i}`).toBeLessThan(slow[i - 1]!)
    })
    expect(slow.at(-1)!).toBeGreaterThan(-60)
    if (scatter === 0) expect(slow[0]! - slow[9]!).toBeCloseTo((-20 * Math.log10(0.95) * 9 * 48000) / (Math.round(14400 / hop) * hop), -1)
    expect(listLevels(0.5).at(-1)!).toBeLessThan(slow.at(-1)! - 20)
  })

  test('a loud sound that goes on gets no louder than the feedback allows', () => {
    const length = seconds(20)
    const tone = fill(length, (i) => 0.5 * sine(500, i))
    // 48 repeats of 100 ms in a row, all in phase at worst.
    for (const scatter of [0, 1]) {
      const [output] = playEffect(source, [tone, tone], { sync: 0, lowMs: 100, highMs: 100, feedback: 0.95, scatter, mix: 1 })
      expect(getPeak(output)).toBeLessThan(0.5 / (1 - 0.95) + 0.01)
      const [middle, last] = [getLevel(output.subarray(10 * 48000, 11 * 48000)), getLevel(output.subarray(19 * 48000))]
      expect(Math.abs(last - middle), `${scatter}`).toBeLessThan(0.5)
    }
  })

  test('both sides keep their place, whatever the knobs do', () => {
    const input = createHits(0.8, 600)
    for (const gain of [1, -0.5]) {
      const outputs = playEffect(source, [input, input.map((x) => gain * x)], { scatter: 1, feedback: 0.9, mix: 0.7 }, (block) => ({ lowMs: 100 + block, highMs: 900 - block, sync: 0 }))
      expect(getLevel(outputs[0])).toBeGreaterThan(-30)
      expect(getPeak(outputs[1].map((y, i) => y - gain * outputs[0][i]!))).toBeLessThan(1e-9)
    }
  })

  test('"scatter" spreads a hit over more and more time, and keeps most of it', () => {
    const length = seconds(2)
    const at = 4800
    const click = fill(length, (i) => (i >= at && i < at + 480 ? 0.5 * Math.sin(i * i * 1.7) : 0))
    const spreads = [0, 0.3, 1].map((scatter) => {
      const [output] = playEffect(source, [click, click], { ...even, scatter, feedback: 0 })
      const { width, energy } = findMiddle(output, 0, length)
      expect(Math.abs(10 * Math.log10(energy / getEnergy(Float64Array.from(click)))), `${scatter}`).toBeLessThan(5)
      return width
    })
    // Even numbers from 0 to twice the time reach about 0.58 of it to each side.
    expect(spreads[0]).toBeLessThan(500)
    expect(Math.abs(spreads[1]! - 0.3 * 0.58 * 14400)).toBeLessThan(800)
    expect(Math.abs(spreads[2]! - 0.58 * 14400)).toBeLessThan(1600)
  })

  test('does not click when a knob changes', () => {
    const hz = 220.7
    const tone = fill(seconds(4), (i) => 0.4 * sine(hz, i))
    const getKink = (samples: Float64Array) => samples.reduce((most, y, i) => (i < 2 ? 0 : Math.max(most, Math.abs(y - 2 * samples[i - 1]! + samples[i - 2]!))), 0)
    // The bends of the tone itself, with the most that its repeats can add up to.
    const highest = 0.4 * ((2 * Math.PI * hz) / 48000) ** 2 * 2
    const from = 2.5 * 48000
    for (const [name, first, second] of [['lowMs', 300, 1000], ['highMs', 300, 50], ['scatter', 0, 1], ['feedback', 0, 0.5], ['mix', 0, 1], ['sync', 0, 1]] as const) {
      const [output] = playEffect(source, [tone, tone], { ...even, feedback: 0.5, [name]: first }, (block) => ({ [name]: block * blockSize < from ? first : second }), true)
      // The last part is for the start of a knob that moves smoothly within 20 ms. A jump would be far more.
      expect(getKink(output.subarray(from - size)), name).toBeLessThan(1.5 * highest + 0.8 / 960)
    }
  })

  test.each([22050, 44100, 96000, 192000])('stays finite at the ends of its knobs at %d Hz, and comes at the right time', (sampleRate) => {
    const { patch } = compile(source, standardLibs)
    const { bytes, params, ...rest } = patch!
    const module = { module: new WebAssembly.Module(bytes), ...rest }
    const [low, high] = [{ sync: 0, lowMs: 10, highMs: 3000, scatter: 1, feedback: 0.95, mix: 1 }, { sync: 0, lowMs: 3000, highMs: 10, scatter: 1, feedback: 0.95, mix: 1 }]
    for (const settings of [{ ...even, feedback: 0 }, low, high]) {
      const instance = new WasmPatch(module, sampleRate, blockSize, applySettings(params, settings), new Transport(sampleRate))
      const output = new Float64Array(Math.ceil(sampleRate / blockSize) * blockSize)
      for (let i = 0; i < output.length; i += blockSize) {
        const block = Float32Array.from({ length: blockSize }, (_, k) => (i + k < 1000 ? 0.9 * Math.sin((i + k) ** 2 * 1.7) : 0))
        output.set(instance.process([block, block])[0]!, i)
      }
      expect(output.every(Number.isFinite)).toBe(true)
      expect(getPeak(output)).toBeGreaterThan(0.01)
      if (settings === low || settings === high) continue
      expect(Math.abs(findMiddle(output, 0, output.length).middle - 500 - size - 0.3 * sampleRate)).toBeLessThanOrEqual(hop / 2 + 50)
    }
  })

  test('goes on after NaN and infinities, in the sound and in every knob', () => {
    const sources = new Map([['Spectral Delay', source]])
    for (const bad of ['0 / in[2]', '1 / in[2]', '-1 / in[2]']) {
      const { patch, diagnostics } = compile(
        `const echo = useMachine('Spectral Delay');
        const bad = in[1] > 0 ? ${bad} : 0;
        out = echo({ signal: [in[0] + bad, in[0] - bad], sync: bad, lowMs: 200 + bad, highMs: 300 + bad, scatter: 0.2 + bad, feedback: 0.8 + bad, mix: 0.9 + bad }).signal;`,
        standardLibs, { machines: sources, standardLibs, standardMachines: sources },
      )
      expect(diagnostics).toEqual([])
      const { bytes, params, ...rest } = patch!
      const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, applySettings(params, {}), new Transport(48000))
      for (let block = 0; block < 900; block++) {
        const constant = (value: number) => new Float32Array(blockSize).fill(value)
        const tone = Float32Array.from({ length: blockSize }, (_, i) => 0.3 * sine(500, block * blockSize + i))
        for (const output of instance.process([tone, constant(Number(block > 300 && block < 340)), constant(0)])) {
          expect(output.every(Number.isFinite), `${bad}, ${block}`).toBe(true)
          if (block > 600) expect(getPeak(output as Float64Array), `${bad}, ${block}`).toBeGreaterThan(0.05)
        }
      }
    }
  })
})

describe('the vocoder', () => {
  const source = readEffect('Vocoder')
  const size = 1024
  const seconds = (count: number) => Math.ceil((count * 48000) / blockSize) * blockSize
  const fill = (length: number, getValue: (i: number) => number) => Float32Array.from({ length }, (_, i) => getValue(i))
  const sine = (hz: number, i: number) => Math.sin((2 * Math.PI * hz * i) / 48000)
  const createNoise = (length: number, gain: number, seed = 1) => {
    let x = seed
    return fill(length, () => gain * (((x = (x * 48271) % 2147483647) / 2147483647) * 2 - 1))
  }
  const createSaw = (length: number, hz: number, gain: number) => fill(length, (i) => gain * (2 * ((hz * i / 48000) % 1) - 1))
  const silence = (length: number) => new Float32Array(length)
  /** Where most of the energy is, in Hz, for a sound within a narrow range. */
  const findFrequency = (samples: Float64Array) => {
    const steps = samples.subarray(1).map((y, i) => y - samples[i]!)
    return (48000 / Math.PI) * Math.asin(10 ** ((getLevel(steps) - getLevel(samples)) / 20) / 2)
  }

  test('takes two sounds in stereo, first the one that is heard', () => {
    const { channels, inputPorts, outputPorts } = compile(source, standardLibs).patch!
    expect(channels).toEqual({ inputs: 4, outputs: 2, scopes: 2 })
    expect(inputPorts).toEqual([{ name: 'signal', isPair: true }, { name: 'shape', isPair: true }])
    expect(outputPorts).toEqual([{ name: 'signal', isPair: true }])
  })

  test('is silent if either sound is', () => {
    const [hits, none] = [createHits(0.9, 200), silence(200 * blockSize)]
    for (const inputs of [[hits, hits, none, none], [none, none, hits, hits]]) {
      for (const settings of [{}, { width: 0, shift: 24, releaseMs: 3000 }, { width: 1000, shift: -24 }] as Settings[]) {
        for (const output of playEffect(source, inputs, settings).slice(0, 2)) expect(getPeak(output)).toBe(0)
      }
    }
  })

  test('with a mix of 0, is the first sound, 1024 samples late, whatever the other knobs do', () => {
    const inputs = [createHits(0.9, 200), createHits(0.5, 200).toReversed(), createHits(1, 200), createHits(1, 200)]
    playEffect(source, inputs, { mix: 0, shift: 12, releaseMs: 1000 }).slice(0, 2).forEach((output, channel) => {
      expect(getPeak(output.subarray(0, size))).toBeLessThan(1e-12)
      expect(getPeak(output.subarray(size).map((y, i) => y - inputs[channel]![i]!))).toBeLessThan(1e-12)
    })
  })

  test.each([
    { hz: 400, shift: 0 }, { hz: 2000, shift: 0 }, { hz: 8000, shift: 0 },
    { hz: 2000, shift: 12 }, { hz: 2000, shift: 24 }, { hz: 2000, shift: -12 }, { hz: 4000, shift: -24 },
  ])('noise gets the place of a tone at $hz Hz, moved by $shift semitones', ({ hz, shift }) => {
    const length = seconds(1.5)
    const [noise, tone] = [createNoise(length, 0.3), fill(length, (i) => 0.3 * sine(hz, i))]
    const output = playEffect(source, [noise, noise, tone, tone], { width: 0, shift })[0].subarray(24000)
    expect(Math.abs(findFrequency(output) / (hz * 2 ** (shift / 12)) - 1)).toBeLessThan(0.05)
    expect(Math.abs(getLevel(output) - getLevel(Float64Array.from(tone)))).toBeLessThan(3)
  })

  test('the pitch of the first sound stays, whatever the other one plays', () => {
    const length = seconds(1.5)
    const [tone, noise] = [fill(length, (i) => 0.3 * sine(1000, i)), createNoise(length, 0.3)]
    for (const shift of [-24, 0, 24]) {
      const output = playEffect(source, [tone, tone, noise, noise], { shift, width: 1000 })[0].subarray(24000)
      expect(Math.abs(findFrequency(output) - 1000), `${shift}`).toBeLessThan(40)
    }
  })

  test('a wide spectrum hides the overtones of the shaping sound, and a narrow one shows them', () => {
    const length = seconds(3)
    const [noise, saw] = [createNoise(length, 0.3), createSaw(length, 300, 0.3)]
    // How much louder the overtones from the 3rd to the 8th are than what lies between them.
    const [narrow, wide] = [0, 700].map((width) => {
      const output = playEffect(source, [noise, noise, saw, saw], { width })[0].subarray(48000)
      const getMean = (offset: number) => {
        let sum = 0
        for (let k = 3; k < 9; k++) for (let near = -20; near <= 20; near += 2) sum += 10 ** (getNoteLevel(output, 69 + 12 * Math.log2(((k + offset) * 300 + near) / 440)) / 10)
        return 10 * Math.log10(sum)
      }
      return getMean(0) - getMean(0.5)
    })
    expect(narrow!).toBeGreaterThan(15)
    expect(Math.abs(wide!)).toBeLessThan(3)
  })

  const length = seconds(2)
  const sounds: Record<string, Float32Array> = {
    noise: createNoise(length, 0.3),
    saw: createSaw(length, 110, 0.3),
    highSaw: createSaw(length, 880, 0.3),
    hits: createHits(0.8, length / blockSize),
  }
  test.each(['noise', 'saw', 'highSaw'])('is about as loud as the shaping sound, with %s to be heard', (name) => {
    const signal = sounds[name]!
    for (const shape of [sounds.hits!, sounds.saw!, sounds.noise!]) {
      const goal = getLevel(Float64Array.from(shape))
      const levels = [1, 0.01].map((gain) => getLevel(playEffect(source, [signal, signal, ...[shape, shape].map((x) => x.map((v) => v * gain))])[0]))
      expect(Math.abs(levels[0]! - goal)).toBeLessThan(6)
      // It follows exactly. How loud the first sound is hardly matters, unless it is nearly silent.
      expect(levels[0]! - levels[1]!).toBeCloseTo(40, 1)
      const quiet = signal.map((x) => x * 0.25)
      expect(Math.abs(getLevel(playEffect(source, [quiet, quiet, shape, shape])[0]) - levels[0]!)).toBeLessThan(3)
    }
  })

  test('does not lift the hiss of a silent sound to the level of a loud one', () => {
    const [hiss, loud] = [createNoise(length, 0.0001), sounds.noise!]
    const [asSignal] = playEffect(source, [hiss, hiss, loud, loud])
    const [asShape] = playEffect(source, [loud, loud, hiss, hiss])
    expect(getLevel(asSignal)).toBeLessThan(getLevel(Float64Array.from(loud)) - 30)
    expect(getLevel(asShape)).toBeLessThan(-80)
  })

  test.each([100, 500, 2000])('fades by 8.7 dB within a "releaseMs" of %d', (releaseMs) => {
    const length = seconds(3)
    const saw = createSaw(length, 110, 0.3)
    const shape = createNoise(length, 0.3).map((x, i) => (i < 48000 ? x : 0))
    const [output] = playEffect(source, [saw, saw, shape, shape], { releaseMs })
    const [first, second] = [54000, 54000 + releaseMs * 24].map((from) => getLevel(output.subarray(from, from + 4800)))
    expect(first! - second!).toBeGreaterThan(4.34 - 0.5)
    expect(first! - second!).toBeLessThan(4.34 + 0.5)
  })

  test('a hit stays a hit without a release', () => {
    const at = 48000
    const noise = createNoise(length, 0.3)
    const hit = fill(length, (i) => (i >= at && i < at + 200 ? 0.5 * Math.sin(i * i * 1.7) : 0))
    const [output] = playEffect(source, [noise, noise, hit, hit], { releaseMs: 0 })
    const energy = (from: number, to: number) => output.subarray(from, to).reduce((sum, y) => sum + y * y, 0)
    // Within 10 ms to each side of its place.
    expect(energy(at + size - 480, at + size + 680) / energy(0, length)).toBeGreaterThan(0.95)
  })

  test('a mono shape keeps the image of the sound, and one in stereo shapes each side by itself', () => {
    const [left, hits] = [createNoise(length, 0.3), sounds.hits!]
    for (const gain of [1, -0.3]) {
      const outputs = playEffect(source, [left, left.map((x) => x * gain), hits, hits], { shift: 5 }, (block) => ({ width: block }))
      expect(getLevel(outputs[0])).toBeGreaterThan(-30)
      expect(getPeak(outputs[1].map((y, i) => y - Math.fround(gain) * outputs[0][i]!))).toBeLessThan(1e-6)
    }
    const [one, other] = playEffect(source, [left, left, hits, silence(length)])
    expect(getLevel(one)).toBeGreaterThan(-30)
    expect(getPeak(other)).toBe(0)
  })

  test('does not click when a knob changes', () => {
    const hz = 1000
    const tone = fill(seconds(3), (i) => 0.3 * sine(hz, i))
    const getKink = (samples: Float64Array) => samples.reduce((most, y, i) => (i < 2 ? 0 : Math.max(most, Math.abs(y - 2 * samples[i - 1]! + samples[i - 2]!))), 0)
    const from = 1.5 * 48000
    for (const [name, first, second] of [['width', 0, 1000], ['shift', 0, 7], ['shift', -12, 12], ['releaseMs', 0, 3000], ['mix', 0, 1]] as const) {
      const [output] = playEffect(source, [tone, tone, tone, tone], { [name]: first }, (block) => ({ [name]: block * blockSize < from ? first : second }))
      const [before, change, after] = [output.subarray(48000, from - size), output.subarray(from - size, from + 2 * size), output.subarray(from + 48000)].map(getKink)
      // The last part is for the start of the "mix", which moves smoothly within 20 ms. A jump would be far more.
      expect(change!, `${name} ${second}`).toBeLessThan(1.2 * Math.max(before!, after!) + 0.6 / 960)
    }
  })

  test.each([22050, 44100, 48000, 96000, 192000])('stays finite and at a sensible level at the ends of its knobs at %d Hz', (sampleRate) => {
    const { params, module } = compileEffect(source)
    const ends: Settings[] = [{}, ...[0, 1000].flatMap((width) => [-24, 24].flatMap((shift) => [0, 3000].map((releaseMs) => ({ width, shift, releaseMs }))))]
    const [saw, noise] = [createSaw(sampleRate, 220, 0.5), createNoise(sampleRate, 0.5)]
    for (const settings of ends) {
      const instance = new WasmPatch(module, sampleRate, blockSize, applySettings(params, settings), new Transport(sampleRate))
      const output = new Float64Array(Math.floor(sampleRate / 2 / blockSize) * blockSize)
      for (let i = 0; i < output.length; i += blockSize) {
        const [signal, shape] = [saw, noise].map((x) => x.subarray(i, i + blockSize))
        output.set(instance.process([signal!, signal!, shape!, shape!])[0]!, i)
      }
      const context = JSON.stringify(settings)
      expect(output.every(Number.isFinite), context).toBe(true)
      const difference = getLevel(output.subarray(output.length / 2)) - getLevel(Float64Array.from(noise))
      expect(Math.abs(difference), context).toBeLessThan(12)
    }
  })

  test('stays finite with sounds far beyond full scale', () => {
    const loud = createHits(1, 100)
    loud[2000] = 1e6
    for (const inputs of [[loud, loud, sounds.hits!, sounds.hits!], [sounds.saw!, sounds.saw!, loud, loud], [loud, loud, loud, loud]]) {
      const outputs = playEffect(source, inputs.map((x) => x.subarray(0, 100 * blockSize)), { releaseMs: 3000 })
      for (const output of outputs) expect(output.every(Number.isFinite)).toBe(true)
    }
  })

  test('goes on after NaN and infinities, in both sounds and in every knob', () => {
    const sources = new Map([['Vocoder', source]])
    for (const bad of ['0 / in[2]', '1 / in[2]', '-1 / in[2]']) {
      const { patch, diagnostics } = compile(
        `const vocoder = useMachine('Vocoder');
        const bad = in[1] > 0 ? ${bad} : 0;
        const x = [in[0] + bad, in[0] - bad];
        out = vocoder({ signal: x, shape: [in[0] - bad, in[0] + bad], width: 300 + bad, shift: bad, releaseMs: 30 + bad, mix: 0.9 + bad }).signal;`,
        standardLibs, { machines: sources, standardLibs, standardMachines: sources },
      )
      expect(diagnostics).toEqual([])
      const { bytes, params, ...rest } = patch!
      const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, applySettings(params, {}), new Transport(48000))
      for (let block = 0; block < 600; block++) {
        const constant = (value: number) => new Float32Array(blockSize).fill(value)
        const tone = Float32Array.from({ length: blockSize }, (_, i) => 0.3 * sine(500, block * blockSize + i))
        for (const output of instance.process([tone, constant(Number(block > 200 && block < 240)), constant(0)])) {
          expect(output.every(Number.isFinite), `${bad}, ${block}`).toBe(true)
          if (block > 400) expect(getPeak(output as Float64Array), `${bad}, ${block}`).toBeGreaterThan(0.05)
        }
      }
    }
  })
})

describe('the spectral shaper', () => {
  const source = readEffect('Spectral Shaper')
  const size = 2048
  const kinds = ['tones', 'shift', 'stretch', 'scramble']
  const seconds = (count: number) => Math.ceil((count * 48000) / blockSize) * blockSize
  const fill = (length: number, getValue: (i: number) => number) => Float32Array.from({ length }, (_, i) => getValue(i))
  const sine = (hz: number, i: number) => Math.sin((2 * Math.PI * hz * i) / 48000)
  const createNoise = (length: number, gain: number) => {
    let x = 1
    return fill(length, () => gain * (((x = (x * 48271) % 2147483647) / 2147483647) * 2 - 1))
  }
  const createSaw = (length: number, hz: number, gain: number) => fill(length, (i) => gain * (2 * ((hz * i / 48000) % 1) - 1))
  const getLevelAt = (samples: Float64Array, hz: number) => getNoteLevel(samples, 69 + 12 * Math.log2(hz / 440))
  const length = seconds(1.5)

  test.each(kinds)('with an amount or a mix of 0, "%s" passes the sound on, 2048 samples late', (kind) => {
    const inputs = [createHits(0.9, 200), createHits(0.5, 200).toReversed()]
    for (const settings of [{ kind, amount: 0 }, { kind, amount: 0.7, blurMs: 1000, mix: 0 }] as Settings[]) {
      playEffect(source, inputs, settings).forEach((output, channel) => {
        expect(getPeak(output.subarray(0, size))).toBeLessThan(1e-12)
        expect(getPeak(output.subarray(size).map((y, i) => y - inputs[channel]![i]!))).toBeLessThan(1e-12)
      })
    }
  })

  test('"tones" tells a tone from noise, to either side', () => {
    const noise = createNoise(length, 0.2)
    const both = noise.map((x, i) => x + 0.2 * sine(1000, i))
    const [dry, tone, rest] = [0, 0.9, -0.9].map((amount) => playEffect(source, [both, both], { kind: 'tones', amount })[0].subarray(24000))
    const getNoise = (samples: Float64Array) => 10 * Math.log10([300, 600, 2500, 5000, 9000].flatMap((hz) => [0, 7, 13, 29].map((step) => 10 ** (getLevelAt(samples, hz + step) / 10))).reduce((sum, x) => sum + x))
    const [clear, noisy] = [tone!, rest!].map((samples) => (getLevelAt(samples, 1000) - getLevelAt(dry!, 1000)) - (getNoise(samples) - getNoise(dry!)))
    expect(clear!).toBeGreaterThan(8)
    expect(noisy!).toBeLessThan(-15)
    expect(getLevelAt(tone!, 1000) - getLevelAt(dry!, 1000)).toBeGreaterThan(-3)
  })

  test('works alike at any level', () => {
    const sound = createHits(0.8, 300).map((x, i) => x + 0.2 * sine(700, i))
    const quiet = sound.map((x) => x * 0.001)
    for (const kind of kinds) for (const amount of [-0.8, 0.8]) {
      const levels = [sound, quiet].map((x) => getLevel(playEffect(source, [x, x], { kind, amount, blurMs: 200 })[0]))
      expect(levels[0]! - levels[1]!, `${kind} ${amount}`).toBeCloseTo(60, 1)
    }
  })

  test.each([-0.6, -0.31, -0.05, 0.05, 0.1, 0.31, 0.6, 1])('"shift" by %d moves all tones by the same number of Hz', (amount) => {
    const hz = amount * Math.abs(amount) * 2000
    for (const from of [1000, 3333]) {
      const [output] = playEffect(source, [fill(length, (i) => 0.3 * sine(from, i)), new Float32Array(length)], { kind: 'shift', amount })
      const steady = output.subarray(24000)
      expect(Math.abs(getLevelAt(steady, from + hz) - 20 * Math.log10(0.3 / 2)), `${from}`).toBeLessThan(1.5)
      // Hardly anything else is there.
      expect(Math.abs(getLevelAt(steady, from + hz) + 20 * Math.log10(Math.SQRT2) - getLevel(steady)), `${from}`).toBeLessThan(0.2)
    }
  })

  test.each([-0.5, 0.2, 0.5, 1])('"stretch" by %d moves the highs further than the lows', (amount) => {
    for (const [from, octaves] of [[60, 0], [1000, 0.5], [6000, Math.log(60) / Math.log(100)]] as const) {
      const [output] = playEffect(source, [fill(length, (i) => 0.3 * sine(from, i)), new Float32Array(length)], { kind: 'stretch', amount })
      const steady = output.subarray(24000)
      // Where the middle of its energy is.
      const goal = from * 2 ** (octaves * amount)
      const steps = steady.subarray(1).map((y, i) => y - steady[i]!)
      const found = (48000 / Math.PI) * Math.asin(10 ** ((getLevel(steps) - getLevel(steady)) / 20) / 2)
      expect(Math.abs(found / goal - 1), `${from}`).toBeLessThan(from === 60 ? 0.02 : 0.1)
    }
  })

  test('"scramble" moves narrow ranges, always in the same way for an amount', () => {
    const saw = createSaw(length, 220, 0.3)
    const play = (amount: number) => playEffect(source, [saw, saw], { kind: 'scramble', amount })[0].subarray(24000)
    const [dry, right, again, left, more] = [0, 0.5, 0.5, -0.5, 1].map(play)
    expect(again).toEqual(right!)
    for (const [one, other] of [[dry, right], [dry, left], [right, left], [right, more]]) {
      expect(getLevel(one!.map((y, i) => y - other![i]!))).toBeGreaterThan(getLevel(dry!) - 6)
      expect(Math.abs(getLevel(one!) - getLevel(other!))).toBeLessThan(5)
    }
  })

  test.each([100, 500, 2000])('fades by 8.7 dB within a "blurMs" of %d', (blurMs) => {
    const noise = createNoise(seconds(3), 0.3).map((x, i) => (i < 48000 ? x : 0))
    for (const kind of kinds) {
      const [output] = playEffect(source, [noise, noise], { kind, amount: 0.5, blurMs })
      const [first, second] = [54000, 54000 + blurMs * 24].map((from) => getLevel(output.subarray(from, from + 4800)))
      expect(Math.abs(first! - second! - 4.34), kind).toBeLessThan(0.6)
    }
    expect(getPeak(playEffect(source, [noise, noise])[0].subarray(48000 + 2 * size))).toBeLessThan(1e-12)
  })

  test('keeps the image of a sound, whatever it does', () => {
    const hits = createHits(0.8, 300)
    for (const kind of kinds) for (const blurMs of [0, 500]) for (const gain of [1, 0.3, 0]) {
      const outputs = playEffect(source, [hits, hits.map((x) => x * gain)], { kind, blurMs }, (block) => ({ amount: Math.sin(block / 40) }))
      expect(getLevel(outputs[0])).toBeGreaterThan(-40)
      expect(getPeak(outputs[1].map((y, i) => y - gain * outputs[0][i]!)), `${kind} ${blurMs} ${gain}`).toBeLessThan(1e-6)
    }
  })

  test('does not click when a knob or the kind changes', () => {
    const tone = fill(seconds(2), (i) => 0.3 * sine(1000, i))
    const from = 48000
    const getKink = (samples: Float64Array) => samples.reduce((most, y, i) => (i < 2 ? 0 : Math.max(most, Math.abs(y - 2 * samples[i - 1]! + samples[i - 2]!))), 0)
    const changes: Array<[Record<string, number>, Record<string, number>]> = [
      ...kinds.flatMap((_, kind) => [[{ kind, amount: -0.3 }, { kind, amount: 0.3 }], [{ kind, amount: 0 }, { kind, amount: 0.5 }]] as Array<[Record<string, number>, Record<string, number>]>),
      ...kinds.map((_, kind): [Record<string, number>, Record<string, number>] => [{ kind, amount: 0.3 }, { kind: (kind + 1) % kinds.length, amount: 0.3 }]),
      [{ blurMs: 0 }, { blurMs: 2000 }],
      [{ mix: 0 }, { mix: 1 }],
    ]
    for (const [first, second] of changes) {
      const [output] = playEffect(source, [tone, tone], {}, (block) => (block * blockSize < from ? first : second))
      const [before, change, after] = [output.subarray(24000, from - size), output.subarray(from - size, from + 2 * size), output.subarray(from + 24000)].map(getKink)
      expect(change!, JSON.stringify([first, second])).toBeLessThan(1.5 * Math.max(before!, after!) + 0.6 / 960)
    }
  })

  test.each([22050, 44100, 48000, 96000, 192000])('stays finite and at a sensible level at the ends of its knobs at %d Hz', (sampleRate) => {
    const { params, module } = compileEffect(source)
    const sound = createHits(0.8, Math.floor(sampleRate / blockSize)).map((x, i) => x * 0.5 + 0.3 * Math.sin((2 * Math.PI * 500 * i) / sampleRate))
    for (const kind of kinds) for (const amount of [-1, 1]) for (const blurMs of [0, 5000]) {
      const instance = new WasmPatch(module, sampleRate, blockSize, applySettings(params, { kind, amount, blurMs }), new Transport(sampleRate))
      const output = new Float64Array(sound.length)
      for (let i = 0; i < output.length; i += blockSize) {
        const input = sound.subarray(i, i + blockSize)
        output.set(instance.process([input, input])[0]!, i)
      }
      const context = JSON.stringify({ kind, amount, blurMs })
      expect(output.every(Number.isFinite), context).toBe(true)
      const difference = getLevel(output.subarray(output.length / 2)) - getLevel(Float64Array.from(sound))
      expect(difference, context).toBeLessThan(9)
      expect(difference, context).toBeGreaterThan(-24)
    }
  })

  test('goes on after NaN and infinities, in the sound and in every knob', () => {
    const sources = new Map([['Spectral Shaper', source]])
    for (const kind of kinds) for (const bad of ['0 / in[2]', '1 / in[2]', '-1 / in[2]']) {
      const { patch, diagnostics } = compile(
        `const shaper = useMachine('Spectral Shaper');
        const bad = in[1] > 0 ? ${bad} : 0;
        out = shaper({ signal: [in[0] + bad, in[0] - bad], kind: '${kind}', amount: 0.3 + bad, blurMs: 30 + bad, mix: 0.9 + bad }).signal;`,
        standardLibs, { machines: sources, standardLibs, standardMachines: sources },
      )
      expect(diagnostics).toEqual([])
      const { bytes, params, ...rest } = patch!
      const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, applySettings(params, {}), new Transport(48000))
      for (let block = 0; block < 500; block++) {
        const constant = (value: number) => new Float32Array(blockSize).fill(value)
        const tone = Float32Array.from({ length: blockSize }, (_, i) => 0.3 * sine(500, block * blockSize + i))
        for (const output of instance.process([tone, constant(Number(block > 200 && block < 240)), constant(0)])) {
          expect(output.every(Number.isFinite), `${kind}, ${bad}, ${block}`).toBe(true)
          if (block > 400) expect(getPeak(output as Float64Array), `${kind}, ${bad}, ${block}`).toBeGreaterThan(0.02)
        }
      }
    }
  })
})

/** How loud a note is within the samples, in dB. */
function getNoteLevel(samples: Float64Array, note: number): number {
  const w = (2 * Math.PI * 440 * 2 ** ((note - 69) / 12)) / 48000
  let re = 0
  let im = 0
  samples.forEach((sample, i) => {
    // A window, so that loud notes do not leak into others.
    const x = sample * (1 - Math.cos((2 * Math.PI * i) / samples.length))
    re += x * Math.cos(w * i)
    im += x * Math.sin(w * i)
  })
  return 20 * Math.log10(Math.hypot(re, im) / samples.length)
}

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

describe('the scope', () => {
  const { code } = standardMachines.get('Scope')!
  const start = (source: string) => {
    const sources = new Map([['Scope', code]])
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const buffer = createScopeBuffer(rest.channels.scopes!)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), firstInputSize: rest.inputPorts?.[0] && getSize(rest.inputPorts[0]), ...rest }, 48000, blockSize, [], null, buffer)
    const reader = new ScopeReader(buffer)
    /** What a signal of the scopes was in the last block. */
    const readScope = (signal: number) => {
      const samples = new Float32Array(blockSize)
      reader.readSamples(signal, reader.position, samples)
      return Array.from(samples)
    }
    return { patch: patch!, instance, readScope }
  }
  // Beyond full scale, and with what is not finite.
  const input = Float32Array.from({ length: blockSize }, (_, i) => (i === 7 ? NaN : i === 8 ? -Infinity : Math.sin(i) * 440))
  const samples = Array.from(input)

  test('shows two signals and passes both on to the bit', () => {
    const { instance, readScope } = start("const scope = useMachine('Scope'); const { a, b } = scope({ a: in[0], b: in[0] / 3 }); out[0] = a; out[1] = b;")
    expect(instance.process([input]).map((output) => Array.from(output))).toEqual([samples, samples.map((sample) => sample / 3)])
    expect(readScope(0)).toEqual(samples)
    expect(readScope(1)).toEqual(samples.map((sample) => Math.fround(sample / 3)))
  })

  test('has a display for each instance', () => {
    const { patch, instance, readScope } = start("const first = useMachine('Scope'); const second = useMachine('Scope'); out[0] = first({ a: 1 }).a + second({ a: 2, b: 3 }).b;")
    expect(patch.params.map(({ name }) => name)).toEqual(['first.view', 'second.view'])
    expect(instance.process([])[0]![0]).toBe(4)
    expect([0, 1, 2, 3].map((signal) => readScope(signal)[0])).toEqual([1, 0, 2, 3])
  })

  test('shows its first input and plays nothing by itself', () => {
    const { patch, instance, readScope } = start(code)
    expect(patch.channels).toEqual({ inputs: 2, outputs: 0, cv: 2, scopes: 2 })
    expect(instance.process([input, input])).toEqual([])
    expect(readScope(0)).toEqual(samples)
    expect(readScope(1)).toEqual(samples.map(() => 0))
  })
})

describe('the clock', () => {
  const { code } = standardMachines.get('Clock')!
  const sources = new Map([['Clock', code]])
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    return patch!
  }
  const patches = {
    clock: build("const clock = useMachine('Clock'); const { gate, reset } = clock(); out[0] = gate; out[1] = reset;"),
    sequence: build(`
      const { advance, gateTrig } = useLib('std_seq');
      const clock = useMachine('Clock');
      const { gate, reset } = clock();
      const step = advance(4, gateTrig(gate), { reset });
      const phase = createZbuf();
      phase.write(fract(phase.read() + hzToPhase([200, 300, 400, 500][step])));
      out[0] = sin(2 * pi * phase.read()) * gate;
      out[1] = step;`),
  }

  type Settings = Record<string, string | number>
  interface Options {
    sampleRate?: number
    changes?: Change[]
    /** Which params to set while it plays, and from which second on. */
    knobs?: Array<readonly [seconds: number, settings: Settings]>
    patch?: keyof typeof patches
  }

  /** What the two outputs give, from the first beat on at 120 bpm, unless the changes say something else. */
  const run = (settings: Settings, seconds: number, { sampleRate = 48000, changes = [playAt(120)], knobs = [], patch = 'clock' }: Options = {}) => {
    const { bytes, params, ...rest } = patches[patch]
    const named = (values: Settings) => Object.fromEntries(Object.entries(values).map(([name, value]) => [`clock.${name}`, value]))
    const transport = new Transport(sampleRate)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, blockSize, applySettings(params, named(settings)), transport)
    const length = Math.ceil((seconds * sampleRate) / blockSize) * blockSize
    const outputs = [new Float64Array(length), new Float64Array(length)] as const
    let current = settings
    let changed = 0
    let turned = 0
    for (let i = 0; i < length; i += blockSize) {
      for (; changed < changes.length && changes[changed]![0] * sampleRate <= i; changed++) transport.set(changes[changed]![1], i)
      for (; turned < knobs.length && knobs[turned]![0] * sampleRate <= i; turned++) {
        current = { ...current, ...knobs[turned]![1] }
        for (const [id, value] of applySettings(params, named(current))) instance.setParam(id, value)
      }
      transport.moveTo(i)
      instance.process([]).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }

  /** The samples where a gate opens, and those where it closes. */
  const findEdges = (gate: Float64Array) => {
    const opened: number[] = []
    const closed: number[] = []
    let last = 0
    gate.forEach((value, i) => {
      if (value !== 0 && value !== 1) throw new Error(`The gate is ${value} at ${i}`)
      if (value > last) opened.push(i)
      if (value < last) closed.push(i)
      last = value
    })
    return { opened, closed }
  }

  /** Each has to come on the sample after its place, or on that after it because of rounding. */
  const expectPlaces = (samples: number[], places: number[], context = '') => {
    expect(samples, context).toHaveLength(places.length)
    samples.forEach((sample, i) => {
      expect(sample - places[i]!, `${context} ${i}`).toBeGreaterThan(-1e-3)
      expect(sample - places[i]!, `${context} ${i}`).toBeLessThanOrEqual(2)
    })
  }

  const count = (length: number, create: (i: number) => number) => Array.from({ length }, (_, i) => create(i))
  const lengths = {
    '1/16': 1 / 4, '1/8 triplet': 1 / 3, '1/16 dotted': 3 / 8, '1/8': 1 / 2, '1/4 triplet': 2 / 3, '1/8 dotted': 3 / 4, '1/4': 1,
    '1/2 triplet': 4 / 3, '1/4 dotted': 3 / 2, '1/2': 2, '1 bar': 4, '2 bars': 8, '4 bars': 16, '8 bars': 32,
  }

  test('is silent by itself, and shows the gate and the reset', () => {
    const { channels, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 0, outputs: 0, cv: 2, scopes: 2 })
    expect(outputPorts).toEqual(single('gate', 'reset'))
    expect(params.map(({ name }) => name)).toEqual(['sync', 'noteLength', 'rateHz', 'swing', 'width', 'view'])
    expect(params.find(({ name }) => name === 'noteLength')!.choices).toEqual(Object.keys(lengths))
  })

  test.each([40, 97, 120, 240].flatMap((tempo) => [22050, 44100, 48000, 96000].map((sampleRate) => [tempo, sampleRate] as const)))(
    'opens once per step over two bars, for half of it, at %d bpm and %d Hz',
    (tempo, sampleRate) => {
      const step = (60 / tempo / 4) * sampleRate
      // Ends within the last step, after its gate.
      const [gate] = run({}, (31.8 * step) / sampleRate, { sampleRate, changes: [playAt(tempo)] })
      const { opened, closed } = findEdges(gate)
      expectPlaces(opened, count(32, (i) => i * step), 'opens')
      expectPlaces(closed, count(32, (i) => (i + 0.5) * step), 'closes')
    },
  )

  test('has the right length for each choice', () => {
    for (const [noteLength, beats] of Object.entries(lengths)) {
      const step = beats * 0.25 * 8000
      const { opened, closed } = findEdges(run({ noteLength }, (2.6 * step) / 8000, { sampleRate: 8000, changes: [playAt(240)] })[0])
      expectPlaces(opened, count(3, (i) => i * step), noteLength)
      expectPlaces(closed, count(3, (i) => (i + 0.5) * step), noteLength)
    }
  })

  test('closes between two steps at the ends of all knobs', () => {
    for (const width of [0.05, 0.95]) {
      for (const swing of [0, 0.5]) {
        for (const sampleRate of [22050, 48000]) {
          const context = `width ${width}, swing ${swing}, ${sampleRate} Hz`
          const place = (i: number) => i + (i % 2 ? swing : 0)
          const short = (0.25 * 60 * sampleRate) / 240
          expectPlaces(findEdges(run({ width, swing }, (31.4 * short) / sampleRate, { sampleRate, changes: [playAt(240)] })[0]).opened, count(swing ? 31 : 32, (i) => place(i) * short), context)
          // The fastest free rate only has a few samples for each step.
          const free = findEdges(run({ sync: 0, rateHz: 1000, width, swing }, 1, { sampleRate })[0])
          expect(Math.abs(free.opened.length - 1000), context).toBeLessThanOrEqual(10)
          expectPlaces(free.opened, count(free.opened.length, (i) => (place(i) * sampleRate) / 1000), context)
        }
        // The longest, with 48 seconds at the slowest tempo.
        const long = findEdges(run({ noteLength: '8 bars', width, swing }, 100, { sampleRate: 4000, changes: [playAt(40)] })[0])
        expectPlaces(long.opened, count(3, (i) => (i + (i % 2 ? swing : 0)) * 48 * 4000), '8 bars')
      }
    }
  })

  test('stays open for its width, also in the steps that swing makes longer and shorter', () => {
    const { opened, closed } = findEdges(run({ width: 0.25, swing: 0.2 }, 0.99)[0])
    expectPlaces(opened, count(8, (i) => (i + (i % 2 ? 0.2 : 0)) * 6000))
    expectPlaces(closed, count(8, (i) => (i + (i % 2 ? 0.2 + 0.25 * 0.8 : 0.25 * 1.2)) * 6000))
  })

  test.each([
    // Stops within a gate, between two, and exactly where a step starts, which only means something for the beats.
    ['the beats', {}, [1.03, 1.09, 1]],
    ['a rate of its own', { sync: 0, rateHz: 8 }, [1.03, 1.09]],
  ] as Array<[string, Settings, number[]]>)('closes while Play is off and starts over with it, for %s', (_, settings, stops) => {
    for (const stop of stops) {
      for (const tempo of [40, 120, 240]) {
        const step = settings.sync === 0 ? 6000 : (60 / tempo / 4) * 48000
        const context = `${tempo} bpm, stops at ${stop}`
        const [gate, reset] = run(settings, 3, { changes: [playAt(tempo), stopAt(stop), playAt(tempo, 2)] })
        const stopped = Math.ceil((stop * 48000) / blockSize) * blockSize
        const started = 2 * 48000
        // The sample after the last beat is the first one that can tell.
        expect(getPeak(gate.subarray(stopped + 1, started + 1)), context).toBe(0)
        expect(getPeak(reset.subarray(stopped + 1, started + 1)), context).toBe(0)
        const { opened } = findEdges(gate)
        const before = count(Math.ceil(stopped / step - 1e-9), (i) => i * step)
        const after = count(Math.ceil(48000 / step - 1e-9), (i) => started + i * step)
        expectPlaces(opened, [...before, ...after], context)
        // The reset comes on the sample in which the first gate of each start opens, and only on that.
        const first = [opened[0]!, opened[before.length]!]
        expect(findEdges(reset), context).toEqual({ opened: first, closed: first.map((sample) => sample + 1) })
      }
    }
  })

  test('stays closed until Play is on for the first time', () => {
    const [gate, reset] = run({}, 2, { changes: [playAt(120, 1)] })
    expect(getPeak(gate.subarray(0, 48000 + 1))).toBe(0)
    expect(gate[48000 + 1]).toBe(1)
    expect(reset[48000 + 1]).toBe(1)
  })

  test('a patch that comes in while Play is on waits for the next step, without a reset', () => {
    const { bytes, ...rest } = patches.clock
    const transport = new Transport(48000)
    transport.set({ tempo: 120, isPlaying: true }, 0)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, [], transport)
    const gate = new Float64Array(blockSize * 100)
    for (let i = 0; i < gate.length; i += blockSize) {
      transport.moveTo(1280 + i)
      const outputs = instance.process([])
      gate.set(outputs[0]!, i)
      expect(getPeak(outputs[1]! as Float64Array)).toBe(0)
    }
    expectPlaces(findEdges(gate).opened, [6000 - 1280, 12000 - 1280])
  })

  test('goes on in time when the tempo changes', () => {
    // One second at 120 bpm has 8 steps, and the next one at 60 bpm has 4.
    const { opened } = findEdges(run({}, 1.99, { changes: [playAt(120), playAt(60, 1)] })[0])
    expectPlaces(opened, [...count(8, (i) => i * 6000), ...count(4, (i) => 48000 + i * 12000)])
    // Within a gate, which only gets longer.
    const { opened: later, closed } = findEdges(run({}, 0.4, { changes: [playAt(120), playAt(40, 1280 / 48000)] })[0])
    expectPlaces(later, [0, 1280 + (6000 - 1280) * 3])
    expectPlaces(closed.slice(0, 1), [1280 + (3000 - 1280) * 3])
  })

  test('starts no step out of time when the note length changes', () => {
    // After 0.4 seconds, 3.2 sixteenth notes or 1.6 eighth notes are over.
    const longer = run({}, 0.99, { knobs: [[0.4, { noteLength: '1/8' }]] })
    expectPlaces(findEdges(longer[0]).opened, [0, 6000, 12000, 18000, 24000, 36000])
    const shorter = run({ noteLength: '1/8' }, 0.99, { knobs: [[0.4, { noteLength: '1/16' }]] })
    expectPlaces(findEdges(shorter[0]).opened, [0, 12000, 24000, 30000, 36000, 42000])
    // The first step has no second reset, even if the longer one started there too.
    for (const [, reset] of [longer, shorter]) expect(findEdges(reset).opened).toEqual([1])
  })

  test('has as many steps while the swing and the width are turned', () => {
    const knobs = count(180, (i) => i).map((i) => [i / 60, { swing: 0.25 + 0.25 * Math.sin(i), width: 0.5 + 0.45 * Math.cos(i * 1.7) }] as const)
    const { opened } = findEdges(run({}, 2.99, { knobs })[0])
    expect(opened).toHaveLength(24)
    // The first one of each pair stays in time.
    expectPlaces(opened.filter((_, i) => i % 2 === 0), count(12, (i) => i * 12000))
  })

  test('moves a sequence on, which plays its first step first after each start', () => {
    const [sound, step] = run({}, 2.99, { patch: 'sequence', changes: [playAt(120), stopAt(0.8), playAt(120, 1.5)] })
    const stepAt = (seconds: number) => step[Math.round(seconds * 48000)]!
    expect(count(6, (i) => stepAt(i * 0.125 + 0.03))).toEqual([0, 1, 2, 3, 0, 1])
    // It stops in the seventh step, and starts over from the first one.
    expect(stepAt(1.4)).toBe(2)
    expect(count(8, (i) => stepAt(1.5 + i * 0.125 + 0.03))).toEqual([0, 1, 2, 3, 0, 1, 2, 3])
    // Each step is heard with its own pitch, for the 62.5 ms in which the gate is open.
    const countPeriods = (start: number) => {
      const part = sound.subarray(Math.round(start * 48000) + 2, Math.round((start + 0.06) * 48000))
      return part.reduce((sum, value, i) => sum + (i > 0 && part[i - 1]! < 0 && value >= 0 ? 1 : 0), 0) / 0.06
    }
    count(4, (i) => i).forEach((i) => expect(Math.abs(countPeriods(1.5 + i * 0.125) - (200 + 100 * i))).toBeLessThanOrEqual(20))
    expect(getPeak(sound.subarray(Math.round(0.81 * 48000), 1.5 * 48000))).toBe(0)
  })
})

describe('the divider', () => {
  const { code } = standardMachines.get('Divider')!
  const sources = new Map(['Clock', 'Divider', 'Shift Register'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    return { module: new WebAssembly.Module(bytes), ...rest }
  }
  const outputs = 'out[0] = gateA; out[1] = gateB; out[2] = gateC; out[3] = gateD; out[4] = gateFast;'
  const patches = {
    single: build(`const divider = useMachine('Divider'); const { gateA, gateB, gateC, gateD, gateFast } = divider({ clock: in[0], reset: in[1] }); ${outputs}`),
    clocked: build(`
      const clock = useMachine('Clock');
      const divider = useMachine('Divider');
      const { gate, reset } = clock();
      const { gateA, gateB, gateC, gateD, gateFast } = divider({ clock: gate, reset });
      ${outputs} out[5] = gate;`),
    // All of the params change with every sample, also to what is far outside of their ranges.
    wild: build(`
      const divider = useMachine('Divider');
      const { gateA, gateB, gateC, gateD, gateFast } = divider({
        clock: in[0], reset: in[1], a: 60 * noise(), b: 5 * noise(), c: 1000 * noise(), d: 9 * noise(), multiply: 20 * noise(),
      });
      ${outputs}`),
    // The knobs are NaN while the second input is above 0.
    broken: build(`
      const divider = useMachine('Divider');
      const x = in[1] > 0 ? 0 / in[2] : 0;
      const { gateA, gateB, gateC, gateD, gateFast } = divider({ clock: in[0], a: 2 + x, b: 3 + x, c: 4 + x, d: 8 + x, multiply: 2 + x });
      ${outputs}`),
  }

  type Settings = Record<string, string | number>
  interface Options {
    sampleRate?: number
    changes?: Change[]
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
    clock?: Float32Array
    reset?: Float32Array
    /** The block before which the patch is swapped for itself. */
    swapAt?: number
  }

  /** What the outputs give, without Play. Settings without a dot are those of the divider. */
  const run = (settings: Settings, length: number, { sampleRate = 48000, changes = [], knobs = [], patch = 'single', clock, reset, swapAt }: Options = {}) => {
    const { params, ...module } = patches[patch]
    const toValues = (values: Settings) =>
      applySettings(params, Object.fromEntries(Object.entries(values).map(([name, value]) => [name.includes('.') ? name : `divider.${name}`, value])))
    const transport = new Transport(sampleRate)
    const silence = new Float32Array(length)
    let current = settings
    let changed = 0
    let instance = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
    const outputs = Array.from({ length: module.channels.outputs }, () => new Float64Array(length))
    for (let i = 0; i < length; i += blockSize) {
      for (; changed < changes.length && changes[changed]![0] * sampleRate <= i; changed++) transport.set(changes[changed]![1], i)
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      if (swapAt !== undefined && swapAt * blockSize === i) {
        const next = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
        new MemoryCopy(instance.memory!, next.memory!).run()
        instance = next
      }
      transport.moveTo(i)
      const inputs = [clock ?? silence, reset ?? silence, silence].slice(0, module.channels.inputs).map((input) => input.subarray(i, i + blockSize))
      instance.process(inputs).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }

  const blocks = (n: number) => n * blockSize
  const roundUp = (length: number) => Math.ceil(length / blockSize) * blockSize
  const count = (length: number, create: (i: number) => number) => Array.from({ length }, (_, i) => create(i))
  /** Open for a few samples from each of the places on. Otherwise it is below 0, which is closed too. */
  const gates = (length: number, places: readonly number[], open = 5) => {
    const gate = new Float32Array(length).fill(-1)
    for (const place of places) gate.fill(0.5, place, place + open)
    return gate
  }
  /** Where a gate opens. It also has to be nothing but open or closed. */
  const findOpened = (gate: Float64Array) => {
    expect(gate.every((value) => value === 0 || value === 1)).toBe(true)
    return [...gate.keys()].filter((i) => gate[i]! > (gate[i - 1] ?? 0))
  }
  const every = (places: readonly number[], division: number) => places.filter((_, i) => i % division === 0)
  /** Only the gates of the clock that a division picks, exactly as long as they are. */
  const pick = (gate: Float64Array, division: number, first = 0) => {
    let number = -1 - first
    return gate.map((value, i) => {
      if (value > (gate[i - 1] ?? 0)) number++
      return number >= 0 && number % division === 0 ? value : 0
    })
  }

  test('is silent by itself, and has five gates, four of which its scopes show', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 2, outputs: 0, cv: 5, scopes: 4 })
    expect(inputPorts).toEqual(single('clock', 'reset'))
    expect(outputPorts).toEqual(single('gateA', 'gateB', 'gateC', 'gateD', 'gateFast'))
    expect(params.map(({ name }) => name)).toEqual(['a', 'b', 'c', 'd', 'multiply', 'ab', 'cd'])
  })

  test('stays closed without a clock', () => {
    for (const gate of run({}, blocks(50))) expect(getPeak(gate)).toBe(0)
  })

  describe.each([44100, 48000])('at %d Hz', (sampleRate) => {
    test.each([0, 0.3, 0.5])('gives the gates of the clock that each division picks, with a swing of %d', (swing) => {
      for (const [a, b, c, d] of [[2, 3, 4, 8], [3, 5, 7, 13], [1, 32, 31, 17]] as const) {
        const outputs = run({ a, b, c, d, 'clock.swing': swing, 'clock.width': 0.3 }, roundUp(sampleRate * 9), { sampleRate, patch: 'clocked', changes: [playAt(133)] })
        const clock = outputs[5]!
        expect(findOpened(clock).length).toBeGreaterThan(75)
        for (const [i, division] of [a, b, c, d].entries()) expect(outputs[i]!, `${division}`).toEqual(pick(clock, division))
      }
    })

    test.each([0, 0.3, 0.5])('multiplies the clock evenly, with a swing of %d', (swing) => {
      for (const multiply of [2, 3, 4, 5, 6, 7, 8]) {
        const outputs = run({ multiply, 'clock.swing': swing }, roundUp(sampleRate * 4), { sampleRate, patch: 'clocked', changes: [playAt(133)] })
        const starts = findOpened(outputs[5]!)
        const fast = findOpened(outputs[4]!)
        // Nothing but the gate of the clock while nobody knows how long a step is.
        expect(fast[1]!).toBe(starts[1]!)
        for (let i = 3; i + 1 < starts.length; i++) {
          const [start, end] = [starts[i]!, starts[i + 1]!]
          const inside = fast.filter((place) => place >= start && place < end)
          expect(inside).toHaveLength(multiply)
          expect(inside[0]!).toBe(start)
          // The steps differ by a sample.
          inside.forEach((place, k) => expect(Math.abs(place - start - ((end - start) * k) / multiply)).toBeLessThanOrEqual(2))
        }
      }
    })
  })

  test('starts over each time Play does, with all gates on the first one and the right swing', () => {
    const changes = [playAt(120), stopAt(1.55), playAt(120, 3)]
    const outputs = run({ a: 3, b: 5, c: 7, d: 13, multiply: 4, 'clock.swing': 0.5 }, roundUp(48000 * 6), { patch: 'clocked', changes })
    const starts = findOpened(outputs[5]!)
    const again = starts.findIndex((i) => i >= 144000)
    for (const [i, division] of [3, 5, 7, 13].entries()) {
      expect(findOpened(outputs[i]!)).toEqual([...every(starts.slice(0, again), division), ...every(starts.slice(again), division)])
    }
    // It knows the steps from before, also which of them are the long ones.
    const fast = findOpened(outputs[4]!)
    for (let i = again; i + 1 < starts.length; i++) expect(fast.filter((place) => place >= starts[i]! && place < starts[i + 1]!)).toHaveLength(4)
    // After Play is switched off, there is only what was left of the step.
    expect(fast.filter((place) => place > starts[again - 1]! && place < 144000).length).toBeLessThanOrEqual(3)
    expect(fast.filter((place) => place > starts[again - 1]! + 9000 && place < 144000)).toEqual([])
  })

  test('a reset in the same sample as a gate makes it the first one', () => {
    const length = blocks(400)
    const places = count(50, (i) => 100 + i * 1000)
    for (const open of [1, 5, 3000]) {
      const outputs = run({ a: 1, b: 3, c: 7, d: 32 }, length, { clock: gates(length, places), reset: gates(length, [places[11]!], open) })
      for (const [i, division] of [1, 3, 7, 32].entries()) {
        expect(findOpened(outputs[i]!), `${division}`).toEqual([...every(places.slice(0, 11), division), ...every(places.slice(11), division)])
      }
      // The multiplied one goes on as before.
      expect(findOpened(outputs[4]!)).toEqual(places.flatMap((place, i) => (i === 0 ? [place] : [place, place + 500])))
    }
  })

  test('after a reset between two gates, the next gate is the first one', () => {
    const length = blocks(400)
    const places = count(50, (i) => 100 + i * 1000)
    // While the gate is open, right after it, and before the second one of the multiplied ones.
    for (const offset of [1, 3, 5, 400]) {
      const outputs = run({ a: 1, b: 3, c: 7, d: 32 }, length, { clock: gates(length, places), reset: gates(length, [places[10]! + offset]) })
      for (const [i, division] of [1, 3, 7, 32].entries()) {
        expect(outputs[i]!, `${division}`).toEqual(gates(length, [...every(places.slice(0, 11), division), ...every(places.slice(11), division)]).reduce((gate, value, k) => ((gate[k] = value > 0 ? 1 : 0), gate), new Float64Array(length)))
      }
      // This one waits for it too.
      expect(findOpened(outputs[4]!)).toEqual(places.flatMap((place, i) => (i === 0 || i === 10 ? [place] : [place, place + 500])))
    }
  })

  test('keeps the swing with a reset after an odd number of steps', () => {
    const length = blocks(600)
    const places = [100]
    for (let i = 0; i < 60; i++) places.push(places.at(-1)! + (i % 2 ? 500 : 1500))
    const [, , , , fast] = run({}, length, { clock: gates(length, places), reset: gates(length, every(places, 5)) })
    const opened = findOpened(fast!)
    for (let i = 3; i < 60; i++) expect(opened.filter((place) => place >= places[i]! && place < places[i + 1]!)).toEqual([places[i]!, (places[i]! + places[i + 1]!) / 2])
  })

  test.each([0.25, 0.5])('has the right steps after Play is switched off and soon on again, with a swing of %d', (swing) => {
    const settings = { multiply: 4, 'clock.swing': swing }
    const play = (stop: number, pause: number) => {
      const start = roundUp((stop + pause) * 48000)
      const outputs = run(settings, start + blocks(300), { patch: 'clocked', changes: [playAt(120), stopAt(stop), playAt(120, stop + pause)] })
      const starts = findOpened(outputs[5]!).filter((place) => place > start)
      return starts.slice(0, 6).map((place, i) => findOpened(outputs[4]!).filter((at) => at >= place && at < starts[i + 1]!).map((at) => at - place))
    }
    // Within an even and an odd step. After two seconds, it is a pause by its length alone.
    for (const stop of [0.95, 1.075]) {
      const expected = play(stop, 2)
      for (const pause of [0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 1]) {
        const steps = play(stop, pause)
        expect(steps.map((places) => places.length), `${stop}, ${pause}`).toEqual(expected.map((places) => places.length))
        // The lengths that it knows can differ by a sample.
        steps.forEach((places, i) => places.forEach((place, k) => expect(Math.abs(place - expected[i]![k]!), `${stop}, ${pause}, step ${i}`).toBeLessThanOrEqual(2)))
      }
    }
  })

  test('is not disturbed by Play if its clock does not follow it', () => {
    const length = blocks(700)
    // The steps of a rate that is no whole number of samples differ by one.
    const places = count(29, (i) => Math.ceil(Math.floor(i / 2) * 6000.7 + (i % 2) * 4500.3))
    const clock = gates(length, places)
    for (const start of count(20, (i) => blocks(300 + 7 * i))) {
      const changes = [playAt(120), stopAt((start - blocks(5)) / 48000), playAt(120, start / 48000)]
      // The reset comes with every fifth gate, or from what does follow Play.
      for (const resets of [places.filter((_, i) => i % 5 === 0), [start + 1]]) {
        const options = { clock, reset: gates(length, resets) }
        expect(run({ multiply: 4 }, length, { ...options, changes }), `${start}`).toEqual(run({ multiply: 4 }, length, options))
      }
    }
  })

  test('a turned knob counts from the next gate on, as if it had always been there', () => {
    const length = blocks(400)
    const places = count(50, (i) => 100 + i * 1000)
    const clock = gates(length, places, 700)
    // Block 100 is in the middle of an open gate, and block 102 between two of them.
    for (const block of [100, 102]) {
      const [a, , , , fast] = run({ a: 3, multiply: 2 }, length, { clock, knobs: [[block, { a: 4, multiply: 5 }]] })
      const [before, , , , fastBefore] = run({ a: 3, multiply: 2 }, length, { clock })
      const [after, , , , fastAfter] = run({ a: 4, multiply: 5 }, length, { clock })
      const next = places.find((place) => place > block * blockSize)!
      expect(a!.slice(0, next)).toEqual(before!.slice(0, next))
      expect(a!.slice(next)).toEqual(after!.slice(next))
      expect(fast!.slice(0, next)).toEqual(fastBefore!.slice(0, next))
      expect(fast!.slice(next)).toEqual(fastAfter!.slice(next))
    }
  })

  // It stops, goes on, gets slower and faster, and ends with gates of any distance.
  const uneven = (() => {
    const steps = [...count(8, () => 1000), 20000, ...count(8, () => 1000), ...count(8, () => 4000), ...count(12, () => 600), ...count(40, (i) => 40 + ((i * 7919) % 1700))]
    const places = [0]
    for (const step of steps) places.push(places.at(-1)! + step)
    const length = roundUp(places.at(-1)! + 3000)
    return { places, length, clock: gates(length, places) }
  })()

  test('gives neither too many nor bunched gates with an uneven clock, and none that is lost', () => {
    const { places, length, clock } = uneven
    for (const multiply of [2, 3, 8]) {
      const outputs = run({ multiply }, length, { clock })
      expect(findOpened(outputs[0]!)).toEqual(every(places, 2))
      const fast = findOpened(outputs[4]!)
      places.forEach((place, i) => {
        const end = places[i + 1] ?? length
        const inside = fast.filter((at) => at >= place && at < end)
        expect(inside.length, `step ${i}`).toBeWithin(1, multiply + 1)
        // A sample later if the one before was still open.
        expect(inside[0]! - place, `step ${i}`).toBeWithin(0, 2)
        const gaps = inside.slice(1).map((at, k) => at - inside[k]!)
        if (gaps.length > 0) expect(Math.max(...gaps) - Math.min(...gaps), `step ${i}`).toBeLessThanOrEqual(2)
      })
      const countIn = (step: number) => fast.filter((at) => at >= places[step]! && at < places[step + 1]!).length
      // Right again two steps after a change, and at once after a pause. The pause itself starts like any other step.
      for (const step of [2, 7, 8, 9, 10, 11, 16, 19, 24, 27, 36]) expect(countIn(step), `step ${step}`).toBe(multiply)
      expect(fast.filter((at) => at > places[8]! + 1000 && at < places[9]!)).toEqual([])
    }
  })

  test.each([2, 3, 4, 7, 8, 9, 16, 33.4, 48, 100.7])('loses no gate of a clock with one every %d samples', (step) => {
    const length = 48000 * 20 + blocks(0)
    const places = count(Math.floor(length / step), (i) => Math.ceil(i * step))
    const clock = gates(length, places, 1)
    const outputs = run({ a: 1, b: 7, c: 13, d: 32, multiply: 8 }, length, { clock })
    for (const [i, division] of [1, 7, 13, 32].entries()) expect(findOpened(outputs[i]!), `${division}`).toEqual(every(places, division))
    // As many as fit, with at least four samples each.
    const fast = findOpened(outputs[4]!)
    const isFast = new Set(fast)
    expect(places.every((place) => isFast.has(place))).toBe(true)
    if (Number.isInteger(step)) expect(fast.length - places.length * Math.max(1, Math.min(8, Math.floor(step / 4)))).toBeWithin(-16, 1)
  })

  test('takes the gates of a shift register or a wave as a clock', () => {
    const length = 48000
    const sine = Float32Array.from({ length }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000))
    const outputs = run({ a: 1, b: 2 }, length, { clock: sine })
    expect(outputs[0]!.every((value, i) => value === (sine[i]! > 0 ? 1 : 0))).toBe(true)
    // An octave lower.
    expect(findOpened(outputs[1]!).length).toBe(220)
  })

  test('is only open or closed whatever a patch sets with every sample', () => {
    const { places, length, clock } = uneven
    const outputs = run({}, length, { patch: 'wild', clock, reset: gates(length, [9000, 30000]) })
    const clocked = new Set(places)
    for (const gate of outputs.slice(0, 4)) expect(findOpened(gate).every((place) => clocked.has(place))).toBe(true)
    findOpened(outputs[4]!)
  })

  test('gets over NaN in its knobs and its inputs', () => {
    const length = blocks(400)
    const places = count(50, (i) => 100 + i * 1000)
    const clock = gates(length, places)
    const plain = run({}, length, { clock })
    const isBroken = new Float32Array(length).fill(1, 9000, 12500)
    const outputs = run({}, length, { patch: 'broken', clock, reset: isBroken })
    outputs.forEach((gate, i) => {
      findOpened(gate)
      expect(gate.slice(13000)).toEqual(plain[i]!.slice(13000))
    })
    // NaN is a closed gate, and no reset.
    const holes = clock.map((value, i) => (value > 0 ? value : i % 3 ? NaN : value))
    expect(run({}, length, { clock: holes, reset: new Float32Array(length).fill(NaN) })).toEqual(plain)
  })

  test('plays on bit for bit when its patch is swapped for itself', () => {
    const { clock, length } = uneven
    const options = { clock, reset: gates(length, [5000, 41000]) }
    const plain = run({ a: 3, b: 5, multiply: 5 }, length, options)
    for (const swapAt of [1, 100, 101, 330, 500]) expect(run({ a: 3, b: 5, multiply: 5 }, length, { ...options, swapAt }), `block ${swapAt}`).toEqual(plain)
  })
})

describe('the chance machine', () => {
  const { code } = standardMachines.get('Chance')!
  const sources = new Map(['Clock', 'Chance'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    return { module: new WebAssembly.Module(bytes), ...rest }
  }
  const outputs = 'out[0] = gateA; out[1] = gateB;'
  const patches = {
    single: build(`const chance = useMachine('Chance'); const { gateA, gateB } = chance({ clock: in[0], reset: in[1] }); ${outputs}`),
    clocked: build(`
      const clock = useMachine('Clock');
      const chance = useMachine('Chance');
      const { gate, reset } = clock();
      const { gateA, gateB } = chance({ clock: gate, reset });
      ${outputs} out[2] = gate;`),
    // All of the params change with every sample, also to what is far outside of their ranges.
    wild: build(`
      const chance = useMachine('Chance');
      const { gateA, gateB } = chance({
        clock: in[0], reset: in[1], chance: 3 * noise(), burst: 3 * noise(), maxTimes: 20 * noise(), bend: 5 * noise(), loop: 60 * noise(), seed: 300 * noise(),
      });
      ${outputs}`),
    // The knobs are NaN while the second input is above 0.
    broken: build(`
      const chance = useMachine('Chance');
      const x = in[1] > 0 ? 0 / in[2] : 0;
      const { gateA, gateB } = chance({ clock: in[0], chance: 0.5 + x, burst: 0.5 + x, maxTimes: 8 + x, bend: x, loop: 4 + x, seed: x });
      ${outputs}`),
  }

  type Settings = Record<string, number>
  interface Options {
    sampleRate?: number
    changes?: Change[]
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
    clock?: Float32Array
    reset?: Float32Array
    /** The block before which the patch is swapped for itself. */
    swapAt?: number
  }

  /** What the outputs give, without Play. Settings without a dot are those of the chance machine. */
  const run = (settings: Settings, length: number, { sampleRate = 48000, changes = [], knobs = [], patch = 'single', clock, reset, swapAt }: Options = {}) => {
    const { params, ...module } = patches[patch]
    const toValues = (values: Settings) =>
      applySettings(params, Object.fromEntries(Object.entries(values).map(([name, value]) => [name.includes('.') ? name : `chance.${name}`, value])))
    const transport = new Transport(sampleRate)
    const silence = new Float32Array(length)
    let current = settings
    let changed = 0
    let instance = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
    const outputs = Array.from({ length: module.channels.outputs }, () => new Float64Array(length))
    for (let i = 0; i < length; i += blockSize) {
      for (; changed < changes.length && changes[changed]![0] * sampleRate <= i; changed++) transport.set(changes[changed]![1], i)
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      if (swapAt !== undefined && swapAt * blockSize === i) {
        const next = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
        new MemoryCopy(instance.memory!, next.memory!).run()
        instance = next
      }
      transport.moveTo(i)
      const inputs = [clock ?? silence, reset ?? silence, silence].slice(0, module.channels.inputs).map((input) => input.subarray(i, i + blockSize))
      instance.process(inputs).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }

  const blocks = (n: number) => n * blockSize
  const roundUp = (length: number) => Math.ceil(length / blockSize) * blockSize
  const count = (length: number, create: (i: number) => number) => Array.from({ length }, (_, i) => create(i))
  /** Open for a few samples from each of the places on. Otherwise it is below 0, which is closed too. */
  const gates = (length: number, places: readonly number[], open = 5) => {
    const gate = new Float32Array(length).fill(-1)
    for (const place of places) gate.fill(0.5, place, place + open)
    return gate
  }
  /** Where a gate opens. It also has to be nothing but open or closed. */
  const findOpened = (gate: Float64Array) => {
    expect(gate.every((value) => value === 0 || value === 1)).toBe(true)
    return [...gate.keys()].filter((i) => gate[i]! > (gate[i - 1] ?? 0))
  }
  /** For each step its side and where its gates open, counted from its start. Never both sides in the same step. */
  const readSteps = ([a, b]: Float64Array[], places: readonly number[]) => {
    const sides = [findOpened(a!), findOpened(b!)]
    const next = [0, 0]
    return places.map((place, i) => {
      const end = places[i + 1] ?? Infinity
      const [inA, inB] = sides.map((opened, side) => {
        const inside: number[] = []
        while (opened[next[side]!]! < end) inside.push(opened[next[side]!++]! - place)
        return inside
      })
      expect(Math.min(inA!.length, inB!.length), `step ${i}`).toBe(0)
      expect(Math.max(inA!.length, inB!.length), `step ${i}`).toBeGreaterThan(0)
      return inA!.length > 0 ? { side: 'a', at: inA! } : { side: 'b', at: inB! }
    })
  }
  /** A name for what was decided for each step. */
  const describeSteps = (outputs: Float64Array[], places: readonly number[]) => readSteps(outputs, places).map(({ side, at }) => `${side}${at.length}`)

  /** An even clock. */
  const createEven = (steps: number, samplesPerStep = 1000) => {
    const places = count(steps, (i) => 100 + i * samplesPerStep)
    const length = roundUp(100 + steps * samplesPerStep)
    return { places, length, clock: gates(length, places) }
  }

  test('is silent by itself, and has two gates, which its scope shows', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 2, outputs: 0, cv: 2, scopes: 2 })
    expect(inputPorts).toEqual(single('clock', 'reset'))
    expect(outputPorts).toEqual(single('gateA', 'gateB'))
    expect(params.map(({ name }) => name)).toEqual(['chance', 'burst', 'maxTimes', 'bend', 'loop', 'seed', 'view'])
  })

  test('stays closed without a clock', () => {
    for (const gate of run({ burst: 1 }, blocks(50))) expect(getPeak(gate)).toBe(0)
  })

  describe.each([44100, 48000])('at %d Hz', (sampleRate) => {
    test.each([0, 0.3, 0.5])('sends each gate of the clock as it is to exactly one side, with a swing of %d', (swing) => {
      const [a, b, clock] = run({ chance: 0.5, burst: 0, 'clock.swing': swing, 'clock.width': 0.3 }, roundUp(sampleRate * 9), { sampleRate, patch: 'clocked', changes: [playAt(133)] })
      expect(a!.map((value, i) => value + b![i]!)).toEqual(clock!)
      const steps = readSteps([a!, b!], findOpened(clock!))
      expect(steps.length).toBeGreaterThan(75)
      expect(steps.every(({ at }) => at.length === 1 && at[0] === 0)).toBe(true)
    })

    test.each([0, 0.3, 0.5])('fits the bursts into the steps, with a swing of %d', (swing) => {
      for (const bend of [-1, -0.4, 0, 0.4, 1]) {
        const outputs = run({ burst: 1, maxTimes: 8, bend, 'clock.swing': swing }, roundUp(sampleRate * 6), { sampleRate, patch: 'clocked', changes: [playAt(133)] })
        const starts = findOpened(outputs[2]!)
        const steps = readSteps(outputs, starts)
        // The length of the first step is not known yet.
        expect(steps[0]!.at).toEqual([0])
        const numbers = new Set<number>()
        for (let i = 3; i + 1 < steps.length; i++) {
          const { side, at } = steps[i]!
          const length = starts[i + 1]! - starts[i]!
          numbers.add(at.length)
          expect(at.length).toBeWithin(2, 9)
          // Along an exponential curve, whose pace changes by a factor of about 20 at most.
          const amount = 3 * bend
          at.forEach((place, k) => {
            const part = k / at.length
            const expected = amount === 0 ? part : Math.log(1 + part * (Math.exp(amount) - 1)) / amount
            expect(Math.abs(place - expected * length), `${k} of ${at.length}`).toBeLessThanOrEqual(2)
          })
          // It is closed before the next step.
          expect(outputs[side === 'a' ? 0 : 1]![starts[i + 1]! - 1]!).toBe(0)
        }
        expect([...numbers].sort()).toEqual([2, 3, 4, 5, 6, 7, 8])
      }
    })
  })

  test('gets faster within a burst with a bend above 0, and slower below', () => {
    const { places, length, clock } = createEven(40)
    for (const bend of [-1, -0.2, 0.2, 1]) {
      for (const { at } of readSteps(run({ burst: 1, maxTimes: 8, bend }, length, { clock }), places).slice(1)) {
        const gaps = [...at.slice(1), 1000].map((place, i) => place - at[i]!)
        const turned = bend > 0 ? gaps : gaps.toReversed()
        turned.slice(1).forEach((gap, i) => expect(gap).toBeLessThanOrEqual(turned[i]!))
      }
    }
  })

  test('decides as often as the knobs say, and always or never at their ends', () => {
    const { places, length, clock } = createEven(4000, 200)
    // The first step is never a burst.
    const share = (settings: Settings, isWanted: (step: string) => boolean) => describeSteps(run(settings, length, { clock }), places).slice(1).filter(isWanted).length / (places.length - 1)
    const isA = (step: string) => step.startsWith('a')
    const isBurst = (step: string) => !step.endsWith('1')
    for (const part of [0.1, 0.5, 0.7]) {
      expect(Math.abs(share({ chance: part }, isA) - part)).toBeLessThan(0.03)
      expect(Math.abs(share({ burst: part }, isBurst) - part)).toBeLessThan(0.03)
    }
    for (const part of [0, 1]) {
      expect(share({ chance: part }, isA)).toBe(part)
      expect(share({ burst: part }, isBurst)).toBe(part)
    }
    // Both are independent of each other, and so is the number of gates, which are all equally likely.
    expect(Math.abs(share({ chance: 0.5, burst: 0.5 }, (step) => isA(step) && isBurst(step)) - 0.25)).toBeLessThan(0.03)
    for (const times of [2, 3, 4, 5]) expect(Math.abs(share({ burst: 1, maxTimes: 5 }, (step) => step.endsWith(String(times))) - 0.25)).toBeLessThan(0.03)
    expect(share({ burst: 1, maxTimes: 2 }, (step) => step.endsWith('2'))).toBe(1)
  })

  test('a turned knob only changes the steps that it has to', () => {
    const { places, length, clock } = createEven(300)
    const read = (settings: Settings) => describeSteps(run({ chance: 0.5, burst: 0.5, ...settings }, length, { clock }), places)
    const plain = read({})
    const moreA = read({ chance: 0.6 })
    const moreBursts = read({ burst: 0.6 })
    expect(moreA).not.toEqual(plain)
    expect(moreBursts).not.toEqual(plain)
    plain.forEach((step, i) => {
      // What went to a still does, and the bursts are the same.
      expect(moreA[i]![1]).toBe(step[1])
      if (step[0] === 'a') expect(moreA[i]![0]).toBe('a')
      expect(moreBursts[i]![0]).toBe(step[0])
      if (step[1] !== '1') expect(moreBursts[i]).toBe(step)
    })
  })

  test('decides when a gate opens, whatever the knobs do until the next one', () => {
    const { places, length, clock } = createEven(50)
    const before = { chance: 1, burst: 1, maxTimes: 8, bend: 0, seed: 1 }
    const after = { chance: 0, burst: 1, maxTimes: 2, bend: -1, seed: 2 }
    // Block 100 is in the middle of a burst.
    const turned = run(before, length, { clock, knobs: [[100, after]] })
    const next = places.find((place) => place > blocks(100))!
    const [first, second] = [run(before, length, { clock }), run(after, length, { clock })]
    turned.forEach((gate, i) => {
      expect(gate.slice(0, next)).toEqual(first[i]!.slice(0, next))
      expect(gate.slice(next)).toEqual(second[i]!.slice(next))
    })
  })

  test('repeats a loop of any length, and none at 0', () => {
    const { places, length, clock } = createEven(300)
    const settings = { chance: 0.5, burst: 0.5, maxTimes: 8 }
    for (const loop of [1, 2, 5, 16, 32]) {
      const steps = describeSteps(run({ ...settings, loop }, length, { clock }), places)
      // The first step is no burst, because its length is not known yet.
      for (let i = loop + 1; i < steps.length; i++) expect(steps[i], `${loop}, step ${i}`).toBe(steps[i - loop]!)
      if (loop >= 16) expect(new Set(steps.slice(1, loop + 1)).size).toBeGreaterThan(5)
    }
    const steps = describeSteps(run(settings, length, { clock }), places)
    for (let period = 1; period <= 150; period++) expect(steps.slice(1 + period)).not.toEqual(steps.slice(1, -period))
  })

  test('keeps the latest steps when the loop is turned on, and goes on with new ones after it', () => {
    const { places, length, clock } = createEven(300)
    const settings = { chance: 0.5, burst: 0.5, maxTimes: 8 }
    const plain = describeSteps(run(settings, length, { clock }), places)
    // From a step on that is some way into the patch, also when the knob is dragged past other lengths on its way.
    const turnedOn = 800
    const first = places.findIndex((place) => place >= blocks(turnedOn))
    const last = places.findIndex((place) => place >= blocks(1400))
    const steps = describeSteps(run(settings, length, { clock, knobs: [[turnedOn, { loop: 8 }], [1400, { loop: 0 }]] }), places)
    expect(steps.slice(0, first)).toEqual(plain.slice(0, first))
    for (let i = first; i < last; i++) expect(steps[i]).toBe(plain[first - 8 + ((i - first) % 8)]!)
    expect(steps.slice(last)).toEqual(plain.slice(first, first + steps.length - last))

    const dragged = describeSteps(run(settings, length, { clock, knobs: [[turnedOn, { loop: 1 }], [turnedOn + 20, { loop: 3 }], [turnedOn + 40, { loop: 8 }]] }), places)
    const kept = plain.slice(first - 8, first)
    expect(kept.some((_, shift) => count(100, (i) => i).every((i) => dragged[first + 10 + i] === kept[(i + shift) % 8]))).toBe(true)
  })

  test('a reset starts the loop over, and changes nothing without one', () => {
    const { places, length, clock } = createEven(100)
    const settings = { chance: 0.5, burst: 0.5, maxTimes: 8 }
    const looped = describeSteps(run({ ...settings, loop: 16 }, length, { clock }), places)
    const plain = run(settings, length, { clock })
    // Together with a gate, for a sample or longer, and between two gates.
    for (const [offset, open] of [[0, 1], [0, 5], [0, 3000], [-300, 5], [-300, 5000]] as const) {
      const reset = gates(length, [places[41]! + offset], open)
      const steps = describeSteps(run({ ...settings, loop: 16 }, length, { clock, reset }), places)
      expect(steps.slice(0, 41)).toEqual(looped.slice(0, 41))
      // The very first step was no burst.
      expect(steps.slice(42)).toEqual(looped.slice(1, 59))
      expect(steps[41]).toBe(looped[16]!)
      expect(run(settings, length, { clock, reset })).toEqual(plain)
    }
  })

  test('decides something else with another seed, and the same with the same one', () => {
    const { places, length, clock } = createEven(200)
    const read = (seed: number) => describeSteps(run({ chance: 0.5, burst: 0.5, maxTimes: 8, seed }, length, { clock }), places)
    const all = [0, 1, 2, 3, 50, 100].map(read)
    expect(read(3)).toEqual(all[3]!)
    all.forEach((steps, i) => {
      for (const other of all.slice(0, i)) expect(steps.filter((step, k) => step[0] === other[k]![0]).length / steps.length).toBeWithin(0.35, 0.65)
    })
  })

  test('plays the same loop with the right swing each time Play is switched on', () => {
    const changes = [playAt(120), stopAt(1.55), playAt(120, 3)]
    const outputs = run({ chance: 0.5, burst: 1, maxTimes: 8, loop: 7, 'clock.swing': 0.5 }, roundUp(48000 * 6), { patch: 'clocked', changes })
    const starts = findOpened(outputs[2]!)
    const again = starts.findIndex((i) => i >= 144000)
    const steps = readSteps(outputs, starts)
    const names = steps.map(({ side, at }) => `${side}${at.length}`)
    // The first two steps are not known well enough yet the first time.
    expect(names.slice(again + 2, again + 7)).toEqual(names.slice(2, 7))
    // It knows from before which steps are the long ones, also in the first step.
    for (let i = again; i + 1 < starts.length; i++) {
      const { at } = steps[i]!
      expect(Math.abs(at[1]! - (starts[i + 1]! - starts[i]!) / at.length)).toBeLessThanOrEqual(2)
    }
    // The burst ends with its step when the clock stops.
    expect(steps[again - 1]!.at.at(-1)!).toBeLessThan(9000)
  })

  test.each([0.25, 0.5])('has the right steps after Play is switched off and soon on again, with a swing of %d', (swing) => {
    const settings = { burst: 1, maxTimes: 8, 'clock.swing': swing }
    const play = (stop: number, pause: number) => {
      const start = roundUp((stop + pause) * 48000)
      const outputs = run(settings, start + blocks(300), { patch: 'clocked', changes: [playAt(120), stopAt(stop), playAt(120, stop + pause)] })
      const starts = findOpened(outputs[2]!).filter((place) => place > start)
      const opened = [...findOpened(outputs[0]!), ...findOpened(outputs[1]!)].sort((a, b) => a - b)
      return starts.slice(0, 6).map((place, i) => opened.filter((at) => at >= place && at < starts[i + 1]!).map((at) => at - place))
    }
    // Within an even and an odd step. After two seconds, it is a pause by its length alone.
    for (const stop of [0.95, 1.075]) {
      const expected = play(stop, 2)
      for (const pause of [0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 1]) {
        const steps = play(stop, pause)
        expect(steps.map((places) => places.length), `${stop}, ${pause}`).toEqual(expected.map((places) => places.length))
        // The lengths that it knows can differ by a sample.
        steps.forEach((places, i) => places.forEach((place, k) => expect(Math.abs(place - expected[i]![k]!), `${stop}, ${pause}, step ${i}`).toBeLessThanOrEqual(2)))
      }
    }
  })

  test('is not disturbed by Play if its clock does not follow it', () => {
    const length = blocks(700)
    // The steps of a rate that is no whole number of samples differ by one.
    const places = count(29, (i) => Math.ceil(Math.floor(i / 2) * 6000.7 + (i % 2) * 4500.3))
    const clock = gates(length, places)
    for (const start of count(20, (i) => blocks(300 + 7 * i))) {
      const changes = [playAt(120), stopAt((start - blocks(5)) / 48000), playAt(120, start / 48000)]
      // The reset comes with every fifth gate, or from what does follow Play.
      for (const resets of [places.filter((_, i) => i % 5 === 0), [start + 1]]) {
        const options = { clock, reset: gates(length, resets) }
        expect(run({ burst: 1, maxTimes: 8 }, length, { ...options, changes }), `${start}`).toEqual(run({ burst: 1, maxTimes: 8 }, length, options))
      }
    }
  })

  // It stops, goes on, gets slower and faster, and ends with gates of any distance.
  const uneven = (() => {
    const steps = [...count(8, () => 1000), 20000, ...count(8, () => 1000), ...count(8, () => 4000), ...count(12, () => 600), ...count(60, (i) => 40 + ((i * 7919) % 1700))]
    const places = [0]
    for (const step of steps) places.push(places.at(-1)! + step)
    const length = roundUp(places.at(-1)! + 3000)
    return { places, length, clock: gates(length, places) }
  })()

  test('no burst goes on into the next step, and no gate is lost, with an uneven clock', () => {
    const { places, length } = uneven
    for (const [bend, chance, open, burst] of [[0, 1, 5, 1], [1, 1, 1, 1], [-1, 0, 5, 1], [0.5, 0.5, 1, 1], [0, 1, 1, 0.5]] as const) {
      const outputs = run({ chance, burst, maxTimes: 8, bend, seed: 7 }, length, { clock: gates(length, places, open) })
      const steps = readSteps(outputs, places)
      steps.forEach(({ side, at }, i) => {
        // A sample later if a burst was still open on the same side.
        expect(at[0]!, `step ${i}`).toBeWithin(0, 2)
        if (at[0] === 1) expect(steps[i - 1]!.side).toBe(side)
        expect(at.length).toBeLessThanOrEqual(8)
        // The other side is closed from the first sample of the step on.
        const other = outputs[side === 'a' ? 1 : 0]!
        expect(getPeak(other.subarray(places[i]!, places[i + 1]))).toBe(0)
      })
      // The burst before the pause ends after the length that was expected.
      expect(steps[8]!.at.at(-1)!).toBeLessThan(1000)
      expect(steps[9]!.at.at(-1)!).toBeLessThan(1000)
    }
  })

  test('mixes plain gates and bursts without changing the plain ones', () => {
    const { places, length, clock } = uneven
    const outputs = run({ chance: 1, burst: 0.5, maxTimes: 8 }, length, { clock })
    const steps = readSteps(outputs, places)
    const plain = steps.flatMap(({ at }, i) => (at.length === 1 && at[0] === 0 ? [i] : []))
    expect(plain.length).toBeWithin(20, 80)
    // Some are bursts that did not get far, so only those that are closed again after five samples are plain ones.
    const exact = plain.filter((i) => getPeak(outputs[0]!.subarray(places[i]!, places[i]! + 5)) === 1 && outputs[0]![places[i]! + 5] === 0)
    expect(exact.length).toBeGreaterThan(20)
    const late = steps.filter(({ at }) => at[0] === 1)
    expect(late.length).toBeLessThan(steps.length / 3)
  })

  test.each([2, 3, 4, 16, 31, 32, 33.4, 48, 100.7, 200])('loses no gate of a clock with one every %d samples', (step) => {
    const length = blocks(1000)
    const places = count(Math.floor(length / step), (i) => Math.ceil(i * step))
    for (const bend of [-1, 0, 1]) {
      const steps = readSteps(run({ chance: 1, burst: 1, maxTimes: 8, bend }, length, { clock: gates(length, places, 1) }), places)
      expect(steps.every(({ at }) => at[0] === 0)).toBe(true)
      const most = Math.max(...steps.map(({ at }) => at.length))
      expect(most).toBe(Math.max(1, Math.min(8, Math.floor(Math.ceil(step) / 16))))
    }
  })

  test('is only open or closed, on one side at a time, whatever a patch sets with every sample', () => {
    const { places, length, clock } = uneven
    const steps = readSteps(run({}, length, { patch: 'wild', clock, reset: gates(length, [9000, 30000]) }), places)
    expect(new Set(steps.map(({ side }) => side)).size).toBe(2)
    expect(Math.max(...steps.map(({ at }) => at.length))).toBeWithin(2, 9)
  })

  test('gets over NaN in its knobs and its inputs', () => {
    const { places, length, clock } = createEven(60)
    const settings = { chance: 0.5, burst: 0.5, maxTimes: 8, loop: 4 }
    const plain = run(settings, length, { clock })
    const isBroken = new Float32Array(length).fill(1, 9000, 12500)
    const steps = describeSteps(run({}, length, { patch: 'broken', clock, reset: isBroken }), places)
    // Each gate still goes to one side. After that, it repeats four steps again.
    for (let i = 17; i < 60; i++) expect(steps[i]).toBe(steps[i - 4]!)
    expect(steps.slice(0, 9)).toEqual(describeSteps(plain, places).slice(0, 9))
    // NaN is a closed gate, and no reset.
    const holes = clock.map((value) => (value > 0 ? value : NaN))
    expect(run(settings, length, { clock: holes, reset: new Float32Array(length).fill(NaN) })).toEqual(plain)
  })

  test('plays on bit for bit when its patch is swapped for itself', () => {
    const { clock, length } = uneven
    const options = { clock, reset: gates(length, [5000, 41000]) }
    for (const loop of [0, 5]) {
      const settings = { chance: 0.5, burst: 0.7, maxTimes: 8, bend: 0.5, loop }
      const plain = run(settings, length, options)
      for (const swapAt of [1, 100, 101, 330, 500]) expect(run(settings, length, { ...options, swapAt }), `block ${swapAt}`).toEqual(plain)
    }
  })
})

describe('the shift register', () => {
  const { code } = standardMachines.get('Shift Register')!
  const sources = new Map(['Clock', 'Shift Register'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    return patch!
  }
  const patches = {
    single: build(`
      const loop = useMachine('Shift Register');
      const { value, gate } = loop({ clock: in[0], reset: in[1] });
      out[0] = value; out[1] = gate;`),
    pair: build(`
      const loop = useMachine('Shift Register');
      const other = useMachine('Shift Register');
      out[0] = loop({ clock: in[0] }).value; out[1] = other({ clock: in[0] }).value;`),
    // The length and the chance change with every sample.
    wild: build(`
      const loop = useMachine('Shift Register');
      const { value, gate } = loop({ clock: in[0], length: 16 + 40 * noise(), chance: 0.5 + noise() });
      out[0] = value; out[1] = gate;`),
    withClock: build(`
      const clock = useMachine('Clock');
      const loop = useMachine('Shift Register');
      const { gate, reset } = clock();
      const steps = loop({ clock: gate, reset });
      out[0] = steps.value; out[1] = steps.gate;`),
  }

  type Settings = Record<string, number>
  interface Options {
    reset?: Float32Array
    changes?: Change[]
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
  }

  /** What the two outputs give. The params have the name of their instance in front. */
  const run = (settings: Settings, clock: Float32Array, { reset = new Float32Array(clock.length), changes = [], knobs = [], patch = 'single' }: Options = {}) => {
    const { bytes, params, ...rest } = patches[patch]
    const transport = new Transport(48000)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, applySettings(params, settings), transport)
    const outputs = [new Float64Array(clock.length), new Float64Array(clock.length)] as const
    let current = settings
    for (let i = 0; i < clock.length; i += blockSize) {
      for (const [seconds, change] of changes) if (Math.ceil((seconds * 48000) / blockSize) * blockSize === i) transport.set(change, i)
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of applySettings(params, current)) instance.setParam(id, value)
      }
      transport.moveTo(i)
      const inputs = rest.channels.inputs ? [clock, reset].map((input) => input.subarray(i, i + blockSize)) : []
      instance.process(inputs).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }

  const count = <T>(length: number, create: (i: number) => T) => Array.from({ length }, (_, i) => create(i))
  /** A clock with a step every 16 samples, open for the first half of each. */
  const createClock = (length: number) => Float32Array.from({ length: length * 16 }, (_, i) => (i % 16 < 8 ? 1 : 0))
  /** One value per step, from the samples in which it starts. */
  const getSteps = (samples: Float64Array) => count(samples.length / 16, (i) => samples[i * 16]!)
  const play = (settings: Settings, length: number, options?: Options) => run(settings, createClock(length), options).map(getSteps) as [number[], number[]]
  /** The newest bit of each step. */
  const getNewest = (values: readonly number[]) => values.map((value) => Number(value >= 0.5))

  test('is silent by itself, and shows the value and the gate', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 2, outputs: 0, cv: 2, scopes: 2 })
    expect(inputPorts).toEqual(single('clock', 'reset'))
    expect(outputPorts).toEqual(single('value', 'gate'))
    expect(params.map(({ name }) => name)).toEqual(['length', 'chance', 'seed', 'view'])
  })

  test('repeats to the bit at a chance of 0, for every length', () => {
    for (let length = 1; length <= 32; length++) {
      const [values, gates] = play({ 'loop.length': length, 'loop.chance': 0, 'loop.seed': 7 }, 160)
      // The value also has older bits, which take up to 32 steps to be those of the loop.
      values.slice(32 + length).forEach((value, i) => expect(value, `length ${length}`).toBe(values[32 + i]!))
      gates.slice(length).forEach((gate, i) => expect(gate, `length ${length}`).toBe(gates[i]!))
      if (length > 1) expect(new Set(gates).size, `length ${length}`).toBe(2)
    }
  })

  test('changes about as often as the chance says', () => {
    for (const chance of [0, 0.05, 0.2, 0.5, 1]) {
      const newest = getNewest(play({ 'loop.length': 8, 'loop.chance': chance }, 8000)[0])
      const flips = newest.slice(8).filter((bit, i) => bit !== newest[i]).length / (newest.length - 8)
      if (chance === 0 || chance === 1) expect(flips).toBe(chance)
      else expect(Math.abs(flips - chance), `chance ${chance}`).toBeLessThan(0.025)
    }
  })

  test('keeps its value between the steps, and opens the gate only while the clock is', () => {
    const clock = createClock(200)
    const [value, gate] = run({ 'loop.chance': 0.5 }, clock)
    let opened = 0
    for (let i = 0; i < clock.length; i++) {
      const start = i - (i % 16)
      expect(value[i]).toBe(value[start]!)
      expect(gate[i]).toBe(clock[i] ? gate[start]! : 0)
      if (i === start) opened += gate[i]!
    }
    expect(opened).toBeGreaterThan(60)
    expect(opened).toBeLessThan(140)
  })

  test('has low and high values while the gate is open', () => {
    const [values, gates] = play({ 'loop.length': 16, 'loop.chance': 0.5 }, 4000)
    const open = values.filter((_, i) => gates[i])
    expect(Math.abs(open.filter((value) => value < 0.5).length / open.length - 0.5)).toBeLessThan(0.05)
    expect(Math.min(...open)).toBeLessThan(0.02)
    expect(Math.max(...open)).toBeGreaterThan(0.98)
  })

  test('goes on when the length changes while it plays', () => {
    const [before] = play({ 'loop.length': 16, 'loop.chance': 0 }, 200)
    // A block has 8 steps. The change comes with a step, whose bit is already that of the new length.
    const [values] = play({ 'loop.length': 16, 'loop.chance': 0 }, 200, { knobs: [[5, { 'loop.length': 5 }]] })
    expect(values.slice(0, 40)).toEqual(before.slice(0, 40))
    const newest = getNewest(values)
    for (let i = 40; i < 200; i++) expect(newest[i]).toBe(newest[i - 5]!)
    // Within a step, the gate stays as it is.
    const slow = Float32Array.from({ length: 40 * blockSize }, (_, i) => (i % (4 * blockSize) < 3 * blockSize ? 1 : 0))
    const knobs = count(40, (i) => [i, { 'loop.length': 1 + ((i * 7) % 32) }] as const)
    const [value, gate] = run({ 'loop.chance': 0.5 }, slow, { knobs })
    for (let i = 0; i < slow.length; i++) {
      const start = i - (i % (4 * blockSize))
      expect(value[i]).toBe(value[start]!)
      expect(gate[i]).toBe(slow[i] ? gate[start]! : 0)
    }
  })

  test('stays within its range whatever a patch sets with every sample', () => {
    const [value, gate] = run({}, createClock(4000), { patch: 'wild' })
    expect(value.every((x) => x >= 0 && x < 1)).toBe(true)
    expect(gate.every((x) => x === 0 || x === 1)).toBe(true)
    expect(new Set(value).size).toBeGreaterThan(3000)
  })

  test.each([
    ['on the sample of the clock', 0, 1],
    ['between two steps', -5, 1],
    ['while the clock is open, for the next step', -12, 1],
    ['and only once if it stays open', -5, 200],
    ['also from a wave', 0, 0.001],
  ])('starts over with a reset %s', (_, offset, size) => {
    const reset = new Float32Array(160 * 16).fill(-1)
    // Within the loop of 12 steps, after 100 steps.
    if (size < 1) reset[100 * 16 + offset] = size
    else reset.fill(1, 100 * 16 + offset, 100 * 16 + offset + size)
    const settings = { 'loop.length': 12, 'loop.chance': 0 }
    const [plain, plainGates] = play(settings, 160)
    const [values, gates] = play(settings, 160, { reset })
    expect(values.slice(0, 100)).toEqual(plain.slice(0, 100))
    // The loop starts with step 96, and not with step 100.
    expect(plain[100]).not.toBe(plain[96]!)
    expect(values.slice(100)).toEqual(plain.slice(96, 156))
    expect(gates.slice(100)).toEqual(plainGates.slice(96, 156))
  })

  test('keeps what chance has made of the loop after a reset', () => {
    const reset = new Float32Array(200 * 16)
    reset[133 * 16] = 1
    const [values] = play({ 'loop.length': 8, 'loop.chance': 0.5 }, 200, { reset, knobs: [[10, { 'loop.chance': 0 }]] })
    // Locked from step 80 on, and settled 32 steps later.
    expect(values.slice(133, 141)).toEqual(values.slice(120, 128))
    expect(values.slice(133, 141)).not.toEqual(play({ 'loop.length': 8, 'loop.chance': 0 }, 200)[0].slice(120, 128))
  })

  test('moves on with a clock at audio rate', () => {
    const settings = { 'loop.length': 16, 'loop.chance': 0 }
    const [slow, slowGates] = play(settings, 1024)
    const [value, gate] = run(settings, Float32Array.from({ length: 2048 }, (_, i) => (i % 2 ? 0 : 1)))
    expect(count(1024, (i) => value[2 * i]!)).toEqual(slow)
    expect(count(1024, (i) => gate[2 * i]!)).toEqual(slowGates)
    expect(count(1024, (i) => gate[2 * i + 1]!).every((x) => x === 0)).toBe(true)
  })

  test('takes a wave from -1 to 1 as a clock, which is open above 0', () => {
    const settings = { 'loop.length': 16, 'loop.chance': 0 }
    const wave = Float32Array.from({ length: 64 * 100 }, (_, i) => Math.sin((2 * Math.PI * (i - 0.5)) / 100))
    const [value, gate] = run(settings, wave)
    const [slow, slowGates] = play(settings, 64)
    // The first sample is just below 0.
    expect(value[0]).toBe(0)
    count(64, (i) => i).forEach((i) => {
      expect(value[i * 100 + 1]).toBe(slow[i]!)
      expect(value[i * 100 + 99]).toBe(slow[i]!)
      expect(gate[i * 100 + 25]).toBe(slowGates[i]!)
      expect(gate[i * 100 + 75]).toBe(0)
    })
  })

  test('two instances play the same with equal seeds until chance sets them apart, and otherwise not', () => {
    const [same, copy] = play({ 'loop.chance': 0, 'other.chance': 0 }, 200, { patch: 'pair' })
    expect(same).toEqual(copy)
    const [first, second] = play({ 'loop.chance': 0, 'other.chance': 0, 'other.seed': 1 }, 200, { patch: 'pair' })
    expect(first).toEqual(same)
    expect(second.filter((value, i) => value === first[i])).toEqual([])
    const [free, other] = play({ 'loop.chance': 0.5, 'other.chance': 0.5 }, 200, { patch: 'pair' })
    expect(free[0]).toBe(other[0]!)
    expect(free.slice(100).filter((value, i) => value === other[100 + i])).toEqual([])
  })

  test('starts anew with the next step when the seed changes', () => {
    const [values] = play({ 'loop.chance': 0 }, 80, { knobs: [[5, { 'loop.seed': 3 }]] })
    expect(values.slice(0, 40)).toEqual(play({ 'loop.chance': 0 }, 40)[0])
    expect(values.slice(40)).toEqual(play({ 'loop.chance': 0, 'loop.seed': 3 }, 40)[0])
  })

  test('plays a loop with the clock, which starts over with Play', () => {
    const settings = { 'loop.length': 8, 'loop.chance': 0 }
    // Stops within the 43rd step.
    const changes = [playAt(120), stopAt(5.3), playAt(120, 6)]
    const [value, gate] = run(settings, new Float32Array(7 * 48000), { patch: 'withClock', changes })
    const [steps, gates] = play(settings, 48)
    const at = (samples: Float64Array, seconds: number) => samples[Math.round(seconds * 48000)]!
    count(42, (i) => i).forEach((i) => {
      expect(at(value, i * 0.125 + 0.03)).toBe(steps[i]!)
      expect(at(gate, i * 0.125 + 0.03)).toBe(gates[i]!)
      expect(at(gate, i * 0.125 + 0.1)).toBe(0)
    })
    // It stands still while Play is off, and then goes back to the first step.
    expect(at(value, 5.9)).toBe(steps[42]!)
    expect(at(gate, 5.9)).toBe(0)
    count(8, (i) => i).forEach((i) => expect(at(value, 6 + i * 0.125 + 0.03)).toBe(steps[40 + i]!))
  })
})

/** Plays a sequencer with a clock and a reset of its own, one block after the other. */
function prepareSequencer(name: string, instance: string, outputs: string) {
  const sources = new Map(['Clock', name].map((machine) => [machine, standardMachines.get(machine)!.code]))
  const build = (inputs: string, before = '') => {
    const source = `const ${instance} = useMachine('${name}'); ${before} const played = ${instance}({ ${inputs} }); ${outputs}`
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    return patch!
  }
  const single = build('clock: in[0], reset: in[1]')

  type Settings = Record<string, string | number | readonly number[]>
  interface Options {
    reset?: Float32Array
    /** What else goes into the patch, from its third input on. */
    signals?: readonly Float32Array[]
    changes?: Change[]
    /** Which params to set while it plays, and from which block on. */
    knobs?: ReadonlyArray<readonly [block: number, settings: Settings]>
    patch?: typeof single
  }
  /** With a list for a row, or the names of the params without that of the instance. */
  const toValues = (params: readonly ParamInfo[], settings: Settings): ParamValues => {
    const plain = Object.entries(settings).filter((entry): entry is [string, string | number] => typeof entry[1] !== 'object')
    const values = new Map(applySettings(params, Object.fromEntries(plain.map(([key, value]) => [`${instance}.${key}`, value]))))
    for (const param of params) {
      const drawn = settings[param.name.slice(instance.length + 1)]
      if (typeof drawn === 'object') param.items!.forEach(({ id }, i) => values.set(id, drawn[i]!))
    }
    return [...values]
  }

  const run = (settings: Settings, clock: Float32Array, { reset = new Float32Array(clock.length), signals = [], changes = [], knobs = [], patch = single }: Options = {}) => {
    const { bytes, params, ...rest } = patch
    const transport = new Transport(48000)
    const playing = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, toValues(params, settings), transport)
    const samples = Array.from({ length: rest.channels.outputs }, () => new Float64Array(clock.length))
    let current = settings
    for (let i = 0; i < clock.length; i += blockSize) {
      for (const [seconds, change] of changes) if (Math.ceil((seconds * 48000) / blockSize) * blockSize === i) transport.set(change, i)
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(params, current)) playing.setParam(id, value)
      }
      transport.moveTo(i)
      const inputs = [clock, reset, ...signals].slice(0, rest.channels.inputs).map((input) => input.subarray(i, i + blockSize))
      playing.process(inputs).forEach((output, channel) => samples[channel]!.set(output, i))
    }
    return samples
  }

  /** A clock with a step every 16 samples, open for the first half of each. A block has 8 steps. */
  const createClock = (length: number) => Float32Array.from({ length: length * 16 }, (_, i) => (i % 16 < 8 ? 1 : 0))
  /** What each output gives at the start of each step. */
  const play = (settings: Settings, length: number, options?: Options) =>
    run(settings, createClock(length), options).map((samples) => Array.from({ length }, (_, i) => samples[i * 16]!))
  /** What the page marks after each block of 8 steps: the step of each row. */
  const showSteps = (settings: Settings, blocks: number) => {
    const { bytes, params, channels } = single
    const buffer = createScopeBuffer(channels.scopes ?? 0, channels.playheads)
    const playing = new WasmPatch({ module: new WebAssembly.Module(bytes), channels }, 48000, blockSize, toValues(params, settings), null, buffer)
    const reader = new ScopeReader(buffer)
    const clock = createClock(8)
    return Array.from({ length: blocks }, () => {
      playing.process([clock, new Float32Array(blockSize)])
      return Array.from({ length: channels.playheads! }, (_, i) => reader.readPlayhead(i))
    })
  }
  return { build, run, play, createClock, showSteps }
}

/** Forward, backward, back and forth, and random. */
const directions = [0, 1, 2, 3]

/** The steps that a sequencer plays from a reset on, counted from 0. */
const orders: Array<[direction: number, length: number, steps: number[]]> = [
  [0, 5, [0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 0, 1]],
  [1, 5, [0, 4, 3, 2, 1, 0, 4, 3, 2, 1, 0, 4]],
  [2, 5, [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3]],
  [2, 2, [0, 1, 0, 1, 0, 1]],
  ...directions.map((direction): [number, number, number[]] => [direction, 1, [0, 0, 0, 0]]),
]

/** Resets that all have to make step 100 the first one again. */
const resets: Array<[title: string, offset: number, size: number]> = [
  ['on the sample of the clock', 0, 1],
  ['between two steps', -5, 1],
  ['while the clock is open, for the next step', -12, 1],
  ['and only once if it stays open', -5, 200],
]
const createReset = (offset: number, size: number) => new Float32Array(160 * 16).fill(-1).fill(1, 100 * 16 + offset, 100 * 16 + offset + size)

describe('the step sequencer', () => {
  const { build, run, play, createClock, showSteps } = prepareSequencer('Step Sequencer', 'sequencer', 'out[0] = played.value;')
  /** A height for each slider that tells which one it is. */
  const steps = Array.from({ length: 16 }, (_, i) => i / 16)
  const playSteps = (settings: Parameters<typeof play>[0], length: number, options?: Parameters<typeof play>[2]) =>
    play({ steps, ...settings }, length, options)[0]!.map((value) => value * 16)

  test('is silent by itself, and shows the value', () => {
    const { patch } = compile(standardMachines.get('Step Sequencer')!.code, standardLibs)
    expect(patch!.channels).toEqual({ inputs: 2, outputs: 0, cv: 1, scopes: 1, playheads: 1 })
    expect(patch!.inputPorts).toEqual(single('clock', 'reset'))
    expect(patch!.outputPorts).toEqual(single('value'))
    expect(patch!.params.map(({ name }) => name)).toEqual(['steps', 'length', 'order', 'view'])
  })

  test.each(orders)('plays the steps in direction %d with a length of %d', (direction, length, expected) => {
    expect(playSteps({ order: direction, length }, 16).slice(0, expected.length)).toEqual(expected)
  })

  test('marks the slider that plays', () => {
    expect(showSteps({}, 4)).toEqual([[7], [15], [7], [15]])
    expect(showSteps({ length: 5 }, 4)).toEqual([[2], [0], [3], [1]])
    expect(showSteps({ order: 1 }, 2)).toEqual([[9], [1]])
  })

  test('plays all 16 steps', () => {
    const all = steps.map((_, i) => i)
    expect(playSteps({}, 32)).toEqual([...all, ...all])
    expect(playSteps({ order: 2 }, 32)).toEqual([...all, ...all.slice(1, -1).reverse(), 0, 1])
  })

  test('picks each step about as often at random, always in the same order', () => {
    const played = playSteps({ order: 3, length: 6 }, 6000)
    expect(played[0]).toBe(0)
    for (let step = 0; step < 6; step++) expect(Math.abs(played.filter((value) => value === step).length / 1000 - 1), `${step}`).toBeLessThan(0.15)
    expect(new Set(played).size).toBe(6)
    expect(playSteps({ order: 3, length: 6 }, 6000)).toEqual(played)
  })

  test('stands on the first step until the clock comes, and keeps the value between the steps', () => {
    const clock = new Float32Array(1280)
    clock.set(createClock(40), 640)
    const [value] = run({ steps: steps.map((x) => x + 1 / 32) }, clock)
    value!.forEach((x, i) => expect(x, `${i}`).toBe((i < 640 ? 0 : Math.floor((i - 640) / 16) % 16) / 16 + 1 / 32))
  })

  test.each(resets)('starts over with a reset %s', (_, offset, size) => {
    for (const direction of directions) {
      const plain = playSteps({ order: direction, length: 7 }, 160)
      const played = playSteps({ order: direction, length: 7 }, 160, { reset: createReset(offset, size) })
      expect(played.slice(0, 100), `${direction}`).toEqual(plain.slice(0, 100))
      expect(played.slice(100), `${direction}`).toEqual(plain.slice(0, 60))
    }
  })

  test('changes the length and the direction with the next step, and is back in place after a detour', () => {
    // A step takes four blocks.
    const clock = Float32Array.from({ length: 64 * blockSize }, (_, i) => (i % (4 * blockSize) < 2 * blockSize ? 1 : 0))
    const [plain] = run({ steps }, clock)
    const [value] = run({ steps }, clock, { knobs: [[9, { length: 2 }], [17, { length: 16, order: 1 }], [25, { order: 0 }]] })
    const heard = Array.from({ length: 16 }, (_, step) => value!.subarray(step * 4 * blockSize, (step + 1) * 4 * blockSize))
    for (const [step, samples] of heard.entries()) expect(new Set(samples).size, `${step}`).toBe(1)
    expect(heard.map((samples) => samples[0]! * 16)).toEqual([0, 1, 2, 1, 0, 11, 10, 7, 8, 9, 10, 11, 12, 13, 14, 15])
    expect(value!.subarray(28 * blockSize)).toEqual(plain!.subarray(28 * blockSize))
  })

  test('follows a slider at once while its step plays', () => {
    const [value] = run({ steps: 0.25 }, new Float32Array(4 * blockSize).fill(1), { knobs: [[2, { steps: 0.75 }]] })
    expect(value).toEqual(Float64Array.from({ length: 4 * blockSize }, (_, i) => (i < 2 * blockSize ? 0.25 : 0.75)))
  })

  test('stays within its range whatever a patch sets with every sample', () => {
    const patch = build('clock: in[0], length: 40 * noise()')
    for (const direction of directions) {
      const [value] = run({ steps, order: direction }, createClock(2000), { patch })
      expect(value!.every((x) => steps.includes(x)), `${direction}`).toBe(true)
      expect(new Set(value).size, `${direction}`).toBe(16)
    }
  })

  test('goes on after a length that is NaN', () => {
    const patch = build('clock: in[0], length: 4 + (in[1] > 0 ? 0 / (in[1] - 1) : 0)')
    const broken = new Float32Array(32 * 16).fill(1, 5 * 16, 9 * 16)
    expect(playSteps({}, 32, { patch, reset: broken }).slice(10)).toEqual(Array.from({ length: 22 }, (_, i) => (i + 10) % 4))
  })

  test('moves on with a clock at audio rate', () => {
    const [value] = run({ steps, length: 5 }, Float32Array.from({ length: 1024 }, (_, i) => (i % 2 ? 0 : 1)))
    value!.forEach((x, i) => expect(x, `${i}`).toBe((Math.floor(i / 2) % 5) / 16))
  })

  test('starts over with Play, with the clock', () => {
    const patch = build('clock: ticks.gate, reset: ticks.reset', "const clock = useMachine('Clock'); const ticks = clock();")
    const [value] = run({ steps }, new Float32Array(Math.ceil((3 * 48000) / blockSize) * blockSize), { patch, changes: [playAt(120), stopAt(1.3), playAt(120, 2)] })
    const at = (seconds: number) => value![Math.round(seconds * 48000)]! * 16
    for (let i = 0; i < 10; i++) expect(at(i * 0.125 + 0.03)).toBe(i)
    expect(at(1.9)).toBe(10)
    for (let i = 0; i < 7; i++) expect(at(2 + i * 0.125 + 0.03)).toBe(i)
  })
})

describe('the gate sequencer', () => {
  const letters = ['A', 'B', 'C', 'D']
  const { build, run, play, createClock, showSteps } = prepareSequencer('Gate Sequencer', 'sequencer', letters.map((letter, i) => `out[${i}] = played.gate${letter};`).join(' '))
  const createRow = (...on: number[]) => Array.from({ length: 16 }, (_, i) => Number(on.includes(i)))
  const rows = { rowA: createRow(0), rowB: createRow(1, 2), rowC: createRow(3), rowD: createRow(0, 4, 15) }
  const turnAll = (direction: number) => Object.fromEntries(letters.map((letter) => [`order${letter}`, direction]))
  /** Which step a row plays, found with a single toggle that is on. */
  const findSteps = (settings: Parameters<typeof play>[0], length: number, options?: Parameters<typeof play>[2]) => {
    const found = Array.from({ length }, () => [] as number[])
    for (let step = 0; step < 16; step++) play({ rowA: createRow(step), ...settings }, length, options)[0]!.forEach((gate, i) => gate && found[i]!.push(step))
    return found.map((list) => (expect(list).toHaveLength(1), list[0]!))
  }

  test('is silent by itself, with a gate for each row', () => {
    const { patch } = compile(standardMachines.get('Gate Sequencer')!.code, standardLibs)
    expect(patch!.channels).toEqual({ inputs: 2, outputs: 0, cv: 4, playheads: 4 })
    expect(patch!.inputPorts).toEqual(single('clock', 'reset'))
    expect(patch!.outputPorts).toEqual(single('gateA', 'gateB', 'gateC', 'gateD'))
  })

  test.each(orders)('plays the steps in direction %d with a length of %d', (direction, length, expected) => {
    expect(findSteps({ orderA: direction, lengthA: length }, 16).slice(0, expected.length)).toEqual(expected)
  })

  test('plays each row with its own length', () => {
    const lengths = [3, 5, 7, 16]
    const played = play({ ...rows, lengthA: 3, lengthB: 5, lengthC: 7, lengthD: 16 }, 240)
    Object.values(rows).forEach((row, i) => expect(played[i]).toEqual(Array.from({ length: 240 }, (_, step) => row[step % lengths[i]!]!)))
  })

  test('marks the toggle that plays in each row, also one that is off', () => {
    expect(showSteps({ ...rows, lengthA: 3, lengthB: 5, orderC: 1 }, 2)).toEqual([[1, 2, 9, 7], [0, 0, 1, 15]])
  })

  test('plays each row in its own direction', () => {
    const steps = createRow(1)
    const played = play({ rowA: steps, rowB: steps, rowC: steps, lengthA: 5, lengthB: 5, lengthC: 5, orderB: 1, orderC: 2 }, 16)
    const findHits = (gates: readonly number[]) => [...gates.keys()].filter((i) => gates[i])
    expect(played.slice(0, 3).map(findHits)).toEqual([[1, 6, 11], [4, 9, 14], [1, 7, 9, 15]])
  })

  test('takes a signal for a direction, with the next gate', () => {
    const patch = build('clock: in[0], orderA: in[1]')
    const turned = new Float32Array(32 * 16).fill(1, 8 * 16 + 3, 16 * 16 + 3)
    const settings = { rowA: createRow(0, 3, 4), lengthA: 7 }
    const [forward, backward] = [0, 1].map((orderA) => play({ ...settings, orderA }, 32)[0]!)
    expect(play(settings, 32, { patch, reset: turned })[0]).toEqual(forward!.map((gate, i) => (i > 8 && i <= 16 ? backward![i]! : gate)))
  })

  test('opens for as long as the clock, also for two hits in a row', () => {
    const clock = createClock(64)
    const [all, none, alternating] = run({ rowA: 1, rowB: 0, rowC: [...createRow(0, 2, 4, 6, 8, 10, 12, 14)] }, clock)
    expect(all).toEqual(Float64Array.from(clock))
    expect(none!.every((gate) => gate === 0)).toBe(true)
    expect(alternating).toEqual(Float64Array.from(clock, (gate, i) => (Math.floor(i / 16) % 2 ? 0 : gate)))
  })

  test.each(resets)('starts all rows over with a reset %s', (_, offset, size) => {
    for (const direction of directions) {
      const settings = { ...rows, lengthA: 3, lengthB: 5, lengthC: 7, ...turnAll(direction) }
      const plain = play(settings, 160)
      play(settings, 160, { reset: createReset(offset, size) }).forEach((played, i) => {
        expect(played.slice(0, 100), `${direction}`).toEqual(plain[i]!.slice(0, 100))
        expect(played.slice(100), `${direction}`).toEqual(plain[i]!.slice(0, 60))
      })
    }
  })

  test('neither opens nor closes within a step when anything is turned', () => {
    const clock = Float32Array.from({ length: 80 * blockSize }, (_, i) => (i % (4 * blockSize) < 3 * blockSize ? 1 : 0))
    const knobs = Array.from({ length: 80 }, (_, i) => [i, {
      rowA: createRow(i % 16, (i * 5) % 16, (i * 7) % 16), rowB: i % 2, lengthA: 1 + ((i * 7) % 16), orderA: directions[i % 4]!,
    }] as const)
    const played = run({ ...rows, rowB: 0 }, clock, { knobs })
    for (const gate of played) gate.forEach((value, i) => expect(value).toBe(clock[i] ? gate[i - (i % (4 * blockSize))]! : 0))
    expect(new Set(played[0]).size).toBe(2)
  })

  test('has its rows in step again after a detour of one of them', () => {
    const [a, b] = play({ rowA: createRow(0, 3, 7), rowB: createRow(0, 3, 7) }, 160, { knobs: [[4, { lengthA: 5 }], [9, { lengthA: 16 }]] })
    expect(a!.slice(32, 72)).not.toEqual(b!.slice(32, 72))
    expect(a!.slice(72)).toEqual(b!.slice(72))
  })

  test('gives nothing but gates whatever a patch sets with every sample, also with NaN', () => {
    const patch = build('clock: in[0], lengthA: 40 * noise(), lengthB: 4 + (in[1] > 0 ? 0 / (in[1] - 1) : 0)')
    const broken = new Float32Array(2000 * 16).fill(1, 5 * 16, 9 * 16)
    for (const direction of directions) {
      const played = run({ ...rows, rowA: createRow(0, 5, 10), ...turnAll(direction) }, createClock(2000), { patch, reset: broken })
      for (const gate of played) expect(gate.every((value) => value === 0 || value === 1), `${direction}`).toBe(true)
      expect(played[1]!.subarray(160)).toEqual(run({ ...rows, lengthB: 4, ...turnAll(direction) }, createClock(2000))[1]!.subarray(160))
    }
  })

  test('changes on the same sample as the step sequencer, in the same order', () => {
    const sources = new Map(['Clock', 'Gate Sequencer', 'Step Sequencer'].map((name) => [name, standardMachines.get(name)!.code]))
    const source = `
      const clock = useMachine('Clock');
      const values = useMachine('Step Sequencer');
      const gates = useMachine('Gate Sequencer');
      const { gate, reset } = clock();
      out[0] = values({ clock: gate, reset }).value; out[1] = gates({ clock: gate, reset }).gateA;`
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, params, ...rest } = patch!
    const module = new WebAssembly.Module(bytes)
    for (const direction of directions) {
      const transport = new Transport(48000)
      transport.set({ tempo: 120, isPlaying: true }, 0)
      const values = new Map(applySettings(params, { 'values.order': direction, 'gates.orderA': direction, 'values.length': 7, 'gates.lengthA': 7, 'gates.rowA': 1 }))
      params.find(({ name }) => name === 'values.steps')!.items!.forEach(({ id }, i) => values.set(id, (i + 1) / 16))
      const instance = new WasmPatch({ module, ...rest }, 48000, blockSize, [...values], transport)
      const [value, gate] = [new Float64Array(750 * blockSize), new Float64Array(750 * blockSize)]
      for (let i = 0; i < value.length; i += blockSize) {
        transport.moveTo(i)
        instance.process([]).forEach((output, channel) => [value, gate][channel]!.set(output, i))
      }
      const opened = [...gate.keys()].filter((i) => gate[i]! > (gate[i - 1] ?? 0))
      const changed = [...value.keys()].filter((i) => i > 0 && value[i] !== value[i - 1])
      expect(opened).toHaveLength(16)
      expect(changed.length, `${direction}`).toBeGreaterThan(8)
      for (const i of changed) expect(opened, `${direction}`).toContain(i)
    }
  })
})
describe('the Euclidean machine', () => {
  const letters = ['A', 'B', 'C', 'D']
  const { build, run, play, createClock } = prepareSequencer('Euclidean', 'rhythm', letters.map((letter, i) => `out[${i}] = played.gate${letter};`).join(' '))
  const describeSteps = (gates: readonly number[]) => gates.map((gate) => (gate ? 'x' : '.')).join('')
  const setRow = (letter: string, hits: number, length: number, shift = 0) => ({ [`hits${letter}`]: hits, [`length${letter}`]: length, [`shift${letter}`]: shift })
  const drifting = { ...setRow('A', 2, 3), ...setRow('B', 3, 5, 1), ...setRow('C', 4, 7), ...setRow('D', 5, 16, 3) }

  test('is silent by itself, with a gate for each row', () => {
    const { patch } = compile(standardMachines.get('Euclidean')!.code, standardLibs)
    expect(patch!.channels).toEqual({ inputs: 2, outputs: 0, cv: 4, scopes: 4 })
    expect(patch!.inputPorts).toEqual(single('clock', 'reset'))
    expect(patch!.outputPorts).toEqual(single('gateA', 'gateB', 'gateC', 'gateD'))
  })

  test.each<[hits: number, length: number, shift: number, expected: string]>([
    [3, 8, 0, 'x..x..x.'],
    [5, 8, 0, 'x.x.xx.x'],
    [4, 16, 0, 'x...x...x...x...'],
    [5, 16, 0, 'x...x..x..x..x..'],
    [7, 16, 0, 'x..x.x.x..x.x.x.'],
    [3, 8, 1, '.x..x..x'],
    [3, 8, 2, 'x.x..x..'],
    [2, 16, 4, '....x.......x...'],
    // The shift goes round.
    [3, 8, 8, 'x..x..x.'],
    [3, 8, 15, '..x..x.x'],
    [1, 16, 15, '...............x'],
    [0, 8, 0, '........'],
    [8, 8, 0, 'xxxxxxxx'],
    [16, 8, 3, 'xxxxxxxx'],
    [0, 1, 0, '.'],
    [1, 1, 15, 'x'],
    [16, 16, 0, 'xxxxxxxxxxxxxxxx'],
  ])('plays %d hits in %d steps, %d later, as %s in each row', (hits, length, shift, expected) => {
    const settings = Object.assign({}, ...letters.map((letter) => setRow(letter, hits, length, shift)))
    for (const gates of play(settings, 48)) expect(describeSteps(gates)).toBe(expected.repeat(48).slice(0, 48))
  })

  test('plays each row by itself, so that different lengths drift apart', () => {
    const [a, b] = play({ ...setRow('A', 2, 3), ...setRow('B', 2, 5, 1) }, 240)
    expect(describeSteps(a!)).toBe('x.x'.repeat(80))
    expect(describeSteps(b!)).toBe('.x..x'.repeat(48))
  })

  test('opens for as long as the clock, also for two hits in a row', () => {
    const clock = createClock(64)
    const [all, none] = run({ ...setRow('A', 16, 16), ...setRow('B', 0, 16) }, clock)
    expect(all).toEqual(Float64Array.from(clock))
    expect(none!.every((gate) => gate === 0)).toBe(true)
  })

  test.each(resets)('starts all rows over with a reset %s', (_, offset, size) => {
    const plain = play(drifting, 160)
    play(drifting, 160, { reset: createReset(offset, size) }).forEach((played, i) => {
      expect(played.slice(0, 100)).toEqual(plain[i]!.slice(0, 100))
      expect(played.slice(100)).toEqual(plain[i]!.slice(0, 60))
    })
  })

  test('neither opens nor closes within a step when anything is turned', () => {
    const clock = Float32Array.from({ length: 80 * blockSize }, (_, i) => (i % (4 * blockSize) < 3 * blockSize ? 1 : 0))
    const knobs = Array.from({ length: 80 }, (_, i) => [i, { ...setRow('A', (i * 5) % 17, 1 + ((i * 7) % 16), i % 16), hitsB: i % 2 ? 16 : 0 }] as const)
    const played = run(drifting, clock, { knobs })
    for (const gate of played) gate.forEach((value, i) => expect(value).toBe(clock[i] ? gate[i - (i % (4 * blockSize))]! : 0))
    expect(new Set(played[0]).size).toBe(2)
  })

  test('takes signals for the hits, the length and the shift, with the next gate', () => {
    const turned = new Float32Array(32 * 16).fill(1, 8 * 16 + 3, 16 * 16 + 3)
    const [plain] = play(setRow('A', 3, 8), 32)
    for (const [name, before, after] of [['hits', 3, 5], ['length', 8, 7], ['shift', 0, 2]] as const) {
      const patch = build(`clock: in[0], ${name}A: in[1] > 0 ? ${after} : ${before}`)
      const [changed] = play({ ...setRow('A', 3, 8), [`${name}A`]: after }, 32)
      expect(changed, name).not.toEqual(plain)
      expect(play(setRow('A', 3, 8), 32, { patch, reset: turned })[0], name).toEqual(plain!.map((gate, i) => (i > 8 && i <= 16 ? changed![i]! : gate)))
    }
  })

  test('has its rows in step again after a detour of one of them', () => {
    const [a, b] = play({ ...setRow('A', 7, 16), ...setRow('B', 7, 16) }, 160, { knobs: [[4, setRow('A', 4, 5, 2)], [9, setRow('A', 7, 16)]] })
    expect(a!.slice(32, 72)).not.toEqual(b!.slice(32, 72))
    expect(a!.slice(72)).toEqual(b!.slice(72))
  })

  test('gives nothing but gates whatever a patch sets with every sample, and goes on after NaN', () => {
    const patch = build('clock: in[0], hitsA: 40 * noise(), lengthA: 40 * noise(), shiftA: 40 * noise(), hitsB: 3 + bad, lengthC: 7 + bad, shiftD: 3 + bad', 'const bad = in[1] > 0 ? 0 / (in[1] - 1) : 0;')
    const broken = new Float32Array(2000 * 16).fill(1, 5 * 16, 9 * 16)
    const played = run(drifting, createClock(2000), { patch, reset: broken })
    const plain = run(drifting, createClock(2000))
    for (const gate of played) expect(gate.every((value) => value === 0 || value === 1)).toBe(true)
    expect(new Set(played[0]).size).toBe(2)
    for (const i of [1, 2, 3]) expect(played[i]!.subarray(160)).toEqual(plain[i]!.subarray(160))
  })

  test('plays on the same samples as a gate sequencer with the same pattern', () => {
    const sources = new Map(['Clock', 'Divider', 'Euclidean', 'Gate Sequencer'].map((name) => [name, standardMachines.get(name)!.code]))
    // Both start over in the middle of their patterns.
    const source = `
      const clock = useMachine('Clock');
      const divider = useMachine('Divider');
      const even = useMachine('Euclidean');
      const drawn = useMachine('Gate Sequencer');
      const { gate, reset } = clock();
      const { gateD } = divider({ clock: gate, reset, d: 11 });
      out[0] = even({ clock: gate, reset: gateD, hitsA: 5, lengthA: 8, shiftA: 1 }).gateA;
      out[1] = drawn({ clock: gate, reset: gateD, lengthA: 8 }).gateA;`
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, params, ...rest } = patch!
    const transport = new Transport(48000)
    transport.set({ tempo: 120, isPlaying: true }, 0)
    const values = new Map(applySettings(params, { 'clock.swing': 0.2 }))
    params.find(({ name }) => name === 'drawn.rowA')!.items!.forEach(({ id }, i) => values.set(id, Number('xx.x.xx.'[i] === 'x')))
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, [...values], transport)
    const played = [new Float64Array(1500 * blockSize), new Float64Array(1500 * blockSize)] as const
    for (let i = 0; i < played[0].length; i += blockSize) {
      transport.moveTo(i)
      instance.process([]).forEach((output, channel) => played[channel]!.set(output, i))
    }
    expect(played[0]).toEqual(played[1])
    expect([...played[0].keys()].filter((i) => played[0][i]! > (played[0][i - 1] ?? 0)).length).toBeGreaterThan(15)
  })
})

describe('the gate shaper', () => {
  const { code } = standardMachines.get('Gate Shaper')!
  const sources = new Map(['Clock', 'Gate Shaper'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    return { module: new WebAssembly.Module(bytes), ...rest }
  }
  const use = (options: string) => `const shaper = useMachine('Gate Shaper'); const { gate, gateOff } = shaper({ ${options} }); out[0] = gate; out[1] = gateOff;`
  const patches = {
    single: build(use('signal: in[0]')),
    // The second input moves the delay, in samples at 48000 Hz.
    moved: build(use('signal: in[0], delayMs: in[1] / 48')),
    clocked: build(`
      const clock = useMachine('Clock');
      const shaper = useMachine('Gate Shaper');
      const open = clock().gate;
      const { gate, gateOff } = shaper({ signal: open });
      out[0] = gate; out[1] = gateOff; out[2] = open;`),
    // All of the numbers change with every sample, also to what is far outside of their ranges.
    wild: build(use('signal: in[0], threshold: 0.2 * noise(), hysteresis: 0.2 * noise(), sync: in[1], delayMs: 20 * noise(), lengthMs: 9 * noise()')),
    // The knobs are NaN while the second input is above 0.
    broken: build(`const x = in[1] > 0 ? 0 / in[2] : 0; ${use('signal: in[0], threshold: x, hysteresis: x, sync: x, delayMs: 5 + x, lengthMs: 3 + x')}`),
  }

  interface Options {
    sampleRate?: number
    changes?: Change[]
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
    second?: Float32Array
    /** The block before which the patch is swapped for itself. */
    swapAt?: number
  }

  /** What the outputs give. Settings without a dot are those of the machine. */
  const runAll = (signal: Float32Array, settings: Settings = {}, { sampleRate = 48000, changes = [], knobs = [], patch = 'single', second, swapAt }: Options = {}) => {
    const { params, ...module } = patches[patch]
    const toValues = (values: Settings) =>
      applySettings(params, Object.fromEntries(Object.entries(values).map(([name, value]) => [name.includes('.') ? name : `shaper.${name}`, value])))
    const transport = new Transport(sampleRate)
    const { length } = signal
    const silence = new Float32Array(length)
    let current = settings
    let changed = 0
    let instance = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
    const outputs = Array.from({ length: module.channels.outputs }, () => new Float64Array(length))
    for (let i = 0; i < length; i += blockSize) {
      for (; changed < changes.length && changes[changed]![0] * sampleRate <= i; changed++) transport.set(changes[changed]![1], i)
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      if (swapAt !== undefined && swapAt * blockSize === i) {
        const next = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
        new MemoryCopy(instance.memory!, next.memory!).run()
        instance = next
      }
      transport.moveTo(i)
      const inputs = [signal, second ?? silence, silence].slice(0, module.channels.inputs).map((input) => input.subarray(i, i + blockSize))
      instance.process(inputs).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    // Whatever happens, one is always open and the other one closed.
    const wrong = outputs[0]!.findIndex((gate, i) => (gate !== 0 && gate !== 1) || outputs[1]![i] !== 1 - gate)
    if (wrong >= 0) expect([wrong, outputs[0]![wrong], outputs[1]![wrong]]).toEqual([wrong, 1, 0])
    return outputs
  }
  const run = (...args: Parameters<typeof runAll>) => runAll(...args)[0]!

  const blocks = (n: number) => n * blockSize
  const toMs = (samples: number) => samples / 48
  type Gate = readonly [start: number, length: number]
  /** Open at these places. Otherwise it is below 0, which is closed too. */
  const gates = (length: number, list: readonly Gate[]) => {
    const signal = new Float32Array(length).fill(-1)
    for (const [start, open] of list) signal.fill(0.5, start, start + open)
    return signal
  }
  /** Where the gates start, and how long they are. */
  const findGates = (gate: ArrayLike<number>) => {
    const found: Array<[number, number]> = []
    for (let i = 0; i < gate.length; i++) {
      if (!(gate[i]! > 0)) continue
      if (i > 0 && gate[i - 1]! > 0) found.at(-1)![1]++
      else found.push([i, 1])
    }
    return found
  }
  const some: Gate[] = [[100, 1], [102, 1], [300, 50], [351, 200], [1000, 1], [2000, 700]]

  test('is silent by itself, and has names for its input, its outputs and its knobs', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 1, outputs: 0, cv: 2, scopes: 2 })
    expect(inputPorts).toEqual(single('signal'))
    expect(outputPorts).toEqual(single('gate', 'gateOff'))
    expect(params.map(({ name }) => name)).toEqual(['threshold', 'hysteresis', 'sync', 'noteLength', 'delayMs', 'lengthMs', 'view'])
  })

  test('its scope shows the gate on top of the signal', () => {
    const { params, ...module } = build(code)
    const buffer = createScopeBuffer(2)
    const instance = new WasmPatch(module, 48000, blockSize, applySettings(params, { threshold: 0.25 }), null, buffer)
    const signal = Float32Array.from({ length: blockSize }, (_, i) => i / 128)
    expect(instance.process([signal])).toEqual([])
    const reader = new ScopeReader(buffer)
    const [gate, shown] = [0, 1].map((channel) => {
      const samples = new Float32Array(blockSize)
      reader.readSamples(channel, reader.position, samples)
      return samples
    })
    expect(gate).toEqual(signal.map((x) => (x > 0.25 ? 1 : 0)))
    expect(shown).toEqual(signal)
  })

  test('a gate comes out as it went in with the defaults, also the shortest and the closest ones', () => {
    expect(findGates(run(gates(blocks(40), some)))).toEqual(some as Array<[number, number]>)
    const fast = Float32Array.from({ length: blocks(10) }, (_, i) => i % 2)
    expect(run(fast)).toEqual(Float64Array.from(fast))
    // The gate of the clock, also over a pause of Play.
    const [gate, , open] = runAll(new Float32Array(blocks(1500)), {}, { patch: 'clocked', changes: [playAt(140), stopAt(1.51), playAt(140, 2)] })
    expect(findGates(open!).length).toBeGreaterThan(20)
    expect(gate).toEqual(open!)
  })

  test('is closed without a signal, and a signal that is above the threshold from the start opens it at once', () => {
    expect(getPeak(run(new Float32Array(blocks(10)), { lengthMs: 100 }))).toBe(0)
    expect(findGates(run(new Float32Array(blocks(10)).fill(1)))).toEqual([[0, blocks(10)]])
    expect(findGates(run(new Float32Array(blocks(10)).fill(1), { delayMs: toMs(70), lengthMs: toMs(90) }))).toEqual([[70, 90]])
  })

  test('opens on the sample on which the signal gets above the threshold', () => {
    const wave = Float32Array.from({ length: blocks(100) }, (_, i) => Math.sin(i / 700))
    for (const threshold of [-0.5, 0, 0.5, 0.9]) {
      expect(run(wave, { threshold })).toEqual(Float64Array.from(wave, (x) => (x > threshold ? 1 : 0)))
    }
  })

  test('with the hysteresis, a noisy signal opens it once, and it closes further down', () => {
    let seed = 1
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const noisy = Float32Array.from({ length: blocks(400) }, (_, i) => 0.8 * Math.sin((2 * Math.PI * i) / 12800) + 0.2 * (random() - 0.5))
    expect(findGates(run(noisy, { threshold: 0.25 })).length).toBeGreaterThan(50)
    const settings = { threshold: 0.25, hysteresis: 0.25 }
    const gate = run(noisy, settings)
    expect(findGates(gate).length).toBe(4)
    let isOpen = false
    expect(gate).toEqual(Float64Array.from(noisy, (x) => Number((isOpen = x > (isOpen ? 0 : 0.25)))))
  })

  test.each([1, 2, 47, 128, 4800, 30000])('a trigger of a single sample gives a gate of %d samples, and so does a long gate', (length) => {
    for (const delay of [0, 1, 333]) {
      const signal = gates(blocks(1200), [[100, 1], [40000, 1], [80000, 60000]])
      const gate = run(signal, { delayMs: toMs(delay), lengthMs: toMs(length) })
      expect(findGates(gate)).toEqual([100, 40000, 80000].map((start) => [start + delay, length]))
    }
  })

  test.each([1, 5, 128, 1000, 48000, 240000])('a delay of %d samples only moves the gates, with any number of them on their way', (delay) => {
    const signal = gates(Math.ceil((delay + 3000) / blockSize) * blockSize, some)
    expect(findGates(run(signal, { delayMs: toMs(delay) }))).toEqual(some.map(([start, length]) => [start + delay, length]))
  })

  test('goes round in its memory without a gap', () => {
    // Longer than the memory, which holds five seconds at this rate.
    const signal = Float32Array.from({ length: blocks(1000) }, (_, i) => (i % 7 < 3 ? 1 : 0))
    const gate = run(signal, { delayMs: 5000 }, { sampleRate: 8000 })
    expect(gate).toEqual(Float64Array.from(signal, (_, i) => (i >= 40000 ? signal[i - 40000]! : 0)))
  })

  test('the delay follows the tempo with sync, without Play, and the times fit any sample rate', () => {
    const signal = gates(blocks(800), [[10, 20]])
    const run1 = (noteLength: string, tempo: number, sampleRate = 48000) =>
      findGates(run(signal, { sync: 1, noteLength, delayMs: 77 }, { sampleRate, changes: [[0, { tempo, isPlaying: false }]] }))
    expect(run1('1/8', 120)).toEqual([[10 + 12000, 20]])
    expect(run1('1/4', 100)).toEqual([[10 + 28800, 20]])
    expect(run1('1/8 triplet', 120)).toEqual([[10 + 8000, 20]])
    expect(run1('1/2', 120)).toEqual([[10 + 48000, 20]])
    expect(run1('1/8', 120, 96000)).toEqual([[10 + 24000, 20]])
    expect(findGates(run(signal, { delayMs: 10, lengthMs: 20 }, { sampleRate: 96000 }))).toEqual([[10 + 960, 1920]])
  })

  test('a gate that comes while the last one is open closes it for a sample, and has its whole length', () => {
    const settings = { lengthMs: toMs(500) }
    expect(findGates(run(gates(blocks(20), [[100, 1], [300, 1], [500, 1]]), settings))).toEqual([[100, 200], [301, 199], [501, 500]])
    // One that comes right when the last one closes is no exception, as nothing would be between them.
    expect(findGates(run(gates(blocks(20), [[100, 1], [600, 1]]), settings))).toEqual([[100, 500], [601, 500]])
    expect(findGates(run(gates(blocks(20), [[100, 1], [601, 1]]), settings))).toEqual([[100, 500], [601, 500]])
    // It does not get later and later with a steady clock.
    const steady = run(gates(blocks(100), Array.from({ length: 60 }, (_, i) => [i * 200, 1] as const)), settings)
    expect(findGates(steady).slice(1, -1).map(([start]) => start)).toEqual(Array.from({ length: 58 }, (_, i) => (i + 1) * 200 + 1))
  })

  test('a gate keeps its delay when the knob is turned while it is on its way', () => {
    const signal = gates(blocks(100), [[100, 40], [blocks(10) + 5, 1], [blocks(20) + 5, 30]])
    const knobs = [[5, { delayMs: toMs(100) }], [15, { delayMs: 0 }]] as const
    expect(findGates(run(signal, { delayMs: toMs(6000) }, { knobs: [...knobs] }))).toEqual([[blocks(10) + 105, 1], [blocks(20) + 5, 30], [6100, 40]])
    // Also if it is turned while the gate is still open at the input.
    expect(findGates(run(gates(blocks(100), [[100, 1000]]), { delayMs: toMs(3000) }, { knobs: [[4, { delayMs: 0 }]] }))).toEqual([[3100, 1000]])
  })

  test('a gate that is overtaken by another one closes with the later of the two', () => {
    // The first one is open from 2100 to 3100. The second one opens in between, and closes before.
    const signal = gates(blocks(100), [[100, 1000], [2400, 300]])
    expect(findGates(run(signal, { delayMs: toMs(2000) }, { knobs: [[15, { delayMs: 0 }]] }))).toEqual([[2100, 300], [2401, 699]])
  })

  test('the length of a gate is the one with which it opens', () => {
    const signal = gates(blocks(100), [[100, 1], [5000, 300]])
    const knobs = (lengthMs: number) => [[2, { lengthMs }]] as Array<[number, Settings]>
    expect(findGates(run(signal, { lengthMs: toMs(1000) }, { knobs: knobs(toMs(10)) }))).toEqual([[100, 1000], [5000, 10]])
    expect(findGates(run(signal, { lengthMs: toMs(1000) }, { knobs: knobs(0) }))).toEqual([[100, 1000], [5000, 300]])
    expect(findGates(run(gates(blocks(100), [[100, 1000], [5000, 1]]), {}, { knobs: knobs(toMs(20)) }))).toEqual([[100, 1000], [5000, 20]])
  })

  test('a cable can move the delay, and no gate gets lost', () => {
    const list = Array.from({ length: 100 }, (_, i) => [1000 + 400 * i, 20] as const)
    const signal = gates(blocks(400), list)
    const delays = Float32Array.from(signal, (_, i) => Math.round(150 + 150 * Math.sin(i / 3000)))
    expect(findGates(run(signal, {}, { patch: 'moved', second: delays }))).toEqual(list.map(([start, length]) => [start + delays[start]!, length]))
  })

  test('all gates close again, whatever its knobs do', () => {
    let seed = 7
    const signal = Float32Array.from({ length: blocks(400) }, (_, i) => (i < 40000 ? ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1 : -1))
    // Sync is on for a part of the time.
    const second = signal.map((_, i) => (i % 3000 < 500 ? 1 : 0))
    const gate = run(signal, {}, { patch: 'wild', second, changes: [[0, { tempo: 300, isPlaying: false }]] })
    expect(findGates(gate).length).toBeGreaterThan(1000)
    // The longest delay is an eighth, 4800 samples here, and the longest length is 9 ms.
    expect(getPeak(gate.subarray(40000 + 4800 + 433))).toBe(0)
  })

  test('nothing stays broken after NaN and infinities in the signal or in the knobs', () => {
    const list: Gate[] = [[100, 30], [blocks(40), 30], [blocks(60), 1]]
    const signal = gates(blocks(100), list)
    const good = [[blocks(40), 30], [blocks(60), 1]] as Array<[number, number]>
    for (const bad of [NaN, -Infinity]) {
      expect(findGates(run(signal.map((x, i) => (i >= 110 && i < 2000 ? bad : x))))).toEqual([[100, 10], ...good])
    }
    expect(findGates(run(signal.map((x, i) => (i >= 110 && i < 2000 ? Infinity : x))))).toEqual([[100, 1900], ...good])
    const second = signal.map((_, i) => (i < 2000 ? 1 : 0))
    const late = findGates(run(signal, {}, { patch: 'broken', second })).filter(([start]) => start > 2000)
    expect(late).toEqual([[blocks(40) + 240, 144], [blocks(60) + 240, 144]])
  })

  test('goes on when the patch is swapped, with the gates that are open or on their way', () => {
    const signal = gates(blocks(100), some)
    for (const settings of [{}, { delayMs: toMs(3000) }, { delayMs: toMs(50), lengthMs: toMs(400) }] as Settings[]) {
      for (const swapAt of [1, 3, 17, 24, 40]) expect(run(signal, settings, { swapAt })).toEqual(run(signal, settings))
    }
  })
})

describe('the switch', () => {
  const { build, run, play, createClock } = prepareSequencer('Switch', 'switch', 'out = played.signal;')
  /** Each input is a number that tells which one it is. */
  const numbers = build('clock: in[0], reset: in[1], a: 1, b: 2, c: 3, d: 4')
  const playInputs = (settings: Parameters<typeof play>[0], length: number, options?: Parameters<typeof play>[2]) =>
    play(settings, length, { patch: numbers, ...options })[0]!
  const fill = (blocks: number, getValue: (i: number) => number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => getValue(i))
  /** The largest step from one sample to the next. */
  const findStep = (samples: Float64Array) => samples.reduce((most, sample, i) => (i ? Math.max(most, Math.abs(sample - samples[i - 1]!)) : 0), 0)

  test('has pairs for its signals, is silent by itself, and shows the number of the input', () => {
    const { bytes, channels, inputPorts, outputPorts, params, ...rest } = compile(standardMachines.get('Switch')!.code, standardLibs).patch!
    expect(channels).toEqual({ inputs: 10, outputs: 0, cv: 2, scopes: 1 })
    expect(inputPorts).toEqual([...['a', 'b', 'c', 'd'].map((name) => ({ name, isPair: true })), ...single('clock', 'reset')])
    expect(outputPorts).toEqual([{ name: 'signal', isPair: true }])
    expect(params.map(({ name }) => name)).toEqual(['pick', 'length', 'order', 'fadeMs', 'view'])
    const buffer = createScopeBuffer(1)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, ...rest }, 48000, blockSize, applySettings(params, { pick: 3 }), null, buffer)
    expect(instance.process(Array.from({ length: 10 }, () => new Float32Array(blockSize)))).toEqual([])
    const reader = new ScopeReader(buffer)
    const samples = new Float32Array(blockSize)
    reader.readSamples(0, reader.position, samples)
    expect(samples[5]).toBe(3)
  })

  test.each([1, 2, 3, 4])('lets the input %d of the knob through as long as there is no clock', (pick) => {
    expect(playInputs({ pick, length: 2, order: 3 }, 16, { patch: build('a: 1, b: 2, c: 3, d: 4') })).toEqual(Array(16).fill(pick))
    expect(run({ pick }, new Float32Array(1280), { patch: numbers })[0]).toEqual(new Float64Array(1280).fill(pick))
  })

  test('goes through the inputs in each order, from that of the knob on', () => {
    const expected: Array<[settings: Record<string, number>, inputs: number[]]> = [
      [{}, [1, 2, 3, 4, 1, 2, 3, 4]],
      [{ length: 2 }, [1, 2, 1, 2, 1, 2, 1, 2]],
      [{ length: 1, pick: 2 }, [2, 2, 2, 2, 2, 2, 2, 2]],
      [{ length: 3, pick: 3 }, [3, 4, 1, 3, 4, 1, 3, 4]],
      [{ order: 1 }, [1, 4, 3, 2, 1, 4, 3, 2]],
      [{ order: 1, pick: 2, length: 3 }, [2, 4, 3, 2, 4, 3, 2, 4]],
      [{ order: 2 }, [1, 2, 3, 4, 3, 2, 1, 2]],
    ]
    for (const [settings, inputs] of expected) expect(playInputs(settings, 8), JSON.stringify(settings)).toEqual(inputs)
    const random = playInputs({ order: 3, length: 3 }, 3000)
    expect(random[0]).toBe(1)
    for (const input of [1, 2, 3]) expect(Math.abs(random.filter((x) => x === input).length / 1000 - 1), `${input}`).toBeLessThan(0.15)
  })

  test.each(resets)('starts over with a reset %s', (_, offset, size) => {
    for (const order of directions) {
      const plain = playInputs({ order, length: 3 }, 160)
      const played = playInputs({ order, length: 3 }, 160, { reset: createReset(offset, size) })
      expect(played.slice(0, 100), `${order}`).toEqual(plain.slice(0, 100))
      expect(played.slice(100), `${order}`).toEqual(plain.slice(0, 60))
    }
  })

  test('follows the knob at once, and the length and the order with the next gate', () => {
    // A step takes four blocks.
    const clock = fill(32, (i) => (i % (4 * blockSize) < 2 * blockSize ? 1 : 0))
    const [value] = run({}, clock, { patch: numbers, knobs: [[6, { pick: 2 }], [10, { length: 2 }], [17, { length: 4, order: 1 }]] })
    const heard = Array.from({ length: 32 }, (_, block) => value![block * blockSize]!)
    expect(heard).toEqual([1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 4, 4, 3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 4, 4, 4, 4, 3, 3, 3, 3])
  })

  test('passes notes and gates exactly, on the sample of the clock', () => {
    const clock = createClock(64)
    const notes = [1, 2].map((k) => Float32Array.from(clock, (_, i) => 36 + ((i * k) % 50)))
    const patch = build('clock: in[0], reset: in[1], length: 2, a: in[2] / 3, b: [in[3] / 7, in[2]]')
    const [left, right] = run({}, clock, { patch, signals: notes })
    left!.forEach((x, i) => expect(x, `${i}`).toBe(Math.floor(i / 16) % 2 ? notes[1]![i]! / 7 : notes[0]![i]! / 3))
    right!.forEach((x, i) => expect(x, `${i}`).toBe(Math.floor(i / 16) % 2 ? notes[0]![i]! : notes[0]![i]! / 3))
  })

  test('changes the pattern with a Divider without losing a gate or adding one', () => {
    const sources = new Map(['Divider', 'Gate Sequencer', 'Switch'].map((name) => [name, standardMachines.get(name)!.code]))
    const source = `
      const divider = useMachine('Divider'); const first = useMachine('Gate Sequencer'); const second = useMachine('Gate Sequencer');
      const switch = useMachine('Switch');
      const clock = in[0];
      const reset = in[1];
      const { gateD } = divider({ clock, reset, d: 16 });
      const a = first({ clock, reset }).gateA;
      const b = second({ clock, reset }).gateC;
      out = [switch({ a, b, length: 2, clock: gateD, reset }).signal[0], a, b];`
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const [signal, a, b] = run({}, createClock(128), { patch: patch! })
    signal!.forEach((x, i) => expect(x, `${i}`).toBe((Math.floor(i / 256) % 2 ? b! : a!)[i]!))
    expect(new Set(signal)).toEqual(new Set([0, 1]))
  })

  test('is silent on an input without a cable', () => {
    const patch = build('clock: in[0], reset: in[1], a: 1, c: 3')
    expect(playInputs({}, 8, { patch })).toEqual([1, 0, 3, 0, 1, 0, 3, 0])
  })

  test('fades in a straight line that takes the time of the knob, for the clock as well as for the knob', () => {
    // 10 ms are 480 samples.
    const byKnob = run({ fadeMs: 10 }, new Float32Array(20 * blockSize), { patch: numbers, knobs: [[5, { pick: 4 }]] })[0]!
    const byClock = run({ fadeMs: 10, length: 2, pick: 4, order: 1 }, fill(20, (i) => Number(i < 10 || (i >= 5 * blockSize && i < 5 * blockSize + 10))), { patch: numbers })[0]!
    byKnob.forEach((x, i) => {
      const way = Math.min(Math.max(i + 1 - 5 * blockSize, 0) / 480, 1)
      expect(Math.abs(x - (1 + 3 * way)), `${i}`).toBeLessThan(1e-9)
      expect(Math.abs(byClock[i]! - (4 - 3 * way)), `${i}`).toBeLessThan(1e-9)
    })
    // Exact again after it.
    expect(byKnob.at(-1)).toBe(4)
    expect(byClock.at(-1)).toBe(1)
  })

  test('keeps the sum of the amounts at 1, also if it switches again during a fade', () => {
    const patch = build('clock: in[0], reset: in[1], a: 1, b: 1, c: 1, d: 1')
    for (const order of directions) {
      const [value] = run({ fadeMs: 5, order }, createClock(1000), { patch })
      expect(value!.every((x) => Math.abs(x - 1) < 1e-9), `${order}`).toBe(true)
    }
    const [moving] = run({ fadeMs: 5, order: 3 }, createClock(1000), { patch: numbers })
    expect(moving!.every((x) => x >= 1 && x <= 4)).toBe(true)
    expect(findStep(moving!)).toBeLessThan(3 / 240 + 1e-9)
  })

  test('does not click between sounds with a fade, on both sides', () => {
    const patch = build('clock: in[0], reset: in[1], length: 2, a: [in[2], in[3]], b: [-in[2], -in[3]]')
    const clock = fill(400, (i) => Number(i % 6000 < 3000))
    // At a peak whenever it switches.
    const signals = [0.9, 0.5].map((level) => fill(400, (i) => level * Math.cos((2 * Math.PI * 40 * i) / 48000)))
    const [hard, soft] = [0, 20].map((fadeMs) => run({ fadeMs }, clock, { patch, signals }))
    for (const [side, level] of [0.9, 0.5].entries()) {
      expect(findStep(hard![side]!)).toBeGreaterThan(1.9 * level)
      expect(findStep(soft![side]!)).toBeLessThan(0.01 * level)
    }
  })

  test('ends a long fade early if the time is turned down', () => {
    const [value] = run({ fadeMs: 5000 }, new Float32Array(20 * blockSize), { patch: numbers, knobs: [[2, { pick: 2 }], [5, { fadeMs: 0 }]] })
    expect(value![5 * blockSize - 1]).toBeLessThan(1.01)
    expect(value!.subarray(5 * blockSize).every((x) => x === 2)).toBe(true)
  })

  test('keeps NaN of an input that is off away, and goes on after one on a knob', () => {
    const isBad = (i: number) => i >= 512 && i < 640
    const broken = fill(16, (i) => (isBad(i) ? NaN : 0))
    const off = build('clock: in[0], reset: in[1], a: 1, b: in[2]')
    expect(run({}, new Float32Array(16 * blockSize), { patch: off, signals: [broken] })[0]!.every((x) => x === 1)).toBe(true)
    const knobs = build('clock: in[0], reset: in[1], a: 1, b: 2, c: 3, d: 4, pick: 2 + in[2], length: 3 + in[2], fadeMs: 0.2 + in[2]')
    const clock = createClock(128)
    const [value] = run({}, clock, { patch: knobs, signals: [broken] })
    const [plain] = run({}, clock, { patch: knobs, signals: [new Float32Array(broken.length)] })
    expect(value!.every((x) => x >= 1 && x <= 4)).toBe(true)
    expect(value!.subarray(800)).toEqual(plain!.subarray(800))
  })

  test('takes a signal for the knob, and stays on one of the inputs whatever that is', () => {
    const patch = build('clock: in[0], reset: in[1], a: 1, b: 2, c: 3, d: 4, pick: 10 * noise()')
    const [value] = run({}, createClock(200), { patch })
    expect(new Set(value)).toEqual(new Set([1, 2, 3, 4]))
  })
})

describe('the quantizer', () => {
  const { code } = standardMachines.get('Quantizer')!
  const sources = new Map(['Clock', 'FM', 'Quantizer', 'Shift Register'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    return patch!
  }
  const melody = `
    const clock = useMachine('Clock');
    const shiftRegister = useMachine('Shift Register');
    const fm = useMachine('FM');
    const { gate, reset } = clock();
    const loop = shiftRegister({ clock: gate, reset });`
  const patches = {
    single: build(`
      const quantizer = useMachine('Quantizer');
      out[0] = quantizer({ value: in[0], gate: in[1] }).note;`),
    withoutGate: build(`
      const quantizer = useMachine('Quantizer');
      out[0] = quantizer({ value: in[0] }).note;`),
    // All of the params change with every sample, also to what is far outside of their ranges.
    wild: build(`
      const quantizer = useMachine('Quantizer');
      const scale = noise() > 0 ? 'chromatic' : 'ragaBilwadala';
      out[0] = quantizer({ value: in[0], root: 48 + 1000 * noise(), range: 1000 * noise(), scale }).note;`),
    withMachines: build(`${melody}
      const quantizer = useMachine('Quantizer');
      const { note } = quantizer({ value: loop.value, gate: loop.gate });
      out = fm({ note, gate: loop.gate }).signal;`),
    withLibs: build(`
      const { SCALES, stepToNote } = useLib('std_scales');
      const { gateTrig, hold } = useLib('std_seq');${melody}
      const note = stepToNote(loop.value * 14, { root: 45, scale: SCALES.minorPentatonic });
      out = fm({ note: hold(note, gateTrig(loop.gate)), gate: loop.gate }).signal;`),
  }

  type Settings = Record<string, string | number>
  interface Options {
    changes?: Change[]
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
  }

  const run = (settings: Settings, value: Float32Array, gate = new Float32Array(value.length), { changes = [], knobs = [], patch = 'single' }: Options = {}) => {
    const { bytes, params, ...rest } = patches[patch]
    const transport = new Transport(48000)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, applySettings(params, settings), transport)
    const output = new Float64Array(value.length)
    let current = settings
    for (let i = 0; i < value.length; i += blockSize) {
      for (const [seconds, change] of changes) if (Math.ceil((seconds * 48000) / blockSize) * blockSize === i) transport.set(change, i)
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, x] of applySettings(params, current)) instance.setParam(id, x)
      }
      transport.moveTo(i)
      const inputs = [value, gate].slice(0, rest.channels.inputs).map((input) => input.subarray(i, i + blockSize))
      output.set(instance.process(inputs)[0]!, i)
    }
    return output
  }

  /** The scales of the lib, read from its code, without the items that only fill them up. */
  const scales = new Map(
    [...standardLibs.get('std_scales')!.matchAll(/^ {2}(\w+): \[([\d, ]+)\],$/gm)].map(([, name, items]) => [
      name!,
      items!.split(',').map(Number).filter((item) => item < 12),
    ]),
  )
  const getNote = (step: number, root: number, scale: readonly number[]) => {
    const octave = Math.floor(step / scale.length)
    return root + 12 * octave + scale[step - octave * scale.length]!
  }
  const minorPentatonic = scales.get('minorPentatonic')!
  /** From -1 to 1, in whole blocks, with both ends included. */
  const sweep = Float32Array.from({ length: 32 * blockSize }, (_, i) => (2 * i) / (32 * blockSize - 1) - 1)
  const fill = (values: readonly number[], length = blockSize) => Float32Array.from({ length: values.length * length }, (_, i) => values[Math.floor(i / length)]!)

  test('is silent by itself, and has all scales of the lib', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 2, outputs: 0, cv: 1, scopes: 1 })
    expect(inputPorts).toEqual(single('value', 'gate'))
    expect(outputPorts).toEqual(single('note'))
    expect(params.map(({ name }) => name)).toEqual(['scale', 'root', 'range', 'view'])
    expect(scales.size).toBe(22)
    expect(params[0]!.choices).toEqual([...scales.keys()])
  })

  test.each([...scales])('only gives notes of the scale %s, each with an equal share', (name, scale) => {
    for (const root of [24, 45, 61, 72]) {
      for (const range of [1, 5, 14, 21]) {
        const context = `root ${root}, range ${range}`
        const notes = run({ 'quantizer.scale': name, 'quantizer.root': root, 'quantizer.range': range }, sweep)
        const steps = Array.from({ length: 2 * range }, (_, i) => i - range)
        expect([...new Set(notes)], context).toEqual(steps.map((step) => getNote(step, root, scale)))
        const share = sweep.length / steps.length
        for (const note of new Set(notes)) {
          expect(Math.abs(notes.filter((other) => other === note).length - share), context).toBeLessThanOrEqual(2)
        }
      }
    }
  })

  test('gives the root at 0, and stays in the range at both ends and beyond them', () => {
    const top = getNote(13, 45, minorPentatonic)
    const bottom = getNote(-14, 45, minorPentatonic)
    const values = [0, 1, -1, 0.9999, 1.5, 1e30, Infinity, -1.5, -1e30, -Infinity]
    const notes = run({}, fill(values))
    expect(values.map((_, i) => notes[i * blockSize]!)).toEqual([45, top, bottom, top, top, top, top, bottom, bottom, bottom])
  })

  test('passes NaN on, and is right again with the next note', () => {
    const notes = run({}, fill([0, NaN, NaN, 1, 1]), fill([1, 0, 1, 0, 1]))
    expect([0, 1, 2, 3, 4].map((i) => notes[i * blockSize]!)).toEqual([45, 45, NaN, NaN, getNote(13, 45, minorPentatonic)])
    // As a gate, it is closed.
    const held = run({}, fill([0, 1, 1]), fill([1, NaN, 0]))
    expect(new Set(held)).toEqual(new Set([45]))
  })

  test('follows the value until the first gate, and then only takes a note when one opens', () => {
    const free = run({}, sweep)
    expect(run({}, sweep, undefined, { patch: 'withoutGate' })).toEqual(free)
    // Open for 50 samples out of 100, from sample 1030 on.
    const gate = Float32Array.from({ length: sweep.length }, (_, i) => (i >= 1030 && (i - 1030) % 100 < 50 ? 1 : -1))
    const notes = run({}, sweep, gate)
    expect(notes.subarray(0, 1030)).toEqual(free.subarray(0, 1030))
    for (let i = 1030; i < notes.length; i++) expect(notes[i]).toBe(free[i - ((i - 1030) % 100)]!)
  })

  test('takes each note on the sample of a gate at audio rate', () => {
    const value = Float32Array.from({ length: 4096 }, (_, i) => ((i * 37) % 101) / 101)
    const free = run({}, value)
    const notes = run({}, value, Float32Array.from({ length: 4096 }, (_, i) => (i % 2 ? 0 : 1e-6)))
    for (let i = 0; i < 4096; i++) expect(notes[i]).toBe(free[i - (i % 2)]!)
  })

  test('takes a new scale, root and range with the next gate, or at once without one', () => {
    const settings = { 'quantizer.scale': 'major', 'quantizer.root': 50, 'quantizer.range': 7 }
    const value = fill([0.9, 0.9, 0.9, 0.9])
    const before = getNote(12, 45, minorPentatonic)
    const after = getNote(6, 50, scales.get('major')!)
    const knobs = [[1, settings]] as const
    const getBlocks = (notes: Float64Array) => {
      for (let i = 0; i < notes.length; i++) expect(notes[i]).toBe(notes[i - (i % blockSize)]!)
      return [0, 1, 2, 3].map((i) => notes[i * blockSize]!)
    }
    expect(getBlocks(run({}, value, fill([1, 1, 0, 1]), { knobs: [...knobs] }))).toEqual([before, before, before, after])
    expect(getBlocks(run({}, value, undefined, { knobs: [...knobs] }))).toEqual([before, after, after, after])
  })

  test('stays in its range whatever a patch sets with every sample', () => {
    const notes = run({}, sweep, undefined, { patch: 'wild' })
    // The lowest and the highest root, with the widest range of the scale with the fewest notes.
    expect(notes.every((note) => Number.isInteger(note) && note >= 24 - 84 && note <= 72 + 84)).toBe(true)
    expect(new Set(notes).size).toBeGreaterThan(50)
  })

  test('plays the same melody from machines alone as with functions of the libs', () => {
    const silence = new Float32Array(375 * 4 * blockSize)
    const options = { changes: [playAt(120, 0.2), stopAt(2.5), playAt(90, 3)] }
    const settings = { 'shiftRegister.chance': 0.3 }
    const sound = run(settings, silence, undefined, { ...options, patch: 'withMachines' })
    expect(getPeak(sound)).toBeGreaterThan(0.1)
    expect(sound).toEqual(run(settings, silence, undefined, { ...options, patch: 'withLibs' }))
  })
})

describe('sample and smooth', () => {
  const { code } = standardMachines.get('Sample and Smooth')!
  const sources = new Map(['Clock', 'Sample and Smooth'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    return { module: new WebAssembly.Module(bytes), ...rest }
  }
  const use = (options: string) => `const smoother = useMachine('Sample and Smooth'); out[0] = smoother({ ${options} }).value;`
  const patches = {
    single: build(use('signal: in[0], gate: in[1], reset: in[2]')),
    // Not a value that a float has exactly.
    thirds: build(use('signal: in[0] / 3, gate: in[1]')),
    clocked: build(`
      const clock = useMachine('Clock');
      const smoother = useMachine('Sample and Smooth');
      const { gate, reset } = clock();
      out[0] = smoother({ signal: in[0], gate, reset }).value;
      out[1] = gate;`),
    // All of the numbers change with every sample, also to what is far outside of their ranges.
    wild: build(use('signal: in[0], gate: in[1], upMs: 9000 * noise(), downMs: 9000 * noise(), seed: 300 * noise()')),
    // The knobs are NaN while the third input is above 0.
    broken: build(`const x = in[2] > 0 ? 0 / in[3] : 0; ${use('signal: in[0], gate: in[1], upMs: 5 + x, downMs: 5 + x, seed: x')}`),
  }

  interface Options {
    sampleRate?: number
    changes?: Change[]
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
    signal?: Float32Array
    gate?: Float32Array
    third?: Float32Array
    /** The block before which the patch is swapped for itself. */
    swapAt?: number
  }

  /** What the outputs give. Settings without a dot are those of the machine. */
  const runAll = (settings: Settings, length: number, { sampleRate = 48000, changes = [], knobs = [], patch = 'single', signal, gate, third, swapAt }: Options = {}) => {
    const { params, ...module } = patches[patch]
    const toValues = (values: Settings) =>
      applySettings(params, Object.fromEntries(Object.entries(values).map(([name, value]) => [name.includes('.') ? name : `smoother.${name}`, value])))
    const transport = new Transport(sampleRate)
    const silence = new Float32Array(length)
    let current = settings
    let changed = 0
    let instance = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
    const outputs = Array.from({ length: module.channels.outputs }, () => new Float64Array(length))
    for (let i = 0; i < length; i += blockSize) {
      for (; changed < changes.length && changes[changed]![0] * sampleRate <= i; changed++) transport.set(changes[changed]![1], i)
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      if (swapAt !== undefined && swapAt * blockSize === i) {
        const next = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
        new MemoryCopy(instance.memory!, next.memory!).run()
        instance = next
      }
      transport.moveTo(i)
      const inputs = [signal, gate, third, undefined].slice(0, module.channels.inputs).map((input) => (input ?? silence).subarray(i, i + blockSize))
      instance.process(inputs).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }
  const run = (...args: Parameters<typeof runAll>) => runAll(...args)[0]!

  const blocks = (n: number) => n * blockSize
  const fill = (length: number, getValue: (i: number) => number) => Float32Array.from({ length }, (_, i) => getValue(i))
  /** Open for some samples from each of the places on. Otherwise it is below 0, which is closed too. */
  const gates = (length: number, places: readonly number[], open = 5) => {
    const gate = new Float32Array(length).fill(-1)
    for (const place of places) gate.fill(0.5, place, place + open)
    return gate
  }
  const evenly = (steps: number, distance: number, first = 100) => Array.from({ length: steps }, (_, i) => first + i * distance)
  const findOpened = (gate: ArrayLike<number>) => Array.from(gate).flatMap((value, i, all) => (value > 0 && !(i > 0 && all[i - 1]! > 0) ? [i] : []))
  const expectSame = (actual: Float64Array, getExpected: (i: number) => number) => {
    const wrong = actual.findIndex((value, i) => value !== getExpected(i))
    if (wrong >= 0) expect([wrong, actual[wrong]]).toEqual([wrong, getExpected(wrong)])
  }
  const wave = (length: number) => fill(length, (i) => Math.sin(i / 700) + 0.3 * Math.sin(i / 11))

  test('is silent by itself, and has names for its inputs, its output and its knobs', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 3, outputs: 0, cv: 1, scopes: 2 })
    expect(inputPorts).toEqual(single('signal', 'gate', 'reset'))
    expect(outputPorts).toEqual(single('value'))
    expect(params.map(({ name }) => name)).toEqual(['source', 'mode', 'upMs', 'downMs', 'seed', 'view'])
  })

  test('its scope shows the value on top of what goes in, or of the random number', () => {
    const { params, ...module } = build(code)
    const show = (settings: Settings) => {
      const buffer = createScopeBuffer(2)
      const instance = new WasmPatch(module, 48000, blockSize, applySettings(params, settings), null, buffer)
      const inputs = [fill(blockSize, (i) => i), gates(blockSize, [10]), fill(blockSize, () => 0)]
      expect(instance.process(inputs)).toEqual([])
      const reader = new ScopeReader(buffer)
      return [0, 1].map((signal) => {
        const samples = new Float32Array(blockSize)
        reader.readSamples(signal, reader.position, samples)
        return samples.at(-1)!
      })
    }
    expect(show({ source: 'signal' })).toEqual([10, blockSize - 1])
    const [value, number] = show({})
    expect(value).toBeGreaterThan(0)
    expect(number).toBe(value!)
  })

  describe.each([44100, 48000])('at %d Hz', (sampleRate) => {
    const options: Options = { sampleRate, patch: 'clocked', changes: [playAt(133)] }
    const length = blocks(Math.ceil((sampleRate * 3) / blockSize))
    const signal = wave(length)

    test('samples the signal in the sample in which the gate of a clock opens', () => {
      const [value, gate] = runAll({ source: 'signal' }, length, { ...options, signal })
      const opened = findOpened(gate!)
      expect(opened.length).toBeGreaterThan(20)
      let expected = 0
      let next = 0
      expectSame(value!, (i) => {
        if (i === opened[next]) expected = signal[opened[next++]!]!
        return expected
      })
    })

    test('tracks the signal while the gate of a clock is open, and holds the last value after it', () => {
      const [value, gate] = runAll({ source: 'signal', mode: 'track' }, length, { ...options, signal })
      let expected = 0
      expectSame(value!, (i) => (expected = gate![i]! > 0 ? signal[i]! : expected))
    })

    test('follows the signal without a gate', () => {
      expectSame(run({ source: 'signal', mode: 'follow' }, length, { sampleRate, signal }), (i) => signal[i]!)
    })

    test.each([['up', 1, 100, 900], ['down', -1, 900, 100]] as const)('goes %s in its own time, whatever the distance, and arrives exactly', (_, sign, upMs, downMs) => {
      const time = Math.round(sampleRate / 10)
      for (const distance of [0.01, 1, 48]) {
        const start = blocks(10)
        const step = fill(blocks(400), (i) => (i < start ? 5 : 5 + sign * distance))
        const value = run({ source: 'signal', mode: 'follow', upMs, downMs }, step.length, { sampleRate, signal: step })
        const goal = step.at(-1)!
        const leftAfter = (samples: number) => Math.abs((goal - value[start - 1 + samples]!) / (goal - 5))
        expect(leftAfter(0)).toBe(1)
        expect(leftAfter(time / 2)).toBeCloseTo(0.1, 3)
        expect(leftAfter(time)).toBeCloseTo(0.01, 4)
        for (let i = start; i < value.length; i++) if ((value[i]! - value[i - 1]!) * sign < 0) throw new Error(`turns back at ${i}`)
        expect(value.at(-1)).toBe(goal)
      }
    })
  })

  test('passes notes on exactly, in the sample of their gate, also if both change at once', () => {
    const places = evenly(40, 300)
    const length = blocks(100)
    const getStep = (i: number) => Math.floor((i - 100) / 300)
    // The note is only there while the gate opens.
    const signal = fill(length, (i) => (places.includes(i) ? 36 + ((getStep(i) * 7) % 25) : -999))
    const value = run({ source: 'signal' }, length, { patch: 'thirds', signal, gate: gates(length, places, 1) })
    expectSame(value, (i) => (i < 100 ? 0 : (36 + ((Math.min(getStep(i), 39) * 7) % 25)) / 3))
  })

  test('starts at the first value without a glide, and glides to all others', () => {
    const length = blocks(300)
    const signal = fill(length, (i) => (i < 20000 ? 60 : 72))
    const value = run({ source: 'signal', upMs: 20, downMs: 20 }, length, { signal, gate: gates(length, [1000, 25000]) })
    expectSame(value.subarray(0, 25000), (i) => (i < 1000 ? 0 : 60))
    expect(value[25000]!).toBeWithin(60, 60.1)
    expect(value.at(-1)).toBe(72)
  })

  test('turns to a new target in the middle of a glide, without a jump', () => {
    const length = blocks(400)
    const signal = fill(length, (i) => (i < 5000 ? 0 : i < 8000 ? 1 : -1))
    const value = run({ source: 'signal', upMs: 200, downMs: 100 }, length, { signal, gate: gates(length, [100, 5000, 8000]) })
    const top = value[7999]!
    expect(top).toBeWithin(0.5, 0.9)
    expect(Math.max(...value)).toBe(top)
    for (let i = 1; i < length; i++) expect(Math.abs(value[i]! - value[i - 1]!)).toBeLessThan(0.002)
    expect(value.at(-1)).toBe(-1)
  })

  test('tracks with a glide that goes on to the last value after the gate has closed', () => {
    const length = blocks(400)
    const signal = fill(length, (i) => (i < 2000 ? 0 : i < 3000 ? 1 : 9))
    const value = run({ source: 'signal', mode: 'track', upMs: 100, downMs: 100 }, length, { signal, gate: gates(length, [100], 2900) })
    expect(value[3000]!).toBeWithin(0.3, 0.9)
    expect(value.at(-1)).toBe(1)
  })

  test('takes a new random value from 0 to 1 with each gate by default', () => {
    const places = evenly(2000, 20)
    const length = blocks(320)
    const value = run({}, length, { gate: gates(length, places) })
    const values = places.map((place) => value[place]!)
    expectSame(value, (i) => (i < 100 ? 0 : values[Math.min(Math.floor((i - 100) / 20), 1999)]!))
    expect(new Set(values).size).toBe(2000)
    expect(Math.min(...values)).toBeWithin(0, 0.01)
    expect(Math.max(...values)).toBeWithin(0.99, 1)
    expect(values.reduce((sum, x) => sum + x, 0) / 2000).toBeCloseTo(0.5, 1)
  })

  test('gives the same values for the same seed at any tempo, and others for another one', () => {
    const read = (seed: number, distance: number) => {
      const places = evenly(200, distance)
      const length = blocks(Math.ceil((100 + 200 * distance) / blockSize))
      const value = run({ seed }, length, { gate: gates(length, places) })
      return places.map((place) => value[place]!)
    }
    const all = [0, 1, 2, 100].map((seed) => read(seed, 30))
    expect(read(2, 47)).toEqual(all[2]!)
    all.forEach((values, i) => {
      for (const other of all.slice(0, i)) expect(values.filter((value, k) => value === other[k])).toEqual([])
    })
  })

  test('a reset starts the random values over, with the gate or before it', () => {
    const places = evenly(60, 300)
    const length = blocks(150)
    const gate = gates(length, places)
    const plain = run({}, length, { gate })
    const at = (value: Float64Array) => places.map((place) => value[place]!)
    for (const [offset, open] of [[0, 1], [0, 1000], [-50, 1], [-50, 1000]] as const) {
      const value = run({}, length, { gate, third: gates(length, [places[20]! + offset], open) })
      expect(at(value)).toEqual([...at(plain).slice(0, 20), ...at(plain).slice(0, 40)])
      // Nothing moves before the gate.
      expectSame(value.subarray(0, places[20]), (i) => plain[i]!)
    }
    // With a signal, it does nothing.
    const signal = wave(length)
    expect(run({ source: 'signal' }, length, { gate, signal, third: gates(length, [3000]) })).toEqual(run({ source: 'signal' }, length, { gate, signal }))
  })

  test('plays the same values each time Play is switched on', () => {
    const [value, gate] = runAll({}, blocks(1500), { patch: 'clocked', changes: [playAt(120), stopAt(1.3), playAt(120, 2)] })
    const opened = findOpened(gate!)
    const again = opened.findIndex((i) => i >= 96000)
    expect(again).toBeGreaterThan(5)
    expect(opened.slice(again, again + 6).map((i) => value![i]!)).toEqual(opened.slice(0, 6).map((i) => value![i]!))
  })

  test('gives noise while the gate is open with track, and always with follow', () => {
    const length = blocks(20)
    const tracked = run({ mode: 'track' }, length, { gate: gates(length, [100], 1000) })
    expect(new Set(tracked.subarray(100, 1100)).size).toBe(1000)
    expectSame(tracked.subarray(1100), () => tracked[1099]!)
    const followed = run({ mode: 'follow' }, length)
    expect(new Set(followed).size).toBe(length)
    expect(followed.every((value) => value >= 0 && value < 1)).toBe(true)
  })

  test('turning the knobs and the menus never makes it jump while it glides', () => {
    const length = blocks(400)
    const signal = fill(length, (i) => (i < 5000 ? -1 : 1))
    const start = { source: 'signal', mode: 'follow', upMs: 400, downMs: 400 }
    const turns: Array<Settings> = [{ upMs: 50 }, { upMs: 5000 }, { downMs: 30 }, { mode: 'sample' }, { mode: 'track' }, { source: 'noise' }, { seed: 7 }]
    for (const turn of turns) {
      const value = run(start, length, { signal, gate: gates(length, evenly(20, 2500)), knobs: [[60, turn]] })
      let most = 0
      for (let i = 1; i < length; i++) most = Math.max(most, Math.abs(value[i]! - value[i - 1]!))
      expect(most, JSON.stringify(turn)).toBeLessThan(0.005)
    }
  })

  test('a held value stays when the source, the seed or the mode change, until the next gate', () => {
    const length = blocks(100)
    const signal = wave(length)
    const gate = gates(length, [100, 9000])
    const turns: Settings[] = [{ source: 'noise' }, { seed: 5 }, { mode: 'track' }, { upMs: 900 }]
    for (const turn of turns) {
      const value = run({ source: 'signal' }, length, { signal, gate, knobs: [[40, turn]] })
      expectSame(value.subarray(100, 9000), () => signal[100]!)
    }
  })

  test('leaves out NaN and infinities, and passes large values', () => {
    const length = blocks(100)
    const places = evenly(20, 500)
    const gate = gates(length, places)
    for (const bad of [NaN, Infinity, -Infinity]) {
      for (const mode of ['sample', 'track', 'follow']) {
        for (const upMs of [0, 5]) {
          const isBad = (i: number) => i < 700 || (i >= 3000 && i < 5000)
          const value = run({ source: 'signal', mode, upMs }, length, { gate, signal: fill(length, (i) => (isBad(i) ? bad : 0.5)) })
          // Nothing was taken at first. After that, the value from before stays.
          expect(value.every((x) => x === 0 || x === 0.5)).toBe(true)
          expect(value.at(-1)).toBe(0.5)
          expect(value.indexOf(0.5)).toBe(mode === 'follow' ? 700 : 1100)
          expect(value.lastIndexOf(0)).toBe(value.indexOf(0.5) - 1)
        }
      }
    }
    // NaN is a closed gate, and no reset.
    const holes = gate.map((x) => (x > 0 ? x : NaN))
    expect(run({}, length, { gate: holes, third: fill(length, () => NaN) })).toEqual(run({}, length, { gate }))
    const huge = fill(length, (i) => (i % 1000 < 500 ? 3e38 : -3e38))
    expectSame(run({ source: 'signal', mode: 'follow' }, length, { signal: huge }), (i) => huge[i]!)
    expect(run({ source: 'signal', mode: 'follow', upMs: 5, downMs: 5 }, length, { signal: huge }).every(Number.isFinite)).toBe(true)
  })

  test('stays between the values it takes, whatever a patch sets with every sample, and gets over NaN in its knobs', () => {
    const length = blocks(200)
    const gate = gates(length, evenly(100, 250))
    const signal = wave(length)
    for (const source of ['noise', 'signal']) {
      for (const mode of ['sample', 'track', 'follow']) {
        const [low, high] = source === 'noise' ? [0, 1] : [-1.3, 1.3]
        const wild = run({ source, mode }, length, { patch: 'wild', signal, gate })
        expect(wild.every((x) => x >= low! && x <= high!)).toBe(true)
        const broken = run({ source, mode }, length, { patch: 'broken', signal, gate, third: gates(length, [9000], 2000) })
        expect(broken.every((x) => x >= low! && x <= high!)).toBe(true)
        const fine = run({ source, mode }, length, { patch: 'broken', signal, gate })
        expect(Math.abs(broken.at(-1)! - fine.at(-1)!)).toBeLessThan(1e-6)
      }
    }
  })

  test('plays on bit for bit when its patch is swapped for itself', () => {
    const length = blocks(200)
    const options: Options = { signal: wave(length), gate: gates(length, evenly(20, 1100), 300), third: gates(length, [9000]) }
    for (const source of ['noise', 'signal']) {
      for (const mode of ['sample', 'track', 'follow']) {
        const settings = { source, mode, upMs: 30, downMs: 80 }
        const plain = run(settings, length, options)
        for (const swapAt of [1, 50, 71, 150]) expect(run(settings, length, { ...options, swapAt }), `${source}, ${mode}, block ${swapAt}`).toEqual(plain)
      }
    }
  })
})

describe('the envelope', () => {
  const { code } = standardMachines.get('Envelope')!
  const sources = new Map(['Clock', 'Complex', 'Envelope', 'Scope'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    return patch!
  }
  const patches = {
    single: build(`
      const envelope = useMachine('Envelope');
      const { level, end } = envelope({ gate: in[0] });
      out[0] = level;
      out[1] = end;`),
    // The second input moves both times by a share of the travel of their knobs.
    modulated: build(`
      const { modulate } = useLib('std_utils');
      const envelope = useMachine('Envelope');
      const ms = modulate(100, in[1], { min: 0.1, max: 10000, mid: 100 });
      const { level, end } = envelope({ gate: in[0], attackMs: ms, decayMs: ms });
      out[0] = level;
      out[1] = end;`),
    // All of the params change with every sample, also to what is far outside of their ranges.
    wild: build(`
      const envelope = useMachine('Envelope');
      const { level, end } = envelope({
        gate: in[0], attackMs: 100 * noise(), decayMs: 100 * noise(), attackBend: 100 * noise(), decayBend: 100 * noise(), loop: noise() > 0,
      });
      out[0] = level;
      out[1] = end;`),
    circle: build(`
      const first = useMachine('Envelope');
      const second = useMachine('Envelope');
      const back = createZbuf(1);
      const a = first({ gate: back.read(), attackMs: 1.01, decayMs: 2 });
      const b = second({ gate: a.end, attackMs: 0.5, decayMs: 3 });
      back.write(b.end);
      out[0] = a.level;
      out[1] = b.level;`),
  }

  type Settings = Record<string, number>
  interface Options {
    sampleRate?: number
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
    second?: Float32Array
  }

  /** The two outputs, without Play. */
  const run = (settings: Settings, gate: Float32Array, { sampleRate = 48000, knobs = [], patch = 'single', second = gate }: Options = {}) => {
    const { bytes, params, ...rest } = patches[patch]
    const named = (values: Settings) => Object.fromEntries(Object.entries(values).map(([name, value]) => [`envelope.${name}`, value]))
    const instance = new WasmPatch(
      { module: new WebAssembly.Module(bytes), ...rest }, sampleRate, blockSize, applySettings(params, named(settings)), new Transport(sampleRate),
    )
    const outputs = [new Float64Array(gate.length), new Float64Array(gate.length)] as const
    let current = settings
    for (let i = 0; i < gate.length; i += blockSize) {
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of applySettings(params, named(current))) instance.setParam(id, value)
      }
      const inputs = [gate, second].slice(0, rest.channels.inputs).map((input) => input.subarray(i, i + blockSize))
      instance.process(inputs).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }

  /** Open from each of the places on, for a number of samples. Otherwise it is below 0, which is closed too. */
  const gates = (blocks: number, places: readonly number[], length = 1) => {
    const gate = new Float32Array(blocks * blockSize).fill(-1)
    for (const place of places) gate.fill(1e-6, place, place + length)
    return gate
  }
  const findEnds = (end: Float64Array) => {
    expect(end.every((value) => value === 0 || value === 1)).toBe(true)
    return [...end.keys()].filter((i) => end[i])
  }
  const bend = (x: number, amount: number) => (amount === 0 ? x : (1 - Math.exp(-amount * x)) / (1 - Math.exp(-amount)))
  /** The level at a time in samples since the gate, for lengths in samples. */
  const getLevelAt = (time: number, attack: number, decay: number, { start = 0, attackBend = 0, decayBend = 4 } = {}) => {
    if (time < attack) return start + (1 - start) * bend(time / attack, attackBend)
    return time < attack + decay ? 1 - bend((time - attack) / decay, decayBend) : 0
  }
  /** The greatest distance from what is expected, from one sample up to another. */
  const getError = (level: Float64Array, getExpected: (i: number) => number, from = 0, to = level.length) => {
    let error = 0
    for (let i = from; i < to; i++) error = Math.max(error, Math.abs(level[i]! - getExpected(i)))
    return error
  }

  test('is silent by itself, and shows the end and the level', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 1, outputs: 0, cv: 2, scopes: 2 })
    expect(inputPorts).toEqual(single('gate'))
    expect(outputPorts).toEqual(single('level', 'end'))
    expect(params.map(({ name }) => name)).toEqual(['attackMs', 'decayMs', 'attackBend', 'decayBend', 'loop', 'view'])
  })

  test.each([22050, 44100, 48000, 96000, 192000])('has its times and its shape at %d Hz, from the sample of the gate on', (sampleRate) => {
    for (const [attackMs, decayMs, attackBend, decayBend] of [[5, 500, 0, 4], [80, 30, -5, 0], [20.7, 44.4, 10, -10]] as const) {
      const [attack, decay] = [(attackMs * sampleRate) / 1000, (decayMs * sampleRate) / 1000]
      const last = 100 + Math.ceil(attack + decay)
      const [level, end] = run({ attackMs, decayMs, attackBend, decayBend }, gates(Math.ceil(last / blockSize) + 2, [100]), { sampleRate })
      expect(getError(level, (i) => (i < 100 ? 0 : getLevelAt(i - 100, attack, decay, { attackBend, decayBend })))).toBeLessThan(1e-9)
      expect(findEnds(end)).toEqual([last])
      expect(level.subarray(last).every((value) => value === 0)).toBe(true)
    }
  })

  test('takes both ends of its times', () => {
    // 4.8 samples each, and 10 seconds each.
    const [short, shortEnd] = run({ attackMs: 0.1, decayMs: 0.1 }, gates(2, [10]))
    expect(getError(short, (i) => (i < 10 ? 0 : getLevelAt(i - 10, 4.8, 4.8)))).toBeLessThan(1e-9)
    expect(findEnds(shortEnd)).toEqual([20])
    const [long, longEnd] = run({ attackMs: 10000, decayMs: 10000 }, gates(7502, [10]))
    expect(getError(long, (i) => (i < 10 ? 0 : getLevelAt(i - 10, 480000, 480000)))).toBeLessThan(1e-6)
    const ends = findEnds(longEnd)
    expect(ends).toHaveLength(1)
    expect(Math.abs(ends[0]! - 960010)).toBeLessThanOrEqual(1)
  })

  test('starts again from the level reached so far, and only the last round has an end', () => {
    const settings = { attackMs: 10, decayMs: 20 }
    // During the rise, during the fall, and on the sample on which it would end.
    for (const second of [240, 900, 1440]) {
      const [level, end] = run(settings, gates(30, [0, second]))
      const start = getLevelAt(second - 1, 480, 960)
      expect(getError(level, (i) => (i < second ? getLevelAt(i, 480, 960) : getLevelAt(i - second, 480, 960, { start })))).toBeLessThan(1e-9)
      expect(findEnds(end)).toEqual([second + 1440])
    }
  })

  test('counts a gate once, however long it stays open', () => {
    const settings = { attackMs: 10, decayMs: 20 }
    const once = run(settings, gates(60, [100]))
    expect(run(settings, gates(60, [100], 5000))).toEqual(once)
    // Only what is above 0 is open.
    const wave = Float32Array.from({ length: 60 * blockSize }, (_, i) => -Math.cos((2 * Math.PI * i) / 2000))
    const [, end] = run(settings, wave)
    expect(findEnds(end)).toEqual([501, 2501, 4501].map((i) => i + 1440))
  })

  test('loops without a gate, and finishes its round when the loop is switched off', () => {
    const settings = { attackMs: 10, decayMs: 20 }
    // On from sample 1280 on, and off in the middle of the third round.
    const [level, end] = run(settings, gates(60, []), { knobs: [[10, { loop: 1 }], [37, { loop: 0 }]] })
    expect(findEnds(end)).toEqual([1, 2, 3].map((i) => 1280 + i * 1440))
    const getExpected = (i: number) => (i < 1280 || i >= 1280 + 3 * 1440 ? 0 : getLevelAt((i - 1280) % 1440, 480, 960))
    expect(getError(level, getExpected)).toBeLessThan(1e-9)
    // Switched on while a round of a gate runs, that round comes first.
    const [, later] = run(settings, gates(40, [100]), { knobs: [[5, { loop: 1 }]] })
    expect(findEnds(later)).toEqual([1540, 2980, 4420])
    // Off and on again within a round changes nothing.
    expect(run({ ...settings, loop: 1 }, gates(60, []), { knobs: [[5, { loop: 0 }], [8, { loop: 1 }]] })).toEqual(run({ ...settings, loop: 1 }, gates(60, [])))
  })

  test('a gate starts the round of a loop again', () => {
    const [level, end] = run({ attackMs: 10, decayMs: 20, loop: 1 }, gates(40, [2000]))
    expect(findEnds(end)).toEqual([1440, 3440, 4880])
    const start = getLevelAt(1999 - 1440, 480, 960)
    expect(getError(level, (i) => getLevelAt(i - 2000, 480, 960, { start }), 2000, 3440)).toBeLessThan(1e-9)
    expect(getError(level, (i) => getLevelAt(i - 3440, 480, 960), 3440, 4880)).toBeLessThan(1e-9)
  })

  test.each([44100, 48000, 96000])('a loop at audio rate keeps its pitch for ten seconds at %d Hz', (sampleRate) => {
    for (const [attackMs, decayMs] of [[0.1, 0.1], [0.1, 1.17], [500 / 440, 500 / 440]] as const) {
      const [level, end] = run({ attackMs, decayMs, loop: 1 }, gates(Math.ceil((10 * sampleRate) / blockSize), []), { sampleRate })
      const period = ((attackMs + decayMs) * sampleRate) / 1000
      const ends = findEnds(end)
      expect(Math.abs(ends.length - level.length / period)).toBeLessThan(2)
      // Each on the first sample after its place, or right beside it because of rounding.
      ends.forEach((place, i) => expect(Math.abs(place - (i + 1) * period - 0.5)).toBeLessThan(0.51))
      expect(level.every((value) => value >= 0 && value <= 1)).toBe(true)
    }
  })

  test('goes on from the same place when its times change while it runs', () => {
    // Half of the rise is done after 1920 samples. The other half then takes 240, and the fall 480.
    const [level, end] = run({ attackMs: 80, decayMs: 80 }, gates(30, [0]), { knobs: [[15, { attackMs: 10, decayMs: 10 }]] })
    const place = 1919 / 3840
    const left = (1 - place) * 480
    const getExpected = (i: number) => (i < 1920 ? i / 3840 : i - 1919 < left ? place + (i - 1919) / 480 : getLevelAt(i - 1919 - left, 0, 480))
    expect(getError(level, getExpected)).toBeLessThan(1e-9)
    expect(findEnds(end)).toEqual([1919 + Math.ceil(left + 480)])
  })

  test('moves faster and slower with a signal on its times, without a jump', () => {
    const second = Float32Array.from({ length: 48000 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * i) / 12000))
    const gate = gates(375, [0, 20000])
    const still = run({}, gate, { patch: 'modulated', second: new Float32Array(48000) })
    expect(findEnds(still[1])).toEqual([9600, 29600])
    const [level, end] = run({}, gate, { patch: 'modulated', second })
    expect(findEnds(end)).toHaveLength(2)
    expect(findEnds(end)).not.toEqual([9600, 29600])
    for (let i = 1; i < level.length; i++) expect(Math.abs(level[i]! - level[i - 1]!)).toBeLessThan(0.02)
  })

  test('stays between 0 and 1 whatever a patch sets with every sample', () => {
    const [level, end] = run({}, gates(375, [100, 5000, 20000]), { patch: 'wild' })
    expect(level.every((value) => value >= 0 && value <= 1 + 1e-9)).toBe(true)
    expect(findEnds(end).length).toBeGreaterThan(10)
  })

  test('two of them start each other in a circle, from the first sample on', () => {
    const [a, b] = run({}, gates(375, []), { patch: 'circle' })
    // 144.48 and 168 samples, each up to the next whole one, and one more for the way back.
    const getExpected = (i: number, from: number, attack: number, decay: number) => {
      const time = (i % 314) - from
      return time < 0 ? 0 : getLevelAt(time, attack, decay)
    }
    expect(getError(a, (i) => getExpected(i, 0, 48.48, 96))).toBeLessThan(1e-9)
    expect(getError(b, (i) => getExpected(i, 145, 24, 144))).toBeLessThan(1e-9)
  })
})

describe('the curve envelope', () => {
  const { code } = standardMachines.get('Curve Envelope')!
  const sources = new Map(['Curve Envelope', 'Gate Shaper'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    return { module: new WebAssembly.Module(bytes), ...rest }
  }
  const use = (options: string) => `const envelope = useMachine('Curve Envelope'); const { level, end } = envelope({ ${options} }); out[0] = level; out[1] = end;`
  const patches = {
    single: build(use('gate: in[0]')),
    // The second input is the length in samples at 48000 Hz.
    moved: build(use('gate: in[0], lengthMs: in[1] / 48')),
    scanned: build(use('gate: in[0], hold: in[1]')),
    shaped: build(`const shaper = useMachine('Gate Shaper'); ${use('gate: shaper({ signal: in[0], lengthMs: 500 / 48 }).gate')}`),
    // The numbers change with every sample, also to what is far outside of their ranges.
    wild: build(use('gate: in[0], loopStart: 2 * noise(), hold: 2 * noise(), sync: in[1], lengthMs: 90 * noise()')),
    // The knobs are NaN while the second input is above 0.
    broken: build(`const x = in[1] > 0 ? 0 / in[2] : 0; ${use('gate: in[0], loopStart: x, hold: 0.3 + x, sync: x, lengthMs: 20 + x')}`),
  }

  interface Options {
    sampleRate?: number
    tempo?: number
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
    second?: Float32Array
    points?: readonly CurvePoint[]
    /** The block before which the patch is swapped for itself. */
    swapAt?: number
    /** Gets the position that the page marks after each block, or -1 for none. */
    marked?: number[]
  }
  const defaultPoints: readonly CurvePoint[] = [[0, 0], [0.01, 1], [0.3, 0.5, 4], [1, 0, 4]]

  /** The level and the end, without Play. */
  const run = (gate: Float32Array, settings: Settings = {}, { sampleRate = 48000, tempo = 120, knobs = [], patch = 'single', second, points = defaultPoints, swapAt, marked }: Options = {}) => {
    const { params, ...module } = patches[patch]
    const toValues = (values: Settings): ParamValues => [
      ...applySettings(params, Object.fromEntries(Object.entries(values).map(([name, value]) => [`envelope.${name}`, value]))),
      ...params.flatMap((param) => (param.points ? listCurveNumbers(param, points) : [])),
    ]
    const transport = new Transport(sampleRate)
    transport.set({ tempo, isPlaying: false }, 0)
    const silence = new Float32Array(gate.length)
    let current = settings
    const buffer = createScopeBuffer(0, module.channels.playheads)
    const reader = new ScopeReader(buffer)
    let instance = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport, buffer)
    const outputs = [new Float64Array(gate.length), new Float64Array(gate.length)] as const
    for (let i = 0; i < gate.length; i += blockSize) {
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      if (swapAt !== undefined && swapAt * blockSize === i) {
        const next = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
        new MemoryCopy(instance.memory!, next.memory!).run()
        instance = next
      }
      transport.moveTo(i)
      const inputs = [gate, second ?? silence, silence].slice(0, module.channels.inputs).map((input) => input.subarray(i, i + blockSize))
      instance.process(inputs).forEach((output, channel) => outputs[channel]!.set(output, i))
      marked?.push(reader.readPlayhead(0))
    }
    return outputs
  }

  const blocks = (n: number) => n * blockSize
  const toMs = (samples: number) => samples / 48
  /** Open at these places. Otherwise it is below 0, which is closed too. */
  const gates = (length: number, list: ReadonlyArray<readonly [start: number, length: number]>) => {
    const gate = new Float32Array(length).fill(-1)
    for (const [start, open] of list) gate.fill(1e-6, start, start + open)
    return gate
  }
  const findEnds = (end: Float64Array) => {
    expect(end.every((value) => value === 0 || value === 1)).toBe(true)
    return [...end.keys()].filter((i) => end[i])
  }
  /** The greatest distance from the curve at the positions that are expected, from one sample up to another. */
  const getError = (level: Float64Array, getPosition: (i: number) => number, { points = defaultPoints, from = 0, to = level.length } = {}) => {
    let error = 0
    for (let i = from; i < to; i++) error = Math.max(error, Math.abs(level[i]! - getCurveHeight(points, getPosition(i))))
    return error
  }
  const getGreatestStep = (level: Float64Array, from = 1) => {
    let step = 0
    for (let i = from; i < level.length; i++) step = Math.max(step, Math.abs(level[i]! - level[i - 1]!))
    return step
  }

  test('is silent by itself, and has names for its input, its outputs and its knobs', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 1, outputs: 0, cv: 2, playheads: 1 })
    expect(inputPorts).toEqual(single('gate'))
    expect(outputPorts).toEqual(single('level', 'end'))
    expect(params.map(({ name }) => name)).toEqual(['mode', 'loopStart', 'hold', 'shape', 'sync', 'noteLength', 'lengthMs'])
    expect(params.find(({ points }) => points)!.points).toEqual(defaultPoints)
  })

  test.each([22050, 48000, 96000])('a single trigger plays the whole curve as it is drawn at %d Hz, from the sample of the gate on', (sampleRate) => {
    const others: readonly CurvePoint[] = [[0, 0.25], [0.2, 1, -5], [0.4999, 0.125], [0.4999, 0.75], [1, 0, 3]]
    for (const points of [defaultPoints, others]) {
      for (const mode of ['hold', 'loop']) {
        const length = 0.02 * sampleRate
        const [level, end] = run(gates(blocks(20), [[100, 1]]), { mode, lengthMs: 20 }, { sampleRate, points })
        expect(level.subarray(0, 100).every((value) => value === 0)).toBe(true)
        expect(getError(level, (i) => (i - 100) / length, { points, from: 100 })).toBeLessThan(1e-9)
        expect(findEnds(end)).toEqual([100 + length])
        expect(level.subarray(100 + length).every((value) => value === 0)).toBe(true)
      }
    }
  })

  /** The curve takes 10 blocks, so each block goes on by a tenth. The gates are given in blocks. */
  const mark = (count: number, list: ReadonlyArray<readonly [start: number, length: number]>, settings: Settings = {}) => {
    const marked: number[] = []
    run(gates(blocks(count), list.map(([start, length]) => [blocks(start), blocks(length)])), { lengthMs: toMs(blocks(10)), ...settings }, { marked })
    // The last sample of a block is one before the next tenth.
    return marked.map((position) => (position < 0 ? null : Math.round(position * 10 * blockSize) / blockSize))
  }
  const late = 1 / blockSize

  test('marks where it is on the curve, and nothing before the start and after the end', () => {
    const rise = [1, 2, 3].map((tenths) => tenths - late)
    const release = [4, 5, 6, 7, 8, 9, 10].map((tenths) => tenths - late)
    // A short gate goes through.
    expect(mark(14, [[2, 1]])).toEqual([null, null, ...rise, ...release, null, null])
    // The hold is at 0.3.
    expect(mark(16, [[1, 6]])).toEqual([null, ...rise, 3, 3, 3, ...release, null, null])
    // A new gate starts it over at once.
    expect(mark(16, [[0, 1], [5, 1]])).toEqual([...rise, ...release.slice(0, 2), ...rise, ...release, null])
    // At the end of the curve, it is over, also while the gate is still open.
    expect(mark(12, [[0, 12]], { hold: 1 })).toEqual([...rise, ...release, null, null])
  })

  test('marks the way through a loop and through a cycle', () => {
    const looped = mark(12, [[0, 12]], { mode: 'loop', loopStart: 0.2, hold: 0.4 })
    expect(looped).toEqual([1, 2, 3, 4, 3, 4, 3, 4, 3, 4, 3, 4].map((tenths) => tenths - late))
    const cycled = mark(21, [], { mode: 'cycle' })
    expect(cycled).toEqual(Array.from({ length: 21 }, (_, i) => (i % 10) + 1 - late))
  })

  test('nothing happens without a gate', () => {
    const [level, end] = run(gates(blocks(20), []))
    expect(getPeak(level)).toBe(0)
    expect(findEnds(end)).toEqual([])
  })

  test('waits at the hold while the gate is open, and has its end after the rest', () => {
    const [level, end] = run(gates(blocks(60), [[100, 3000]]), { lengthMs: toMs(1000) })
    expect(getError(level, (i) => (i < 100 ? 1 : i < 3100 ? Math.min((i - 100) / 1000, 0.3) : 0.3 + (i - 3100) / 1000))).toBeLessThan(1e-9)
    expect(level.subarray(400, 3100).every((value) => Math.abs(value - 0.5) < 1e-12)).toBe(true)
    // It leaves the hold after the sample on which the gate closes.
    expect(findEnds(end)).toEqual([3100 + 700])
  })

  test('a gate that closes before the hold does not stop there', () => {
    const settings = { lengthMs: toMs(1000) }
    const once = run(gates(blocks(20), [[100, 1]]), settings)
    for (const length of [2, 50, 299]) expect(run(gates(blocks(20), [[100, length]]), settings)).toEqual(once)
  })

  test('with the hold at 1, it plays to its end however long the gate is open', () => {
    const [level, end] = run(gates(blocks(40), [[100, 4000]]), { lengthMs: toMs(1000), hold: 1 })
    expect(getError(level, (i) => (i < 100 ? 1 : (i - 100) / 1000))).toBeLessThan(1e-9)
    expect(findEnds(end)).toEqual([1100])
  })

  test('goes round in the loop while the gate is open, without a click by default', () => {
    const settings = { mode: 'loop', lengthMs: toMs(1000) }
    const [level, end] = run(gates(blocks(60), [[0, 3000]]), settings)
    const getOpenPosition = (i: number) => (i < 300 ? i / 1000 : 0.005 + ((i - 300) % 295) / 1000)
    const last = getOpenPosition(2999)
    expect(getError(level, (i) => (i < 3000 ? getOpenPosition(i) : last + (i - 2999) / 1000))).toBeLessThan(1e-6)
    // The rise goes by 0.1 per sample here.
    expect(getGreatestStep(level)).toBeLessThan(0.1 + 1e-6)
    expect(findEnds(end)).toEqual([2999 + Math.ceil((1 - last) * 1000 - 1e-6)])
  })

  test('a cycle repeats the whole curve without a gate, and a gate starts it over on its sample', () => {
    const settings = { mode: 'cycle', lengthMs: toMs(1000) }
    const [level, end] = run(gates(blocks(40), []), settings)
    expect(getError(level, (i) => (i % 1000) / 1000)).toBeLessThan(1e-6)
    expect(findEnds(end)).toEqual([1000, 2000, 3000, 4000, 5000])
    const [again, ends] = run(gates(blocks(40), [[1500, 600]]), settings)
    expect(findEnds(ends)).toEqual([1000, 2500, 3500, 4500])
    expect(getError(again, (i) => (i - 1500) / 1000, { from: 1510, to: 2500 })).toBeLessThan(1e-6)
    // Rounds that are no whole number of samples do not get late.
    const count = findEnds(run(gates(blocks(3750), []), { mode: 'cycle', lengthMs: toMs(100.3) })[1]).length
    expect(Math.abs(count - blocks(3750) / 100.3)).toBeLessThan(1)
  })

  test('a gate before the end starts again without a click, and with a rise that is as fast as it is drawn', () => {
    const settings = { lengthMs: toMs(10000) }
    // During the rise, the fall, the hold and the release.
    for (const [open, second] of [[1, 50], [1, 1500], [5000, 5001], [1, 4500]] as const) {
      const [level, end] = run(gates(blocks(200), [[0, open], [second, 1]]), settings)
      const before = level[second - 1]!
      expect(before).toBeGreaterThan(0.1)
      // The rise takes 100 samples.
      expect(getGreatestStep(level)).toBeLessThan(0.01 + 1e-9)
      expect(Math.abs(level[second]! - before)).toBeLessThan(1e-9)
      for (let i = second; i < second + 100; i++) {
        expect(level[i]!).toBeCloseTo(Math.max((i - second) / 100, before * (1 - (i - second) / 10000)), 9)
      }
      expect(getError(level, (i) => (i - second) / 10000, { from: second + 100 })).toBeLessThan(1e-9)
      expect(findEnds(end)).toEqual([second + 10000])
    }
  })

  test('the gates of Gate Shaper that close for a single sample start it again from the hold', () => {
    const [level, end] = run(gates(blocks(40), [[0, 1], [400, 1], [800, 1]]), { lengthMs: toMs(1000) }, { patch: 'shaped' })
    expect(findEnds(end)).toHaveLength(1)
    // Each opens a sample later, and gets to the top 10 samples after that.
    for (const start of [401, 801]) {
      expect(level[start - 1]!).toBeGreaterThan(0.45)
      expect(Math.min(...level.subarray(start, start + 10))).toBeGreaterThan(0.45)
      expect(level[start + 10]!).toBeCloseTo(1, 9)
    }
  })

  test('many gates in a row never lift the level above the curve', () => {
    const points: readonly CurvePoint[] = [[0, 0], [0.1, 0.5], [1, 0]]
    const list = Array.from({ length: 80 }, (_, i) => [i * 150, 1] as const)
    const [level] = run(gates(blocks(120), list), { lengthMs: toMs(1000) }, { points })
    expect(getPeak(level)).toBeLessThan(0.5 + 1e-9)
    // What is kept sinks, also if the curve holds below it.
    const [held] = run(gates(blocks(60), [[0, 1], [100, 5000]]), { hold: 0.01, lengthMs: toMs(1000) }, { points })
    expect(held[4000]!).toBeCloseTo(0.05, 9)
  })

  test('takes its length from the tempo with sync, without Play', () => {
    const getEnd = (noteLength: string, tempo: number) => findEnds(run(gates(blocks(1600), [[10, 1]]), { sync: 1, noteLength, lengthMs: 5 }, { tempo })[1])
    expect(getEnd('1/4', 120)).toEqual([10 + 24000])
    expect(getEnd('1/16', 100)).toEqual([10 + 7200])
    expect(getEnd('1/8 triplet', 120)).toEqual([10 + 8000])
    expect(getEnd('1 bar', 240)).toEqual([10 + 48000])
    expect(getEnd('8 bars', 960)).toEqual([10 + 96000])
  })

  test('goes on from the same place when its length changes while it runs', () => {
    // Half of it is done after 1920 samples. The rest then takes 240.
    const [level, end] = run(gates(blocks(30), [[0, 1]]), { lengthMs: toMs(3840) }, { knobs: [[15, { lengthMs: toMs(480) }]] })
    const place = 1919 / 3840
    expect(getError(level, (i) => (i < 1920 ? i / 3840 : place + (i - 1919) / 480))).toBeLessThan(1e-9)
    expect(findEnds(end)).toEqual([1919 + Math.ceil((1 - place) * 480)])
    // A cable moves it with every sample.
    const second = Float32Array.from({ length: blocks(100) }, (_, i) => 5000 + 3000 * Math.sin(i / 500))
    const [moved, ends] = run(gates(blocks(100), [[0, 1]]), {}, { patch: 'moved', second })
    let position = 0
    const positions = Array.from(second, (length, i) => (i === 0 ? 0 : (position += 1 / length)))
    expect(getError(moved, (i) => Math.min(positions[i]!, 1))).toBeLessThan(1e-6)
    expect(findEnds(ends)).toHaveLength(1)
  })

  test('slides back when the hold moves back while it waits', () => {
    const straight: readonly CurvePoint[] = [[0, 0], [1, 1]]
    const gate = gates(blocks(100), [[0, blocks(100)]])
    const [level] = run(gate, { hold: 0.75, lengthMs: toMs(1000) }, { points: straight, knobs: [[20, { hold: 0.25 }]] })
    expect(level[blocks(20) - 1]!).toBeCloseTo(0.75, 9)
    // Within 20 ms, 960 samples, for the whole curve.
    expect(getGreatestStep(level, blocks(20))).toBeLessThan(1 / 960 + 1e-9)
    expect(level[blocks(20) + 500]!).toBeCloseTo(0.25, 9)
    // From a cycle to the hold too.
    const [cycle] = run(gate, { mode: 'cycle', hold: 0.25, lengthMs: toMs(4000) }, { points: straight, knobs: [[25, { mode: 'hold' }]] })
    expect(getGreatestStep(cycle.subarray(0, blocks(31)))).toBeLessThan(1 / 960 + 1e-9)
    // A slow cable moves through the curve.
    const second = Float32Array.from(gate, (_, i) => 0.5 + 0.25 * Math.sin(i / 2000))
    const [scanned] = run(gate, { lengthMs: 1 }, { patch: 'scanned', points: straight, second })
    for (let i = 100; i < second.length; i++) expect(Math.abs(scanned[i]! - second[i]!)).toBeLessThan(1e-6)
  })

  test('a cycle that is switched on starts at once, and one that is switched off still ends', () => {
    const settings = { hold: 0.3, lengthMs: toMs(1000) }
    const [level, end] = run(gates(blocks(40), []), settings, { knobs: [[2, { mode: 'cycle' }], [12, { mode: 'hold' }]] })
    expect(findEnds(end)).toEqual([1256, 2256])
    expect(getError(level, (i) => (i < 256 || i >= 2256 ? 1 : ((i - 256) % 1000) / 1000))).toBeLessThan(1e-6)
  })

  test('stays between 0 and 1 whatever a patch sets with every sample', () => {
    const gate = gates(blocks(400), [[100, 1], [5000, 9000], [20000, 20000]])
    const second = gate.map((_, i) => (i % 3000 < 500 ? 1 : 0))
    for (const mode of ['hold', 'loop', 'cycle']) {
      const [level, end] = run(gate, { mode }, { patch: 'wild', second })
      expect(level.every((value) => value >= 0 && value <= 1 + 1e-9)).toBe(true)
      expect(findEnds(end).length).toBeGreaterThan(0)
    }
  })

  test('nothing stays broken after NaN and infinities in the gate or in the knobs', () => {
    const good = gates(blocks(80), [[blocks(40), 2000]])
    const expected = run(good, { lengthMs: 20 })[0].subarray(blocks(40))
    for (const bad of [NaN, -Infinity, Infinity]) {
      const [level] = run(good.map((x, i) => (i >= 110 && i < 2000 ? bad : x)), { lengthMs: 20 })
      expect(level.every(Number.isFinite)).toBe(true)
      expect(level.subarray(blocks(40))).toEqual(expected)
    }
    const gate = gates(blocks(80), [[100, 500], [blocks(40), 2000]])
    const second = gate.map((_, i) => (i < 2000 ? 1 : 0))
    for (const mode of ['hold', 'loop', 'cycle']) {
      const [level] = run(gate, { mode }, { patch: 'broken', second })
      expect(level.every(Number.isFinite)).toBe(true)
      if (mode === 'hold') expect(level.subarray(blocks(40))).toEqual(expected)
      else expect(getPeak(level.subarray(blocks(40)))).toBeGreaterThan(0.9)
    }
  })

  test('goes on when the patch is swapped', () => {
    const gate = gates(blocks(60), [[100, 1], [1000, 2000], [3500, 1]])
    for (const mode of ['hold', 'loop', 'cycle']) {
      for (const swapAt of [1, 5, 9, 20, 28]) expect(run(gate, { mode, lengthMs: 20 }, { swapAt })).toEqual(run(gate, { mode, lengthMs: 20 }))
    }
  })
})

describe('the LFO', () => {
  const { code } = standardMachines.get('LFO')!
  const sources = new Map(['Clock', 'Divider', 'LFO', 'Shift Register'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    return { module: new WebAssembly.Module(bytes), ...rest }
  }
  const patches = {
    single: build("const lfo = useMachine('LFO'); out[0] = lfo({ clock: in[0], reset: in[1] }).value;"),
    pair: build(`
      const lfo = useMachine('LFO');
      const other = useMachine('LFO');
      out[0] = lfo({ clock: in[0], reset: in[1] }).value;
      out[1] = other({ clock: in[0], reset: in[1] }).value;`),
    clocked: build(`
      const clock = useMachine('Clock');
      const lfo = useMachine('LFO');
      const { gate, reset } = clock();
      out[0] = lfo({ clock: gate, reset }).value;
      out[1] = gate;`),
    // Every few gates of the clock start the wave over.
    divided: build(`
      const clock = useMachine('Clock');
      const divider = useMachine('Divider');
      const lfo = useMachine('LFO');
      const { gate, reset } = clock();
      const { gateA } = divider({ clock: gate, reset });
      out[0] = lfo({ clock: gate, reset: gateA }).value;
      out[1] = gate;`),
    loop: build(`
      const clock = useMachine('Clock');
      const loop = useMachine('Shift Register');
      const lfo = useMachine('LFO');
      const { gate, reset } = clock();
      const hit = loop({ clock: gate, reset }).gate;
      out[0] = lfo({ clock: hit }).value;
      out[1] = hit;`),
    // All of the params change with every sample, also to what is far outside of their ranges.
    wild: build(`
      const lfo = useMachine('LFO');
      out[0] = lfo({
        clock: in[0], reset: in[1], width: 3 * noise(), phase: 3 * noise(), rateHz: 500 * noise(),
        cycles: 40 * noise(), steps: 100 * noise(), seed: 200 * noise(),
      }).value;`),
    // The rate is NaN for a moment.
    broken: build("const lfo = useMachine('LFO'); out[0] = lfo({ rateHz: in[0] > 0 ? 0 / in[1] : 5 }).value;"),
  }

  type Settings = Record<string, string | number>
  interface Options {
    sampleRate?: number
    changes?: Change[]
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
    clock?: Float32Array
    reset?: Float32Array
    /** The block before which the patch is swapped for itself. */
    swapAt?: number
  }

  const shapes = ['sine', 'triangle', 'saw up', 'saw down', 'pulse', 'random', 'smooth random']

  /** What the outputs give, without Play. Settings without a dot are those of the LFO. */
  const run = (settings: Settings, length: number, { sampleRate = 48000, changes = [], knobs = [], patch = 'single', clock, reset, swapAt }: Options = {}) => {
    const { params, ...module } = patches[patch]
    const toValues = (values: Settings) =>
      applySettings(params, Object.fromEntries(Object.entries(values).map(([name, value]) => [name.includes('.') ? name : `lfo.${name}`, value])))
    const transport = new Transport(sampleRate)
    const silence = new Float32Array(length)
    let current = settings
    let changed = 0
    let instance = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
    const outputs = Array.from({ length: module.channels.outputs }, () => new Float64Array(length))
    for (let i = 0; i < length; i += blockSize) {
      for (; changed < changes.length && changes[changed]![0] * sampleRate <= i; changed++) transport.set(changes[changed]![1], i)
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      if (swapAt !== undefined && swapAt * blockSize === i) {
        const next = new WasmPatch(module, sampleRate, blockSize, toValues(current), transport)
        new MemoryCopy(instance.memory!, next.memory!).run()
        instance = next
      }
      transport.moveTo(i)
      const inputs = [clock ?? silence, reset ?? silence].slice(0, module.channels.inputs).map((input) => input.subarray(i, i + blockSize))
      instance.process(inputs).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }

  /** Open for a few samples from each of the places on. Otherwise it is below 0, which is closed too. */
  const gates = (length: number, places: readonly number[], open = 5) => {
    const gate = new Float32Array(length).fill(-1)
    for (const place of places) gate.fill(0.5, place, place + open)
    return gate
  }
  const count = (length: number, create: (i: number) => number) => Array.from({ length }, (_, i) => create(i))
  const blocks = (n: number) => n * blockSize

  /** The shapes that need no random values, at a place in cycles. */
  const getWave = (shape: string, x: number, width = 0.5) => {
    const t = x - Math.floor(x)
    if (shape === 'sine') return Math.sin(2 * Math.PI * t)
    if (shape === 'saw up') return 2 * t - 1
    if (shape === 'saw down') return 1 - 2 * t
    if (shape === 'pulse') return t < width ? 1 : -1
    const position = (t + width / 2) % 1
    return position < width ? (2 * position) / width - 1 : 1 - (2 * (position - width)) / (1 - width)
  }
  const plainShapes = shapes.slice(0, 5)
  /**
   * How many samples are off, from one up to another. Next to a jump, a sample can be on the other side of it because of
   * rounding.
   */
  const countErrors = (samples: Float64Array, getExpected: (i: number) => number, from = 0, to = samples.length) => {
    let errors = 0
    for (let i = from; i < to; i++) {
      if (![i, i - 1e-3, i + 1e-3].some((place) => Math.abs(samples[i]! - getExpected(place)) < 1e-4)) errors++
    }
    return errors
  }
  const getStep = (samples: Float64Array) => samples.reduce((most, value, i) => Math.max(most, i > 0 ? Math.abs(value - samples[i - 1]!) : 0), 0)
  const findJumps = (samples: Float64Array, size = 1e-3) => [...samples.keys()].filter((i) => i > 0 && Math.abs(samples[i]! - samples[i - 1]!) > size)

  test('is silent by itself, and has a single output that its scope shows', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 2, outputs: 0, cv: 1, scopes: 1 })
    expect([...inputPorts!].map(({ name }) => name).sort()).toEqual(['clock', 'reset'])
    expect(outputPorts).toEqual(single('value'))
    expect(params.map(({ name }) => name)).toEqual(['shape', 'width', 'phase', 'sync', 'rateHz', 'noteLength', 'cycles', 'steps', 'seed', 'view'])
    expect(params[0]!.choices).toEqual(shapes)
  })

  describe.each([44100, 48000])('at %d Hz', (sampleRate) => {
    test.each(plainShapes)('%s has its shape from the first sample on, at its own rate', (shape) => {
      for (const [rateHz, width, phase] of [[1, 0.5, 0], [0.3, 0.2, 0.3], [30, 0.8, 0.75]] as const) {
        const [samples] = run({ shape, rateHz, width, phase }, blocks(800), { sampleRate })
        expect(countErrors(samples!, (i) => getWave(shape, (i * rateHz) / sampleRate + phase, width)), `${rateHz} Hz`).toBe(0)
      }
    })

    test.each(plainShapes)('%s follows the beats, for every note length', (shape) => {
      const lengths = { '1/16': 1 / 4, '1/8 triplet': 1 / 3, '1/8 dotted': 3 / 4, '1/4': 1, '1 bar': 4, '8 bars': 32 }
      for (const [noteLength, beats] of Object.entries(lengths)) {
        const [samples] = run({ shape, sync: 'beats', noteLength }, blocks(600), { sampleRate, changes: [playAt(97)] })
        expect(countErrors(samples!, (i) => getWave(shape, (i * 97) / 60 / sampleRate / beats)), noteLength).toBe(0)
      }
    })

    test.each(plainShapes)('%s follows a clock, for any number of cycles and steps', (shape) => {
      // An uneven number of samples per step, as most clocks have.
      const step = sampleRate / 97.3
      const length = blocks(700)
      const clock = gates(length, count(Math.ceil(length / step), (i) => Math.ceil(i * step)))
      for (const [cycles, steps] of [[1, 1], [1, 4], [4, 1], [3, 4], [1, 16], [16, 7]] as const) {
        const [samples] = run({ shape, sync: 'clock', cycles, steps }, length, { sampleRate, clock })
        // The steps differ by a sample, so it is up to two samples off.
        const isRight = (i: number) => [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2].some((shift) => Math.abs(samples![i]! - getWave(shape, ((i + shift) / step / steps) * cycles)) < 0.02 * cycles)
        const wrong = [...samples!.keys()].filter((i) => i > step * 40 && !isRight(i))
        expect(wrong, `${cycles} in ${steps}`).toEqual([])
      }
    })
  })

  test('random stays the same for a cycle, and smooth random moves to the same values', () => {
    const [steps] = run({ shape: 'random', rateHz: 10 }, 48000 * 40)
    const values = count(400, (i) => steps![i * 4800 + 2400]!)
    expect(countErrors(steps!, (i) => values[Math.floor(Math.max(i, 0) / 4800)] ?? 0)).toBe(0)
    expect(new Set(values).size).toBe(400)
    expect(Math.min(...values)).toBeWithin(-1, -0.95)
    expect(Math.max(...values)).toBeWithin(0.95, 1)
    expect(Math.abs(values.reduce((sum, value) => sum + value, 0) / 400)).toBeLessThan(0.1)

    const [smooth] = run({ shape: 'smooth random', rateHz: 10 }, 48000 * 40)
    values.forEach((value, i) => expect(smooth![i * 4800]!).toBeCloseTo(value, 5))
    expect(getPeak(smooth!)).toBeLessThanOrEqual(1)
    // The steepest place is in the middle, one and a half times as steep as a line, over up to 2.
    expect(getStep(smooth!)).toBeLessThan((2 * 1.5) / 4800)
  })

  test('two of them move alike with the same settings, and not with another seed', () => {
    for (const shape of ['random', 'smooth random']) {
      const settings = { shape, rateHz: 50, 'other.shape': shape, 'other.rateHz': 50 }
      const [first, second] = run(settings, blocks(400), { patch: 'pair' })
      expect(first).toEqual(second!)
      const [same, other] = run({ ...settings, 'other.seed': 1 }, blocks(400), { patch: 'pair' })
      expect(same).toEqual(first!)
      expect(other!.filter((value, i) => value === same![i]).length).toBeLessThan(10)
    }
  })

  test('two of them on the same clock stay apart by the phase', () => {
    const length = blocks(600)
    const clock = gates(length, count(77, (i) => i * 1000))
    const settings = { sync: 'clock', steps: 4, 'other.sync': 'clock', 'other.steps': 4, 'other.phase': 0.25 }
    const [first, second] = run(settings, length, { patch: 'pair', clock })
    for (let i = 10000; i < length - 1000; i++) expect(second![i]!).toBeCloseTo(first![i + 1000]!, 4)
  })

  test('starts over with Play when it follows the beats, and stands still without', () => {
    for (const shape of shapes) {
      const [samples] = run({ shape, sync: 'beats', noteLength: '1/4' }, 48000 * 4, { changes: [playAt(120, 0.5), stopAt(1.7), playAt(120, 2.5)] })
      const start = Math.ceil(24000 / blockSize) * blockSize
      const stop = Math.ceil(81600 / blockSize) * blockSize
      const again = Math.ceil(120000 / blockSize) * blockSize
      expect(new Set(samples!.subarray(0, start + 1)).size, shape).toBe(1)
      expect(new Set(samples!.subarray(stop, again)).size, shape).toBe(1)
      expect(samples!.slice(again, again + 40000), shape).toEqual(samples!.slice(start, start + 40000))
    }
  })

  test('a reset starts over on its sample, whatever it follows', () => {
    const length = blocks(500)
    const place = 30011
    const clock = gates(length, count(64, (i) => i * 1000))
    for (const shape of shapes) {
      for (const sync of ['free', 'beats', 'clock']) {
        const settings = { shape, sync, rateHz: 7, noteLength: '1/8', steps: 8, phase: 0.1 }
        const options = { changes: [playAt(120)], clock }
        const [plain] = run(settings, length, options)
        const [samples] = run(settings, length, { ...options, reset: gates(length, [place], 2000) })
        const context = `${shape}, ${sync}`
        expect(samples!.slice(0, place), context).toEqual(plain!.slice(0, place))
        // The beats have moved on by a sample, and a jump can be one more off because of rounding.
        expect(samples![place]!, context).toBeCloseTo(plain![0]!, 3)
        if (sync === 'clock') {
          // It waits for the next gate, which is the first step.
          expect(new Set(samples!.subarray(place, 31000)).size, context).toBe(1)
          const errors = countErrors(samples!.subarray(31000), (i) => getWave(shape, i / 8000 + 0.1), 0, 8000)
          // On the gate itself, it has already moved, by half of what it does in a sample.
          if (plainShapes.includes(shape)) expect(errors, context).toBeLessThanOrEqual(1)
        } else {
          const wrong = count(20000, (i) => i).filter((i) => ![i - 1, i, i + 1, i + 2].some((at) => Math.abs(samples![place + i]! - (plain![at] ?? NaN)) < 1e-3))
          expect(wrong, context).toEqual([])
        }
      }
    }
  })

  test('is in step with the clock from its first gate on, each time Play starts', () => {
    const settings = { shape: 'random', sync: 'clock', cycles: 1, steps: 4 }
    const [samples, gate] = run(settings, 48000 * 6, { patch: 'clocked', changes: [playAt(120), stopAt(1.55), playAt(120, 3)] })
    const opened = [...gate!.keys()].filter((i) => gate![i]! > (gate![i - 1] ?? 0))
    const again = opened.findIndex((i) => i >= 144000)
    const starts = [...opened.slice(0, again).filter((_, i) => i % 4 === 0), ...opened.slice(again).filter((_, i) => i % 4 === 0)]
    // The first value is there from the start.
    expect(findJumps(samples!)).toEqual(starts.slice(1))
    // The same series again.
    const values = starts.map((i) => samples![i]!)
    const second = starts.findIndex((i) => i >= 144000)
    expect(values.slice(second, second + 3)).toEqual(values.slice(0, 3))
  })

  test('follows swing exactly, so that each step takes its part of the wave', () => {
    const [samples, gate] = run({ sync: 'clock', shape: 'saw up', steps: 4, 'clock.swing': 0.5 }, 48000 * 4, { patch: 'clocked', changes: [playAt(120)] })
    const opened = [...gate!.keys()].filter((i) => gate![i]! > (gate![i - 1] ?? 0))
    opened.forEach((start, i) => {
      if (i < 8 || i + 1 >= opened.length) return
      const end = opened[i + 1]!
      for (const part of [0, 0.25, 0.5, 0.99]) {
        const at = start + Math.round((end - start) * part)
        expect(samples![at]!, `step ${i}, ${part}`).toBeCloseTo((2 * ((i % 4) + (at - start) / (end - start))) / 4 - 1, 3)
      }
    })
  })

  /**
   * The greatest distance of a rising saw from where it should be, in cycles, from one step up to the last whole one. It
   * takes a number of steps, and the first gate of each round starts it over.
   */
  const getSwingError = (samples: Float64Array, places: readonly number[], steps: number, from: number) => {
    let error = 0
    for (let step = from; step + 1 < places.length; step++) {
      const [start, end] = [places[step]!, places[step + 1]!]
      for (let i = start; i < end; i++) {
        const expected = ((step % steps) + (i - start) / (end - start)) / steps
        error = Math.max(error, Math.abs((samples[i]! + 1) / 2 - expected))
      }
    }
    return error
  }
  /** Where the gates of a clock with the strongest swing open. */
  const swung = (length: number) => count(length, (i) => Math.floor(i / 2) * 12000 + (i % 2) * 9000)

  test.each([2, 3, 4, 5, 7])('follows swing with a reset after every %d steps', (steps) => {
    const places = swung(40)
    const length = blocks(1900)
    const resets = places.filter((_, i) => i % steps === 0)
    const [samples] = run({ shape: 'saw up', sync: 'clock', steps }, length, { clock: gates(length, places), reset: gates(length, resets) })
    // In the first round, it gets to know both lengths, and catches up.
    expect(getSwingError(samples!, places, steps, steps)).toBeLessThan(1e-3)

    const settings = { shape: 'saw up', sync: 'clock', steps, 'divider.a': steps, 'clock.swing': 0.5 }
    const [divided, gate] = run(settings, 48000 * 5, { patch: 'divided', changes: [playAt(120)] })
    const opened = [...gate!.keys()].filter((i) => gate![i]! > (gate![i - 1] ?? 0))
    expect(opened.length).toBeGreaterThan(35)
    expect(getSwingError(divided!, opened, steps, steps)).toBeLessThan(1e-3)
  })

  test.each([5, 6])('follows swing after a reset between two gates, in step %d', (step) => {
    const places = swung(20)
    const length = blocks(1000)
    for (const part of [100, 1500, 2900]) {
      const place = places[step]! + part
      const [samples] = run({ shape: 'saw up', sync: 'clock', steps: 4 }, length, { clock: gates(length, places), reset: gates(length, [place]) })
      expect(new Set(samples!.subarray(place, places[step + 1])).size).toBe(1)
      expect(samples![place]).toBeCloseTo(-1, 5)
      expect(getSwingError(samples!, places.slice(step + 1), 4, 0), `${part}`).toBeLessThan(1e-3)
    }
  })

  test('has the right swing from the first gate on after Play is switched on again, however soon', () => {
    // Within a long and a short step, for less than one and for several.
    for (const stop of [0.8, 0.95, 1.07]) {
      for (const pause of [0.02, 0.1, 0.25, 2]) {
        const start = Math.ceil(((stop + pause) * 48000) / blockSize) * blockSize
        const changes = [playAt(120), stopAt(stop), playAt(120, stop + pause)]
        const [samples, gate] = run({ shape: 'saw up', sync: 'clock', steps: 4, 'clock.swing': 0.5 }, start + 48000, { patch: 'clocked', changes })
        const opened = [...gate!.keys()].filter((i) => i > start && gate![i]! > gate![i - 1]!)
        expect(getSwingError(samples!, opened, 4, 0), `${stop}, ${pause}`).toBeLessThan(1e-3)
      }
    }
  })

  test('is not disturbed by Play if its clock does not follow it', () => {
    const length = blocks(700)
    // The steps of a rate that is no whole number of samples differ by one.
    const places = count(29, (i) => Math.ceil(Math.floor(i / 2) * 6000.7 + (i % 2) * 4500.3))
    const clock = gates(length, places)
    const settings = { shape: 'saw up', sync: 'clock', steps: 4 }
    for (const start of count(20, (i) => blocks(300 + 7 * i))) {
      const changes = [playAt(120), stopAt((start - blocks(5)) / 48000), playAt(120, start / 48000)]
      // The reset comes with every fifth gate, or from what does follow Play.
      for (const resets of [places.filter((_, i) => i % 5 === 0), [start + 1]]) {
        const options = { clock, reset: gates(length, resets) }
        expect(run(settings, length, { ...options, changes }), `${start}`).toEqual(run(settings, length, options))
      }
    }
  })

  // It stops, goes on, gets slower and faster, and ends with gates of any distance.
  const uneven = (() => {
    const steps = [...count(8, () => 1000), 20000, ...count(8, () => 1000), ...count(8, () => 2500), ...count(12, () => 600), ...count(30, (i) => 300 + ((i * 7919) % 1700))]
    const places = [0]
    for (const step of steps) places.push(places.at(-1)! + step)
    const length = Math.ceil((places.at(-1)! + 3000) / blockSize) * blockSize
    return { places, length, clock: gates(length, places) }
  })()

  test('does not jump with an uneven clock, except where the shape does', () => {
    const { places, length, clock } = uneven
    for (const [shape, slope] of [['sine', 2 * Math.PI], ['triangle', 4], ['smooth random', 3]] as const) {
      for (const [cycles, steps] of [[1, 4], [1, 1], [2, 3]] as const) {
        const [samples] = run({ shape, sync: 'clock', cycles, steps }, length, { clock })
        // Up to one and a half times as fast as the shortest step says.
        expect(getStep(samples!), `${shape}, ${cycles} in ${steps}`).toBeLessThan((slope * 1.5 * cycles) / steps / 300)
      }
    }
    for (const shape of ['random', 'saw up', 'pulse']) {
      const [samples] = run({ shape, sync: 'clock', steps: 3, width: 1 / 3 }, length, { clock })
      const starts = places.filter((_, i) => i > 0 && i % 3 === 0)
      const jumps = findJumps(samples!, shape === 'random' ? 1e-6 : 0.05).filter((i) => shape !== 'pulse' || samples![i]! > 0)
      if (shape === 'saw up') expect(jumps.filter((i) => samples![i]! < samples![i - 1]!)).toEqual(starts)
      else expect(jumps).toEqual(starts)
    }
  })

  test('waits at the end of a step for a clock that stops', () => {
    const { places, length, clock } = uneven
    for (const shape of shapes) {
      const [samples] = run({ shape, sync: 'clock', steps: 3 }, length, { clock })
      const [start, end] = [places[8]!, places[9]!]
      expect(new Set(samples!.subarray(start + 1100, end)).size, shape).toBe(1)
    }
  })

  test('is back in step soon after the clock got faster or slower', () => {
    for (const second of [500, 1900, 7000]) {
      const places = [...count(16, (i) => i * 1000), ...count(16, (i) => 16000 + i * second)]
      const length = Math.ceil((16000 + 15 * second) / blockSize) * blockSize
      const [samples] = run({ sync: 'clock', steps: 4 }, length, { clock: gates(length, places) })
      expect(countErrors(samples!, (i) => getWave('sine', (i - 16000) / second / 4), 16000 + 8 * second), `${second}`).toBe(0)
    }
  })

  test('takes the gates of a shift register', () => {
    const [samples, hit] = run({ shape: 'random', sync: 'clock', steps: 1, 'loop.chance': 0.3 }, 48000 * 8, { patch: 'loop', changes: [playAt(120)] })
    const opened = [...hit!.keys()].filter((i) => hit![i]! > (hit![i - 1] ?? 0))
    expect(opened.length).toBeGreaterThan(10)
    expect(findJumps(samples!)).toEqual(opened.slice(1))
  })

  test('does not jump when its knobs are turned, and is in step again after a cycle', () => {
    const length = blocks(1500)
    const clock = gates(length, count(length / 1000, (i) => i * 1000))
    const changes = [playAt(120)]
    for (const [shape, slope] of [['sine', 2 * Math.PI], ['triangle', 4], ['smooth random', 3]] as const) {
      for (const rates of [[1, 13], [40, 0.1]] as const) {
        const [samples] = run({ shape, rateHz: rates[0] }, length, { knobs: [[333, { rateHz: rates[1] }]] })
        expect(getStep(samples!), shape).toBeLessThan((slope * 1.0001 * Math.max(...rates)) / 48000)
      }
      const [beats] = run({ shape, sync: 'beats', noteLength: '1/4' }, length, { changes, knobs: [[333, { noteLength: '1/8 dotted' }], [777, { noteLength: '1/2' }]] })
      expect(getStep(beats!), shape).toBeLessThan((slope * 1.5) / 18000)
      const [steps] = run({ shape, sync: 'clock', steps: 8 }, length, { clock, knobs: [[333, { steps: 5 }], [777, { cycles: 2, steps: 7 }]] })
      expect(getStep(steps!), shape).toBeLessThan((slope * 1.5 * 2) / 7000)
      if (shape !== 'sine') continue
      expect(countErrors(beats!, (i) => getWave(shape, i / 48000), blocks(777) + 48000)).toBe(0)
      expect(countErrors(steps!, (i) => getWave(shape, (i * 2) / 7000), blocks(777) + 7000, length - 1000)).toBe(0)
    }
  })

  test('the other shapes start no cycle out of time when the length changes', () => {
    const [samples] = run({ shape: 'random', sync: 'beats', noteLength: '1/4' }, 48000 * 4, { changes: [playAt(120)], knobs: [[333, { noteLength: '1/8' }], [777, { noteLength: '1/2' }]] })
    // After 0.89 seconds, there is an eighth note every 0.25 seconds, and after 2.07 seconds, a half note every second.
    const places = [24000, 48000, 60000, 72000, 84000, 96000, 144000]
    const jumps = findJumps(samples!)
    expect(jumps).toHaveLength(places.length)
    jumps.forEach((jump, i) => expect(Math.abs(jump - places[i]!)).toBeLessThanOrEqual(1))
  })

  test.each(shapes)('%s plays on bit for bit when its patch is swapped for itself', (shape) => {
    const { clock, length } = uneven
    for (const sync of ['free', 'beats', 'clock']) {
      const settings = { shape, sync, rateHz: 7, noteLength: '1/8', cycles: 2, steps: 3 }
      const options = { clock, reset: gates(length, [5000, 41000]), changes: [playAt(120)] }
      const [plain] = run(settings, length, options)
      for (const swapAt of [1, 100, 330]) expect(run(settings, length, { ...options, swapAt })[0], `${sync}, block ${swapAt}`).toEqual(plain!)
    }
  })

  test('stays between -1 and 1 whatever a patch sets with every sample, and gets over NaN', () => {
    const { clock, length } = uneven
    for (const shape of shapes) {
      for (const sync of ['free', 'beats', 'clock']) {
        const [samples] = run({ shape, sync }, length, { patch: 'wild', clock, reset: gates(length, [9000, 30000]), changes: [playAt(240)] })
        expect(samples!.every((value) => Math.abs(value) <= 1 + 1e-9), `${shape}, ${sync}`).toBe(true)
      }
      const [samples] = run({ shape }, blocks(500), { patch: 'broken', clock: gates(blocks(500), [20000]) })
      expect(getPeak(samples!.subarray(30000)), shape).toBeWithin(0.1, 1.0001)
    }
  })
})

describe('the lowpass gate', () => {
  const { code } = standardMachines.get('Lowpass Gate')!
  const sources = new Map(['Clock', 'Complex', 'Envelope', 'Lowpass Gate'].map((name) => [name, standardMachines.get(name)!.code]))
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    return patch!
  }
  const modes = ['both', 'lowpass', 'level'] as const
  const compare = (mode: string) => `
    const { lowpassGate } = useLib('std_filters');
    const lpg = useMachine('Lowpass Gate');
    const { signal, open } = lpg({ signal: in[0], level: in[1] });
    out[0] = signal;
    out[1] = open;
    const decayMs = createParam(10, 10000, 1000);
    const resonance = createParam(0, 0.9, 0.2);
    out[2] = lowpassGate(in[0], in[1], { decay: msToSamples(decayMs), resonance, mode: '${mode}' });
    out[3] = lowpassGate(1, in[1], { decay: msToSamples(decayMs), mode: 'level' });`
  const patches = {
    // Next to the machine, the lib function with the same settings.
    both: build(compare('both')),
    lowpass: build(compare('lowpass')),
    level: build(compare('level')),
    // All of the params change with every sample, also to what is far outside of their ranges.
    wild: build(`
      const lpg = useMachine('Lowpass Gate');
      const { signal, open } = lpg({
        signal: in[0], level: in[1], decayMs: 20000 * noise(), resonance: 5 * noise(), mode: noise() > 0 ? 'both' : 'lowpass',
      });
      out[0] = signal;
      out[1] = open;`),
    withEnvelope: build(`
      const envelope = useMachine('Envelope');
      const lpg = useMachine('Lowpass Gate');
      const { level } = envelope({ gate: in[1], attackMs: 50, decayMs: 400, decayBend: 0 });
      const { signal, open } = lpg({ signal: in[0], level, decayMs: 10 });
      out[0] = signal;
      out[1] = open;
      out[2] = level;`),
    withClock: build(`
      const clock = useMachine('Clock');
      const complex = useMachine('Complex');
      const lpg = useMachine('Lowpass Gate');
      const { gate } = clock({ noteLength: '1/4', width: 0.05 });
      const { signal, open } = lpg({ signal: complex().signal, level: gate });
      out[0] = signal;
      out[1] = open;
      out[2] = gate;`),
  }

  type Settings = Record<string, string | number>
  interface Options {
    sampleRate?: number
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
    /** From which block to which the button is held. */
    pluck?: readonly [from: number, to: number]
    isPlaying?: boolean
  }

  /** All outputs. The settings go to the machine, and to the params of the patch with the same names. */
  const run = (settings: Settings, signal: Float32Array, level: Float32Array, { sampleRate = 48000, knobs = [], patch = 'both', pluck, isPlaying = false }: Options = {}) => {
    const { bytes, params, ...rest } = patches[patch]
    const toValues = (values: Settings) =>
      applySettings(params, { ...values, ...Object.fromEntries(Object.entries(values).map(([name, value]) => [`lpg.${name}`, value])) })
    const transport = new Transport(sampleRate)
    transport.set({ tempo: 120, isPlaying }, 0)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, blockSize, toValues(settings), transport)
    const outputs = Array.from({ length: rest.channels.outputs }, () => new Float64Array(signal.length))
    const button = params.flatMap((param) => (param.name === 'lpg.pluck' && param.isButton ? [param.id] : []))[0]
    let current = settings
    for (let i = 0; i < signal.length; i += blockSize) {
      transport.moveTo(i)
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      if (pluck) instance.setParam(button!, i >= pluck[0] * blockSize && i < pluck[1] * blockSize ? 1 : 0)
      const inputs = [signal, level].slice(0, rest.channels.inputs).map((input) => input.subarray(i, i + blockSize))
      instance.process(inputs).slice(0, outputs.length).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }

  const fill = (blocks: number, getValue: (i: number) => number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => getValue(i))
  const sine = (blocks: number, hz: number) => fill(blocks, (i) => Math.sin((2 * Math.PI * hz * i) / 48000))
  /** A tone with all overtones, at half of full scale. */
  const saw = (blocks: number) => fill(blocks, (i) => ((i * 110) / 48000) % 1 - 0.5)
  /** Open from a sample on, for a number of samples. */
  const gate = (blocks: number, from: number, length = 1, level = 1) => fill(blocks, (i) => (i >= from && i < from + length ? level : 0))
  const getStep = (samples: Float64Array, from: number, to: number) => {
    let step = 0
    for (let i = from; i < to; i++) step = Math.max(step, Math.abs(samples[i]! - samples[i - 1]!))
    return step
  }
  const toDb = (value: number) => 20 * Math.log10(value)

  test('has a sound and how far it is open as its outputs, and shows the latter', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 2, outputs: 1, cv: 1, scopes: 1 })
    expect(inputPorts).toEqual(single('signal', 'level'))
    expect(outputPorts).toEqual(single('signal', 'open'))
    expect(params.map(({ name }) => name)).toEqual(['pluck', 'decayMs', 'resonance', 'mode', 'view'])
    expect(params.find(({ name }) => name === 'mode')!.choices).toEqual([...modes])
  })

  const levels: Array<[string, Float32Array]> = [
    ['a trigger', gate(400, 1000)],
    ['a soft trigger', gate(400, 1000, 1, 0.3)],
    ['a gate', gate(400, 1000, 12000)],
    ['an LFO', sine(400, 3)],
    ['too much', fill(400, (i) => (i % 9000 < 100 ? 1e30 : -1e30))],
  ]
  test.each(levels)('sounds exactly like the lib function with %s as the level, in all modes', (_, level) => {
    for (const mode of modes) {
      for (const settings of [{}, { decayMs: 10, resonance: 0 }, { decayMs: 10000, resonance: 0.9 }] as Settings[]) {
        for (const sampleRate of [44100, 96000]) {
          const [signal, open, expected, expectedOpen] = run({ ...settings, mode }, saw(400), level, { patch: mode, sampleRate })
          const context = `${mode} ${JSON.stringify(settings)} ${sampleRate}`
          expect(getPeak(signal!), context).toBeGreaterThan(0.05)
          expect(signal, context).toEqual(expected!)
          expect(open, context).toEqual(expectedOpen!)
        }
      }
    }
  })

  test('is silent while it is closed, before a gate and after it', () => {
    for (const mode of modes) {
      const [signal, open] = run({ mode, decayMs: 100 }, saw(750), gate(750, 48000), { patch: mode })
      expect(getPeak(signal!.subarray(0, 48000)), mode).toBe(0)
      expect(getPeak(open!.subarray(0, 48000)), mode).toBe(0)
      expect(getPeak(signal!.subarray(48000, 50000)), mode).toBeGreaterThan(0.2)
      expect(getPeak(signal!.subarray(-4800)), mode).toBeLessThan(1e-6)
    }
    // Below 0, it is closed too.
    const [closed] = run({}, saw(50), fill(50, () => -1))
    expect(getPeak(closed!)).toBe(0)
  })

  test('a gate holds it open for as long as it lasts, and then it fades like a trigger', () => {
    const [, long] = run({}, saw(400), gate(400, 0, 24000))
    const [, short] = run({}, saw(400), gate(400, 0))
    expect(long!.subarray(480, 24000).every((value) => value === 1)).toBe(true)
    const top = short!.indexOf(getPeak(short!))
    expect(short![top]).toBe(1)
    expect(Math.abs(top - 479)).toBeLessThanOrEqual(1)
    expect(long!.subarray(23999, 23999 + 9600)).toEqual(short!.subarray(top, top + 9600))
    // Down by 20 dB after a tenth of the decay.
    expect(Math.abs(toDb(short![top + 4800]!) + 20)).toBeLessThan(2)
  })

  test('follows an envelope that is slower than its decay', () => {
    const [signal, open, level] = run({}, saw(400), gate(400, 0), { patch: 'withEnvelope' })
    expect(getPeak(signal!)).toBeGreaterThan(0.2)
    let error = 0
    for (let i = 0; i < open!.length; i++) error = Math.max(error, Math.abs(open![i]! - level![i]!))
    expect(error).toBeLessThan(0.1)
  })

  test('the button opens it by hand, also over a lower level', () => {
    for (const level of [0, 0.3]) {
      const [signal, open] = run({}, saw(100), fill(100, () => level), { pluck: [20, 40] })
      expect(getPeak(open!.subarray(0, 20 * blockSize))).toBeCloseTo(level, 6)
      expect(open!.subarray(24 * blockSize, 40 * blockSize).every((value) => value === 1)).toBe(true)
      expect(open![45 * blockSize]).toBeLessThan(1)
      expect(getPeak(signal!.subarray(20 * blockSize, 40 * blockSize))).toBeGreaterThan(0.4)
    }
  })

  test('changes its mode without a click', () => {
    const signal = sine(400, 55)
    const level = fill(400, () => 0.3)
    for (const from of modes) {
      for (const to of modes) {
        const [y] = run({ mode: from }, signal, level, { patch: to, knobs: [[200, { mode: to }]] })
        const [, , expected] = run({}, signal, level, { patch: to })
        const before = getStep(y!, 100 * blockSize, 200 * blockSize)
        const after = getStep(y!, 300 * blockSize, y!.length)
        expect(getStep(y!, 200 * blockSize, 300 * blockSize), `${from} to ${to}`).toBeLessThan(1.2 * Math.max(before, after))
        // Then it is as if it had always been in this mode.
        let error = 0
        for (let i = 300 * blockSize; i < y!.length; i++) error = Math.max(error, Math.abs(y![i]! - expected![i]!))
        expect(error).toBeLessThan(1e-12)
      }
    }
  })

  test('goes on from where it is when the decay changes while it closes', () => {
    const [signal, open] = run({ decayMs: 4000 }, sine(400, 55), gate(400, 0), { knobs: [[100, { decayMs: 100 }]] })
    const change = 100 * blockSize
    const [, slow] = run({ decayMs: 4000 }, sine(400, 55), gate(400, 0))
    expect(open!.subarray(0, change)).toEqual(slow!.subarray(0, change))
    for (let i = 600; i < open!.length; i++) {
      if (open![i]! > open![i - 1]!) throw new Error(`rises at ${i}`)
    }
    expect(getStep(open!, change, change + 100)).toBeLessThan(0.01)
    expect(open![change]!).toBeGreaterThan(0.1)
    expect(open![change + 4800]!).toBeLessThan(0.001)
    expect(getStep(signal!, change, change + 1000)).toBeLessThanOrEqual(getStep(signal!, 1000, change))
  })

  test('gets louder with the resonance only as far as the docs say, and its knob does not click', () => {
    const signal = saw(1500)
    const trigger = gate(1500, 0)
    const getGain = (mode: string, resonance: number) => toDb(getPeak(run({ mode, resonance }, signal, trigger)[0]!) / 0.5)
    // Even without any, a lowpass goes a little beyond the edges of a saw.
    expect(getGain('both', 0)).toBeLessThan(2.5)
    expect(getGain('both', 0.9)).toBeLessThan(4)
    expect(getGain('lowpass', 0)).toBeLessThan(2.5)
    expect(getGain('lowpass', 0.9)).toBeGreaterThan(5)
    expect(getGain('lowpass', 0.9)).toBeLessThan(15)
    for (const [from, to] of [[0, 0.9], [0.9, 0]] as const) {
      for (const level of [0.1, 0.4]) {
        const [y] = run({ mode: 'lowpass', resonance: from }, sine(400, 100), fill(400, () => level), { knobs: [[200, { resonance: to }]] })
        // The change of the steps shows a click more clearly than the steps do.
        const changes = y!.map((value, i) => (i === 0 ? 0 : value - y![i - 1]!))
        const steady = Math.max(getStep(changes, 100 * blockSize, 200 * blockSize), getStep(changes, 300 * blockSize, y!.length))
        expect(getStep(changes, 200 * blockSize, 300 * blockSize)).toBeLessThan(1.3 * steady)
      }
    }
  })

  test('counts NaN as closed, and plays on with the next gate', () => {
    for (const mode of modes) {
      const level = gate(200, 12800)
      const broken = level.map((value, i) => (i >= 5000 && i < 6000 ? NaN : value))
      const expected = run({ mode }, saw(200), level)
      expect(getPeak(expected[0]!)).toBeGreaterThan(0.2)
      expect(run({ mode }, saw(200), broken).slice(0, 2)).toEqual(expected.slice(0, 2))
    }
  })

  test('stays bounded whatever a patch sets with every sample', () => {
    const [signal, open] = run({}, saw(750), sine(750, 7), { patch: 'wild' })
    expect(getPeak(signal!)).toBeLessThan(2)
    expect(open!.every((value) => value >= 0 && value <= 1)).toBe(true)
  })

  test('plucks an oscillator with each gate of the clock', () => {
    const seconds = 3
    const silence = new Float32Array((seconds * 48000) / blockSize * blockSize)
    const [signal, open, clock] = run({}, silence, silence, { patch: 'withClock', isPlaying: true })
    expect(getPeak(signal!)).toBeLessThan(1)
    const starts = [...clock!.keys()].filter((i) => clock![i]! > 0 && !(clock![i - 1]! > 0))
    expect(starts).toHaveLength(6)
    for (const start of starts.slice(0, 5)) {
      expect(getPeak(open!.subarray(start, start + 1200))).toBe(1)
      expect(getPeak(signal!.subarray(start, start + 1200))).toBeGreaterThan(0.2)
      expect(getPeak(signal!.subarray(start + 20000, start + 23000))).toBeLessThan(0.02)
    }
    const [stopped] = run({}, silence, silence, { patch: 'withClock' })
    expect(getPeak(stopped!)).toBe(0)
  })
})

describe('the filter', () => {
  const { code } = standardMachines.get('Filter')!
  const sources = new Map([['Filter', code]])
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    return { module: new WebAssembly.Module(bytes), ...rest }
  }
  const useFilter = (options: string) => `
    const filter = useMachine('Filter');
    const { low, band, high } = filter({ ${options} });
    out[0] = low[0]; out[1] = low[1]; out[2] = band[0]; out[3] = band[1]; out[4] = high[0]; out[5] = high[1];`
  const patches = {
    stereo: build(useFilter('signal: [in[0], in[1]]')),
    mono: build(useFilter('signal: in[0]')),
    // The second input is the cutoff, from -1 to 1 for the whole travel of the knob.
    moved: build(useFilter('signal: in[0], cutoffHz: 632 * pow(31.6, in[1])')),
    // All of the numbers change with every sample, also to what is far outside of their ranges.
    wild: build(useFilter('signal: [in[0], in[1]], cutoffHz: 60000 * noise(), resonance: 3 * noise(), drive: 50 * noise()')),
    // Everything is NaN or infinite while the second input is above 0.
    broken: build(`
      const bad = in[1] > 0;
      ${useFilter('signal: [bad ? 0 / in[2] : in[0], bad ? 1 / in[2] : in[0]], cutoffHz: bad ? 0 / in[2] : 800, resonance: bad ? 0 / in[2] : 0.4, drive: bad ? 0 / in[2] : 6')}`),
  }
  const circuits = ['state variable', 'transistor ladder', 'diode ladder', 'Sallen-Key'] as const
  const names = ['low', 'band', 'high'] as const

  interface Options {
    sampleRate?: number
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    patch?: keyof typeof patches
    /** The block before which the patch is swapped for itself. */
    swapAt?: number
  }

  /** The left and the right side of low, band and high, in this order. */
  const run = (settings: Settings, inputs: readonly Float32Array[], { sampleRate = 48000, knobs = [], patch = 'stereo', swapAt }: Options = {}) => {
    const { params, ...module } = patches[patch]
    const toValues = (values: Settings) => applySettings(params, Object.fromEntries(Object.entries(values).map(([name, value]) => [`filter.${name}`, value])))
    const { length } = inputs[0]!
    const silence = new Float32Array(length)
    let current = settings
    let instance = new WasmPatch(module, sampleRate, blockSize, toValues(current), new Transport(sampleRate))
    const outputs = Array.from({ length: 6 }, () => new Float64Array(length))
    for (let i = 0; i < length; i += blockSize) {
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      if (swapAt !== undefined && swapAt * blockSize === i) {
        const next = new WasmPatch(module, sampleRate, blockSize, toValues(current), new Transport(sampleRate))
        new MemoryCopy(instance.memory!, next.memory!).run()
        instance = next
      }
      const channels = Array.from({ length: module.channels.inputs }, (_, channel) => (inputs[channel] ?? silence).subarray(i, i + blockSize))
      instance.process(channels).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }

  const fill = (blocks: number, getValue: (i: number) => number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => getValue(i))
  const sine = (blocks: number, hz: number, gain = 0.5) => fill(blocks, (i) => gain * Math.sin((2 * Math.PI * hz * i) / 48000))
  const saw = (blocks: number, gain = 0.5) => fill(blocks, (i) => gain * (2 * (((i * 110) / 48000) % 1) - 1))
  /** Noise that is the same each time. */
  const hiss = (blocks: number) => {
    let seed = 1
    return fill(blocks, () => (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1)
  }
  const toDb = (value: number) => 20 * Math.log10(value)
  /** How far a signal is from a straight line at each sample, at most. A click shows there. */
  const getKink = (samples: Float64Array, from: number, to: number) => {
    let kink = 0
    for (let i = from; i < to; i++) kink = Math.max(kink, Math.abs(samples[i]! - 2 * samples[i - 1]! + samples[i - 2]!))
    return kink
  }
  /** The size of a frequency in a signal, over all of it. */
  const measure = (samples: Float64Array, hz: number, sampleRate: number) => {
    let re = 0
    let im = 0
    samples.forEach((sample, i) => {
      const angle = (2 * Math.PI * hz * i) / sampleRate
      re += sample * Math.cos(angle)
      im += sample * Math.sin(angle)
    })
    return Math.hypot(re, im)
  }

  test('has a pair as its input, and three as its outputs', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 2, outputs: 6 })
    expect(inputPorts).toEqual([{ name: 'signal', isPair: true }])
    expect(outputPorts).toEqual(names.map((name) => ({ name, isPair: true })))
    expect(params.map(({ name }) => name)).toEqual(['circuit', 'cutoffHz', 'resonance', 'drive'])
    expect(params[0]!.choices).toEqual([...circuits])
  })

  // In dB at 125, 500, 1000, 2000 and 8000 Hz, with the cutoff at 1000 Hz.
  test.each<[string, number, Record<(typeof names)[number], number[]>]>([
    ['state variable', 0, { low: [-0.1, -1.9, -6, -14, -36.5], band: [-18.2, -8, -6, -8, -18.4], high: [-36.3, -14, -6, -1.9, -0.1] }],
    ['state variable', 0.7, { low: [0.1, 1.9, 4.4, -10.2, -36.3], band: [-18, -4.2, 4.4, -4.2, -18.2], high: [-36, -10.2, 4.4, 1.9, 0.1] }],
    ['transistor ladder', 0, { low: [-0.3, -3.9, -12, -28, -72.9], band: [-36.4, -15.9, -12, -15.9, -36.7], high: [-72.6, -28, -12, -3.9, -0.2] }],
    ['transistor ladder', 0.7, { low: [-3.9, -1.3, 6, -20.2, -65.4], band: [-40, -13.4, 6, -8.2, -29.2], high: [-83.8, -33.1, -1.6, -3.6, -0.2] }],
    ['diode ladder', 0, { low: [-1.3, -13.1, -22.8, -37.2, -78.5], band: [-16.3, -17, -22.8, -35.1, -75.4], high: [-36.7, -11.3, -2.6, -0.2, 0] }],
    ['diode ladder', 0.7, { low: [-3, -0.2, 5.4, -18.7, -60.7], band: [-18, -4.1, 5.5, -16.6, -57.7], high: [-42.1, -18.1, 4.4, 0.1, 0] }],
    ['Sallen-Key', 0, { low: [-3.3, -5.9, -10.5, -18, -39.7], band: [-18.4, -9.8, -10.4, -15.9, -36.7], high: [-18.9, -8.9, -6, -4.3, -3.2] }],
    ['Sallen-Key', 0.7, { low: [-3, -1.3, 0.9, -13.3, -39.5], band: [-18, -5.2, 0.9, -11.2, -36.5], high: [-18.5, -4.2, 5.3, 0.3, -2.9] }],
  ])('the %s has its response with a resonance of %d, on both sides', (circuit, resonance, expected) => {
    // Quiet enough for the saturation to do nothing.
    const click = fill(400, (i) => (i === 0 ? 1e-3 : 0))
    for (const sampleRate of [44100, 48000]) {
      const outputs = run({ circuit, resonance, cutoffHz: 1000, drive: 0 }, [click], { sampleRate, patch: 'mono' })
      names.forEach((name, i) => {
        const [left, right] = [outputs[2 * i]!, outputs[2 * i + 1]!]
        expect(right).toEqual(left)
        ;[125, 500, 1000, 2000, 8000].forEach((hz, k) => {
          expect(Math.abs(toDb(measure(left, hz, sampleRate) / 1e-3) - expected[name][k]!), `${name}, ${hz} Hz at ${sampleRate}`).toBeLessThan(1)
        })
      })
    }
  })

  test.each(circuits)('the %s keeps the two sides apart', (circuit) => {
    const [left, right] = [saw(50), hiss(50)]
    const both = run({ circuit }, [left, right])
    const onlyLeft = run({ circuit }, [left, left], { patch: 'mono' })
    const onlyRight = run({ circuit }, [right, right], { patch: 'mono' })
    for (const i of [0, 2, 4]) {
      expect(both[i]!).toEqual(onlyLeft[i]!)
      expect(both[i + 1]!).toEqual(onlyRight[i]!)
    }
  })

  test('is silent without a sound, at the ends of all knobs', () => {
    const silence = new Float32Array(20 * blockSize)
    for (const circuit of circuits) {
      for (const cutoffHz of [20, 20000]) {
        for (const resonance of [0, 1]) {
          for (const drive of [0, 24]) for (const output of run({ circuit, cutoffHz, resonance, drive }, [silence, silence])) expect(getPeak(output)).toBe(0)
        }
      }
    }
  })

  test('has about the same level with each circuit', () => {
    const sound = saw(300)
    for (const cutoffHz of [300, 1500]) {
      for (const resonance of [0.4, 0.6, 0.8]) {
        for (const drive of [0, 6, 12]) {
          const levels = circuits.map((circuit) => getLevel(run({ circuit, cutoffHz, resonance, drive }, [sound], { patch: 'mono' })[0]!.subarray(100 * blockSize)))
          expect(Math.max(...levels) - Math.min(...levels), `${cutoffHz} Hz, ${resonance}, ${drive} dB`).toBeLessThan(4)
        }
      }
    }
  })

  test('changes its circuit without a click, and then sounds as if it had always been this one', () => {
    const sound = sine(500, 110)
    const change = 150 * blockSize
    const settings = { cutoffHz: 200, resonance: 0.7 }
    const steady = new Map(circuits.map((circuit) => [circuit, run({ ...settings, circuit }, [sound], { patch: 'mono' })]))
    for (const from of circuits) {
      for (const to of circuits) {
        const outputs = run({ ...settings, circuit: from }, [sound], { patch: 'mono', knobs: [[150, { circuit: to }]] })
        for (const i of [0, 2, 4]) {
          const context = `${from} to ${to}, ${names[i / 2]}`
          expect(outputs[i]!.subarray(0, change), context).toEqual(steady.get(from)![i]!.subarray(0, change))
          expect(getKink(outputs[i]!, change, outputs[i]!.length), context).toBeLessThan(5e-4)
          const rest = outputs[i]!.subarray(450 * blockSize).map((sample, k) => sample - steady.get(to)![i]![450 * blockSize + k]!)
          expect(getPeak(rest), context).toBeLessThan(1e-6)
        }
      }
    }
  })

  test('does not get louder when its circuit changes all the time', () => {
    const knobs = Array.from({ length: 100 }, (_, i) => [3 * i, { circuit: circuits[(i * i + i) % 7 % 4]! }] as const)
    for (const output of run({ resonance: 1, drive: 0 }, [saw(300)], { patch: 'mono', knobs })) expect(getPeak(output)).toBeLessThan(2.5)
  })

  test('its knobs do not click when they are turned', () => {
    const sound = sine(300, 110)
    // A sixth of an octave with every sixth block, as when the mouse drags the knob.
    const turn = (getSettings: (i: number) => Settings) => Array.from({ length: 25 }, (_, i) => [100 + 6 * i, getSettings(i)] as const)
    for (const circuit of circuits) {
      for (const [from, knobs] of [
        [{ cutoffHz: 200 }, turn((i) => ({ cutoffHz: 200 * 2 ** (i / 6) }))],
        [{ resonance: 0 }, turn((i) => ({ resonance: i / 30 }))],
        [{ drive: 0 }, turn((i) => ({ drive: i }))],
      ] as const) {
        const outputs = run({ circuit, resonance: 0.7, ...from }, [sound], { patch: 'mono', knobs })
        // With much drive, the Sallen-Key circuit has corners by itself.
        const steady = run({ circuit, resonance: 0.7, ...from, ...knobs.at(-1)![1] }, [sound], { patch: 'mono' })
        // Without the short fade of the cutoff, the diode ladder gets to 0.02.
        for (const i of [0, 2, 4]) {
          const limit = Math.max(4e-3, 1.2 * getKink(steady[i]!, 100 * blockSize, steady[i]!.length))
          expect(getKink(outputs[i]!, 100 * blockSize, outputs[i]!.length), `${circuit}, ${names[i / 2]}, ${Object.keys(from)}`).toBeLessThan(limit)
        }
      }
    }
  })

  const waves: Array<[string, Float32Array]> = [
    ['an LFO at 200 Hz', sine(200, 200, 1)],
    ['a sound', fill(200, (i) => 2 * (((i * 1000) / 48000) % 1) - 1)],
    ['jumps from end to end', fill(200, (i) => (i % 1000 < 500 ? -1 : 1))],
    ['noise', hiss(200)],
  ]
  test.each(waves)('stays below the level that mutes the output with %s on the cutoff, a full resonance and any drive', (_, wave) => {
    for (const sound of [saw(200, 1), hiss(200).toReversed()]) {
      for (const circuit of circuits) {
        for (const drive of [0, 12, 24]) {
          for (const sampleRate of [44100, 48000]) {
            const outputs = run({ circuit, resonance: 1, drive }, [sound, wave], { patch: 'moved', sampleRate })
            // NaN fails this too.
            for (const output of outputs) expect(getPeak(output), `${circuit}, ${drive} dB`).toBeWithin(0.05, 4)
          }
        }
      }
    }
  })

  test('stays bounded whatever a patch sets with every sample, also with a sound that is far too loud', () => {
    for (const circuit of circuits) {
      for (const output of run({ circuit }, [saw(200, 1), hiss(200)], { patch: 'wild' })) expect(getPeak(output), circuit).toBeWithin(0.05, 4)
      const loud = hiss(200)
      loud[5000] = 1e6
      loud[5001] = -1e6
      for (const output of run({ circuit, resonance: 1 }, [loud, loud])) {
        expect(output.every(Number.isFinite), circuit).toBe(true)
        expect(getPeak(output.subarray(-1000)), circuit).toBeLessThan(4)
      }
    }
  })

  test('gets over NaN and infinity in all that it is given', () => {
    const bad = fill(800, (i) => (i >= 20000 && i < 21000 ? 1 : 0))
    for (const circuit of circuits) {
      const outputs = run({ circuit }, [saw(800), bad], { patch: 'broken' })
      const expected = run({ circuit }, [saw(800)], { patch: 'mono' })
      outputs.forEach((output, i) => {
        expect(output.every(Number.isFinite), circuit).toBe(true)
        const rest = output.subarray(-10000).map((sample, k) => sample - expected[i]!.at(k - 10000)!)
        expect(getPeak(rest), circuit).toBeLessThan(1e-3)
      })
    }
  })

  test('goes on ringing in tune at a full resonance, except for the state variable one', () => {
    const click = fill(700, (i) => (i < 200 ? 0.5 : 0))
    for (const circuit of circuits) {
      for (const drive of [0, 6, 24]) {
        const [low] = run({ circuit, drive, resonance: 1, cutoffHz: 440 }, [click], { patch: 'mono' })
        const rest = low!.subarray(-24000)
        if (circuit === 'state variable') {
          expect(getPeak(rest)).toBeLessThan(0.01)
          continue
        }
        expect(getPeak(rest), `${circuit}, ${drive} dB`).toBeWithin(0.03, 1.2)
        const starts = [...rest.keys()].filter((i) => i > 0 && rest[i]! > 0 && rest[i - 1]! <= 0)
        const hz = (48000 * (starts.length - 1)) / (starts.at(-1)! - starts[0]!)
        expect(Math.abs(1200 * Math.log2(hz / 440)), `${circuit}, ${drive} dB`).toBeLessThan(15)
      }
    }
  })

  test('has little aliasing, even with the highest drive', () => {
    const hz = 2093
    const sound = sine(500, hz)
    for (const circuit of circuits) {
      const outputs = run({ circuit, cutoffHz: 4000, resonance: 0.8, drive: 24 }, [sound], { patch: 'mono' })
      for (const i of [0, 2, 4]) {
        const samples = outputs[i]!.subarray(-48000)
        const main = measure(samples, hz, 48000)
        // The overtones that are too high for the sample rate come back between the others.
        for (const overtone of [13, 15, 17, 19]) expect(toDb(measure(samples, 48000 - overtone * hz, 48000) / main), `${circuit}, ${names[i / 2]}, ${overtone}`).toBeLessThan(-90)
      }
    }
  })

  test('plays on to the bit when the patch is swapped for itself', () => {
    const inputs = [saw(200), hiss(200)]
    for (const circuit of circuits) {
      const settings = { circuit, resonance: 0.9 }
      // The first one is in the middle of a change to another circuit.
      const options: Options = { knobs: [[50, { circuit: circuits[(circuits.indexOf(circuit) + 1) % 4]! }], [120, { circuit }]] }
      const plain = run(settings, inputs, options)
      for (const swapAt of [52, 90, 150]) expect(run(settings, inputs, { ...options, swapAt }), `${circuit}, block ${swapAt}`).toEqual(plain)
    }
  })
})

describe('the EQ', () => {
  const sources = new Map([['EQ', readEffect('EQ')]])
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    return { module: new WebAssembly.Module(bytes), ...rest }
  }
  const usePatch = (options: string) => build(`const eq = useMachine('EQ'); out = eq({ ${options} }).signal;`)
  const patches = {
    plain: usePatch('signal: [in[0], in[1]]'),
    // Each number changes with every sample, also to what is far outside of its range.
    wild: usePatch(`signal: [in[0], in[1]], lowCutHz: 2000 * noise(), lowHz: 60000 * noise(), lowGain: 50 * noise(), lowMidHz: 60000 * noise(), lowMidGain: 50 * noise(),
      lowMidWidth: 9 * noise(), highMidHz: 60000 * noise(), highMidGain: 50 * noise(), highMidWidth: 9 * noise(), highHz: 60000 * noise(), highGain: 50 * noise(), output: 20 * noise()`),
    // Everything is NaN or infinite while the second input is above 0.
    broken: build(`
      const bad = in[1] > 0 ? 0 / in[2] : 0;
      const eq = useMachine('EQ');
      out = eq({ signal: [in[0] + bad, in[1] > 0 ? 1 / in[2] : in[0]], lowCutHz: bad, lowHz: 100 + bad, lowGain: 3 + bad, lowMidHz: 400 + bad, lowMidGain: 3 + bad, lowMidWidth: 1 + bad,
        highMidHz: 3000 + bad, highMidGain: 3 + bad, highMidWidth: 1 + bad, highHz: 8000 + bad, highGain: 3 + bad, output: bad }).signal;`),
  }

  interface Options {
    sampleRate?: number
    patch?: keyof typeof patches
    /** The knobs to turn before a block. */
    move?: (block: number) => Record<string, number>
  }

  const play = (inputs: readonly Float32Array[], settings: Record<string, number> = {}, { sampleRate = 48000, patch = 'plain', move }: Options = {}) => {
    const { params, ...module } = patches[patch]
    const toName = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([name, value]) => [`eq.${name}`, value]))
    const instance = new WasmPatch(module, sampleRate, blockSize, applySettings(params, toName(settings)), new Transport(sampleRate))
    const outputs = [0, 1].map(() => new Float64Array(inputs[0]!.length))
    for (let i = 0; i < inputs[0]!.length; i += blockSize) {
      const moved = toName(move?.(i / blockSize) ?? {})
      for (const param of params) if ('id' in param && param.name in moved) instance.setParam(param.id, moved[param.name]!)
      instance.process(inputs.map((input) => input.subarray(i, i + blockSize))).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs as [Float64Array, Float64Array]
  }
  const fill = (blocks: number, getValue: (i: number) => number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => getValue(i))
  const sine = (blocks: number, hz: number, gain: number) => fill(blocks, (i) => gain * Math.sin((2 * Math.PI * hz * i) / 48000))

  /** The gain in dB at some frequencies, from what is left of a click. */
  const getGains = (settings: Record<string, number>, frequencies: readonly number[], sampleRate = 48000) => {
    const click = Float32Array.from({ length: Math.ceil(sampleRate / 2 / blockSize) * blockSize }, (_, i) => Number(i === 0))
    const [response] = play([click, click], settings, { sampleRate })
    return frequencies.map((hz) => {
      let [re, im] = [0, 0]
      response.forEach((y, i) => {
        re += y * Math.cos((2 * Math.PI * hz * i) / sampleRate)
        im += y * Math.sin((2 * Math.PI * hz * i) / sampleRate)
      })
      return 10 * Math.log10(re * re + im * im)
    })
  }

  test('leaves the sound as it is with its defaults, whatever the frequencies and the widths are', () => {
    const inputs = [createHits(0.9), createHits(0.5).toReversed()]
    const all: Array<Record<string, number>> = [{}, { lowHz: 500, lowMidHz: 1000, highMidHz: 1000, highHz: 2000, lowMidWidth: 0.2, highMidWidth: 4 }]
    for (const settings of all) {
      play(inputs, settings).forEach((output, channel) => expect(getPeak(output.map((y, i) => y - inputs[channel]![i]!))).toBeLessThan(1e-15))
    }
  })

  test.each([22050, 48000, 192000])('each band raises and lowers its own range by its gain at %d Hz', (sampleRate) => {
    for (const gain of [12, 5, -12]) {
      const context = `${gain} dB`
      const [low, lowHalf, lowRest] = getGains({ lowGain: gain, lowHz: 200 }, [10, 200, 4000], sampleRate)
      expect(low!, context).toBeCloseTo(gain, 1)
      expect(lowHalf!, context).toBeCloseTo(gain / 2, 1)
      expect(lowRest!, context).toBeCloseTo(0, 1)
      const [high, highHalf, highRest] = getGains({ highGain: gain, highHz: 3000 }, [10900, 3000, 150], sampleRate)
      expect(Math.abs(high! - gain), context).toBeLessThan(0.2)
      expect(highHalf!, context).toBeCloseTo(gain / 2, 1)
      expect(highRest!, context).toBeCloseTo(0, 1)
      for (const [name, hz] of [['lowMid', 400], ['highMid', 1500]] as const) {
        // At the ends of its width, a band has half of its gain.
        const edge = 2 ** 0.75
        const [below, start, middle, end, above] = getGains({ [`${name}Gain`]: gain, [`${name}Hz`]: hz }, [hz / 40, hz / edge, hz, hz * edge, hz * 6.5], sampleRate)
        expect(middle!, `${name}, ${context}`).toBeCloseTo(gain, 1)
        for (const half of [start!, end!]) expect(Math.abs(half - gain / 2), `${name}, ${context}`).toBeLessThan(0.35)
        for (const rest of [below!, above!]) expect(Math.abs(rest), `${name}, ${context}`).toBeLessThan(0.7)
      }
    }
  })

  test('the width of a band is in octaves, and the bands add up', () => {
    for (const width of [0.2, 1, 4]) {
      const edges = [2 ** (-width / 2), 2 ** (width / 2)]
      for (const gain of getGains({ lowMidGain: 12, lowMidWidth: width }, edges.map((edge) => 400 * edge))) expect(gain).toBeCloseTo(6, 1)
      for (const gain of getGains({ highMidGain: -12, highMidHz: 1000, highMidWidth: width }, edges.map((edge) => 1000 * edge))) expect(Math.abs(gain + 6)).toBeLessThan(0.2)
    }
    const [all] = getGains({ lowMidHz: 1000, lowMidGain: 5, highMidHz: 1000, highMidGain: 4, output: -3 }, [1000])
    expect(all!).toBeCloseTo(6, 1)
  })

  test.each([22050, 48000, 192000])('the low cut takes 12 dB per octave away, and nothing at 0, at %d Hz', (sampleRate) => {
    const [low, octave, cutoff, rest] = getGains({ lowCutHz: 200 }, [25, 50, 200, 3000], sampleRate)
    expect(cutoff!).toBeCloseTo(-3, 1)
    expect(octave!).toBeCloseTo(-24.1, 0)
    expect(octave! - low!).toBeCloseTo(12, 0)
    expect(rest!).toBeCloseTo(0, 1)
    for (const gain of getGains({ lowCutHz: 0 }, [5, 30], sampleRate)) expect(gain).toBeCloseTo(0, 6)
  })

  test('does the same to both sides, each by itself', () => {
    const settings = { lowCutHz: 60, lowGain: 6, lowMidGain: -8, highMidGain: 7, highGain: -5, output: 2 }
    const [a, b, silence] = [createHits(0.9), createHits(0.5).toReversed(), new Float32Array(100 * blockSize)]
    const [left, right] = play([a, b], settings)
    expect(play([b, a], settings)).toEqual([right, left])
    const [alone, other] = play([a, silence], settings)
    expect(alone).toEqual(left)
    expect(getPeak(other)).toBe(0)
  })

  test('the level of the result is in dB', () => {
    const input = createHits(0.5)
    expect(getLevel(play([input, input], { output: -6 })[0]) - getLevel(Float64Array.from(input))).toBeCloseTo(-6, 6)
  })

  /** How far a signal is from a straight line at each sample, at most. A click shows there. */
  const getKink = (samples: Float64Array) => samples.reduce((most, y, i) => (i < 2 ? 0 : Math.max(most, Math.abs(y - 2 * samples[i - 1]! + samples[i - 2]!))), 0)

  test('does not click when a knob jumps from one end to the other', () => {
    const input = sine(250, 110, 0.4)
    const knobs: Array<[name: string, low: number, high: number, others?: Record<string, number>]> = [
      ['lowCutHz', 0, 500], ['lowHz', 20, 500, { lowGain: 12 }], ['lowGain', -12, 12], ['lowMidHz', 50, 2000, { lowMidGain: 12 }], ['lowMidHz', 50, 2000, { lowMidGain: -12 }],
      ['lowMidGain', -12, 12, { lowMidHz: 110 }], ['lowMidWidth', 0.2, 4, { lowMidHz: 200, lowMidGain: 12 }], ['highMidHz', 500, 10000, { highMidGain: 12 }], ['highMidGain', -12, 12],
      ['highMidWidth', 0.2, 4, { highMidHz: 500, highMidGain: 12 }], ['highHz', 2000, 16000, { highGain: 12 }], ['highGain', -12, 12], ['output', -24, 12],
    ]
    for (const [name, low, high, others] of knobs) {
      for (const [from, to] of [[low, high], [high, low]] as const) {
        const [before, after] = [from, to].map((value) => getKink(play([input, input], { ...others, [name]: value })[0].subarray(100 * blockSize)))
        const [changed] = play([input, input], { ...others, [name]: from }, { move: (block) => (block < 150 ? {} : { [name]: to }) })
        expect(getKink(changed.subarray(100 * blockSize)), `${name} to ${to}`).toBeLessThan(1.1 * Math.max(before!, after!) + 0.0015)
      }
    }
  })

  test.each([22050, 48000, 192000])('stays at a sensible level when a band moves fast between its ends, at %d Hz', (sampleRate) => {
    const inputs = [createHits(0.9, 300), sine(300, 60, 0.9)]
    const bands = [
      { lowCutHz: [0, 500] },
      { lowHz: [20, 500], lowGain: [-12, 12] },
      { lowMidHz: [50, 2000], lowMidGain: [-12, 12], lowMidWidth: [0.2, 4] },
      { highMidHz: [500, 10000], highMidGain: [-12, 12], highMidWidth: [0.2, 4] },
      { highHz: [2000, 16000], highGain: [-12, 12] },
    ]
    for (const band of bands) {
      for (const every of [1, 7]) {
        let x = 1
        const pick = (ends: number[]) => ends[(x = (x * 48271) % 2147483647) % 2]!
        const outputs = play(inputs, {}, { sampleRate, move: (block) => (block % every ? {} : Object.fromEntries(Object.entries(band).map(([name, ends]) => [name, pick(ends)]))) })
        // 12 dB more than the input, and a little for the turns of the phase.
        for (const output of outputs) expect(getPeak(output), `${Object.keys(band)[0]} every ${every}`).toBeLessThan(0.9 * toGain(12) * 1.3)
      }
    }
  })

  test.each([22050, 48000, 192000])('stays finite while every knob changes with each sample, at %d Hz', (sampleRate) => {
    const inputs = [createHits(0.9, 300), createHits(0.9, 300).toReversed()]
    for (const output of play(inputs, {}, { sampleRate, patch: 'wild' })) expect(getPeak(output)).toBeLessThan(200)
  })

  test('goes on after NaN and infinities, in the sound and in every knob', () => {
    const input = sine(200, 110, 0.4)
    const isBad = fill(200, (i) => Number(Math.floor(i / blockSize) === 50))
    const none = new Float32Array(input.length)
    const expected = play([input, none, none], {}, { patch: 'broken' })
    play([input, isBad, none], {}, { patch: 'broken' }).forEach((output, channel) => {
      expect(output.every(Number.isFinite)).toBe(true)
      expect(getPeak(output.subarray(150 * blockSize).map((y, i) => y - expected[channel]![150 * blockSize + i]!))).toBeLessThan(1e-6)
    })
  })

  test('shows the spectrum of the sound after and before it', () => {
    const { channels, params } = compile(readEffect('EQ'), standardLibs).patch!
    expect(channels).toEqual({ inputs: 2, outputs: 2, scopes: 2 })
    expect(params.find((param) => param.isScope)).toMatchObject({ show: 'spectrum' })
  })
})

describe('the maths', () => {
  const { code } = standardMachines.get('Math')!
  const sources = new Map([['Math', code]])
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    return patch!
  }
  const useMath = (options: string) => `
    const math = useMachine('Math');
    const { sum, product, lower, higher } = math({ ${options} });
    out[0] = sum[0]; out[1] = sum[1]; out[2] = product[0]; out[3] = product[1];
    out[4] = lower[0]; out[5] = lower[1]; out[6] = higher[0]; out[7] = higher[1];`
  const patches = new Map<string, { params: readonly ParamInfo[]; module: ConstructorParameters<typeof WasmPatch>[0] }>()

  interface Options {
    sampleRate?: number
    /** Which params to set while it plays, and from which block on. */
    knobs?: Array<readonly [block: number, settings: Settings]>
    /** The block before which the patch is swapped for itself. */
    swapAt?: number
  }

  /** The left and the right side of the sum, the product, the lower and the higher one, in this order. */
  const run = (call: string, inputs: readonly Float32Array[], settings: Settings = {}, { sampleRate = 48000, knobs = [], swapAt }: Options = {}) => {
    if (!patches.has(call)) {
      const { bytes, params, ...rest } = build(useMath(call))
      patches.set(call, { params, module: { module: new WebAssembly.Module(bytes), ...rest } })
    }
    const { params, module } = patches.get(call)!
    const toValues = (values: Settings) => applySettings(params, Object.fromEntries(Object.entries(values).map(([name, value]) => [`math.${name}`, value])))
    let current = settings
    let instance = new WasmPatch(module, sampleRate, blockSize, toValues(current), new Transport(sampleRate))
    const outputs = Array.from({ length: 8 }, () => new Float64Array(inputs[0]!.length))
    for (let i = 0; i < inputs[0]!.length; i += blockSize) {
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      if (swapAt !== undefined && swapAt * blockSize === i) {
        const next = new WasmPatch(module, sampleRate, blockSize, toValues(current), new Transport(sampleRate))
        new MemoryCopy(instance.memory!, next.memory!).run()
        instance = next
      }
      instance.process(inputs.map((input) => input.subarray(i, i + blockSize))).slice(0, 8).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs
  }

  const fill = (blocks: number, getValue: (i: number) => number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => getValue(i))
  const sine = (blocks: number, hz: number, level = 0.5) => fill(blocks, (i) => level * Math.sin((2 * Math.PI * hz * i) / 48000))
  const constant = (value: number, blocks = 1) => fill(blocks, () => value)
  /** Compared without the sign of a zero. */
  const isSame = (actual: Float64Array, getExpected: (i: number) => number) => actual.every((sample, i) => sample === getExpected(i))
  /** Four sounds, for both sides of a and b. */
  const four = [sine(8, 440), sine(8, 660, 0.3), sine(8, 110, 0.8), sine(8, 1000)]
  const stereo = 'a: [in[0], in[1]], b: [in[2], in[3]]'

  test('has two pairs as its inputs and four as its outputs, and shows the sum and the product', () => {
    const { channels, inputPorts, outputPorts, params, bytes, ...rest } = build(code)
    expect(channels).toEqual({ inputs: 4, outputs: 0, cv: 8, scopes: 2 })
    expect(inputPorts).toEqual(['a', 'b'].map((name) => ({ name, isPair: true })))
    expect(outputPorts).toEqual(['sum', 'product', 'lower', 'higher'].map((name) => ({ name, isPair: true })))
    expect(params.map(({ name }) => name)).toEqual(['amountA', 'amountB', 'offset', 'offsetRange', 'view'])
    const buffer = createScopeBuffer(2)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, ...rest }, 48000, blockSize, applySettings(params, { offset: 0.25 }), null, buffer)
    // Silent by itself.
    expect(instance.process([0.5, 9, 0.75, 9].map((value) => constant(value)))).toEqual([])
    const reader = new ScopeReader(buffer)
    const shown = [0, 1].map((signal) => {
      const samples = new Float32Array(blockSize)
      reader.readSamples(signal, reader.position, samples)
      return samples[5]
    })
    expect(shown).toEqual([1.5, 0.5])
  })

  test('computes its formulas to the bit, for both sides and at both sample rates', () => {
    const amounts = [-1, -0.3, 0, 0.7, 1]
    const ranges = { 1: 1, 12: 12, 100: 100 }
    for (const sampleRate of [44100, 48000]) {
      for (const amountA of amounts) {
        for (const amountB of amounts) {
          for (const [offsetRange, factor] of Object.entries(ranges)) {
            for (const offset of [-1, 0, 0.3]) {
              const settings = { amountA, amountB, offset, offsetRange }
              const outputs = run(stereo, four, settings, { sampleRate })
              const shift = offset * factor
              for (const side of [0, 1]) {
                const a = (i: number) => four[side]![i]! * amountA
                const b = (i: number) => four[side + 2]![i]! * amountB
                const formulas = [
                  (i: number) => a(i) + b(i) + shift,
                  (i: number) => a(i) * (b(i) + shift),
                  (i: number) => Math.min(a(i), b(i)),
                  (i: number) => Math.max(a(i), b(i)),
                ]
                formulas.forEach((formula, k) => expect(isSame(outputs[2 * k + side]!, formula), `${JSON.stringify(settings)}, output ${k}`).toBe(true))
              }
            }
          }
        }
      }
    }
  })

  test('takes a signal with a single channel to both sides', () => {
    const settings = { amountA: 0.7, amountB: -0.4, offset: 0.2 }
    const outputs = run('a: in[0], b: in[1]', four, settings)
    expect(outputs).toEqual(run('a: [in[0], in[0]], b: [in[1], in[1]]', four, settings))
    for (const k of [0, 2, 4, 6]) expect(outputs[k + 1]).toEqual(outputs[k]!)
  })

  test('with its defaults, passes notes and gates on exactly and without delay', () => {
    // Not a value that a float has exactly, once it is divided.
    const notes = fill(8, (i) => 36 + (i % 50))
    const gates = fill(8, (i) => (i % 7 === 0 ? 1 : 0))
    const [note] = run('a: in[0] / 3, b: 0', [notes])
    expect(isSame(note!, (i) => notes[i]! / 3)).toBe(true)
    const [gate, , product, , both, , any] = run('a: in[0], b: in[1]', [gates, gates.map((_, i) => (i % 3 === 0 ? 1 : 0))])
    const open = (steps: number, i: number) => (i % steps === 0 ? 1 : 0)
    expect(isSame(gate!, (i) => open(7, i) + open(3, i))).toBe(true)
    for (const output of [product!, both!]) expect(isSame(output, (i) => open(21, i))).toBe(true)
    expect(isSame(any!, (i) => Math.max(open(7, i), open(3, i)))).toBe(true)
  })

  test('takes an input that is not set as 0', () => {
    const [sum, , product, , lower, , higher] = run('a: in[0]', four)
    expect(isSame(sum!, (i) => four[0]![i]!)).toBe(true)
    expect(getPeak(product!)).toBe(0)
    expect(isSame(lower!, (i) => Math.min(four[0]![i]!, 0))).toBe(true)
    expect(isSame(higher!, (i) => Math.max(four[0]![i]!, 0))).toBe(true)
    // An offset of 1 stands for a signal in b.
    expect(isSame(run('a: in[0]', four, { offset: 1, amountA: -0.5 })[2]!, (i) => four[0]![i]! * -0.5)).toBe(true)
  })

  test('its knobs and its menu do not click, and get to their values exactly', () => {
    // Slow and at a peak when the knobs jump, so that a click is far larger than the sound itself.
    const tone = fill(400, (i) => 0.9 * Math.cos((2 * Math.PI * 50 * (i - 100 * blockSize)) / 48000))
    const jumps: Array<[from: Settings, to: Settings, size: number]> = [
      [{ amountA: -1 }, { amountA: 1 }, 2],
      [{ amountB: 0 }, { amountB: 1 }, 1],
      [{ offset: -1 }, { offset: 1 }, 2],
      [{ offset: 0.5, offsetRange: '1' }, { offset: 0.5, offsetRange: '100' }, 49.5],
    ]
    for (const sampleRate of [44100, 48000]) {
      for (const [from, to, size] of jumps) {
        for (const [before, after] of [[from, to], [to, from]] as const) {
          const outputs = run('a: in[0], b: in[0]', [tone, tone], before, { sampleRate, knobs: [[100, after]] })
          const expected = run('a: in[0], b: in[0]', [tone, tone], after, { sampleRate })
          outputs.forEach((output, k) => {
            const context = `${JSON.stringify([before, after])}, output ${k}`
            let step = 0
            for (let i = 100 * blockSize - 5; i < 200 * blockSize; i++) step = Math.max(step, Math.abs(output[i]! - output[i - 1]!))
            // Without following, it would be about the whole size at once.
            expect(step, context).toBeLessThan(0.01 * size + 0.02)
            expect(output.subarray(-50 * blockSize), context).toEqual(expected[k]!.subarray(-50 * blockSize))
          })
        }
      }
    }
  })

  test('a signal can move its knobs, which follow it closely if it is slow', () => {
    const slow = fill(400, (i) => Math.sin((2 * Math.PI * i) / 48000))
    const outputs = run('a: 1, b: 1, amountA: in[0], amountB: 0, offset: in[1]', [slow, slow])
    // The sum of both, and their product.
    outputs[0]!.forEach((sample, i) => expect(Math.abs(sample - 2 * slow[i]!)).toBeLessThan(0.06))
    outputs[2]!.forEach((sample, i) => expect(Math.abs(sample - slow[i]! ** 2)).toBeLessThan(0.06))
  })

  test('gives NaN and infinity only for as long as they last, and not from what is silent', () => {
    const isBad = (i: number) => i >= 5000 && i < 5100
    for (const bad of [NaN, Infinity, -Infinity]) {
      const broken = fill(200, (i) => (isBad(i) ? bad : 0.5))
      const fine = constant(0.25, 200)
      const [sum] = run('a: in[0], b: in[1]', [broken, fine])
      expect(sum!.every((sample, i) => (isBad(i) ? !Number.isFinite(sample) : sample === 0.75))).toBe(true)
      const silenced = run('a: in[0], b: in[1]', [broken, fine], { amountA: 0 })
      expect(isSame(silenced[0]!, () => 0.25)).toBe(true)
      expect(isSame(silenced[2]!, () => 0)).toBe(true)
      // On the knobs, it counts as 0.
      const moved = run('a: in[1], b: in[1], amountA: in[0], amountB: in[0], offset: in[0]', [broken, fine])
      for (const output of moved) {
        expect(output.every(Number.isFinite)).toBe(true)
      }
      expect(moved[0]!.at(-1)).toBe(0.75)
    }
  })

  test('plays on to the bit when the patch is swapped for itself', () => {
    const inputs = [0, 1, 2, 3].map((i) => sine(60, 100 + 130 * i))
    // Also while the knobs still move.
    const options: Options = { knobs: [[20, { amountA: -0.5, offset: 0.7, offsetRange: '12' }]] }
    const plain = run(stereo, inputs, {}, options)
    for (const swapAt of [10, 22, 50]) expect(run(stereo, inputs, {}, { ...options, swapAt }), `block ${swapAt}`).toEqual(plain)
  })
})

describe('the mixer', () => {
  const { code } = standardMachines.get('Mixer')!
  const names = ['a', 'b', 'c', 'd'] as const
  const sources = new Map([['Mixer', code]])
  const build = (source: string) => {
    const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    return patch!
  }
  const mix = (inputs: string) => `
    const mixer = useMachine('Mixer');
    const { signal, send } = mixer({ ${inputs} });
    out = [signal[0], signal[1], send[0], send[1]];`
  const patches = new Map<string, ReturnType<typeof build>>()

  type Settings = Record<string, number>
  /** Both sides of the mix, then those of the send. The settings go to the machine, and `knobs` changes them from a block on. */
  const run = (call: string, inputs: readonly Float32Array[], settings: Settings = {}, knobs: Array<readonly [block: number, settings: Settings]> = []) => {
    if (!patches.has(call)) patches.set(call, build(mix(call)))
    const { bytes, params, ...rest } = patches.get(call)!
    const toValues = (values: Settings) => {
      const byName = Object.fromEntries(Object.entries(values).map(([name, value]) => [`mixer.${name}`, value]))
      for (const name of Object.keys(byName)) expect(params.map(({ name }) => name)).toContain(name)
      return applySettings(params, byName)
    }
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, blockSize, toValues(settings), new Transport(48000))
    const outputs = Array.from({ length: 4 }, () => new Float64Array(inputs[0]!.length))
    let current = settings
    for (let i = 0; i < inputs[0]!.length; i += blockSize) {
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      instance.process(inputs.map((input) => input.subarray(i, i + blockSize))).slice(0, 4).forEach((output, channel) => outputs[channel]!.set(output, i))
    }
    return outputs as [Float64Array, Float64Array, Float64Array, Float64Array]
  }

  const fill = (blocks: number, getValue: (i: number) => number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => getValue(i))
  const sine = (blocks: number, hz: number, level = 0.5) => fill(blocks, (i) => level * Math.sin((2 * Math.PI * hz * i) / 48000))
  const left = sine(20, 440)
  const right = sine(20, 660, 0.3)
  const silent = new Float64Array(left.length)
  const scale = (samples: ArrayLike<number>, gain: number) => Float64Array.from(samples, (sample) => sample * gain)
  /** The samples from a place on, by which every knob has got to its value. */
  const isClose = (samples: Float64Array, expected: Float64Array, from = 0) => samples.every((sample, i) => i < from || Math.abs(sample - expected[i]!) < 1e-12)
  /** The largest change from one step to the next, which shows a click. */
  const getBend = (samples: Float64Array, from: number, to: number) => {
    let bend = 0
    for (let i = from; i < to; i++) bend = Math.max(bend, Math.abs(samples[i]! - 2 * samples[i - 1]! + samples[i - 2]!))
    return bend
  }

  test('has four pairs as its inputs, and the mix and the send as its outputs', () => {
    const { channels, inputPorts, outputPorts, params } = build(code)
    expect(channels).toEqual({ inputs: 8, outputs: 4 })
    expect(inputPorts).toEqual(names.map((name) => ({ name, isPair: true })))
    expect(outputPorts).toEqual([{ name: 'signal', isPair: true }, { name: 'send', isPair: true }])
    const own = ['A', 'B', 'C', 'D'].flatMap((letter) => [`level${letter}`, `pan${letter}`, `send${letter}`, `mute${letter}`])
    expect(params.map(({ name }) => name)).toEqual([...own, 'output', 'softClip'])
  })

  test('is silent without inputs, whatever its knobs are', () => {
    for (const settings of [{}, { sendA: 1, levelB: 0, panC: -1, output: 24, softClip: 1 }] as Settings[]) {
      for (const output of run('', [left], settings)) expect(getPeak(output)).toBe(0)
    }
  })

  test.each(names)('passes a mono and a stereo sound in %s on to the bit', (name) => {
    const letter = name.toUpperCase()
    expect(run(`${name}: in[0]`, [left])).toEqual([Float64Array.from(left), Float64Array.from(left), silent, silent])
    const stereo = run(`${name}: [in[0], in[1]]`, [left, right], { [`send${letter}`]: 1 })
    expect(stereo).toEqual([left, right, left, right].map((samples) => Float64Array.from(samples)) as typeof stereo)
  })

  test.each(names)('the knobs of %s set its level and its place, and the send comes after them', (name) => {
    const letter = name.toUpperCase()
    // The gains of both sides for a pan.
    const places = [[-1, 1, 0], [-0.5, 1, 0.5], [0, 1, 1], [0.25, 0.75, 1], [1, 0, 1]] as const
    for (const level of [0, 0.3, 1]) {
      for (const [pan, leftGain, rightGain] of places) {
        for (const send of [0, 0.4, 1]) {
          const settings = { [`level${letter}`]: level, [`pan${letter}`]: pan, [`send${letter}`]: send }
          const outputs = run(`${name}: [in[0], in[1]]`, [left, right], settings)
          const placed = [scale(left, level * leftGain), scale(right, level * rightGain)]
          const expected = [...placed, ...placed.map((samples) => scale(samples, send))]
          outputs.forEach((output, i) => expect(isClose(output, expected[i]!), JSON.stringify(settings)).toBe(true))
        }
      }
    }
  })

  test('adds up all four, each with its own knobs', () => {
    const inputs = [left, right, sine(20, 110), sine(20, 1000, 0.2)]
    const outputs = run('a: in[0], b: in[1], c: in[2], d: in[3]', inputs, { levelA: 0.5, panB: 1, panC: -1, levelD: 0.8, sendB: 0.5, sendD: 1 })
    const add = (gains: readonly number[]) => silent.map((_, i) => gains.reduce((sum, gain, input) => sum + gain * inputs[input]![i]!, 0))
    const expected = [[0.5, 0, 1, 0.8], [0.5, 1, 0, 0.8], [0, 0, 0, 0.8], [0, 0.5, 0, 0.8]].map(add)
    outputs.forEach((output, i) => expect(isClose(output, expected[i]!)).toBe(true))
  })

  test('a mute silences only its own sound, also in the send, and gives it back at the same level', () => {
    const inputs = [sine(400, 440), sine(400, 660, 0.3)]
    const settings = { levelA: 0.6, sendA: 1 }
    const [signal, , send] = run('a: in[0], b: in[1]', inputs, settings, [[100, { muteA: 1 }], [250, { muteA: 0 }]])
    const [open, , openSend] = run('a: in[0], b: in[1]', inputs, settings)
    const without = Float64Array.from(inputs[1]!)
    const range = [240 * blockSize, 250 * blockSize] as const
    expect(signal.subarray(...range)).toEqual(without.subarray(...range))
    expect(getPeak(send.subarray(...range))).toBe(0)
    expect(isClose(signal, open, 390 * blockSize)).toBe(true)
    expect(isClose(send, openSend, 390 * blockSize)).toBe(true)
  })

  test('the output sets the level of the mix, but not of the send', () => {
    for (const output of [-24, -6, 5.1, 24]) {
      const outputs = run('a: [in[0], in[1]]', [left, right], { sendA: 1, output })
      const expected = [scale(left, toGain(output)), scale(right, toGain(output)), Float64Array.from(left), Float64Array.from(right)]
      outputs.forEach((samples, i) => expect(isClose(samples, expected[i]!), `${output} dB`).toBe(true))
    }
  })

  test('only limits the mix with the soft clip, and hardly changes a quiet one', () => {
    const loud = sine(20, 440, 1)
    const all = 'a: in[0], b: in[0], c: in[0], d: in[0]'
    expect(getPeak(run(all, [loud])[0])).toBeCloseTo(4, 3)
    for (const output of [0, 24]) {
      const [signal, , send] = run(all, [loud], { softClip: 1, output, sendA: 1, sendB: 1 })
      expect(getPeak(signal)).toBeLessThanOrEqual(1)
      expect(getPeak(signal)).toBeGreaterThan(0.999)
      expect(getPeak(send)).toBeCloseTo(2, 3)
    }
    const quiet = sine(20, 440, 0.1)
    const [signal] = run('a: in[0]', [quiet], { softClip: 1 })
    signal.forEach((sample, i) => expect(Math.abs(sample - quiet[i]!)).toBeLessThan(0.00015))
  })

  test('does not click when its knobs jump', () => {
    const jumps: Array<[from: Settings, to: Settings]> = [
      [{ levelA: 0 }, { levelA: 1 }],
      [{ panA: -1 }, { panA: 1 }],
      [{ sendA: 0 }, { sendA: 1 }],
      [{ muteA: 0 }, { muteA: 1 }],
      [{ output: 0 }, { output: -24 }],
      [{ softClip: 0 }, { softClip: 1 }],
    ]
    // Slow and at a peak when the knobs jump, so that a click is far larger than the sound itself.
    const tone = fill(400, (i) => 0.9 * Math.cos((2 * Math.PI * 50 * (i - 100 * blockSize)) / 48000))
    const at = 100 * blockSize
    for (const [from, to] of jumps) {
      for (const [before, after] of [[from, to], [to, from]] as const) {
        const outputs = run('a: in[0]', [tone], { sendA: 0.5, ...before }, [[100, after]])
        // A jump would bend by up to 0.9.
        for (const output of outputs) expect(getBend(output, at - 100, at + 9600), JSON.stringify([before, after])).toBeLessThan(0.01)
      }
    }
  })

  test('a signal can set the level and the pan, without a click where it jumps', () => {
    const tone = fill(400, (i) => 0.9 * Math.cos((2 * Math.PI * 50 * i) / 48000))
    const jumping = fill(400, (i) => (i % 9600 < 4800 ? 1 : 0))
    const slow = fill(400, (i) => 0.5 + 0.5 * Math.sin((2 * Math.PI * i) / 48000))
    const [opened, , openedSend] = run('a: in[0], levelA: in[1], sendA: 1', [tone, jumping])
    expect(openedSend).toEqual(opened)
    expect(getPeak(opened.subarray(4000, 4800))).toBeGreaterThan(0.85)
    expect(getPeak(opened.subarray(9000, 9600))).toBeLessThan(0.001)
    expect(getBend(opened, 2, opened.length)).toBeLessThan(0.01)
    const [movedLeft, movedRight] = run('a: in[0], panA: in[1] * 2 - 1', [tone, jumping])
    expect(getPeak(movedLeft.subarray(4000, 4800))).toBeLessThan(0.01)
    expect(getPeak(movedRight.subarray(4000, 4800))).toBeGreaterThan(0.85)
    for (const side of [movedLeft, movedRight]) expect(getBend(side, 2, side.length)).toBeLessThan(0.01)
    // It follows a slow one closely.
    const [followed] = run('a: in[0], levelA: in[1]', [tone, slow])
    followed.forEach((sample, i) => expect(Math.abs(sample - tone[i]! * slow[i]!)).toBeLessThan(0.05))
  })

  test('passes NaN on for as long as it lasts, unless the sound is silent', () => {
    const broken = sine(400, 440).map((sample, i) => (i >= 30000 && i < 31000 ? NaN : sample))
    const fine = sine(400, 660, 0.3)
    const inputs = [broken, fine]
    const [signal] = run('a: in[0], b: in[1]', inputs)
    signal.forEach((sample, i) => {
      if (Number.isNaN(sample) !== (i >= 30000 && i < 31000)) throw new Error(`${sample} at ${i}`)
    })
    for (const settings of [{ levelA: 0 }, { muteA: 1 }] as Settings[]) {
      expect(run('a: in[0], b: in[1]', inputs, { ...settings, sendA: 1 })[0]).toEqual(Float64Array.from(fine))
    }
  })
})

describe('the small tools', () => {
  type Settings = Record<string, string | number>
  const patches = new Map<string, { params: readonly ParamInfo[]; module: ConstructorParameters<typeof WasmPatch>[0] }>()
  /** Both sides of an output of a machine, or a silent second one if it is mono. The settings go to it, and `knobs` changes them from a block on. */
  const run = (name: string, call: string, inputs: readonly Float32Array[], settings: Settings = {}, { sampleRate = 48000, knobs = [], port = 'signal' }: { sampleRate?: number; knobs?: Array<readonly [block: number, settings: Settings]>; port?: string } = {}) => {
    const key = `${name} ${call} ${port}`
    if (!patches.has(key)) {
      const sources = new Map([[name, standardMachines.get(name)!.code]])
      const source = `const tool = useMachine('${name}'); out = tool({ ${call} }).${port};`
      const { patch, diagnostics } = compile(source, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
      expect(describeDiagnostics(source, diagnostics)).toEqual([])
      const { bytes, params, ...rest } = patch!
      patches.set(key, { params, module: { module: new WebAssembly.Module(bytes), ...rest } })
    }
    const { params, module } = patches.get(key)!
    const toValues = (values: Settings) => applySettings(params, Object.fromEntries(Object.entries(values).map(([param, value]) => [`tool.${param}`, value])))
    let current = settings
    const instance = new WasmPatch(module, sampleRate, blockSize, toValues(current), new Transport(sampleRate))
    const outputs = [0, 1].map(() => new Float64Array(inputs[0]!.length))
    for (let i = 0; i < inputs[0]!.length; i += blockSize) {
      for (const [block, change] of knobs) {
        if (block * blockSize !== i) continue
        current = { ...current, ...change }
        for (const [id, value] of toValues(current)) instance.setParam(id, value)
      }
      instance.process(inputs.map((input) => input.subarray(i, i + blockSize))).slice(0, 2).forEach((output, side) => outputs[side]!.set(output, i))
    }
    return outputs as [Float64Array, Float64Array]
  }

  const fill = (blocks: number, getValue: (i: number) => number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => getValue(i))
  const sine = (blocks: number, hz: number, level = 0.5) => fill(blocks, (i) => level * Math.sin((2 * Math.PI * hz * i) / 48000))
  /** Compared without the sign of a zero. */
  const isSame = (actual: Float64Array, getExpected: (i: number) => number) => actual.every((sample, i) => sample === getExpected(i))
  const isClose = (actual: Float64Array, getExpected: (i: number) => number, tolerance = 1e-9) => actual.every((sample, i) => Math.abs(sample - getExpected(i)) < tolerance)
  /** The largest change from one step to the next, which shows a click. */
  const getBend = (samples: Float64Array, from = 2) => {
    let bend = 0
    for (let i = from; i < samples.length; i++) bend = Math.max(bend, Math.abs(samples[i]! - 2 * samples[i - 1]! + samples[i - 2]!))
    return bend
  }
  const left = sine(20, 440)
  const right = sine(20, 660, 0.3)
  /** Slow and at a peak at block 100, where the knobs jump, so that a click is far larger than the sound itself. */
  const tone = fill(300, (i) => 0.9 * Math.cos((2 * Math.PI * 50 * (i - 100 * blockSize)) / 48000))

  test.each([
    { name: 'VCA', inputs: [{ name: 'signal', isPair: true }, { name: 'level', isPair: false }], channels: { inputs: 3, outputs: 2 }, own: ['bias', 'amount', 'shape', 'declick'] },
    { name: 'Crossfader', inputs: ['a', 'b'].map((name) => ({ name, isPair: true })), channels: { inputs: 4, outputs: 2 }, own: ['fade', 'mode'] },
    { name: 'Merger', inputs: [...'abcdefgh'].map((name) => ({ name, isPair: true })), channels: { inputs: 16, outputs: 0, cv: 2 }, own: ['mode', 'count'] },
  ])('$name has its inputs, a pair as its output, and its params', ({ name, inputs, channels, own }) => {
    const { patch } = compile(standardMachines.get(name)!.code, standardLibs)
    expect(patch!.channels).toEqual(channels)
    expect(patch!.inputPorts).toEqual(inputs)
    expect(patch!.outputPorts).toEqual([{ name: 'signal', isPair: true }])
    expect(patch!.params.map(({ name }) => name)).toEqual([...own])
  })

  describe('the VCA', () => {
    const stereo = 'signal: [in[0], in[1]], level: in[2]'
    const levels = fill(20, (i) => (i % 300) / 200 - 0.25)

    test('is closed without a level, and passes the sound to the bit when it is open', () => {
      for (const side of run('VCA', 'signal: in[0]', [left])) expect(getPeak(side)).toBe(0)
      for (const settings of [{}, { shape: 1 }, { declick: 0 }] as Settings[]) {
        expect(run('VCA', 'signal: [in[0], in[1]], level: 1', [left, right], settings)).toEqual([Float64Array.from(left), Float64Array.from(right)])
      }
      expect(run('VCA', 'signal: in[0]', [left], { bias: 1 })[1]).toEqual(Float64Array.from(left))
    })

    test('follows the level exactly without its declick, between closed and open', () => {
      for (const [bias, amount, shape] of [[0, 1, 0], [0.5, 0.5, 0], [1, -1, 0], [0.2, 0, 1], [0, 1, 1], [0, 1, 0.4]] as const) {
        const outputs = run('VCA', stereo, [left, right, levels], { bias, amount, shape, declick: 0 })
        const getGain = (i: number) => {
          const open = Math.min(Math.max(bias + amount * levels[i]!, 0), 1)
          return open + shape * (open ** 4 - open)
        }
        outputs.forEach((output, side) => expect(isClose(output, (i) => [left, right][side]![i]! * getGain(i), 1e-12), `${bias}, ${amount}, ${shape}`).toBe(true))
      }
    })

    test('opens and closes within 3 ms for a gate, without a click', () => {
      for (const sampleRate of [44100, 48000]) {
        const gate = fill(300, (i) => (i % 9600 < 4800 ? 1 : 0))
        const [output] = run('VCA', 'signal: in[0], level: in[1]', [tone, gate], {}, { sampleRate })
        // Without it, a jump would bend by up to 0.9.
        expect(getBend(output)).toBeLessThan(0.05)
        const length = Math.ceil(0.003 * sampleRate)
        for (let i = 0; i < output.length; i++) {
          if (i % 9600 >= 4800 + length) expect(Math.abs(output[i]!)).toBeLessThan(0.01)
          else if (i % 9600 < 4800 && i % 9600 >= length) expect(Math.abs(output[i]! - tone[i]!)).toBeLessThan(0.01)
        }
      }
    })

    test('does not click when its knobs jump', () => {
      for (const [from, to] of [[{ bias: 0 }, { bias: 1 }], [{ amount: -1 }, { amount: 1 }], [{ shape: 0 }, { shape: 1 }]] as Array<[Settings, Settings]>) {
        for (const [before, after] of [[from, to], [to, from]] as const) {
          const [output] = run('VCA', 'signal: in[0], level: 0.5', [tone], { declick: 0, ...before }, { knobs: [[100, after]] })
          expect(getBend(output), JSON.stringify([before, after])).toBeLessThan(0.02)
        }
      }
    })

    test('takes a level of NaN as 0, and silences a sound of NaN while it is closed', () => {
      const isBad = (i: number) => i >= 500 && i < 600
      const broken = fill(100, (i) => (isBad(i) ? NaN : 1))
      const [levelled] = run('VCA', 'signal: 0.5, level: in[0]', [broken], { declick: 0 })
      expect(isSame(levelled, (i) => (isBad(i) ? 0 : 0.5))).toBe(true)
      expect(run('VCA', 'signal: 0.5, level: in[0]', [broken])[0].at(-1)).toBe(0.5)
      expect(getPeak(run('VCA', 'signal: in[0]', [broken])[0])).toBe(0)
      const [moved] = run('VCA', 'signal: 0.5, level: 1, bias: in[0], amount: in[0], shape: in[0]', [broken])
      expect(moved.every(Number.isFinite)).toBe(true)
    })
  })

  describe('the crossfader', () => {
    const inputs = [left, right, sine(20, 110), sine(20, 1000, 0.2)]
    const stereo = 'a: [in[0], in[1]], b: [in[2], in[3]]'

    test.each(['power', 'linear'])('gives each sound back to the bit at its end with %s', (mode) => {
      expect(run('Crossfader', stereo, inputs, { mode, fade: 0 })).toEqual([Float64Array.from(inputs[0]!), Float64Array.from(inputs[1]!)])
      expect(run('Crossfader', stereo, inputs, { mode, fade: 1 })).toEqual([Float64Array.from(inputs[2]!), Float64Array.from(inputs[3]!)])
    })

    test('keeps the power of different sounds, or the level of equal ones', () => {
      for (const fade of [0.1, 0.25, 0.5, 0.8]) {
        for (const [mode, a, b] of [['power', Math.cos((Math.PI / 2) * fade), Math.sin((Math.PI / 2) * fade)], ['linear', 1 - fade, fade]] as const) {
          const outputs = run('Crossfader', stereo, inputs, { mode, fade })
          outputs.forEach((output, side) => expect(isClose(output, (i) => a * inputs[side]![i]! + b * inputs[side + 2]![i]!, 1e-6), `${mode} ${fade}`).toBe(true))
        }
      }
    })

    test('does not click when its knob or its menu jumps', () => {
      for (const [from, to] of [[{ fade: 0 }, { fade: 1 }], [{ mode: 'power' }, { mode: 'linear' }]] as Array<[Settings, Settings]>) {
        for (const [before, after] of [[from, to], [to, from]] as const) {
          const [output] = run('Crossfader', 'a: in[0], b: 0', [tone], before, { knobs: [[100, after]] })
          expect(getBend(output), JSON.stringify([before, after])).toBeLessThan(0.02)
        }
      }
    })

    test('leaves out a sound of NaN that is silent, and goes on after a fade of NaN', () => {
      const broken = fill(20, () => NaN)
      expect(run('Crossfader', 'a: in[0], b: in[1]', [left, broken], { fade: 0 })[0]).toEqual(Float64Array.from(left))
      expect(run('Crossfader', 'a: in[1], b: in[0]', [left, broken], { fade: 1 })[0]).toEqual(Float64Array.from(left))
      const moving = fill(20, (i) => (i > 500 && i < 600 ? NaN : 1))
      expect(run('Crossfader', 'a: in[0], b: in[0], fade: in[1]', [left, moving])[0].every(Number.isFinite)).toBe(true)
    })
  })

  describe('the merger', () => {
    const letters = [...'abcdefgh']
    const inputs = letters.map((_, i) => sine(20, 100 + 70 * i, 0.3 + 0.1 * i))
    const all = letters.map((letter, i) => `${letter}: [in[${i}], in[${7 - i}]]`).join(', ')
    const getSum = (i: number, side: number) => (side === 0 ? inputs : inputs.toReversed()).reduce((sum, input) => sum + input[i]!, 0)

    test.each([
      { mode: 'sum', count: 2, finish: (sum: number) => sum },
      { mode: 'clip', count: 2, finish: (sum: number) => Math.min(Math.max(sum, -1), 1) },
      { mode: 'average', count: 8, finish: (sum: number) => sum / 8 },
      { mode: 'average', count: 3, finish: (sum: number) => sum / 3 },
    ])('merges all eight on both sides with $mode and a count of $count', ({ mode, count, finish }) => {
      for (const sampleRate of [44100, 48000]) {
        run('Merger', all, inputs, { mode, count }, { sampleRate }).forEach((output, side) => expect(isClose(output, (i) => finish(getSum(i, side)), 1e-12)).toBe(true))
      }
    })

    test.each(letters)('passes a single signal in %s on to the bit, on both sides', (letter) => {
      for (const mode of ['sum', 'clip']) {
        const expected = Float64Array.from(left)
        expect(run('Merger', `${letter}: in[0]`, [left], { mode })).toEqual([expected, expected])
      }
    })

    test('keeps gates at 1 with clip, and gives the note between two with average', () => {
      const gates = [7, 3].map((steps) => fill(8, (i) => (i % steps === 0 ? 1 : 0)))
      expect(isSame(run('Merger', 'a: in[0], b: in[1]', gates, { mode: 'clip' })[0], (i) => (i % 7 === 0 || i % 3 === 0 ? 1 : 0))).toBe(true)
      expect(isSame(run('Merger', 'c: in[0] + 48, h: 55', [fill(8, () => 0)], { mode: 'average' })[0], () => 51.5)).toBe(true)
    })

    test('does not click when its menu or its count jumps, and gets to the new values exactly', () => {
      for (const [from, to] of [[{ mode: 'sum' }, { mode: 'average' }], [{ mode: 'sum' }, { mode: 'clip' }], [{ mode: 'average', count: 1 }, { mode: 'average', count: 8 }]] as Array<[Settings, Settings]>) {
        for (const [before, after] of [[from, to], [to, from]] as const) {
          const [output] = run('Merger', 'a: in[0]', [tone], before, { knobs: [[100, after]] })
          const context = JSON.stringify([before, after])
          expect(getBend(output), context).toBeLessThan(0.02)
          expect(output.subarray(-50 * blockSize), context).toEqual(run('Merger', 'a: in[0]', [tone], after)[0].subarray(-50 * blockSize))
        }
      }
    })

    test('goes on after a count of NaN', () => {
      const counts = fill(200, (i) => (i > 500 && i < 600 ? NaN : 4))
      expect(run('Merger', 'a: 1, count: in[0]', [counts], { mode: 'average' })[0].at(-1)).toBe(0.25)
    })
  })

  describe('the stereo tool', () => {
    const pair = 'signal: [in[0], in[1]]'
    const sides = [Float64Array.from(left), Float64Array.from(right)] as const

    test('has a pair and three single inputs, and gives the pair first', () => {
      const { patch } = compile(standardMachines.get('Stereo')!.code, standardLibs)
      expect(patch!.channels).toEqual({ inputs: 5, outputs: 6 })
      expect(patch!.inputPorts).toEqual([{ name: 'signal', isPair: true }, ...single('left', 'right', 'side')])
      expect(patch!.outputPorts).toEqual([{ name: 'signal', isPair: true }, ...single('left', 'right', 'mono', 'side')])
      expect(patch!.params.map(({ name }) => name)).toEqual(['width'])
    })

    test('splits and joins the sides to the bit', () => {
      expect(run('Stereo', pair, [left, right])).toEqual([...sides])
      expect(run('Stereo', pair, [left, right], {}, { port: 'left' })[0]).toEqual(sides[0])
      expect(run('Stereo', pair, [left, right], {}, { port: 'right' })[0]).toEqual(sides[1])
      expect(run('Stereo', 'left: in[0], right: in[1]', [left, right])).toEqual([...sides])
      expect(run('Stereo', 'signal: in[0]', [left])).toEqual([sides[0], sides[0]])
    })

    test('gives the average and half the difference, whatever the width is', () => {
      for (const width of [0, 1, 2]) {
        expect(isClose(run('Stereo', pair, [left, right], { width }, { port: 'mono' })[0], (i) => (left[i]! + right[i]!) / 2, 1e-12)).toBe(true)
        expect(isClose(run('Stereo', pair, [left, right], { width }, { port: 'side' })[0], (i) => (left[i]! - right[i]!) / 2, 1e-12)).toBe(true)
      }
      expect(getPeak(run('Stereo', 'signal: in[0]', [left], {}, { port: 'side' })[0])).toBe(0)
    })

    test('puts the mono and the side of another one together again', () => {
      const [mono] = run('Stereo', pair, [left, right], {}, { port: 'mono' })
      const [side] = run('Stereo', pair, [left, right], {}, { port: 'side' })
      const outputs = run('Stereo', 'signal: in[0], side: in[1]', [Float32Array.from(mono), Float32Array.from(side)])
      // The inputs are floats.
      outputs.forEach((output, i) => expect(isClose(output, (k) => sides[i]![k]!, 1e-7)).toBe(true))
    })

    test('the width goes from mono over unchanged to twice the difference', () => {
      for (const width of [0, 0.4, 1, 2]) {
        const outputs = run('Stereo', pair, [left, right], { width })
        outputs.forEach((output, k) => expect(isClose(output, (i) => (left[i]! + right[i]!) / 2 + ((k === 0 ? 1 : -1) * width * (left[i]! - right[i]!)) / 2, 1e-12), `${width}`).toBe(true))
        if (width === 0) expect(outputs[0]).toEqual(outputs[1])
      }
    })

    test('does not click when the width jumps, and goes on after a width of NaN', () => {
      for (const [before, after] of [[0, 2], [2, 0]] as const) {
        expect(getBend(run('Stereo', 'left: in[0]', [tone], { width: before }, { knobs: [[100, { width: after }]] })[0])).toBeLessThan(0.02)
      }
      const widths = fill(20, (i) => (i > 500 && i < 600 ? NaN : 1))
      expect(run('Stereo', 'left: in[0], width: in[1]', [left, widths])[0].every(Number.isFinite)).toBe(true)
    })
  })
})

test('the largest machines fit into one patch, with room for more', () => {
  const names = ['Oscillator', 'Filter', 'Granular', 'Distortion', 'Plate Reverb', 'Room Reverb', 'Shimmer Reverb', 'Spring Reverb']
  const codes = new Map(Array.from(standardMachines, ([name, { code }]) => [name, code]))
  const source = `${names.map((name, i) => `const m${i} = useMachine('${name}');`).join('\n')}
out[0] = ${names.map((name, i) => `m${i}().${name === 'Filter' ? 'low' : 'signal'}[0]`).join(' + ').replace('m0().signal[0]', 'm0().signal')};`
  const { patch, diagnostics } = compile(source, standardLibs, { standardLibs, machines: codes, standardMachines: codes })
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  expect(patch).not.toBeNull()
})
