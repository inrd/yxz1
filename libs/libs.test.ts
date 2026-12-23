import { describe, expect, test } from 'bun:test'
import { compile, diagnoseLib } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { WasmPatch } from '../engine/patch'
import { standardLibs } from '.'

/** The first output of a patch that uses the libs, which has to compile without any warning. */
function run(source: string, input: Float32Array<ArrayBuffer>, sampleRate = 48000): Float64Array {
  const { patch, diagnostics } = compile(source, standardLibs)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { bytes, ...rest } = patch!
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, input.length)
  return instance.process([input])[0]!
}

test.each([...standardLibs])('%s has no errors or warnings', (name, code) => {
  expect(describeDiagnostics(code, diagnoseLib(code, { name, libs: standardLibs, standardLibs }))).toEqual([])
})

describe('filters', () => {
  const impulse = Float32Array.of(1, ...new Float32Array(16383))

  /** The level in dB and the phase in degrees that a filter gives a frequency. */
  function measure(call: string, hz: number, sampleRate: number): { level: number; phase: number } {
    const response = run(`const filters = useLib('std_filters'); out[0] = filters.${call};`, impulse, sampleRate)
    const w = (2 * Math.PI * hz) / sampleRate
    const re = response.reduce((sum, value, i) => sum + value * Math.cos(w * i), 0)
    const im = response.reduce((sum, value, i) => sum - value * Math.sin(w * i), 0)
    return { level: 20 * Math.log10(Math.hypot(re, im)), phase: (Math.atan2(im, re) * 180) / Math.PI }
  }

  const halfPower = 10 * Math.log10(0.5)
  const places = [44100, 96000].flatMap((sampleRate) => [100, 1000, 15000].map((hz) => ({ hz, sampleRate })))

  test.each(places)('are exact at $hz Hz and a sample rate of $sampleRate Hz', ({ hz, sampleRate }) => {
    const lowpass = measure(`lpf1(in[0], ${hz})`, hz, sampleRate)
    expect(lowpass.level).toBeCloseTo(halfPower, 4)
    expect(lowpass.phase).toBeCloseTo(-45, 4)
    const highpass = measure(`hpf1(in[0], ${hz})`, hz, sampleRate)
    expect(highpass.level).toBeCloseTo(halfPower, 4)
    expect(highpass.phase).toBeCloseTo(45, 4)
    const allpass = measure(`allpass(in[0], ${hz})`, hz, sampleRate)
    expect(allpass.level).toBeCloseTo(0, 4)
    expect(allpass.phase).toBeCloseTo(-90, 4)
  })

  test('let the right side pass, and the allpass everything', () => {
    expect(measure('lpf1(in[0], 1000)', 100, 48000).level).toBeCloseTo(0, 1)
    expect(measure('lpf1(in[0], 1000)', 10000, 48000).level).toBeLessThan(-20)
    expect(measure('hpf1(in[0], 1000)', 100, 48000).level).toBeLessThan(-19)
    expect(measure('hpf1(in[0], 1000)', 10000, 48000).level).toBeCloseTo(0, 1)
    for (const hz of [100, 10000]) expect(measure('allpass(in[0], 1000)', hz, 48000).level).toBeCloseTo(0, 4)
  })

  test.each(['lpf1', 'hpf1', 'allpass'])('%s stays stable with any frequency', (name) => {
    for (const hz of ['-100', '0', '24000', '1e9']) {
      const response = run(`const filters = useLib('std_filters'); out[0] = filters.${name}(in[0], ${hz});`, impulse)
      expect(response.every((value) => Math.abs(value) <= 1)).toBe(true)
    }
  })

  test.each([44100, 96000])('dcBlocker removes an offset at a sample rate of %d Hz, and nearly nothing else', (sampleRate) => {
    const offset = run("const filters = useLib('std_filters'); out[0] = filters.dcBlocker(in[0]);", new Float32Array(sampleRate).fill(0.5), sampleRate)
    expect(offset[0]).toBe(0.5)
    expect(Math.abs(offset.at(-1)!)).toBeLessThan(1e-9)
    expect(measure('dcBlocker(in[0])', 10, sampleRate).level).toBeCloseTo(halfPower, 1)
    expect(measure('dcBlocker(in[0])', 1000, sampleRate).level).toBeCloseTo(0, 1)
  })
})

describe('osc', () => {
  const play = (call: string, count: number) => run(`const osc = useLib('std_osc'); ${call}`, new Float32Array(count))

  test('phasor starts at 0 and runs both ways', () => {
    expect([...play('out[0] = osc.phasor(12000);', 6)]).toEqual([0, 0.25, 0.5, 0.75, 0, 0.25])
    expect([...play('out[0] = osc.phasor(-12000);', 6)]).toEqual([0, 0.75, 0.5, 0.25, 0, 0.75])
  })

  test('sine starts at 0 and has the frequency', () => {
    const expected = Array.from({ length: 1000 }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / 48000))
    play('out[0] = osc.sine(440);', 1000).forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 9))
  })

  test.each([440, -440])('table plays a sine like the one of sine, at %d Hz', (hz) => {
    const wave = 'const wave = createTable(2048, fn(i) => sin(2 * pi * i / 2048));'
    const difference = play(`${wave} out[0] = osc.table(wave, ${hz}) - osc.sine(${hz});`, 1000)
    expect(Math.max(...difference.map(Math.abs))).toBeLessThan(2e-6)
  })

  test('table takes a wave drawn with sliders too', () => {
    const wave = 'const wave = createParamTable(4, -1, 1, [0, 1, 0, -1]);'
    expect([...play(`${wave} out[0] = osc.table(wave, 6000);`, 8)]).toEqual([0, 0.5, 1, 0.5, 0, -0.5, -1, -0.5])
  })
})

