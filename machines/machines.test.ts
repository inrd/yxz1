import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { WasmPatch, type ParamValues } from '../engine/patch'
import { Transport, type TransportSettings } from '../engine/transport'
import { standardLibs } from '../libs'
import type { ParamInfo, RangeParam } from '../runtime/abi'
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

const getPeak = (samples: Float64Array) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)
const getLevel = (samples: Float64Array) => 10 * Math.log10(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)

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
    if (param.isButton || param.points) return []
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
    const source = `const fm = useMachine('FM'); out[0] = fm({ ${settings} });`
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

/** The knobs and menus of a machine, by name. */
type Settings = Record<string, string | number>

/** The machines that change the sound of a patch, each with a call of the function that it is made of. */
const effects: Array<{ name: string; latency: number; call: (settings: Settings) => string }> = [
  {
    name: 'Compressor',
    latency: 0,
    call: (settings) => {
      const { threshold, ratio, knee, attackMs, releaseMs, makeup, mix } = settings
      return `const { hpf1 } = useLib('std_filters'); const y = dynamics.compress([in[0], in[1]], { threshold: ${threshold}, ratio: ${ratio}, knee: ${knee}, attack: msToSamples(${attackMs}), release: msToSamples(${releaseMs}), makeup: ${makeup}, mix: ${mix}, ${lowCutKey(settings)} });`
    },
  },
  {
    name: 'Limiter',
    latency: 240,
    call: ({ gain, ceiling, releaseMs }) =>
      `const gain = dbToGain(${gain}); const y = dynamics.limit([in[0] * gain, in[1] * gain], { ceiling: ${ceiling}, release: msToSamples(${releaseMs}) });`,
  },
  {
    name: 'Noise Gate',
    latency: 0,
    call: ({ threshold, hysteresis, attackMs, holdMs, releaseMs, range }) =>
      `const y = dynamics.noiseGate([in[0], in[1]], { threshold: ${threshold}, hysteresis: ${hysteresis}, attack: msToSamples(${attackMs}), hold: msToSamples(${holdMs}), release: msToSamples(${releaseMs}), range: ${range} });`,
  },
  {
    name: 'Bus Compressor',
    latency: 32,
    call: (settings) => {
      const { threshold, ratio, attackMs, releaseMs, makeup, drive, mix } = settings
      const release = releaseMs === 'auto' ? 'autoRelease: 1' : `autoRelease: 0, release: msToSamples(${releaseMs})`
      return `const { hpf1 } = useLib('std_filters'); const c = dynamics.compressBus([in[0], in[1]], { threshold: ${threshold}, ratio: ${ratio}, attack: msToSamples(${attackMs}), ${release}, makeup: ${makeup}, ${lowCutKey(settings)} });
        const gain = max(dbToGain(${drive}) - 1, 1e-6);
        let left = 0; let right = 0;
        oversample (4) {
          left = lerp(in[0], tanh(c[0] * gain) / gain, ${mix});
          right = lerp(in[1], tanh(c[1] * gain) / gain, ${mix});
        }
        const y = [left, right];`
    },
  },
  {
    name: 'Transient Shaper',
    latency: 0,
    call: ({ attack, sustain, output }) =>
      `const gain = dbToGain(${output}); const x = dynamics.transients([in[0], in[1]], { attack: ${attack}, sustain: ${sustain} }); const y = [x[0] * gain, x[1] * gain];`,
  },
  {
    name: 'Multiband Compressor',
    latency: 0,
    call: (settings) => {
      const { lowHz, highHz, attackMs, releaseMs, makeup, mix } = settings
      const bands = ([['low', 2], ['mid', 1], ['high', 0.5]] as const).map(([band, factor]) =>
        `{ threshold: ${settings[`${band}Threshold`]}, ratio: ${settings[`${band}Ratio`]}, attack: msToSamples(${attackMs}) * ${factor}, release: msToSamples(${releaseMs}) * ${factor}, makeup: ${settings[`${band}Makeup`]} }`)
      return `const y = dynamics.compressBands([in[0], in[1]], { freqs: [${lowHz}, ${highHz}], bands: [${bands.join(', ')}], makeup: ${makeup}, mix: ${mix} });`
    },
  },
]

