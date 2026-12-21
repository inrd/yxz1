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

test.each([...standardLibs])('%s has no errors or warnings', (_, code) => {
  expect(describeDiagnostics(code, diagnoseLib(code))).toEqual([])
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