describe('scales', () => {
  const lib = "const scales = useLib('std_scales');"
  const { SCALES } = readScales()
  const names = Object.keys(SCALES)
  const ownScale = [0, 3, 5, 7, 10]

  /** The scales as written in the lib, without what they are filled up with. */
  function readScales() {
    const [, text] = /export const SCALES = (\{[^}]*\});/.exec(standardLibs.get('std_scales')!)!
    const filled = Object.entries(new Function(`return ${text}`)() as Record<string, number[]>)
    return { filled, SCALES: Object.fromEntries(filled.map(([name, notes]) => [name, notes.filter((note) => note < 12)])) }
  }

  /** The nearest note of a scale, the lower of two, found among those of many octaves. */
  function findNearest(note: number, root: number, scale: readonly number[]): number {
    const notes = Array.from({ length: 21 }, (_, i) => scale.map((step) => root + step + (i - 10) * 12)).flat()
    return notes.reduce((best, other) => (Math.abs(other - note) < Math.abs(best - note) ? other : best))
  }

  // From -30 to 100 in quarters, which are exact in f32.
  const notes = Float32Array.from({ length: 521 }, (_, i) => i / 4 - 30)
  const roots = Array.from({ length: 12 }, (_, i) => i)

  test('start with the root, go up and have the same length', () => {
    for (const [name, filled] of readScales().filled) {
      expect([name, filled.length, filled[0]]).toEqual([name, 12, 0])
      const scale = SCALES[name]!
      expect(filled).toEqual([...scale, ...Array(12 - scale.length).fill(12)])
      expect(scale).toEqual([...new Set(scale)].sort((a, b) => a - b))
    }
  })

  test.each(names)('quantize moves to the nearest note of %s, for every root', (name) => {
    for (const root of roots) {
      const result = run(`${lib} out[0] = scales.quantize(in[0], { root: ${root}, scale: scales.SCALES.${name} });`, notes)
      expect([...result]).toEqual(Array.from(notes, (note) => findNearest(note, root, SCALES[name]!)))
    }
  })

  test('quantize starts at C without a root, and takes a scale of the patch', () => {
    const result = run(`${lib} out[0] = scales.quantize(in[0], { scale: [${ownScale}] });`, notes)
    expect([...result]).toEqual(Array.from(notes, (note) => findNearest(note, 0, ownScale)))
  })

  test('quantize gives the same for a root in another octave', () => {
    const difference = [-10, 62].map((root) => run(`${lib} const scale = scales.SCALES.major;
      out[0] = scales.quantize(in[0], { root: ${root}, scale }) - scales.quantize(in[0], { root: 2, scale });`, notes))
    for (const values of difference) expect(values.every((value) => value === 0)).toBe(true)
  })

  test('stepToNote counts along the scale in both directions', () => {
    const findNote = (step: number, root: number, scale: readonly number[]) => {
      const octave = Math.floor(Math.floor(step) / scale.length)
      return root + octave * 12 + scale[Math.floor(step) - octave * scale.length]!
    }
    for (const name of names) {
      const result = run(`${lib} out[0] = scales.stepToNote(in[0], { root: 57, scale: scales.SCALES.${name} });`, notes)
      expect([...result]).toEqual(Array.from(notes, (step) => findNote(step, 57, SCALES[name]!)))
    }
    const own = run(`${lib} out[0] = scales.stepToNote(in[0], { scale: [${ownScale}] });`, notes)
    expect([...own]).toEqual(Array.from(notes, (step) => findNote(step, 0, ownScale)))
  })

  test('a menu picks one of all the scales', () => {
    names.forEach((name) => {
      const choices = names.map((choice) => `'${choice}'`).join(', ')
      const call = (scale: string) => `scales.quantize(in[0], { root: 5, scale: ${scale} }) + 1000 * scales.stepToNote(in[0], { scale: ${scale} })`
      const menu = `const name = createParam({ choices: [${choices}], default: '${name}' });`
      expect(run(`${lib} ${menu} out[0] = ${call('scales.SCALES[name]')};`, notes)).toEqual(run(`${lib} out[0] = ${call(`scales.SCALES.${name}`)};`, notes))
    })
  })

  test('NOTES has every note from c0 to g9, with sharps and flats', () => {
    const [, text] = /export const NOTES = (\{[^}]*\});/.exec(standardLibs.get('std_scales')!)!
    const semitones = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }
    const expected = Array.from({ length: 10 }, (_, octave) =>
      Object.entries(semitones).flatMap(([letter, semitone]) => {
        const note = 12 * (octave + 1) + semitone
        const others = [...('cdfga'.includes(letter) ? [[`${letter}s${octave}`, note + 1]] : []), ...('degab'.includes(letter) ? [[`${letter}b${octave}`, note - 1]] : [])]
        return [[`${letter}${octave}`, note], ...others] as [string, number][]
      }),
    ).flat().filter(([, note]) => note <= 127)
    expect(new Function(`return ${text}`)()).toEqual(Object.fromEntries(expected))
  })

  test('NOTES can be used where a value has to be constant', () => {
    const source = `const { NOTES } = useLib('std_scales'); const { a3, eb4 } = NOTES;
      const note = createParam(NOTES.c2, NOTES.c5, a3, { step: 1 }); const notes = createTable([a3, eb4]); out[0] = note + 1000 * notes.read(1);`
    expect(run(source, new Float32Array(1))[0]).toBe(63057)
  })
})