const readEffect = (name: string) => standardMachines.get(name)!.code
const dynamicsLib = "const dynamics = useLib('std_dynamics');"
const lowCutKey = ({ lowCut }: Settings) => `key: [hpf1(in[0], ${lowCut}), hpf1(in[1], ${lowCut})]`

/** What a stereo effect makes of two inputs. The changes are settings from a sample on, which has to be the start of a block. */
function playEffect(source: string, inputs: readonly Float32Array[], settings: Settings = {}, { sampleRate = 48000, changes = [] }: { sampleRate?: number; changes?: ReadonlyArray<readonly [from: number, settings: Settings]> } = {}) {
  const { patch, diagnostics } = compile(source, standardLibs)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { bytes, params, ...rest } = patch!
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, blockSize, applySettings(params, settings))
  const outputs = [0, 1].map(() => new Float64Array(inputs[0]!.length))
  for (let i = 0; i < inputs[0]!.length; i += blockSize) {
    for (const [from, change] of changes) {
      if (from === i) for (const [id, value] of applySettings(params, { ...settings, ...change })) instance.setParam(id, value)
    }
    const results = instance.process(inputs.map((input) => input.subarray(i, i + blockSize)))
    outputs.forEach((output, channel) => output.set(results[channel]!, i))
  }
  return outputs as [Float64Array, Float64Array]
}

const toGain = (db: number) => 10 ** (db / 20)
/** Whole blocks of a signal. */
const createSignal = (blocks: number, getSample: (i: number) => number) => Float32Array.from({ length: blocks * blockSize }, (_, i) => getSample(i))
const createTone = (hz: number, gain: number, blocks = 375) => createSignal(blocks, (i) => gain * Math.sin((2 * Math.PI * hz * i) / 48000))
/** Hits of noise that fade out, four in a second. */
const createHits = (gain: number, blocks = 375) => createSignal(blocks, (i) => gain * Math.exp(-(i % 12000) / 2000) * Math.sin(i * i * 1.7))
const getLargestDifference = (a: Float64Array, b: Float64Array) => a.reduce((largest, sample, i) => Math.max(largest, Math.abs(sample - b[i]!)), 0)

describe.each(effects)('the machine $name', ({ name, latency, call }) => {
  const source = readEffect(name)
  const { params, channels } = compile(source, standardLibs).patch!
  // They only have knobs and menus.
  const knobs = params.filter((param) => !param.isButton && !param.points && !param.items && !param.choices) as RangeParam[]
  const menus = params.flatMap((param) => (param.choices ? [{ name: param.name, choices: param.choices, default: param.default }] : []))
  const defaults: Settings = Object.fromEntries([...knobs.map((knob) => [knob.name, knob.default]), ...menus.map((menu) => [menu.name, menu.choices[menu.default]!])])
  /** The two ends of each knob, and all choices of each menu. */
  const extremes = [...knobs.map(({ name, min, max }) => ({ name, values: [min, max] })), ...menus.map(({ name, choices }) => ({ name, values: choices }))]
  const inputs = [createHits(0.3), createHits(0.2).reverse()]

  test('has two inputs and two outputs', () => {
    expect(channels).toEqual({ inputs: 2, outputs: 2 })
  })

  test('is its function with the same settings', () => {
    // Every knob somewhere between the default and an end of its range, and every menu at its first choice.
    const others = Object.fromEntries([...knobs.map((knob) => [knob.name, (knob.default + knob.max) / 2]), ...menus.map((menu) => [menu.name, menu.choices[0]!])])
    for (const settings of [defaults, others]) {
      const expected = playEffect(`${dynamicsLib} ${call(settings)} out[0] = y[0]; out[1] = y[1];`, inputs)
      playEffect(source, inputs, settings).forEach((output, channel) => expect(getLargestDifference(output, expected[channel]!)).toBeLessThan(1e-12))
    }
  })

  test('leaves silence silent, whatever its knobs say', () => {
    const silence = createSignal(20, () => 0)
    for (const pick of [0, 1]) {
      const settings = Object.fromEntries(extremes.map(({ name, values }) => [name, values.at(-pick)!]))
      for (const output of playEffect(source, [silence, silence], settings)) expect(getPeak(output)).toBe(0)
    }
  })

  test('treats both channels alike, and gives them the same gain', () => {
    const [left, right] = playEffect(source, inputs)
    expect(playEffect(source, inputs.toReversed())).toEqual([right, left])
    // A quiet copy on one side stays as much quieter as it was. A saturation bends it less, so it is off.
    const loud = createHits(0.3)
    const [a, b] = playEffect(source, [loud, loud.map((x) => x / 8)], 'drive' in defaults ? { drive: 0 } : {})
    expect(getLargestDifference(a.map((x) => x / 8), b)).toBeLessThan(1e-9)
  })

  test('does something to the beat of the test source with its defaults', () => {
    const { params, play } = prepare(machines.beat)
    const beat = Float32Array.from(play(pickParams(params, standardMachines.get('Beat')!.seed!), 4), (x) => x * toGain(-18))
    const [output] = playEffect(source, [beat, beat])
    const changes = Array.from({ length: 390 }, (_, i) => {
      const [before, after] = [beat.subarray(i * 480, (i + 1) * 480), output.subarray(i * 480 + latency, (i + 1) * 480 + latency)]
      return getPeak(Float64Array.from(before)) < 1e-3 ? [] : [getLevel(after) - getLevel(Float64Array.from(before))]
    }).flat().sort((a, b) => a - b)
    expect(changes.at(-20)! - changes[20]!).toBeGreaterThan(2)
    expect(getPeak(output)).toBeLessThan(toGain(-9))
  })

  test('stays finite at the ends of its knobs, with extreme levels', () => {
    const input = createHits(1, 40)
    input.fill(0, 1000, 1100)
    input[2000] = 1e6
    input[3000] = 1e-45
    const all = [0, 1].map((pick) => Object.fromEntries(extremes.map(({ name, values }) => [name, values.at(-pick)!])))
    const single = extremes.flatMap(({ name, values }) => values.map((value) => ({ [name]: value })))
    for (const settings of [...all, ...single]) {
      for (const output of playEffect(source, [input, input.toReversed()], settings)) expect(output.every(Number.isFinite), JSON.stringify(settings)).toBe(true)
    }
  })

  test('does not click when a knob or a menu jumps', () => {
    // A low tone, which has no large steps itself. It is at a peak where the knob jumps.
    const tone = createTone(63.125, 0.1, 300)
    // So quiet that a gate is closed.
    const quietTone = tone.map((x) => x / 10)
    const getStep = (samples: Float64Array) => samples.reduce((step, sample, i) => (i ? Math.max(step, Math.abs(sample - samples[i - 1]!)) : 0), 0)
    for (const { name, values } of extremes) {
      const [from, to] = [values[0]!, values.at(-1)!]
      for (const [first, second, input] of [[from, to, tone], [to, from, tone], [from, to, quietTone], [to, from, quietTone]] as const) {
        const [samples] = playEffect(source, [input, input], { [name]: first }, { changes: [[150 * blockSize, { [name]: second }]] })
        const around = samples.subarray(149 * blockSize, 170 * blockSize)
        const [before, after] = [samples.subarray(100 * blockSize, 149 * blockSize), samples.subarray(200 * blockSize)]
        expect(getStep(around), `${name} from ${first} to ${second}`).toBeLessThan(1.5 * Math.max(getStep(before), getStep(after)) + 0.06 * Math.max(getPeak(before), getPeak(after)))
      }
    }
  })
})

test('the low cut of the compressor keeps the bass from turning the rest down, but not from being heard', () => {
  const [bass, high] = [createTone(40, 0.5), createTone(3000, 0.01)]
  const input = bass.map((x, i) => x + high[i]!)
  const measure = (lowCut: number) => {
    const [output] = playEffect(readEffect('Compressor'), [input, input], { lowCut, makeup: 0 })
    return [40, 3000].map((hz) => getNoteLevel(output.subarray(24000), 69 + 12 * Math.log2(hz / 440)))
  }
  const [off, on] = [measure(0), measure(500)]
  for (const band of [0, 1]) expect(on[band]! - off[band]!).toBeGreaterThan(8)
})

describe('the limiter', () => {
  const source = readEffect('Limiter')

  test('never goes beyond the ceiling, whatever its knobs do', () => {
    const input = createHits(1)
    input[7000] = 1000
    for (const ceiling of [-24, -9.7, 0]) {
      for (const settings of [{ gain: 36, releaseMs: 10 }, { gain: 36, releaseMs: 1000 }, { gain: 0, releaseMs: 10 }]) {
        const highest = toGain(ceiling) * (1 + 1e-12)
        const changes = [[10240, { gain: 36 - settings.gain }], [20480, { releaseMs: 50 }], [30720, { ceiling: ceiling - 0.01 }]] as const
        for (const output of playEffect(source, [input, input.toReversed()], { ...settings, ceiling: Math.max(ceiling, -23.99) }, { changes })) {
          expect(getPeak(output)).toBeLessThanOrEqual(Math.max(highest, toGain(-23.99) * (1 + 1e-12)))
          expect(getPeak(output)).toBeGreaterThan(highest * 0.9)
        }
      }
    }
  })

  test('gets to a lower ceiling within 50 ms', () => {
    const input = createHits(1)
    const [output] = playEffect(source, [input, input], { gain: 24, ceiling: 0 }, { changes: [[12800, { ceiling: -20 }]] })
    expect(getPeak(output.subarray(12800 + 2400))).toBeLessThan(toGain(-19.9))
  })

  test.each([44100, 48000, 96000])('only delays what stays below the ceiling, by 5 ms, at %d Hz', (sampleRate) => {
    const input = createHits(0.1)
    const [output] = playEffect(source, [input, input], { gain: 0, ceiling: 0 }, { sampleRate })
    const latency = Math.floor(sampleRate * 0.005)
    expect([...output.subarray(latency)]).toEqual([...input.subarray(0, input.length - latency)])
    expect(getPeak(output.subarray(0, latency))).toBe(0)
  })
})

test('the noise gate leaves loud sounds as they are, and turns down the noise between them by its range', () => {
  // A tone in the first half, and noise all the time.
  const [tone, noise] = [createTone(100, 0.3), createSignal(375, (i) => 0.003 * Math.sin(i * i * 1.7))]
  const input = noise.map((x, i) => x + (i < 24000 ? tone[i]! : 0))
  for (const range of [20, 60]) {
    const [output] = playEffect(readEffect('Noise Gate'), [input, input], { range, releaseMs: 10 })
    expect(getLargestDifference(output.subarray(12000, 24000), Float64Array.from(input.subarray(12000, 24000)))).toBeLessThan(1e-9)
    expect(getLevel(output.subarray(43200)) - getLevel(Float64Array.from(input.subarray(43200)))).toBeCloseTo(-range, 1)
  }
})

describe('the bus compressor', () => {
  const source = readEffect('Bus Compressor')
  const inputs = [createHits(0.5), createHits(0.3).reverse()]
  /** The function alone, through the filters of the oversampling. */
  const playFunction = (options: string) =>
    playEffect(`${dynamicsLib} const c = dynamics.compressBus([in[0], in[1]], { threshold: -32, ratio: 4, ${options} }); oversample (4) { out[0] = c[0]; out[1] = c[1]; }`, inputs)

  test('sounds like the function alone without the drive', () => {
    const expected = playFunction('makeup: 4')
    playEffect(source, inputs, { drive: 0, lowCut: 0 }).forEach((output, channel) => expect(getLargestDifference(output, expected[channel]!)).toBeLessThan(1e-9))
  })

  test('mixes like the function, so nothing cancels out', () => {
    for (const mix of [0, 0.3, 0.7]) {
      const expected = playFunction(`makeup: 4, mix: ${mix}`)
      playEffect(source, inputs, { drive: 0, lowCut: 0, mix }).forEach((output, channel) => expect(getLargestDifference(output, expected[channel]!)).toBeLessThan(1e-9))
    }
  })

  test('is late by 32 samples, whatever the drive and the mix are', () => {
    // Too quiet for the threshold, and for the saturation to bend it.
    const input = createSignal(100, (i) => [50, 440, 3000, 15000].reduce((sum, hz) => sum + 1e-4 * Math.sin((2 * Math.PI * hz * i) / 48000), 0))
    for (const drive of [0, 6, 18]) {
      for (const mix of [0, 0.5, 1]) {
        const [output] = playEffect(source, [input, input], { drive, mix, makeup: 0 })
        const difference = output.subarray(4800, 12000).reduce((largest, y, i) => Math.max(largest, Math.abs(y - input[4800 + i - 32]!)), 0)
        expect(difference, `drive ${drive}, mix ${mix}`).toBeLessThan(1e-7)
      }
    }
  })

  test('adds overtones with the drive, but does not get louder', () => {
    const tone = createTone(440, 0.05)
    const measure = (drive: number) => {
      const samples = playEffect(source, [tone, tone], { threshold: 0, makeup: 0, drive })[0].subarray(24000)
      return { overtone: getNoteLevel(samples, 69 + 12 * Math.log2(3)) - getNoteLevel(samples, 69), level: getLevel(samples) }
    }
    const [off, light, strong] = [0, 6, 18].map(measure) as [ReturnType<typeof measure>, ReturnType<typeof measure>, ReturnType<typeof measure>]
    expect(off.overtone).toBeLessThan(-120)
    expect(light.overtone).toBeGreaterThan(-80)
    expect(strong.overtone).toBeGreaterThan(light.overtone + 25)
    for (const { level } of [light, strong]) expect(level).toBeLessThanOrEqual(off.level)
  })

  test('has all steps of the function in its menus, which a patch can set', () => {
    const code = "const bus = useMachine('Bus Compressor'); const y = bus([in[0], in[1]], { ratio: '10', attackMs: '0.3', releaseMs: '600', drive: 0, lowCut: 0 }); out[0] = y[0]; out[1] = y[1];"
    const sources = new Map([['Bus Compressor', source]])
    const { patch, diagnostics } = compile(code, standardLibs, { machines: sources, standardLibs, standardMachines: sources })
    expect(describeDiagnostics(code, diagnostics)).toEqual([])
    expect(patch!.params.map(({ name }) => name)).toEqual(['bus.threshold', 'bus.makeup', 'bus.mix'])
    const results = ['auto', '100', '300', '600', '1200'].flatMap((releaseMs) => ['2', '4', '10'].map((ratio) => getLevel(playEffect(source, inputs, { releaseMs, ratio })[0])))
    expect(new Set(results).size).toBe(15)
  })
})

test('the transient shaper leaves a sound exactly as it is with all knobs at 0', () => {
  const input = createHits(0.3)
  const [output] = playEffect(readEffect('Transient Shaper'), [input, input], { attack: 0, sustain: 0, output: 0 })
  expect([...output]).toEqual([...input])
})

test.each<{ knob: string; speed: number }>([
  { knob: 'attack', speed: 150 },
  { knob: 'sustain', speed: -60 },
])('the $knob of the transient shaper does not click when it jumps', ({ knob, speed }) => {
  // A tone that changes by this many dB per second, and is at a peak where the knob jumps.
  const from = 75 * blockSize
  const tone = createTone(61.25, 0.1, 100).map((x, i) => x * toGain((speed * (i - from)) / 48000))
  for (const [first, second] of [[-24, 24], [24, -24]] as const) {
    const [output] = playEffect(readEffect('Transient Shaper'), [tone, tone], { attack: 0, sustain: 0, [knob]: first }, { changes: [[from, { attack: 0, sustain: 0, [knob]: second }]] })
    expect(Math.abs(output[from]! / output[from - 1]! - 1)).toBeLessThan(0.05)
    expect(Math.abs(20 * Math.log10(output[from + 960]! / tone[from + 960]!))).toBeGreaterThan(1)
  }
})

test('the knobs of each band of the multiband compressor only change that band', () => {
  const freqs = { low: 50, mid: 650, high: 9000 }
  const tones = Object.values(freqs).map((hz) => createTone(hz, 0.1))
  const input = tones[0]!.map((x, i) => x + tones[1]![i]! + tones[2]![i]!)
  const measure = (settings: Settings) => {
    const samples = playEffect(readEffect('Multiband Compressor'), [input, input], settings)[0].subarray(24000)
    return Object.values(freqs).map((hz) => getNoteLevel(samples, 69 + 12 * Math.log2(hz / 440)))
  }
  const before = measure({})
  Object.keys(freqs).forEach((band, index) => {
    for (const [settings, isLouder] of [[{ [`${band}Makeup`]: 6 }, true], [{ [`${band}Ratio`]: 1 }, true], [{ [`${band}Threshold`]: -50 }, false]] as const) {
      const changes = measure(settings).map((level, i) => level - before[i]!)
      changes.forEach((change, i) => {
        if (i !== index) expect(Math.abs(change), JSON.stringify(settings)).toBeLessThan(0.5)
        else expect(isLouder ? change : -change, JSON.stringify(settings)).toBeGreaterThan(3)
      })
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
