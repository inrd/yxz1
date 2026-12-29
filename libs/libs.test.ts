import { describe, expect, test } from 'bun:test'
import { compile, diagnoseLib } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { WasmPatch } from '../engine/patch'
import { Transport } from '../engine/transport'
import { getPosition, getValueAt } from '../runtime/params'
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

describe('delays', () => {
  const createImpulse = (length: number) => new Float32Array(length).fill(1, 0, 1)
  const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
  const getEnergy = (values: ArrayLike<number>) => Array.from(values).reduce((sum, value) => sum + value * value, 0)

  /** Loud noise, and then silence. */
  const count = 24000
  let seed = 1
  const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))

  describe('diffuse', () => {
    const diffuse = (time: number | string, options: string, input: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
      run(`const { diffuse } = useLib('std_delays'); out[0] = diffuse(in[0], ${time}, { ${options} });`, input, sampleRate)

    /** The level in dB that an impulse response gives a frequency. */
    function getLevel(response: Float64Array, hz: number, sampleRate: number): number {
      const w = (2 * Math.PI * hz) / sampleRate
      const re = response.reduce((sum, value, i) => sum + value * Math.cos(w * i), 0)
      const im = response.reduce((sum, value, i) => sum + value * Math.sin(w * i), 0)
      return 20 * Math.log10(Math.hypot(re, im))
    }

    test.each([44100, 48000, 88200, 96000, 192000])('keeps the level of all frequencies at a sample rate of %d Hz', (sampleRate) => {
      for (const time of ['1', '1.5', '100', '100.5', 'msToSamples(5.01)']) {
        for (const feedback of [0.6, -0.8]) {
          const response = diffuse(time, `feedback: ${feedback}`, createImpulse(sampleRate), sampleRate)
          expect(getEnergy(response)).toBeCloseTo(1, 9)
          for (const hz of [20, 997, 5000, 10007, 20000]) expect(getLevel(response, hz, sampleRate)).toBeCloseTo(0, 6)
        }
      }
    })

    test('starts with the input turned over, and repeats it with the feedback as the factor', () => {
      for (const feedback of [0.6, -0.6]) {
        const response = diffuse(100, `feedback: ${feedback}`, createImpulse(1000))
        response.forEach((value, i) => {
          const round = i / 100
          expect(value).toBeCloseTo(i === 0 ? -feedback : i % 100 === 0 ? (1 - feedback ** 2) * feedback ** (round - 1) : 0, 12)
        })
      }
    })

    test('without feedback, it is a plain delay', () => {
      const response = diffuse(100, 'feedback: 0', noise)
      expect(response.subarray(100)).toEqual(Float64Array.from(noise.subarray(0, -100)))
    })

    test('has a feedback of 0.6 and a maximum of 200 ms if they are left out', () => {
      const plain = run("const { diffuse } = useLib('std_delays'); out[0] = diffuse(in[0], 1e9);", noise)
      expect(plain).toEqual(diffuse(9600, 'feedback: 0.6, maxTime: 20000', noise))
    })

    test('limits its options and the time', () => {
      expect(diffuse(100, 'feedback: 1', noise)).toEqual(diffuse(100, 'feedback: 0.998', noise))
      expect(diffuse(100, 'feedback: -5', noise)).toEqual(diffuse(100, 'feedback: -0.998', noise))
      for (const time of [-100, 0, 0.5]) expect(diffuse(time, '', noise)).toEqual(diffuse(1, '', noise))
      expect(diffuse(1e9, 'maxTime: 300.5', noise)).toEqual(diffuse(300.5, '', noise))
      expect(diffuse(100, 'maxTime: -5', noise)).toEqual(diffuse(1, '', noise))
    })

    test('the maximum has to be fixed', () => {
      const source = "const { diffuse } = useLib('std_delays'); const time = createParam(1, 500, 240); out[0] = diffuse(in[0], 100, { maxTime: time });"
      expect(compile(source, standardLibs).patch).toBeNull()
    })

    // With "n" as the number of samples so far.
    const times = [
      '1', '1.2', '2.5', '9600',
      '1 + 2 * abs(noise())', '1 + 600 * abs(noise())', 'noise() > 0 ? 1 : 9600',
      '240 / (1 + 0.9 * sin(2 * pi * n / 40))', '100 + 0.9 * sin(2 * pi * n / 2.2)', '100 * (1 + 0.001 * sin(floor(wrap(n, 0, 100)) * 7))',
      '100 + 0.0000005 * n', '2 + 0.0000009 * wrap(n, 0, 2)', 'floor(n / 1100) + 1.6',
    ]
    test.each(times)('stays bounded and fades with any feedback and a time of %s', (time) => {
      for (const feedback of ['5', '-5', '0.9', 'noise()', 'noise() > 0 ? 1 : -1']) {
        const response = run(
          `const { diffuse } = useLib('std_delays'); const counter = createZbuf(); const n = counter.read(); counter.write(n + 1);
          out[0] = diffuse(in[0], ${time}, { feedback: ${feedback} }) + 0 * n;`,
          noise,
        )
        expect(response.every(Number.isFinite)).toBe(true)
        expect(findPeak(response)).toBeLessThan(4)
        // Not even a feedback or a time that changes on every sample adds much energy.
        expect(getEnergy(response)).toBeLessThan(1.3 * getEnergy(noise))
        expect(findPeak(response.subarray(-1000))).toBeLessThan(0.9 * findPeak(response))
      }
    })

    test('keeps the level and stays clean while the time moves slowly', () => {
      const length = 96000
      const play = (hz: number) =>
        run(
          `const { diffuse } = useLib('std_delays'); const counter = createZbuf(); const n = counter.read(); counter.write(n + 1);
          const time = 240 + 8 * sin(2 * pi * n / samplerate);
          out[0] = diffuse(sin(2 * pi * ${hz} * n / samplerate), time) + 0 * in[0];`,
          new Float32Array(length),
        )
      for (const [hz, limit] of [[1000, 0.01], [5000, 0.05], [10000, 0.3]] as const) {
        const level = 10 * Math.log10((2 * getEnergy(play(hz).subarray(length / 2))) / (length / 2))
        expect(Math.abs(level)).toBeLessThan(limit)
      }
      // A smooth sine has a small fourth difference, and any crackle would stand out in it.
      const response = play(1000).subarray(length / 2)
      const w = (2 * Math.PI * 1000) / 48000
      const rough = response.map((_, i) => (i < 4 ? 0 : response[i]! - 4 * response[i - 1]! + 6 * response[i - 2]! - 4 * response[i - 3]! + response[i - 4]!))
      expect(findPeak(rough)).toBeLessThan(1.2 * findPeak(response) * w ** 4)
    })

    test('goes back to the exact level without a click once the time stands still', () => {
      const response = run(
        `const { diffuse } = useLib('std_delays'); const counter = createZbuf(); const n = counter.read(); counter.write(n + 1);
        const time = 240 + 0.001 * min(n, 500);
        out[0] = diffuse(sin(2 * pi * 1000 * n / samplerate), time) + 0 * in[0];`,
        new Float32Array(48000),
      )
      const level = 10 * Math.log10((2 * getEnergy(response.subarray(24000))) / 24000)
      expect(level).toBeCloseTo(0, 6)
      const w = (2 * Math.PI * 1000) / 48000
      const rough = response.map((_, i) => (i < 4000 ? 0 : response[i]! - 4 * response[i - 1]! + 6 * response[i - 2]! - 4 * response[i - 3]! + response[i - 4]!))
      expect(findPeak(rough)).toBeLessThan(1.05 * w ** 4)
    })

    test('works in an oversample block', () => {
      const response = run("const { diffuse } = useLib('std_delays'); let y = 0; oversample (2) y = diffuse(in[0], msToSamples(5)); out[0] = y;", createImpulse(24000))
      for (const hz of [100, 1003, 5000]) expect(getLevel(response, hz, 48000)).toBeCloseTo(0, 2)
    })
  })

  /** Both outputs of a patch, for which "d" is the lib and "n" the number of samples so far. */
  function runStereo(source: string, input: readonly Float32Array<ArrayBuffer>[], sampleRate = 48000): [Float64Array, Float64Array] {
    const code = `const d = useLib('std_delays'); const counter = createZbuf(); const n = counter.read(); counter.write(n + 1); ${source} out[0] = y[0] + 0 * n; out[1] = y[1];`
    const { patch, diagnostics } = compile(code, standardLibs)
    expect(describeDiagnostics(code, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, input[0]!.length)
    return instance.process(input) as [Float64Array, Float64Array]
  }
  const getSum = (values: Float64Array) => values.reduce((sum, value) => sum + value, 0)
  const findDifference = (a: Float64Array, b: Float64Array) => findPeak(a.map((value, i) => value - b[i]!))
  /** An amount for each step, from full to nothing, as in a fade of 50 ms. */
  const fadeAt = (step: number, length = 2400) => {
    const t = Math.min(Math.max(step / length, 0), 1)
    return t * t * (3 - 2 * t)
  }

  // What the effects share. Each starts with a repeat on the left alone after the time.
  describe.each([
    ['pingPong', (time: string | number) => `time: ${time}`],
    ['multitap', (time: string | number) => `taps: [{ time: ${time}, position: -1 }]`],
  ])('the times of %s', (name, setTime) => {
    const play = (time: string | number, options: string, input: readonly Float32Array<ArrayBuffer>[], sampleRate = 48000) =>
      runStereo(`const y = d.${name}([in[0], in[1]], { ${setTime(time)}, ${options} });`, input, sampleRate)
    /** The left side of the first repeat alone. */
    const repeat = (time: string | number, input: Float32Array<ArrayBuffer>, options = '') =>
      play(time, `feedback: 0, lowCut: 0, mix: 1, ${options}`, [input, input])[0]
    const tone = Float32Array.from({ length: 40000 }, (_, i) => Math.sin((2 * Math.PI * 300 * i) / 48000))

    test('a crossfade goes from the old time to the new one, both of which stand still', () => {
      const [before, after, result] = ['4000', '7000', 'n < 20000 ? 4000 : 7000'].map((time) => repeat(time, tone))
      const expected = before!.map((value, i) => value + (after![i]! - value) * fadeAt(i - 20000))
      expect(findDifference(result!, expected)).toBeLessThan(1e-12)
      expect(findPeak(result!.subarray(10000))).toBeGreaterThan(0.9)
    })

    test('crossfades one after the other end at the latest time', () => {
      const result = repeat('n < 20000 ? 4000 : n < 21000 ? 7000 : n < 22000 ? 5000 : 9000', tone)
      expect(result.subarray(24801)).toEqual(repeat('9000', tone).subarray(24801))
      // The one in between never gets a turn.
      const [first, second, last] = ['4000', '7000', '9000'].map((time) => repeat(time, tone))
      const expected = first!.map((value, i) => {
        const now = value + (second![i]! - value) * fadeAt(i - 20000)
        return now + (last![i]! - now) * fadeAt(i - 22400)
      })
      expect(findDifference(result, expected)).toBeLessThan(1e-12)
    })

    test('a glide bends the pitch by up to an octave, without a jump, and ends at the new time', () => {
      // On a ramp, the slope of the result is the speed at which it plays.
      const ramp = Float32Array.from({ length: 96000 }, (_, i) => i / 65536)
      for (const [from, to, fastest] of [[12000, 6000, 2], [6000, 12000, 0.5]] as const) {
        const result = repeat(`n < 30000 ? ${from} : ${to}`, ramp, "timeChange: 'glide'")
        const speeds = result.map((value, i) => (i < 20000 ? 1 : (value - result[i - 1]!) * 65536))
        const bends = speeds.map((value, i) => (i === 0 ? 0 : value - speeds[i - 1]!))
        const [slowest, highest] = [speeds.reduce((a, b) => Math.min(a, b)), speeds.reduce((a, b) => Math.max(a, b))]
        expect(fastest > 1 ? highest : slowest).toBeCloseTo(fastest, 2)
        expect(fastest > 1 ? slowest : highest).toBeCloseTo(1, 3)
        expect(findPeak(bends)).toBeLessThan(0.003)
        const still = repeat(to, ramp)
        expect(findDifference(result.subarray(90000), still.subarray(90000))).toBeLessThan(1e-5)
      }
    })

    test('a glide gets to the exact time in the end', () => {
      const result = repeat("n < 10000 ? 5000 : 4000.4", noise, "timeChange: 'glide', maxTime: 6000")
      const long = Float32Array.from({ length: 4 * 48000 }, (_, i) => noise[i % 24000]!)
      const [moved, still] = ['n < 10000 ? 5000 : 4000.4', '4000'].map((time) => repeat(time, long, "timeChange: 'glide', maxTime: 6000"))
      expect(findDifference(moved!.subarray(-24000), still!.subarray(-24000))).toBeLessThan(1e-12)
      expect(result.every(Number.isFinite)).toBe(true)
    })

    test('a param can choose between the two', () => {
      const change = "const change = createParam({ choices: ['crossfade', 'glide'], default: 'glide' });"
      const time = 'n < 9000 ? 3000 : 4000'
      const [left] = runStereo(`${change} const y = d.${name}([in[0], in[1]], { ${setTime(time)}, timeChange: change, feedback: 0, lowCut: 0, mix: 1 });`, [tone, tone])
      expect(left).toEqual(repeat(time, tone, "timeChange: 'glide'"))
    })

    test('starts at its time, rounds it to whole samples, and limits it to the maximum', () => {
      const [still, glide] = [play(3000, '', [noise, noise]), play(3000, "timeChange: 'glide'", [noise, noise])]
      expect(glide).toEqual(still)
      expect(play(3000.4, '', [noise, noise])).toEqual(still)
      expect(play('1 / 0', 'maxTime: 3000.7', [noise, noise])).toEqual(still)
      expect(play(1e9, '', [noise, noise])).toEqual(play('msToSamples(3000)', '', [noise, noise]))
      for (const time of [-50, 0]) expect(play(time, '', [noise, noise])).toEqual(play(1, '', [noise, noise]))
      expect(play(100, 'maxTime: -5', [noise, noise])).toEqual(play(1, '', [noise, noise]))
    })

    test('limits its other options', () => {
      const same = [
        ['feedback: 5', 'feedback: 0.998'], ['feedback: -5', 'feedback: -0.998'], ['mix: 5', 'mix: 1'], ['mix: -5', 'mix: 0'],
        ['lowCut: -5', 'lowCut: 0'], ['lowCut: 1e9', 'lowCut: samplerate * 0.49'], ['highCut: -5', 'highCut: 0'], ['highCut: 1e9', 'highCut: samplerate * 0.49'],
      ]
      for (const [beyond, limit] of same) expect(play(500, beyond!, [noise, noise])).toEqual(play(500, limit!, [noise, noise]))
    })

    test.each([44100, 48000, 88200, 96000, 192000])('has a time of up to 3 s at a sample rate of %d Hz', (sampleRate) => {
      const [left] = play('secToSamples(3)', 'lowCut: 0, mix: 1', [createImpulse(3 * sampleRate + 4000), createImpulse(3 * sampleRate + 4000)], sampleRate)
      expect(findPeak(left.subarray(0, 3 * sampleRate))).toBe(0)
      expect(getSum(left)).toBeCloseTo(1, 9)
    })

    test('each repeat goes through the two cuts once more', () => {
      const cuts = 'lowCut: 300, highCut: 4000'
      const cut = (x: string) => `lpf1(hpf1(${x}, 300), 4000)`
      const rounds = run(`const { hpf1, lpf1 } = useLib('std_filters'); out[0] = ${cut(cut(cut('in[0]')))};`, createImpulse(5000))
      const [left, right] = play(5000, `${cuts}, mix: 1`, [createImpulse(20000), createImpulse(20000)])
      const third = left.subarray(15000).map((value, i) => value + (name === 'pingPong' ? 0 : right[15000 + i]!))
      expect(findDifference(third, rounds.map((value) => value * 0.25))).toBeLessThan(1e-5)
    })

    test('a jump of a cut does not click', () => {
      const cuts = [['lowCut: n < 20000 ? 0 : 2000', 40], ['lowCut: n < 20000 ? 2000 : 0', 40], ['highCut: n < 20000 ? 500 : 20000, lowCut: 0', 300], ['highCut: n < 20000 ? 20000 : 500, lowCut: 0', 300]] as const
      for (const [cut, hz] of cuts) {
        const input = Float32Array.from({ length: 40000 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 48000))
        const [side] = play(700, `feedback: 0, mix: 1, ${cut}`, [input, input])
        // Any click would stand out in the fourth difference, in which a slow tone almost disappears.
        const rough = side.map((_, i) => (i < 10000 ? 0 : side[i]! - 4 * side[i - 1]! + 6 * side[i - 2]! - 4 * side[i - 3]! + side[i - 4]!))
        expect(findPeak(rough), cut).toBeLessThan(0.0005)
        expect(findPeak(side)).toBeLessThan(1.1)
      }
    })

    test('the mix goes from the dry signal to the repeats in a straight line', () => {
      const other = noise.toReversed()
      const [dry, half, wet] = [0, 0.25, 1].map((mix) => play(700, `mix: ${mix}`, [noise, other]))
      expect(dry).toEqual([Float64Array.from(noise), Float64Array.from(other)])
      half!.forEach((side, c) => expect(findDifference(side, side.map((_, i) => 0.75 * dry![c]![i]! + 0.25 * wet![c]![i]!))).toBeLessThan(1e-12))
    })

    // The noise ends after half of the samples.
    test.each(['1', '2', '1 + 9 * abs(noise())', '1 + 6000 * abs(noise())', '1000 + 900 * sin(2 * pi * n / 1000)', 'wrap(n, 0, 4800) < 2400 ? 300 : 5000', '3000 - 0.1 * wrap(n, 0, 20000)'])(
      'nothing adds up with the highest feedback, any cuts and a time of %s',
      (time) => {
        for (const timeChange of ["'crossfade'", "'glide'"]) {
          for (const cuts of ['lowCut: 0, highCut: 1e9', 'lowCut: noise() > 0 ? 0 : 1e9, highCut: noise() > 0 ? 0 : 1e9', 'lowCut: 0, highCut: wrap(n, 0, 2) < 1 ? 5000 : 24000', 'lowCut: 2000 * abs(noise()), highCut: 20000']) {
            for (const feedback of ['1', 'noise() > 0 ? 1 : -1']) {
              const sides = play(time, `timeChange: ${timeChange}, feedback: ${feedback}, mix: 1, maxTime: 6000, ${cuts}`, [noise, noise])
              for (const side of sides) {
                expect(findPeak(side)).toBeLessThan(40)
                expect(findPeak(side.subarray(-12000))).toBeLessThanOrEqual(1.05 * findPeak(side.subarray(0, -12000)))
              }
            }
          }
        }
      },
    )

    test('a misspelled option or choice and a maximum that can change are errors', () => {
      const fails = (options: string) => compile(`const d = useLib('std_delays'); const p = createParam(1, 9, 5); out[0] = p * d.${name}([in[0], in[1]], { ${options} })[0];`, standardLibs).patch === null
      expect(fails("timeChange: 'glide'")).toBe(false)
      for (const options of ["timeChange: 'slide'", 'feedbck: 0.5', 'maxTime: p']) expect(fails(options), options).toBe(true)
    })
  })

  describe('pingPong', () => {
    const silence = new Float32Array(50000)

    test.each([44100, 48000, 88200, 96000, 192000])('alternates from left to right, each repeat quieter by the feedback, at a sample rate of %d Hz', (sampleRate) => {
      const time = Math.floor(sampleRate / 10)
      for (const feedback of [0.5, -0.8, 0]) {
        // Only the right side has an input, of which half goes into the repeats.
        const sides = runStereo(`const y = d.pingPong([in[0], in[1]], { time: msToSamples(100), feedback: ${feedback}, lowCut: 0 });`, [new Float32Array(6 * time), createImpulse(6 * time)], sampleRate)
        expect(sides.map((side) => side[0])).toEqual([0, 0.5])
        for (let round = 1; round < 6; round++) {
          const levels = sides.map((side) => getSum(side.subarray(round * time, (round + 1) * time)))
          expect(levels[round % 2 === 1 ? 0 : 1]).toBeCloseTo(0.5 * 0.5 * feedback ** (round - 1), 9)
          expect(levels[round % 2 === 1 ? 1 : 0]).toBe(0)
        }
      }
    })

    test('works without any options', () => {
      const all = "time: beatsToSamples(0.5), timeChange: 'crossfade', feedback: 0.5, lowCut: 150, highCut: 6000, width: 1, mix: 0.5, maxTime: msToSamples(3000)"
      expect(runStereo('const y = d.pingPong([in[0], in[1]]);', [noise, silence.subarray(2000)])).toEqual(runStereo(`const y = d.pingPong([in[0], in[1]], { ${all} });`, [noise, silence.subarray(2000)]))
    })

    test('the width brings both sides together', () => {
      const [wide, half, mono, beyond] = [1, 0.5, 0, 7].map((width) => runStereo(`const y = d.pingPong([in[0], in[1]], { time: 700, width: ${width}, mix: 1 });`, [noise, noise]))
      expect(mono![0]).toEqual(mono![1])
      expect(findDifference(mono![0], wide![0].map((value, i) => (value + wide![1][i]!) / 2))).toBeLessThan(1e-12)
      expect(findDifference(half![0], wide![0].map((value, i) => 0.75 * value + 0.25 * wide![1][i]!))).toBeLessThan(1e-12)
      expect(beyond).toEqual(wide)
    })
  })

  describe('multitap', () => {
    const play = (taps: string, options: string, input = createImpulse(20000)) =>
      runStereo(`const y = d.multitap([in[0], in[1]], { taps: ${taps}, lowCut: 0, mix: 1, ${options} });`, [input, input])
    const three = '[{ time: 1000, level: 0.8, position: -1 }, { time: 2500 }, { time: 4000, level: -0.5, position: 0.5 }]'
    const near = (value: number, i: number, sides: Float64Array[], side: 0 | 1) => expect(getSum(sides[side]!.subarray(i, i + 400))).toBeCloseTo(value, 9)

    test('plays each tap at its time, level and position, and all of them again from the last one on', () => {
      // In another order it is the same, because the last one is the one with the longest time.
      for (const taps of [three, '[{ time: 4000, level: -0.5, position: 0.5 }, { time: 1000, level: 0.8, position: -1 }, { time: 2500 }]']) {
        for (const feedback of [0.6, -0.6, 0]) {
          const sides = play(taps, `feedback: ${feedback}`)
          for (const round of [0, 1, 2, 3]) {
            const [start, level] = [round * 4000, feedback ** round]
            near(0.8 * level, start + 1000, sides, 0)
            near(0, start + 1000, sides, 1)
            near(Math.SQRT1_2 * level, start + 2500, sides, 0)
            near(Math.SQRT1_2 * level, start + 2500, sides, 1)
            near(-0.5 * Math.sin(Math.PI / 8) * level, start + 4000, sides, 0)
            near(-0.5 * Math.cos(Math.PI / 8) * level, start + 4000, sides, 1)
          }
        }
      }
    })

    test('the level of a tap does not change that of the rounds', () => {
      const sides = play('[{ time: 1000 }, { time: 3000, level: 0 }]', 'feedback: 0.6')
      near(Math.SQRT1_2 * 0.36, 7000, sides, 0)
    })

    test('limits the level and the position of a tap', () => {
      expect(play('[{ time: 900, level: 7, position: -7 }]', '', noise)).toEqual(play('[{ time: 900, level: 1, position: -1 }]', '', noise))
      expect(play('[{ time: 900, level: -7, position: 7 }]', '', noise)).toEqual(play('[{ time: 900, level: -1, position: 1 }]', '', noise))
    })

    test('works without any options, and without any taps', () => {
      const taps = '[{ time: beatsToSamples(0.75), level: 1, position: -0.7 }, { time: beatsToSamples(1.5), level: 0.7, position: 0.7 }, { time: beatsToSamples(2), level: 0.5, position: 0 }]'
      const all = `taps: ${taps}, timeChange: 'crossfade', feedback: 0.5, lowCut: 150, highCut: 6000, mix: 0.5, maxTime: msToSamples(3000)`
      expect(runStereo('const y = d.multitap([in[0], in[1]]);', [noise, noise])).toEqual(runStereo(`const y = d.multitap([in[0], in[1]], { ${all} });`, [noise, noise]))
      expect(play('[]', '', noise).every((side) => side.every((value) => value === 0))).toBe(true)
    })

    test('each tap moves by itself', () => {
      const still = play('[{ time: 1000, position: -1 }, { time: 3000, position: 1 }]', 'feedback: 0', noise)
      const moved = play('[{ time: 1000, position: -1 }, { time: n < 9000 ? 3000 : 5000, position: 1 }]', 'feedback: 0', noise)
      expect(moved[0]).toEqual(still[0])
      expect(moved[1]).not.toEqual(still[1])
    })

    test('stays finite if all settings change on every sample', () => {
      const r = '2 * noise()'
      const sides = play(`[{ time: 9000 * noise(), level: ${r}, position: ${r} }, { time: 9000 * noise(), level: ${r}, position: ${r} }]`, `feedback: ${r}, highCut: 20000 * noise(), maxTime: 8000`, noise)
      for (const side of sides) expect(findPeak(side)).toBeLessThan(10)
    })

    test('a tap without a time or with a misspelled setting is an error', () => {
      const fails = (taps: string) => compile(`const d = useLib('std_delays'); out[0] = d.multitap([in[0], in[1]], { taps: ${taps} })[0];`, standardLibs).patch === null
      expect(fails('[{ time: 100 }]')).toBe(false)
      for (const taps of ['[{ level: 1 }]', '[{ time: 100, levle: 1 }]', '{ time: 100 }']) expect(fails(taps), taps).toBe(true)
    })
  })

  describe('pitchShift', () => {
    const shift = (semitones: string | number, input: Float32Array<ArrayBuffer>, options = '', sampleRate = 48000, right = input) =>
      runStereo(`const y = d.pitchShift([in[0], in[1]], ${semitones}, { ${options} });`, [input, right], sampleRate)
    const createTone = (hz: number, length = 48000, sampleRate = 48000) => Float32Array.from({ length }, (_, i) => Math.sin((2 * Math.PI * hz * i) / sampleRate))
    const getLevel = (values: Float64Array) => 10 * Math.log10((2 * getEnergy(values)) / values.length)
    const loud = Float32Array.from({ length: 48000 }, (_, i) => noise[i % count]!)
    /** The sharpest corner, as a multiple of what a tone at full scale has. */
    const findBend = (values: Float64Array, hz: number) => findPeak(values.subarray(2, -1).map((value, i) => values[i + 3]! - 2 * value + values[i + 1]!)) / ((2 * Math.PI * hz) / 48000) ** 2

    /** The middle one of all periods, which the fades do not change. */
    function findHz(values: Float64Array, sampleRate: number): number {
      const zeros: number[] = []
      for (let i = 1; i < values.length; i++) if (values[i - 1]! < 0 && values[i]! >= 0) zeros.push(i - values[i]! / (values[i]! - values[i - 1]!))
      const periods = zeros.slice(1).map((zero, i) => zero - zeros[i]!).sort((a, b) => a - b)
      return sampleRate / periods[periods.length >> 1]!
    }

    test.each([44100, 48000, 96000, 192000])('changes the pitch of a tone and keeps its level at a sample rate of %d Hz', (sampleRate) => {
      for (const semitones of [-24, -12, -5, -0.1, 0.1, 3.5, 7, 12, 24]) {
        // The level depends on how the pieces of a tone fit together, so it is that of several ones.
        const levels = [1930, 1980, 2010, 2070].map((hz) => {
          const output = shift(semitones, createTone(hz, sampleRate, sampleRate), '', sampleRate)[0].subarray(sampleRate / 10)
          expect(Math.abs(12 * Math.log2(findHz(output, sampleRate) / hz) - semitones), `${semitones}`).toBeLessThan(0.15)
          return getLevel(output)
        })
        const level = levels.reduce((sum, level) => sum + level) / levels.length
        expect(level, `${semitones}`).toBeGreaterThan(-2.2)
        expect(level, `${semitones}`).toBeLessThan(0.1)
      }
    })

    test.each([-24, -12, -0.3, 0.3, 7, 12, 24])('is late by half of the window on average with %d semitones', (semitones) => {
      // On a ramp, the result tells which moment it plays.
      const ramp = Float32Array.from({ length: 10 * 48000 }, (_, i) => i / 2 ** 20)
      const late = shift(semitones, ramp)[0].map((value, i) => i - value * 2 ** 20).subarray(48000)
      expect(Math.abs(getSum(late) / late.length - 1200)).toBeLessThan(40)
      expect(findPeak(late.map((value) => value - 1200))).toBeLessThan(620)
    })

    test('leaves the sound as it is with 0 semitones, also after a shift', () => {
      const late = Float64Array.from({ length: 48000 }, (_, i) => loud[i - 1200] ?? 0)
      expect(shift(0, loud)[0]).toEqual(late)
      expect(shift('n < 20000 ? 7 : 0', loud)[0].subarray(36000)).toEqual(late.subarray(36000))
    })

    test('two taps are only heard at once for a short time, even with a tiny shift', () => {
      // With both at the same level, a tone that they play in opposite directions would be silent for seconds.
      const output = shift(0.005, createTone(20, 20 * 48000))[0].subarray(4800)
      const quiet = Array.from({ length: 390 }, (_, i) => getLevel(output.subarray(i * 2400, (i + 1) * 2400))).filter((level) => level < -3)
      expect(quiet.length).toBeLessThan(4)
    })

    test('an amount that moves does not click, also through 0', () => {
      for (const semitones of ['0.5 * sin(2 * pi * n / 9600)', '0.02 * sin(2 * pi * n / 24000)', 'n / 480000 - 0.05', 'wrap(n, 0, 9600) < 4800 ? 0 : 0.1']) {
        for (const window of ['2400', '500']) expect(findBend(shift(semitones, createTone(200), `window: ${window}`)[0].subarray(2400), 200), semitones).toBeLessThan(2)
      }
      // A jump by octaves makes a corner, but never a step.
      const jumps = shift('24 * noise()', createTone(200))[0].subarray(2400)
      expect(findPeak(jumps.subarray(1).map((value, i) => value - jumps[i]!))).toBeLessThan(4.1 * 2 * Math.PI * 200 / 48000)
    })

    test('a window that moves does not click', () => {
      const output = shift(0, createTone(200), 'window: 1200 + 1000 * sin(2 * pi * n / 20000)')[0].subarray(2400)
      expect(findBend(output, 200)).toBeLessThan(2)
    })

    test('a tone that would get above half the sample rate is hardly heard', () => {
      const [mirrored, kept] = [16000, 5000].map((hz) => getLevel(shift(12, createTone(hz))[0].subarray(4800)))
      expect(mirrored!).toBeLessThan(-25)
      expect(kept!).toBeGreaterThan(-2)
    })

    test('limits its options', () => {
      const same: Array<[string, string, string, string]> = [
        ['99', '', '24', ''], ['-99', '', '-24', ''], ['7', 'mix: 5', '7', 'mix: 1'], ['7', 'mix: -5', '7', 'mix: 0'], ['7', '', '7', 'mix: 1, window: msToSamples(50), maxWindow: msToSamples(200)'],
        ['7', 'window: 1e9', '7', 'window: msToSamples(200)'], ['7', 'window: 5000, maxWindow: 3000.5', '7', 'window: 3000'], ['7', 'window: -5', '7', 'window: 16'], ['7', 'maxWindow: -5', '7', 'window: 16'],
      ]
      for (const [a, optionsA, b, optionsB] of same) expect(shift(a, loud, optionsA), `${a} ${optionsA}`).toEqual(shift(b, loud, optionsB))
      const fails = (options: string) => compile(`const d = useLib('std_delays'); const p = createParam(1, 9, 5); out[0] = p * d.pitchShift([in[0], in[1]], 7, { ${options} })[0];`, standardLibs).patch === null
      expect(fails('window: p')).toBe(false)
      for (const options of ['maxWindow: p', 'widnow: 100']) expect(fails(options), options).toBe(true)
    })

    test('mixes in a straight line, and keeps the sides apart', () => {
      const reversed = loud.toReversed()
      const [dry, wet, half] = [0, 1, 0.5].map((mix) => shift(5, loud, `mix: ${mix}`, 48000, reversed))
      expect(dry).toEqual([Float64Array.from(loud), Float64Array.from(reversed)])
      for (const side of [0, 1] as const) expect(findDifference(half![side], dry![side].map((value, i) => (value + wet![side][i]!) / 2))).toBeLessThan(1e-12)
      expect(wet![1]).toEqual(shift(5, reversed)[0])
      expect(findPeak(shift(5, loud, '', 48000, new Float32Array(48000))[1])).toBe(0)
    })

    test('stays finite for a wild input, whatever changes', () => {
      const wild = noise.map((value, i) => (i % 5000 === 0 ? 1e30 : i % 777 === 0 ? 1e-310 : value))
      for (const side of shift('50 * noise()', wild, 'window: 12000 * noise(), mix: noise()')) expect(side.every(Number.isFinite)).toBe(true)
    })

    test.each(['0', '0.01', '-0.3', '7', '12', '-12', '24', '-24', '24 * noise()', 'wrap(n, 0, 2) < 1 ? 12 : -12', 'wrap(n, 0, 3) < 1 ? 24 : -0.3', '0.5 * sin(2 * pi * n / 48000)'])(
      'a loop around it does not grow, even with a feedback of 1 and %s semitones',
      (semitones) => {
        // Half a second of noise, and then silence.
        const input = new Float32Array(4 * 48000)
        input.set(noise)
        for (const window of ['2400', '1200 + 1100 * noise()']) {
          for (const time of [1, 1200]) {
            const [output] = runStereo(`const loop = createDelay(${time}); const y = d.pitchShift([in[0] + loop.read(${time}), 0], ${semitones}, { window: ${window} }); loop.write(y[0]);`, [input, input])
            const [first, second, last] = [output.subarray(0, 48000), output.subarray(48000, 96000), output.subarray(-48000)].map(findPeak)
            expect(first!, window).toBeLessThan(20)
            expect(second!, window).toBeLessThanOrEqual(first! * 1.01)
            expect(last!, window).toBeLessThanOrEqual(second! * 1.01)
          }
        }
      },
    )
  })
})

describe('reverbs', () => {
  const second = 48000
  const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
  const getLevel = (values: Float64Array) => 10 * Math.log10(values.reduce((sum, value) => sum + value * value, 0) / values.length)
  const createImpulse = (length: number) => new Float32Array(length).fill(1, 0, 1)
  const createTone = (hz: number, length: number) => Float32Array.from({ length }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / second))
  /** Noise at full scale, and then silence. */
  function createNoise(length: number, end = length): Float32Array<ArrayBuffer> {
    let seed = 1
    return Float32Array.from({ length }, (_, i) => (i < end ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))
  }

  /** Both outputs of a patch, for which "r" is the lib and "n" the number of samples so far. */
  function runStereo(source: string, input: Float32Array<ArrayBuffer>, right = input, sampleRate = second): [Float64Array, Float64Array] {
    const code = `const r = useLib('std_reverbs'); const counter = createZbuf(); const n = counter.read(); counter.write(n + 1); ${source} out[0] = y[0] + 0 * n; out[1] = y[1];`
    const { patch, diagnostics } = compile(code, standardLibs)
    expect(describeDiagnostics(code, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, input.length)
    return instance.process([input, right]) as [Float64Array, Float64Array]
  }

  /** What is around a frequency, through two bandpasses in a row. */
  function getBand(values: Float64Array, hz: number, sampleRate = second): Float64Array {
    const w = (2 * Math.PI * hz) / sampleRate
    const alpha = Math.sin(w) / 4
    const filter = (x: Float64Array) => {
      const y = new Float64Array(x.length)
      for (let i = 2; i < x.length; i++) y[i] = (alpha * (x[i]! - x[i - 2]!) + 2 * Math.cos(w) * y[i - 1]! - (1 - alpha) * y[i - 2]!) / (1 + alpha)
      return y
    }
    return filter(filter(values))
  }

  /** The seconds in which an impulse response fades by 60 dB, from how the energy that is left falls from -5 to -35 dB. */
  function getDecay(response: Float64Array, sampleRate = second): number {
    const rest = new Float64Array(response.length + 1)
    for (let i = response.length - 1; i >= 0; i--) rest[i] = rest[i + 1]! + response[i]! ** 2
    const find = (db: number) => rest.findIndex((value) => value < rest[0]! * 10 ** (db / 10))
    return ((find(-35) - find(-5)) / sampleRate) * 2
  }

  describe('room', () => {
    const room = (options: string, input: Float32Array<ArrayBuffer>, right = input, sampleRate = second) =>
      runStereo(`const y = r.room([in[0], in[1]], { mix: 1, ${options} });`, input, right, sampleRate)

    test.each([0.5, 1.5, 5])('fades by 60 dB in a decay of %d s, whatever the size is, and the highs faster', (decay) => {
      for (const size of [0.25, 1, 2]) {
        const [response] = room(`decay: secToSamples(${decay}), size: ${size}`, createImpulse(1.3 * decay * second))
        expect(getDecay(getBand(response, 500)) / decay, `size ${size}`).toBeWithin(0.9, 1.1)
        // With the default damping, twice as fast. With few rounds in the decay, it is less exact.
        expect(getDecay(getBand(response, 5000)) / decay, `size ${size}`).toBeWithin(0.42, 0.7)
      }
    })

    test('the damping is how much faster the highs fade', () => {
      const decays = [0, 0.5, 1].map((damping) => getDecay(getBand(room(`damping: ${damping}`, createImpulse(2 * second))[0], 5000)))
      expect(decays[0]!).toBeWithin(1.4, 1.6)
      expect(decays[1]!).toBeWithin(0.4, 0.6)
      expect(decays[2]!).toBeWithin(0.1, 0.25)
    })

    test.each([22050, 44100, 96000, 192000])('sounds the same at a sample rate of %d Hz', (sampleRate) => {
      const [response] = room('', createImpulse(2 * sampleRate), undefined, sampleRate)
      expect(getDecay(getBand(response, 500, sampleRate), sampleRate)).toBeWithin(1.35, 1.65)
      expect(getDecay(getBand(response, 5000, sampleRate), sampleRate)).toBeWithin(0.6, 0.95)
    })

    test('has the published lengths, and starts after the predelay', () => {
      // Without diffusion, the allpasses are plain delays. The last one is for what a delay gives a sample later.
      const allpasses = 556 + 441 + 341 + 225 + 1
      const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
      for (const predelay of [0, 1000]) {
        const [left, right] = room(`diffusion: 0, damping: 0, lowCut: 0, predelay: ${predelay}`, createImpulse(5000), undefined, 44100)
        const findEchoes = (values: Float64Array) => Array.from(values.keys()).filter((i) => i < predelay + 3300 && values[i]! > 0.05)
        expect(findEchoes(left)).toEqual(combs.map((comb) => predelay + allpasses + comb))
        expect(findEchoes(right)).toEqual(combs.map((comb) => predelay + allpasses + comb + 5 * 23))
      }
    })

    test('keeps the level of a steady noise with any decay and size', () => {
      const input = createNoise(4 * second)
      for (const decay of [0.1, 1.5, 60]) {
        for (const size of [0.25, 2]) {
          const change = getLevel(room(`decay: secToSamples(${decay}), size: ${size}`, input)[0].subarray(3 * second)) - getLevel(Float64Array.from(input))
          expect(change, `${decay} s, size ${size}`).toBeWithin(-9, 1)
        }
      }
    })

    test.each(['', 'modulation: 1', 'damping: 1, decay: 4800', 'size: 1.1 + 0.5 * sin(n / 9000)'])('a freeze holds the level, and lets nothing in, with { %s }', (options) => {
      // Noise until the freeze, and then something much louder that must not be heard.
      const input = createNoise(12 * second, second).map((x, i) => (i < 1.1 * second ? x : 100 * Math.sin(i)))
      const [output] = room(`freeze: n >= ${second}, ${options}`, input)
      // Once nothing moves any more. Loops of different lengths keep beating a little against each other.
      for (const hz of [500, 8000]) {
        const [start, end] = [2, 11].map((from) => getLevel(getBand(output.slice(from * second, (from + 1) * second), hz)))
        expect(end! - start!, `${hz} Hz`).toBeWithin(-0.6, 0.6)
        expect(start!).toBeWithin(-70, 0)
      }
    })

    test('goes on after a freeze', () => {
      const [output] = room(`freeze: n >= ${second} && n < ${2 * second}`, createNoise(5 * second, second))
      expect(getLevel(output.subarray(1.9 * second, 2 * second))).toBeGreaterThan(-20)
      expect(getLevel(output.subarray(4.9 * second))).toBeLessThan(-70)
    })

    test.each([
      'size: q ? 0.25 : 2', 'decay: q ? 4800 : 1e9', 'damping: q', 'diffusion: q', 'modulation: q', 'predelay: q ? 0 : 12000', 'lowCut: q ? 0 : 5000', 'freeze: q',
    ])('a jump does not click or crackle, with { %s }', (options) => {
      const output = runStereo(`const q = wrap(n, 0, 24000) < 12000; const y = r.room([in[0], in[1]], { mix: 1, ${options} });`, createTone(200, 3 * second))[0].subarray(second)
      // The fourth difference is tiny for a low tone, even some octaves higher, while a click stands out. The start of the tone
      // is one too, so the first second is left out.
      const rough = output.subarray(4).map((y, i) => y - 4 * output[i + 3]! + 6 * output[i + 2]! - 4 * output[i + 1]! + output[i]!)
      expect(findPeak(rough)).toBeLessThan(0.0002)
      expect(findPeak(output)).toBeLessThan(1)
    })

    test('does not grow, even with the longest decay and with options that change on every sample', () => {
      const wild = 'size: 1.1 + noise(), modulation: noise(), damping: noise(), diffusion: noise(), predelay: 9000 * noise(), lowCut: 9000 * noise()'
      const input = createNoise(3 * second, second / 2)
      for (const options of ['damping: 0', wild, `${wild}, freeze: noise() > 0`, 'size: wrap(n, 0, 2000) < 1000 ? 0.25 : 2, modulation: 1']) {
        const [output] = room(`decay: 1e9, ${options}`, input)
        expect(findPeak(output), options).toBeLessThan(2)
        expect(getLevel(output.subarray(2 * second)), options).toBeLessThan(getLevel(output.subarray(second / 2, second)) + 0.5)
      }
    })

    test('stays finite for a wild input, whatever changes', () => {
      const wild = createNoise(second / 2).map((x, i) => (i % 5000 === 0 ? 1e30 : i % 777 === 0 ? 1e-310 : x))
      const options = 'decay: 1e6 * noise(), size: 3 * noise(), damping: 2 * noise(), lowCut: 1e5 * noise(), diffusion: 2 * noise(), modulation: 2 * noise(), predelay: 2e4 * noise(), width: 2 * noise(), freeze: noise() > 0, mix: 2 * noise()'
      for (const side of runStereo(`const y = r.room([in[0], in[1]], { ${options} });`, wild)) expect(side.every(Number.isFinite)).toBe(true)
    })

    test('silence stays silent', () => {
      for (const options of ['', 'modulation: 1, size: 2, freeze: n > 1000']) for (const side of room(options, new Float32Array(10000))) expect(findPeak(side)).toBe(0)
    })

    test('the width brings both sides together', () => {
      const input = createNoise(10000)
      const [wide, half, mono] = [1, 0.5, 0].map((width) => room(`width: ${width}`, input))
      expect(mono![0]).toEqual(mono![1])
      expect(findPeak(wide![0].map((y, i) => y - wide![1][i]!))).toBeGreaterThan(0.1)
      expect(findPeak(half![0].map((y, i) => y - (3 * wide![0][i]! + wide![1][i]!) / 4))).toBeLessThan(1e-12)
    })

    test('mixes in a straight line, and keeps the dry part stereo', () => {
      const [left, right] = [createNoise(10000), createNoise(10000).reverse()]
      const [dry, wet, plain] = ['mix: 0', 'mix: 1', ''].map((options) => runStereo(`const y = r.room([in[0], in[1]], { ${options} });`, left, right))
      expect(dry).toEqual([Float64Array.from(left), Float64Array.from(right)])
      for (const side of [0, 1] as const) expect(findPeak(plain![side].map((y, i) => y - 0.7 * dry![side][i]! - 0.3 * wet![side][i]!))).toBeLessThan(1e-12)
      // It is made of both sides together.
      const swapped = runStereo('const y = r.room([in[0], in[1]], { mix: 1 });', right, left)
      expect(swapped).toEqual(wet!)
    })

    test('has the defaults that the docs name, and limits its options', () => {
      const input = createNoise(20000)
      const same: Array<[string, string]> = [
        ['', 'decay: msToSamples(1500), size: 1, damping: 0.3, lowCut: 150, diffusion: 0.7, modulation: 0, predelay: 0, width: 1, freeze: 0'],
        ['decay: 0', 'decay: msToSamples(100)'], ['decay: 1e12', 'decay: secToSamples(60)'], ['size: 9', 'size: 2'], ['size: 0', 'size: 0.25'], ['damping: 9', 'damping: 1'], ['damping: -9', 'damping: 0'],
        ['lowCut: 0', 'lowCut: 10'], ['diffusion: 9', 'diffusion: 1'], ['diffusion: -9', 'diffusion: 0'], ['modulation: 9', 'modulation: 1'], ['modulation: -9', 'modulation: 0'],
        ['predelay: 1e9', 'predelay: msToSamples(250)'], ['predelay: -9', 'predelay: 0'], ['width: 9', 'width: 1'], ['width: -9', 'width: 0'],
      ]
      for (const [a, b] of same) expect(room(a, input), a).toEqual(room(b, input))
      const misspelled = "const { room } = useLib('std_reverbs'); out[0] = room([in[0], in[1]], { dekay: 5 })[0];"
      expect(compile(misspelled, standardLibs).patch).toBeNull()
    })
  })

  describe('plate', () => {
    const plate = (options: string, input: Float32Array<ArrayBuffer>, right = input, sampleRate = second) =>
      runStereo(`const y = r.plate([in[0], in[1]], { mix: 1, ${options} });`, input, right, sampleRate)

    test.each([0.5, 1.8, 5])('fades by 60 dB in a decay of %d s, whatever the size is, and the highs faster', (decay) => {
      for (const size of [0.25, 1, 2]) {
        const [response] = plate(`decay: secToSamples(${decay}), size: ${size}, damping: 0.3`, createImpulse(1.3 * decay * second))
        expect(getDecay(getBand(response, 500)) / decay, `size ${size}`).toBeWithin(0.85, 1.1)
        // Twice as fast. With few rounds in the decay, it is less exact.
        expect(getDecay(getBand(response, 5000)) / decay, `size ${size}`).toBeWithin(0.42, decay < 1 ? 0.9 : 0.7)
      }
    })

    test.each([22050, 44100, 96000, 192000])('sounds the same at a sample rate of %d Hz', (sampleRate) => {
      const [response] = plate('', createImpulse(2.4 * sampleRate), undefined, sampleRate)
      expect(getDecay(getBand(response, 500, sampleRate), sampleRate)).toBeWithin(1.6, 2)
      expect(getDecay(getBand(response, 5000, sampleRate), sampleRate)).toBeWithin(0.95, 1.4)
    })

    test('has the published lengths, taps and signs', () => {
      // Without diffusion, the allpasses are plain delays. The last one is for what a delay gives a sample later.
      const start = 142 + 107 + 379 + 277 + 1
      const [first, second] = [start + 672, start + 908]
      const sides = plate('decay: 1e9, diffusion: 0, modulation: 0, damping: 0, lowCut: 0', createImpulse(9000), undefined, 29761)
      const findEchoes = (values: Float64Array) => Array.from(values.keys()).filter((i) => Math.abs(values[i]!) > 0.02).map((i) => i * Math.sign(values[i]!))
      expect(findEchoes(sides[0])).toEqual([second + 266, -(first + 1990), second + 2974, -(first + 4453 + 187), -(second + 4217 + 1913), -(first + 4453 + 1800 + 1066)])
      expect(findEchoes(sides[1])).toEqual([first + 353, -(second + 2111), first + 3627, -(second + 4217 + 335), -(first + 4453 + 1228), -(second + 4217 + 2656 + 121)])
    })

    test('keeps the level of a steady noise with any decay and size, close to that of the room', () => {
      const input = createNoise(3 * second)
      const getChange = (name: string, options: string) =>
        getLevel(runStereo(`const y = r.${name}([in[0], in[1]], { mix: 1, damping: 0.3, ${options} });`, input)[0].subarray(2 * second)) - getLevel(Float64Array.from(input))
      for (const decay of [0.1, 1.5, 60]) {
        for (const size of [0.25, 2]) {
          const options = `decay: secToSamples(${decay}), size: ${size}`
          const change = getChange('plate', options)
          expect(change, options).toBeWithin(-9, 1)
          expect(change - getChange('room', options), options).toBeWithin(-4, 4)
        }
      }
    })

    test.each(['', 'modulation: 1', 'damping: 1, decay: 4800', 'size: 1.1 + 0.5 * sin(n / 9000)', 'diffusion: 0.5 + 0.5 * sin(n / 2000)'])('a freeze holds the level, and lets nothing in, with { %s }', (options) => {
      // Noise until the freeze, and then something much louder that must not be heard.
      const input = createNoise(12 * second, second).map((x, i) => (i < 1.1 * second ? x : 100 * Math.sin(i)))
      const [output] = plate(`freeze: n >= ${second}, ${options}`, input)
      // Once the size has got to its goal.
      for (const hz of [500, 8000]) {
        const [start, end] = [5, 11].map((from) => getLevel(getBand(output.slice(from * second, (from + 1) * second), hz)))
        expect(end! - start!, `${hz} Hz`).toBeWithin(-0.6, 0.6)
        expect(start!).toBeWithin(-70, 0)
      }
    })

    test.each([
      'size: q ? 0.25 : 2', 'decay: q ? 4800 : 1e9', 'damping: q', 'diffusion: q', 'modulation: q', 'freeze: q',
    ])('a jump does not click or crackle, with { %s }', (options) => {
      const output = runStereo(`const q = wrap(n, 0, 24000) < 12000; const y = r.plate([in[0], in[1]], { mix: 1, ${options} });`, createTone(200, 3 * second))[0].subarray(second)
      // As for the room.
      const rough = output.subarray(4).map((y, i) => y - 4 * output[i + 3]! + 6 * output[i + 2]! - 4 * output[i + 1]! + output[i]!)
      expect(findPeak(rough)).toBeLessThan(0.0002)
      expect(findPeak(output)).toBeLessThan(1.5)
    })

    test('does not grow, even with the longest decay and with options that change on every sample', () => {
      const wild = 'size: 1.1 + noise(), modulation: noise(), damping: noise(), diffusion: noise(), predelay: 9000 * noise(), lowCut: 9000 * noise()'
      const input = createNoise(3 * second, second / 2)
      for (const options of ['damping: 0', wild, `${wild}, freeze: noise() > 0`, 'size: wrap(n, 0, 2000) < 1000 ? 0.25 : 2, modulation: 1']) {
        const [output] = plate(`decay: 1e9, ${options}`, input)
        expect(findPeak(output), options).toBeLessThan(2)
        expect(getLevel(output.subarray(2 * second)), options).toBeLessThan(getLevel(output.subarray(second / 2, second)) + 0.5)
      }
    })

    test('a short tail that gets longer or frozen does not get loud', () => {
      for (const options of ['decay: n < 48000 ? 0 : 1e9', 'decay: 0, freeze: n >= 48000']) {
        expect(findPeak(plate(`size: 2, ${options}`, createNoise(2 * second, second))[0].subarray(second)), options).toBeLessThan(2.5)
      }
    })

    test('stays finite for a wild input, whatever changes, and silent for silence', () => {
      const wild = createNoise(second / 2).map((x, i) => (i % 5000 === 0 ? 1e30 : i % 777 === 0 ? 1e-310 : x))
      const options = 'decay: 1e6 * noise(), size: 3 * noise(), damping: 2 * noise(), lowCut: 1e5 * noise(), diffusion: 2 * noise(), modulation: 2 * noise(), predelay: 2e4 * noise(), width: 2 * noise(), freeze: noise() > 0, mix: 2 * noise()'
      for (const side of runStereo(`const y = r.plate([in[0], in[1]], { ${options} });`, wild)) expect(side.every(Number.isFinite)).toBe(true)
      for (const silent of ['', 'modulation: 1, size: 2, freeze: n > 1000']) for (const side of plate(silent, new Float32Array(10000))) expect(findPeak(side)).toBe(0)
    })

    test('has the defaults that the docs name, limits its options, and keeps the dry part stereo', () => {
      const input = createNoise(20000)
      const same: Array<[string, string]> = [
        ['', 'decay: msToSamples(1800), size: 1, damping: 0.2, lowCut: 150, diffusion: 0.9, modulation: 0.25, predelay: 0, width: 1, freeze: 0'],
        ['decay: 0', 'decay: msToSamples(100)'], ['decay: 1e12', 'decay: secToSamples(60)'], ['size: 9', 'size: 2'], ['size: 0', 'size: 0.25'], ['damping: 9', 'damping: 1'],
        ['diffusion: 9', 'diffusion: 1'], ['diffusion: -9', 'diffusion: 0'], ['modulation: 9', 'modulation: 1'], ['modulation: -9', 'modulation: 0'],
      ]
      for (const [a, b] of same) expect(plate(a, input), a).toEqual(plate(b, input))
      const [left, right] = [input, input.toReversed()]
      const [wet, plain] = ['mix: 1', ''].map((options) => runStereo(`const y = r.plate([in[0], in[1]], { ${options} });`, left, right))
      for (const side of [0, 1] as const) expect(findPeak(plain![side].map((y, i) => y - 0.7 * [left, right][side]![i]! - 0.3 * wet![side][i]!))).toBeLessThan(1e-12)
    })
  })

  describe('shimmer', () => {
    const shimmer = (options: string, input: Float32Array<ArrayBuffer>, right = input, sampleRate = second) =>
      runStereo(`const y = r.shimmer([in[0], in[1]], { mix: 1, ${options} });`, input, right, sampleRate)
    /** A short tone at 440 Hz, and then silence. */
    const createNote = (length: number, sampleRate = second) =>
      Float32Array.from({ length: length * sampleRate }, (_, i) => (i < 0.2 * sampleRate ? 0.3 * Math.sin((2 * Math.PI * 440 * i) / sampleRate) : 0))
    const getPart = (values: Float64Array, from: number, to: number, sampleRate = second) => getLevel(values.slice(from * sampleRate, to * sampleRate))

    test('is the plate with a feedback of 0', () => {
      const [left, right] = [createNoise(second), createNoise(second).toReversed()]
      const options = 'decay: 1e5, size: 0.7, damping: 0.4, lowCut: 90, diffusion: 0.6, modulation: 0.5, predelay: 900, width: 0.6, freeze: n > 20000 && n < 30000, mix: 0.4'
      const [plain, shifted] = ['r.plate([in[0], in[1]], {', 'r.shimmer([in[0], in[1]], { feedback: 0,'].map((call) => runStereo(`const y = ${call} ${options} });`, left, right))
      expect(shifted).toEqual(plain!)
    })

    test.each([22050, 44100, 48000, 96000])('brings in one octave after the other at a sample rate of %d Hz', (sampleRate) => {
      const [output] = shimmer('feedback: 1', createNote(3, sampleRate), undefined, sampleRate)
      const [low, first, next] = [440, 880, 1760].map((hz) => getBand(output, hz, sampleRate))
      const compare = (a: Float64Array, b: Float64Array, from: number) => getPart(a, from, from + 0.3, sampleRate) - getPart(b, from, from + 0.3, sampleRate)
      // The note is the loudest at first, and each octave takes over from the one below.
      expect(compare(low!, first!, 0.1)).toBeGreaterThan(3)
      expect(compare(first!, next!, 0.1)).toBeGreaterThan(3)
      expect(compare(first!, low!, 2.5)).toBeGreaterThan(compare(first!, low!, 0.1) + 6)
      expect(compare(next!, first!, 2.5)).toBeGreaterThan(compare(next!, first!, 0.1) + 3)
    })

    test.each([[-12, 220], [7, 659], [12, 880]])('shifts by %d semitones, by more with more feedback, and keeps the plain tail', (semitones, hz) => {
      const input = createNote(1.5)
      const [none, some, most] = [0, 0.5, 1].map((feedback) => shimmer(`semitones: ${semitones}, feedback: ${feedback}`, input)[0])
      const getShifted = (output: Float64Array) => getPart(getBand(output, hz), 0.5, 1.5)
      expect(getShifted(some!)).toBeGreaterThan(getShifted(none!) + 3)
      expect(getShifted(most!)).toBeGreaterThan(getShifted(some!) + 3)
      expect(getPart(getBand(most!, 440), 0.2, 0.7)).toBeWithin(getPart(getBand(none!, 440), 0.2, 0.7) - 2, getPart(getBand(none!, 440), 0.2, 0.7) + 2)
    })

    test('fades with the most feedback, also with a shift close to 0 and without any low cut', () => {
      // What grew without the limits of the lib: a tone that comes back at the same place, and what is too low to be shifted.
      const input = createNoise(12 * second, 2 * second)
      for (const options of ['semitones: 0', 'semitones: 0.02', 'semitones: 0.1 * sin(n / 9000)', 'semitones: 0.25', 'semitones: 12', 'semitones: -12']) {
        const [output] = shimmer(`${options}, feedback: 1, decay: secToSamples(6), damping: 0, lowCut: 0`, input)
        expect(findPeak(output), options).toBeLessThan(3)
        expect(getPart(output, 11, 12) - getPart(output, 3, 4), options).toBeLessThan(-30)
      }
    })

    test('a freeze holds the level and lets nothing in, and the tail goes on rising from there', () => {
      const input = createNoise(12 * second, second).map((x, i) => (i < 1.1 * second ? x : i < 8 * second ? 100 * Math.sin(i) : 0))
      const [output] = shimmer(`feedback: 1, freeze: n >= ${second} && n < ${9 * second}`, input)
      for (const hz of [500, 8000]) {
        const band = getBand(output, hz)
        expect(getPart(band, 7, 9) - getPart(band, 3, 5), `${hz} Hz`).toBeWithin(-0.6, 0.6)
        expect(getPart(band, 3, 5)).toBeWithin(-70, 0)
      }
      // Nothing bursts in.
      expect(findPeak(output.subarray(9 * second))).toBeLessThan(1.3 * findPeak(output.subarray(7 * second, 9 * second)))
      expect(getPart(output, 11.5, 12)).toBeLessThan(getPart(output, 7, 9) - 20)
    })

    test.each(['semitones: q ? 12 : 0', 'semitones: q ? 7 : -5', 'feedback: q', 'freeze: q'])('a jump does not click or crackle, with { %s }', (options) => {
      const play = (settings: string) => runStereo(`const q = wrap(n, 0, 24000) < 12000; const y = r.shimmer([in[0], in[1]], { mix: 1, damping: 1, ${settings} });`, createTone(200, 3 * second))[0].subarray(second)
      const output = play(options)
      // As for the room. The octaves above are not as low, so there is a bit more of it.
      const rough = output.subarray(4).map((y, i) => y - 4 * output[i + 3]! + 6 * output[i + 2]! - 4 * output[i + 1]! + output[i]!)
      expect(findPeak(rough)).toBeLessThan(0.002)
      expect(findPeak(output)).toBeLessThan(1.5)
    })

    test('stays bounded with options that change on every sample, finite for a wild input, and silent for silence', () => {
      const wild = 'semitones: 24 * noise(), feedback: 2 * noise(), size: 1.1 + noise(), modulation: noise(), damping: noise(), diffusion: noise(), predelay: 9000 * noise(), lowCut: 9000 * noise()'
      for (const options of [wild, `${wild}, freeze: noise() > 0`]) expect(findPeak(shimmer(`decay: 1e9, ${options}`, createNoise(3 * second, second / 2))[0]), options).toBeLessThan(2)
      const input = createNoise(second / 2).map((x, i) => (i % 5000 === 0 ? 1e30 : i % 777 === 0 ? 1e-310 : x))
      for (const side of shimmer(`decay: 1e6 * noise(), ${wild}, width: 2 * noise(), freeze: noise() > 0`, input)) expect(side.every(Number.isFinite)).toBe(true)
      for (const silent of ['', 'semitones: 0, feedback: 1, freeze: n > 1000']) for (const side of shimmer(silent, new Float32Array(10000))) expect(findPeak(side)).toBe(0)
    })

    test('has the defaults that the docs name, limits its options, and keeps the dry part stereo', () => {
      const input = createNoise(20000)
      const same: Array<[string, string]> = [
        ['', 'semitones: 12, feedback: 0.7, decay: msToSamples(4000), size: 1, damping: 0.3, lowCut: 150, diffusion: 0.9, modulation: 0.25, predelay: 0, width: 1, freeze: 0'],
        ['semitones: 99', 'semitones: 24'], ['semitones: -99', 'semitones: -24'], ['feedback: 9', 'feedback: 1'], ['feedback: -9', 'feedback: 0'],
      ]
      for (const [a, b] of same) expect(shimmer(a, input), a).toEqual(shimmer(b, input))
      const [left, right] = [input, input.toReversed()]
      const [wet, plain] = ['mix: 1', ''].map((options) => runStereo(`const y = r.shimmer([in[0], in[1]], { ${options} });`, left, right))
      for (const side of [0, 1] as const) expect(findPeak(plain![side].map((y, i) => y - 0.7 * [left, right][side]![i]! - 0.3 * wet![side][i]!))).toBeLessThan(1e-12)
    })
  })

  describe('spring', () => {
    const spring = (options: string, input: Float32Array<ArrayBuffer>, right = input, sampleRate = second) =>
      runStereo(`const y = r.spring([in[0], in[1]], { mix: 1, ${options} });`, input, right, sampleRate)

    /** When the first echoes of the left spring come at a frequency, in ms, with a round of 120 ms. */
    function findEchoes(options: string, hz: number, sampleRate = second): number[] {
      // Its spring stands out, as the one in the middle is quieter.
      const [response] = spring(`tension: 0, decay: 1e9, damping: 0, ${options}`, createImpulse(0.45 * sampleRate), undefined, sampleRate)
      const energy = getBand(getBand(response, hz, sampleRate), hz, sampleRate).map((y) => y * y)
      return [60, 180, 300].map((time) => {
        const [from, to] = [time - 6, time + 40].map((ms) => Math.round((ms / 1000) * sampleRate))
        const part = energy.subarray(from, to)
        const peak = part.indexOf(findPeak(part))
        return ((from! + peak) / sampleRate) * 1000
      })
    }

    test.each([0.5, 2.5])('fades by 60 dB in a decay of %d s, whatever the tension, the chirp and the tank are', (decay) => {
      for (const options of ['tension: 0', 'tension: 1', 'chirp: 0', 'chirp: 1', "tank: 'amp'"]) {
        const [response] = spring(`decay: secToSamples(${decay}), damping: 0, ${options}`, createImpulse(1.3 * decay * second))
        for (const hz of [500, 2000, 3500]) expect(getDecay(getBand(response, hz)) / decay, `${options}, ${hz} Hz`).toBeWithin(0.85, 1.15)
      }
    })

    test('the damping is how much faster the highs fade, about as in the room', () => {
      const input = createImpulse(3 * second)
      for (const damping of [0.3, 0.6]) {
        const [own, other] = ['spring', 'room'].map((name) => runStereo(`const y = r.${name}([in[0], in[1]], { mix: 1, decay: 96000, damping: ${damping} });`, input)[0])
        for (const hz of [500, 4000]) expect(getDecay(getBand(own!, hz)) / getDecay(getBand(other!, hz)), `${damping}, ${hz} Hz`).toBeWithin(0.8, 1.25)
      }
    })

    test('without a chirp, all frequencies come at once, first after half a round and then after whole ones', () => {
      for (const hz of [600, 3500]) findEchoes('chirp: 0', hz).forEach((time, i) => expect(time, `${hz} Hz, echo ${i}`).toBeWithin(60 + 120 * i, 65 + 120 * i))
    })

    test.each([44100, 48000, 96000])('the chirps rise, and get longer on each round, at a sample rate of %d Hz', (sampleRate) => {
      const [low, middle, high] = [600, 2500, 3500].map((hz) => findEchoes('chirp: 0.8', hz, sampleRate))
      low!.forEach((time, i) => expect(time).toBeWithin(59 + 120 * i, 65 + 120 * i))
      const lengths = high!.map((time, i) => time - low![i]!)
      expect(lengths[0]!).toBeWithin(8, 13)
      for (const i of [1, 2]) expect(lengths[i]! / lengths[0]!).toBeWithin(0.8 * (i + 1), 1.2 * (i + 1))
      middle!.forEach((time, i) => expect(time).toBeWithin(low![i]!, high![i]!))
    })

    test('the chirp sets how long they are, and the amp has shorter ones', () => {
      const [half, full, amp] = ['chirp: 0.4', 'chirp: 0.8', "chirp: 0.8, tank: 'amp'"].map((options) => findEchoes(options, 3500)[2]! - findEchoes(options, 600)[2]!)
      expect(half!).toBeWithin(5, 0.7 * full!)
      expect(amp!).toBeWithin(3, 0.7 * full!)
    })

    test('has nothing above its highest frequency, and the amp is darker', () => {
      const input = createNoise(second)
      const [dub, amp] = ['dub', 'amp'].map((tank) => spring(`tank: '${tank}'`, input)[0].subarray(second / 2))
      const getHighs = (output: Float64Array) => getLevel(getBand(getBand(output, 4700), 4700))
      expect(getHighs(dub!) - getHighs(amp!)).toBeGreaterThan(3)
      for (const output of [dub!, amp!]) expect(getLevel(getBand(getBand(output, 12000), 12000)) - getLevel(getBand(output, 1500))).toBeLessThan(-40)
    })

    test('keeps the level with any decay and tension, close to that of the room', () => {
      // Quiet, and only what all of them have.
      const input = Float32Array.from(getBand(Float64Array.from(createNoise(3 * second)), 800), (x) => x / 10)
      const getOutput = (name: string, options: string) => getLevel(runStereo(`const y = r.${name}([in[0], in[1]], { mix: 1, ${options} });`, input)[0].subarray(2 * second))
      for (const decay of [0.3, 2.5, 60]) {
        const other = getOutput('room', `decay: secToSamples(${decay})`)
        for (const options of ['tension: 0', 'tension: 1', "tank: 'amp'"]) expect(getOutput('spring', `decay: secToSamples(${decay}), ${options}`) - other, `${decay} s, ${options}`).toBeWithin(-4, 4)
      }
    })

    test('the drive saturates loud sounds, and leaves the level and quiet sounds about as they are', () => {
      const play = (gain: number, drive: number) => spring(`drive: ${drive}, decay: 0, damping: 0`, createTone(700, second).map((x) => x * gain))[0].subarray(second / 2)
      const getOvertone = (output: Float64Array) => getLevel(getBand(getBand(output, 2100), 2100)) - getLevel(output)
      expect(getOvertone(play(1, 0))).toBeLessThan(-50)
      expect(getOvertone(play(1, 24))).toBeGreaterThan(-20)
      expect(getOvertone(play(0.01, 18))).toBeLessThan(-50)
      // At about -20 dB.
      for (const drive of [12, 30]) expect(getLevel(play(1 / 3, drive)) - getLevel(play(1 / 3, 0))).toBeWithin(-3, 3)
    })

    test.each(['', 'damping: 1, decay: 4800', 'tension: 0.5 + 0.5 * sin(n / 9000), chirp: 0.5 + 0.5 * sin(n / 5000)', "tank: n < 60000 ? 'dub' : 'amp'"])('a freeze holds the level, and lets nothing in, with { %s }', (options) => {
      // Noise until the freeze, and then something much louder that must not be heard.
      const input = createNoise(8 * second, second).map((x, i) => (i < 1.1 * second ? x : 100 * Math.sin(i)))
      const [output] = spring(`freeze: n >= ${second}, ${options}`, input)
      // Once nothing moves any more. Over two seconds, as the springs keep beating a little against each other.
      for (const hz of [500, 2000]) {
        const [start, end] = [4, 6].map((from) => getLevel(getBand(output.slice(from * second, (from + 2) * second), hz)))
        expect(end! - start!, `${hz} Hz`).toBeWithin(-0.6, 0.6)
        expect(start!).toBeWithin(-70, 0)
      }
    })

    test.each([
      'tension: q', 'chirp: q', "tank: q ? 'dub' : 'amp'", 'decay: q ? 4800 : 1e9', 'damping: q', 'drive: q ? 0 : 30', 'freeze: q',
    ])('a jump does not click or crackle, with { %s }', (options) => {
      const output = runStereo(`const q = wrap(n, 0, 24000) < 12000; const y = r.spring([in[0], in[1]], { mix: 1, ${options} });`, createTone(200, 3 * second))[0].subarray(second)
      // As for the room.
      const rough = output.subarray(4).map((y, i) => y - 4 * output[i + 3]! + 6 * output[i + 2]! - 4 * output[i + 1]! + output[i]!)
      expect(findPeak(rough)).toBeLessThan(0.0003)
      expect(findPeak(output)).toBeLessThan(1)
    })

    test('does not grow, even with the longest decay and with options that change on every sample', () => {
      const wild = "tank: noise() > 0 ? 'dub' : 'amp', tension: noise(), chirp: noise(), damping: noise(), drive: 30 * noise(), predelay: 9000 * noise(), lowCut: 9000 * noise()"
      const input = createNoise(3 * second, second / 2)
      for (const options of ['damping: 0', wild, `${wild}, freeze: noise() > 0`, "damping: 0, chirp: wrap(n, 0, 2000) < 1000, tension: wrap(n, 0, 9000) < 4500, tank: wrap(n, 0, 7000) < 3000 ? 'dub' : 'amp'"]) {
        const [output] = spring(`decay: 1e9, ${options}`, input)
        expect(findPeak(output), options).toBeLessThan(1)
        expect(getLevel(output.subarray(2 * second)), options).toBeLessThan(getLevel(output.subarray(second / 2, second)) + 0.5)
      }
    })

    test('stays finite for a wild input, whatever changes, and silent for silence', () => {
      const wild = createNoise(second / 2).map((x, i) => (i % 5000 === 0 ? 1e30 : i % 777 === 0 ? 1e-310 : x))
      const options = "tank: noise() > 0 ? 'dub' : 'amp', decay: 1e6 * noise(), tension: 2 * noise(), damping: 2 * noise(), lowCut: 1e5 * noise(), chirp: 2 * noise(), drive: 99 * noise(), predelay: 2e4 * noise(), width: 2 * noise(), freeze: noise() > 0, mix: 2 * noise()"
      for (const side of runStereo(`const y = r.spring([in[0], in[1]], { ${options} });`, wild)) expect(side.every(Number.isFinite)).toBe(true)
      for (const silent of ['', "tank: 'amp', chirp: 0, freeze: n > 1000"]) for (const side of spring(silent, new Float32Array(10000))) expect(findPeak(side)).toBe(0)
    })

    test.each([8000, 22050, 192000])('works at a sample rate of %d Hz', (sampleRate) => {
      const [response] = spring('damping: 0', createImpulse(3 * sampleRate), undefined, sampleRate)
      expect(getDecay(getBand(response, 500, sampleRate), sampleRate)).toBeWithin(2.2, 2.8)
    })

    test('has the defaults that the docs name, limits its options, and keeps the dry part stereo', () => {
      const input = createNoise(20000)
      const same: Array<[string, string]> = [
        ['', "tank: 'dub', decay: msToSamples(2500), tension: 0.5, damping: 0.3, lowCut: 150, chirp: 0.8, drive: 18, predelay: 0, width: 1, freeze: 0"],
        ['decay: 0', 'decay: msToSamples(100)'], ['decay: 1e12', 'decay: secToSamples(60)'], ['tension: 9', 'tension: 1'], ['tension: -9', 'tension: 0'], ['damping: 9', 'damping: 1'],
        ['chirp: 9', 'chirp: 1'], ['chirp: -9', 'chirp: 0'], ['drive: 99', 'drive: 30'], ['drive: -9', 'drive: 0'],
      ]
      for (const [a, b] of same) expect(spring(a, input), a).toEqual(spring(b, input))
      const [left, right] = [input, input.toReversed()]
      const [wet, plain, mono] = ['mix: 1', '', 'mix: 1, width: 0'].map((options) => runStereo(`const y = r.spring([in[0], in[1]], { ${options} });`, left, right))
      for (const side of [0, 1] as const) expect(findPeak(plain![side].map((y, i) => y - 0.7 * [left, right][side]![i]! - 0.3 * wet![side][i]!))).toBeLessThan(1e-12)
      expect(findPeak(wet![0].map((y, i) => y - wet![1][i]!))).toBeGreaterThan(0.01)
      expect(mono![0]).toEqual(mono![1])
      const misspelled = "const { spring } = useLib('std_reverbs'); out[0] = spring([in[0], in[1]], { tank: 'dubb' })[0];"
      expect(compile(misspelled, standardLibs).patch).toBeNull()
    })
  })
})

describe('drums', () => {
  /** What a drum plays for triggers, given as their heights by sample. */
  const hit = (call: string, trigs: Record<number, number>, length = 48000, sampleRate = 48000) => {
    const input = new Float32Array(length)
    for (const [place, height] of Object.entries(trigs)) input[Number(place)] = height
    return run(`const drums = useLib('std_drums'); out[0] = drums.${call};`, input, sampleRate)
  }
  const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
  const toDb = (level: number) => 20 * Math.log10(level)

  describe('kick', () => {
    test.each([44100, 48000, 96000])('gets close to 1 and not beyond at a sample rate of %d Hz', (sampleRate) => {
      for (const options of ['', 'click: 0', 'click: 1', 'hz: 30', 'hz: 100', 'sweep: 0', 'sweep: 5', 'decay: msToSamples(2000)']) {
        const peak = findPeak(hit(`kick(in[0], { ${options} })`, { 10: 1 }, sampleRate, sampleRate))
        expect(peak).toBeGreaterThan(0.9)
        expect(peak).toBeLessThanOrEqual(1)
      }
    })

    test('is silent before the first trigger and after the end', () => {
      const sound = hit('kick(in[0])', { 100: 1 })
      expect(sound.subarray(0, 101).every((value) => value === 0)).toBe(true)
      expect(sound.subarray(45000).every((value) => value === 0)).toBe(true)
    })

    test('falls by 60 dB in the decay', () => {
      for (const decay of [9600, 24000]) {
        const sound = hit(`kick(in[0], { decay: ${decay} })`, { 0: 1 })
        const level = toDb(findPeak(sound.subarray(decay - 480, decay + 480)))
        expect(Math.abs(level + 60)).toBeLessThan(3.5)
      }
    })

    test('falls to its pitch', () => {
      const sound = hit('kick(in[0], { hz: 60, decay: 96000 })', { 0: 1 })
      let rises = 0
      for (let i = 24000; i < 48000; i++) if (sound[i - 1]! < 0 && sound[i]! >= 0) rises++
      expect(rises).toBe(30)
    })

    test('gives the same at each trigger after a silence', () => {
      const sound = hit('kick(in[0], { decay: 4800 })', { 0: 1, 20011: 1 })
      expect([...sound.subarray(20011, 28000)]).toEqual([...sound.subarray(0, 7989)])
    })

    test('the height of the trigger is the level, limited to 1', () => {
      const [full, half, over] = [1, 0.5, 3].map((height) => hit('kick(in[0], { click: 0 })', { 0: height }, 9600))
      expect(findPeak(half!) / findPeak(full!)).toBeCloseTo(0.5, 9)
      expect([...over!]).toEqual([...full!])
    })

    test('keeps the options that a hit starts with', () => {
      const moving = 'kick(in[0], { hz: in[0] ? 50 : 90, sweep: in[0] ? 2.5 : 0, decay: in[0] ? 24000 : 99, click: in[0] ? 0.3 : 1 })'
      expect([...hit(moving, { 0: 1 })]).toEqual([...hit('kick(in[0], { hz: 50, sweep: 2.5, decay: 24000, click: 0.3 })', { 0: 1 })])
    })

    test('a trigger during the sound neither jumps nor goes beyond 1', () => {
      for (let place = 200; place < 6000; place += 97) {
        const sound = hit('kick(in[0], { click: 0 })', { 0: 1, [place]: 1 }, 8000)
        expect(findPeak(sound)).toBeLessThanOrEqual(1)
        // On the trigger, it still has the level of the last sample.
        expect(Math.abs(sound[place]! - sound[place - 1]!)).toBeLessThan(1e-9)
        expect(Math.abs(sound[place + 1]! - sound[place]!)).toBeLessThan(0.08)
      }
    })

    test('stays finite with extreme options', () => {
      for (const options of ['decay: 0', 'decay: -5', 'hz: 0', 'hz: -50', 'hz: 1e9', 'sweep: 100', 'sweep: -100', 'click: 9', 'click: -9']) {
        const sound = hit(`kick(in[0], { ${options} })`, { 0: 1, 1000: 1 }, 4800)
        expect(sound.every((value) => Math.abs(value) <= 1)).toBe(true)
      }
    })
  })

  describe('snare', () => {
    test.each([44100, 48000, 96000])('gets close to 1 and not beyond at a sample rate of %d Hz', (sampleRate) => {
      // Each hit has other noise.
      const trigs = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [10 + i * sampleRate / 2, 1]))
      for (const options of ['', 'snap: 0', 'snap: 1', 'hz: 100', 'hz: 400', 'decay: msToSamples(100)', 'decay: msToSamples(450)']) {
        const sound = hit(`snare(in[0], { ${options} })`, trigs, 4 * sampleRate, sampleRate)
        for (let i = 0; i < 8; i++) {
          const peak = findPeak(sound.subarray(i * sampleRate / 2, (i + 1) * sampleRate / 2))
          expect(peak).toBeGreaterThan(0.85)
          expect(peak).toBeLessThanOrEqual(1)
        }
      }
    })

    test('is silent before the first trigger and after the end', () => {
      const sound = hit('snare(in[0])', { 100: 1 })
      expect(sound.subarray(0, 101).every((value) => value === 0)).toBe(true)
      expect(sound.subarray(24000).every((value) => value === 0)).toBe(true)
    })

    test('falls by 60 dB in the decay', () => {
      for (const snap of [0, 0.5, 1]) {
        for (const decay of [9600, 24000]) {
          const sound = hit(`snare(in[0], { decay: ${decay}, snap: ${snap} })`, { 0: 1 })
          const level = toDb(findPeak(sound.subarray(decay - 480, decay + 480)))
          expect(Math.abs(level + 60)).toBeLessThan(3.5)
        }
      }
    })

    test('snap goes from the body to the noise', () => {
      // How much it changes from one sample to the next, in relation to its level: little for a low tone.
      const [body, both, wires] = [0, 0.5, 1].map((snap) => {
        const sound = hit(`snare(in[0], { snap: ${snap} })`, { 0: 1 }, 9600)
        let steps = 0
        let power = 0
        for (let i = 1; i < sound.length; i++) {
          steps += (sound[i]! - sound[i - 1]!) ** 2
          power += sound[i]! ** 2
        }
        return Math.sqrt(steps / power)
      })
      expect(body!).toBeLessThan(0.05)
      expect(both!).toBeGreaterThan(4 * body!)
      expect(wires!).toBeGreaterThan(1.2 * both!)
    })

    test('the body falls to its pitch', () => {
      const sound = hit('snare(in[0], { hz: 200, decay: 96000, snap: 0 })', { 0: 1 }, 96000)
      let rises = 0
      // The higher sine has faded by then.
      for (let i = 72000; i < 96000; i++) if (sound[i - 1]! < 0 && sound[i]! >= 0) rises++
      expect(Math.abs(rises - 100)).toBeLessThanOrEqual(1)
    })

    test('gives the same body at each trigger after a silence, with other noise', () => {
      const [body, both] = [0, 0.5].map((snap) => hit(`snare(in[0], { decay: 4800, snap: ${snap} })`, { 0: 1, 20011: 1 }))
      expect([...body!.subarray(20011, 28000)]).toEqual([...body!.subarray(0, 7989)])
      expect([...both!.subarray(20011, 28000)]).not.toEqual([...both!.subarray(0, 7989)])
    })

    test('the height of the trigger is the level, limited to 1', () => {
      const [full, half, over] = [1, 0.5, 3].map((height) => hit('snare(in[0])', { 0: height }, 9600))
      expect(findPeak(half!) / findPeak(full!)).toBeCloseTo(0.5, 9)
      expect([...over!]).toEqual([...full!])
    })

    test('a soft hit has no rest of a loud one before it', () => {
      const sound = hit('snare(in[0], { decay: 4800, snap: 1 })', { 0: 1, 12000: 0.01 })
      expect(findPeak(sound.subarray(12000))).toBeGreaterThan(0.005)
      expect(findPeak(sound.subarray(12000))).toBeLessThanOrEqual(0.01)
    })

    test('keeps the options that a hit starts with', () => {
      const moving = 'snare(in[0], { hz: in[0] ? 150 : 90, decay: in[0] ? 9000 : 99, snap: in[0] ? 0.3 : 1 })'
      expect([...hit(moving, { 0: 1 })]).toEqual([...hit('snare(in[0], { hz: 150, decay: 9000, snap: 0.3 })', { 0: 1 })])
    })

    test('a trigger during the sound neither jumps nor goes beyond 1', () => {
      for (const snap of [0, 0.5, 1]) {
        for (let place = 50; place < 6000; place += 197) {
          const sound = hit(`snare(in[0], { snap: ${snap} })`, { 0: 1, [place]: 1 }, 8000)
          expect(findPeak(sound)).toBeLessThanOrEqual(1)
          // On the trigger, it still has the level of the last sample.
          expect(Math.abs(sound[place]! - sound[place - 1]!)).toBeLessThan(1e-9)
          // The noise sets in within a few samples and not at once.
          expect(Math.abs(sound[place + 1]! - sound[place]!)).toBeLessThan(0.3)
        }
      }
    })

    test('stays finite with extreme options', () => {
      for (const options of ['decay: 0', 'decay: -5', 'hz: 0', 'hz: -50', 'hz: 1e9', 'snap: 9', 'snap: -9']) {
        const sound = hit(`snare(in[0], { ${options} })`, { 0: 1, 1000: 1 }, 4800)
        expect(sound.every((value) => Math.abs(value) <= 1)).toBe(true)
      }
    })
  })

  describe('hat', () => {
    test.each([44100, 48000, 96000])('gets close to 1 and not beyond at a sample rate of %d Hz', (sampleRate) => {
      // Each hit is different.
      const trigs = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [10 + i * sampleRate / 4, 1]))
      for (const options of ['', 'tone: 0', 'tone: 1', 'decay: msToSamples(30)', 'decay: msToSamples(200)']) {
        const sound = hit(`hat(in[0], { ${options} })`, trigs, 2 * sampleRate, sampleRate)
        for (let i = 0; i < 8; i++) {
          const peak = findPeak(sound.subarray(i * sampleRate / 4, (i + 1) * sampleRate / 4))
          expect(peak).toBeGreaterThan(0.75)
          expect(peak).toBeLessThanOrEqual(1)
        }
      }
    })

    test('is silent before the first trigger and after the end', () => {
      const sound = hit('hat(in[0])', { 100: 1 }, 9600)
      expect(sound.subarray(0, 101).every((value) => value === 0)).toBe(true)
      expect(sound.subarray(4800).every((value) => value === 0)).toBe(true)
    })

    test('falls by 60 dB in the decay', () => {
      for (const tone of [0, 0.5, 1]) {
        for (const decay of [4800, 24000]) {
          const sound = hit(`hat(in[0], { decay: ${decay}, tone: ${tone} })`, { 0: 1 })
          const level = toDb(findPeak(sound.subarray(decay - 240, decay + 240)))
          expect(Math.abs(level + 60)).toBeLessThan(3.5)
        }
      }
    })

    test('a higher tone is brighter', () => {
      // How much it changes from one sample to the next, in relation to its level.
      const [dark, middle, bright] = [0, 0.5, 1].map((tone) => {
        const sound = hit(`hat(in[0], { decay: 48000, tone: ${tone} })`, { 0: 1 }, 24000)
        let steps = 0
        let power = 0
        for (let i = 1; i < sound.length; i++) {
          steps += (sound[i]! - sound[i - 1]!) ** 2
          power += sound[i]! ** 2
        }
        return Math.sqrt(steps / power)
      })
      expect(middle!).toBeGreaterThan(1.1 * dark!)
      expect(bright!).toBeGreaterThan(1.1 * middle!)
    })

    test('a closed hit ends the sound of an open one', () => {
      const call = 'hat(in[0], { decay: in[0] > 0.9 ? 19200 : 2400 })'
      const open = hit(call, { 0: 1 }, 19200)
      const both = hit(call, { 0: 1, 6000: 0.8 }, 19200)
      expect([...both.subarray(0, 6000)]).toEqual([...open.subarray(0, 6000)])
      expect(findPeak(open.subarray(10800))).toBeGreaterThan(0.01)
      expect(findPeak(both.subarray(10800))).toBeLessThan(1e-9)
    })

    test('the height of the trigger is the level, limited to 1', () => {
      const [full, half, over] = [1, 0.5, 3].map((height) => hit('hat(in[0])', { 0: height }, 9600))
      expect(findPeak(half!) / findPeak(full!)).toBeCloseTo(0.5, 9)
      expect([...over!]).toEqual([...full!])
    })

    test('a soft hit has no rest of a loud one before it', () => {
      const sound = hit('hat(in[0])', { 0: 1, 6000: 0.01 }, 12000)
      expect(findPeak(sound.subarray(6000))).toBeGreaterThan(0.005)
      expect(findPeak(sound.subarray(6000))).toBeLessThanOrEqual(0.01)
    })

    test('keeps the options that a hit starts with', () => {
      const moving = 'hat(in[0], { decay: in[0] ? 9000 : 99, tone: in[0] ? 0.3 : 1 })'
      expect([...hit(moving, { 0: 1 }, 24000)]).toEqual([...hit('hat(in[0], { decay: 9000, tone: 0.3 })', { 0: 1 }, 24000)])
    })

    test('a trigger during the sound neither jumps nor goes beyond 1', () => {
      for (const tone of [0, 0.5, 1]) {
        for (let place = 50; place < 6000; place += 197) {
          const sound = hit(`hat(in[0], { decay: 9600, tone: ${tone} })`, { 0: 1, [place]: 1 }, 8000)
          expect(findPeak(sound)).toBeLessThanOrEqual(1)
          // On the trigger, it still has the level of the last sample.
          expect(Math.abs(sound[place]! - sound[place - 1]!)).toBeLessThan(1e-9)
          // The new hit sets in within a few samples and not at once.
          expect(Math.abs(sound[place + 1]! - sound[place]!)).toBeLessThan(0.5)
        }
      }
    })

    test('stays finite with extreme options', () => {
      for (const options of ['decay: 0', 'decay: -5', 'decay: 1e12', 'tone: 9', 'tone: -9']) {
        const sound = hit(`hat(in[0], { ${options} })`, { 0: 1, 1000: 1 }, 4800)
        expect(sound.every((value) => Math.abs(value) <= 1)).toBe(true)
      }
    })
  })

  describe('clap', () => {
    test.each([44100, 48000, 96000])('gets close to 1 and not beyond at a sample rate of %d Hz', (sampleRate) => {
      // Each hit has other noise.
      const trigs = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [10 + i * sampleRate / 2, 1]))
      for (const options of ['', 'tone: 0', 'tone: 1', 'decay: msToSamples(100)', 'decay: msToSamples(400)']) {
        const sound = hit(`clap(in[0], { ${options} })`, trigs, 4 * sampleRate, sampleRate)
        for (let i = 0; i < 8; i++) {
          const peak = findPeak(sound.subarray(i * sampleRate / 2, (i + 1) * sampleRate / 2))
          expect(peak).toBeGreaterThan(0.8)
          expect(peak).toBeLessThanOrEqual(1)
        }
      }
    })

    test('is silent before the first trigger and after the end', () => {
      const sound = hit('clap(in[0])', { 100: 1 })
      expect(sound.subarray(0, 101).every((value) => value === 0)).toBe(true)
      expect(sound.subarray(24000).every((value) => value === 0)).toBe(true)
    })

    test.each([44100, 48000, 96000])('has three separate bursts before the tail at a sample rate of %d Hz', (sampleRate) => {
      const gap = sampleRate / 100
      // Neither a short decay nor a long one changes them.
      for (const options of ['', 'decay: 0', 'decay: 1e6', 'tone: 0', 'tone: 1']) {
        const sound = hit(`clap(in[0], { ${options} })`, { 0: 1 }, sampleRate, sampleRate)
        for (let i = 0; i < 4; i++) {
          const start = i * gap
          expect(findPeak(sound.subarray(start, start + gap))).toBeGreaterThan(0.4)
          // Each starts from silence, without a jump.
          expect(Math.abs(sound[start]!)).toBe(0)
          expect(Math.abs(sound[start + 1]!)).toBeLessThan(0.5)
          if (i < 3) expect(findPeak(sound.subarray(start + Math.floor(0.8 * gap), start + gap))).toBeLessThan(0.01)
        }
      }
    })

    test('the tail falls by 60 dB in the decay', () => {
      for (const tone of [0, 0.5, 1]) {
        for (const decay of [4800, 24000]) {
          const sound = hit(`clap(in[0], { decay: ${decay}, tone: ${tone} })`, { 0: 1 })
          const end = 1440 + decay
          const level = toDb(findPeak(sound.subarray(end - 240, end + 240)))
          expect(Math.abs(level + 60)).toBeLessThan(3.5)
        }
      }
    })

    test('a higher tone is brighter', () => {
      // How much it changes from one sample to the next, in relation to its level.
      const [dark, middle, bright] = [0, 0.5, 1].map((tone) => {
        const sound = hit(`clap(in[0], { decay: 48000, tone: ${tone} })`, { 0: 1 }, 24000)
        let steps = 0
        let power = 0
        for (let i = 1; i < sound.length; i++) {
          steps += (sound[i]! - sound[i - 1]!) ** 2
          power += sound[i]! ** 2
        }
        return Math.sqrt(steps / power)
      })
      expect(middle!).toBeGreaterThan(1.1 * dark!)
      expect(bright!).toBeGreaterThan(1.1 * middle!)
    })

    test('the height of the trigger is the level, limited to 1', () => {
      const [full, half, over] = [1, 0.5, 3].map((height) => hit('clap(in[0])', { 0: height }, 9600))
      expect(findPeak(half!) / findPeak(full!)).toBeCloseTo(0.5, 9)
      expect([...over!]).toEqual([...full!])
    })

    test('a soft hit has no rest of a loud one before it', () => {
      const sound = hit('clap(in[0], { decay: 4800 })', { 0: 1, 12000: 0.01 }, 24000)
      expect(findPeak(sound.subarray(12000))).toBeGreaterThan(0.005)
      expect(findPeak(sound.subarray(12000))).toBeLessThanOrEqual(0.01)
    })

    test('keeps the options that a hit starts with', () => {
      const moving = 'clap(in[0], { decay: in[0] ? 9000 : 99, tone: in[0] ? 0.3 : 1 })'
      expect([...hit(moving, { 0: 1 }, 24000)]).toEqual([...hit('clap(in[0], { decay: 9000, tone: 0.3 })', { 0: 1 }, 24000)])
    })

    test('a trigger during the bursts or the tail starts again, neither jumps nor goes beyond 1', () => {
      for (const tone of [0, 0.5, 1]) {
        for (let place = 50; place < 6000; place += 197) {
          const sound = hit(`clap(in[0], { tone: ${tone} })`, { 0: 1, [place]: 1 }, 8000)
          expect(findPeak(sound)).toBeLessThanOrEqual(1)
          // On the trigger, it still has the level of the last sample.
          expect(Math.abs(sound[place]! - sound[place - 1]!)).toBeLessThan(1e-9)
          // The noise sets in within a few samples and not at once.
          expect(Math.abs(sound[place + 1]! - sound[place]!)).toBeLessThan(0.5)
          // All three bursts come again, each with a gap after it.
          for (let i = 1; i <= 3; i++) expect(findPeak(sound.subarray(place + i * 480 - 96, place + i * 480))).toBeLessThan(0.01)
        }
      }
    })

    test('stays finite with extreme options', () => {
      for (const options of ['decay: 0', 'decay: -5', 'decay: 1e12', 'tone: 9', 'tone: -9']) {
        const sound = hit(`clap(in[0], { ${options} })`, { 0: 1, 1000: 1 }, 4800)
        expect(sound.every((value) => Math.abs(value) <= 1)).toBe(true)
      }
    })
  })
})

describe('dynamics', () => {
  /** All outputs of a call that gives a list, for one input per channel. */
  function play(call: string, inputs: Float32Array<ArrayBuffer>[], { outputs = inputs.length, sampleRate = 48000 } = {}): readonly Float64Array[] {
    const outs = Array.from({ length: outputs }, (_, i) => `out[${i}] = y[${i}];`).join(' ')
    const source = `const dynamics = useLib('std_dynamics'); const y = dynamics.${call}; ${outs}`
    const { patch, diagnostics } = compile(source, standardLibs)
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    return new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, inputs[0]!.length).process(inputs)
  }
  const follow = (options: string, input: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
    run(`const { followLevel } = useLib('std_dynamics'); out[0] = followLevel([in[0]], { ${options} });`, input, sampleRate)
  const toDb = (gain: number) => 20 * Math.log10(gain)
  const toGain = (db: number) => 10 ** (db / 20)
  const steady = (level: number, length = 4800) => new Float32Array(length).fill(level)
  const sine = (hz: number, gain = 1, length = 48000) => Float32Array.from({ length }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / 48000))
  const noise = (length: number, gain = 1) => Float32Array.from({ length }, (_, i) => gain * Math.sin(i * i * 1.7))
  const instant = 'attack: 0, release: 0'
  /** By how much each sample is turned down, in dB. */
  const getReductions = (output: Float64Array, input: Float32Array) => output.map((y, i) => -toDb(Math.abs(y / input[i]!)))
  /** What the curve gives for a level in dB, as in the literature. */
  function getCurve(level: number, threshold: number, ratio: number, knee: number): number {
    const over = level - threshold
    if (2 * over <= -knee) return level
    if (2 * over < knee) return level + ((1 / ratio - 1) * (over + knee / 2) ** 2) / (2 * knee)
    return threshold + over / ratio
  }

  describe('compress', () => {
    test('follows the curve, with and without a knee', () => {
      const input = Float32Array.from({ length: 121 }, (_, i) => toGain(i / 2 - 50) * (i % 2 ? -1 : 1))
      for (const [threshold, ratio, knee] of [[-20, 4, 6], [-30, 2, 0], [-12, 10, 24], [0, 1.5, 12], [-20, Infinity, 6]] as const) {
        const [output] = play(`compress([in[0]], { threshold: ${threshold}, ratio: ${ratio === Infinity ? '1 / 0' : ratio}, knee: ${knee}, ${instant} })`, [input])
        output!.forEach((y, i) => {
          expect(toDb(Math.abs(y))).toBeCloseTo(getCurve(toDb(Math.abs(input[i]!)), threshold, ratio, knee), 9)
          expect(Math.sign(y)).toBe(Math.sign(input[i]!))
        })
      }
    })

    test('has the defaults that the docs name', () => {
      const input = noise(9600)
      const [output] = play('compress([in[0]])', [input])
      expect(output).toEqual(play('compress([in[0]], { threshold: -20, ratio: 4, knee: 6, attack: 480, release: 4800, makeup: 0, mix: 1, key: [in[0]] })', [input])[0]!)
    })

    test('leaves what is below the knee exactly as it is', () => {
      const input = noise(4800, toGain(-23.01))
      expect([...play('compress([in[0]])', [input])[0]!]).toEqual([...input])
    })

    test.each([44100, 48000, 96000])('goes 63%% of the way in the attack and in the release at a sample rate of %d Hz', (sampleRate) => {
      const second = sampleRate
      const input = Float32Array.from({ length: 2 * second }, (_, i) => (i < second ? 1 : 0.001))
      for (const [attack, release] of [[10, 100], [1, 50], [50, 20]] as const) {
        const [output] = play(`compress([in[0]], { knee: 0, attack: msToSamples(${attack}), release: msToSamples(${release}) })`, [input], { sampleRate })
        const reductions = getReductions(output!, input)
        // 15 dB in the end. The first sample is already one step on the way.
        for (const count of [1, 2, 3]) {
          expect(reductions[Math.round((attack * sampleRate) / 1000) * count - 1]!).toBeCloseTo(15 * (1 - Math.exp(-count)), 1)
          expect(reductions[second + Math.round((release * sampleRate) / 1000) * count - 1]!).toBeCloseTo(15 * Math.exp(-count), 1)
        }
        expect(reductions[second - 1]!).toBeCloseTo(15, 6)
      }
    })

    test('turns down tones of any pitch by what their peaks give', () => {
      for (const hz of [50, 200, 1000, 5000]) {
        const input = sine(hz)
        // The tone is only the key, so that the steady signal shows the gain.
        const [output] = play('compress([in[0]], { key: [in[1]], knee: 0 })', [steady(1, 48000), input], { outputs: 1 })
        const reductions = output!.map((y) => -toDb(y)).subarray(24000)
        expect(Math.min(...reductions)).toBeGreaterThan(14.5)
        expect(Math.max(...reductions)).toBeLessThanOrEqual(15)
      }
    })

    test('gives all channels the gain of the loudest one', () => {
      const [left, right] = [noise(4800), noise(4800, 0.1).reverse()]
      const [a, b] = play('compress([in[0], in[1]])', [left, right])
      const gains = play('compress([in[2]], { key: [in[0], in[1]] })', [left, right, steady(1)], { outputs: 1 })[0]!
      gains.forEach((gain, i) => {
        expect(a![i]).toBe(left[i]! * gain)
        expect(b![i]).toBe(right[i]! * gain)
      })
      // The order does not matter.
      const [c, d] = play('compress([in[1], in[0]])', [left, right])
      expect([c, d]).toEqual([b, a])
    })

    test('takes lists of any length', () => {
      const input = noise(4800)
      const [mono] = play('compress([in[0]])', [input])
      for (const count of [2, 3, 5]) {
        const outputs = play(`compress([${Array(count).fill('in[0]').join(', ')}])`, [input], { outputs: count })
        for (const output of outputs) expect(output).toEqual(mono!)
      }
    })

    test('listens only to the key', () => {
      const [signal, silence] = [noise(4800), steady(0)]
      expect([...play('compress([in[0]], { key: [in[1]] })', [signal, silence], { outputs: 1 })[0]!]).toEqual([...signal])
      const [ducked] = play(`compress([in[0]], { key: [in[1], 0], knee: 0, ${instant} })`, [steady(0.01), steady(1)], { outputs: 1 })
      expect(toDb(ducked![0]! / Math.fround(0.01))).toBeCloseTo(-15, 9)
    })

    test('makeup is in dB, and only for the compressed signal', () => {
      const input = noise(4800)
      const [plain] = play('compress([in[0]])', [input])
      const [louder] = play('compress([in[0]], { makeup: 6 })', [input])
      louder!.forEach((y, i) => expect(y).toBeCloseTo(plain![i]! * toGain(6), 12))
      expect([...play('compress([in[0]], { makeup: 6, mix: 0 })', [input])[0]!]).toEqual([...input])
    })

    test('mix goes from the dry signal to the compressed one', () => {
      const input = noise(4800)
      const [wet] = play('compress([in[0]])', [input])
      for (const mix of [-1, 0, 0.25, 0.5, 1, 2]) {
        const amount = Math.min(Math.max(mix, 0), 1)
        const [output] = play(`compress([in[0]], { mix: ${mix} })`, [input])
        output!.forEach((y, i) => expect(y).toBeCloseTo(input[i]! + (wet![i]! - input[i]!) * amount, 12))
      }
    })

    test('silence stays silent, and the gain is back after it', () => {
      const input = steady(0, 240000)
      input.fill(1, 0, 4800)
      input[239999] = 0.01
      const [output] = play('compress([in[0]], { release: 480 })', [input])
      expect(output!.subarray(4800, 239999).every((y) => y === 0)).toBe(true)
      expect(output![239999]).toBe(input[239999]!)
    })

    test('stays finite with extreme options and levels', () => {
      const input = noise(4800)
      input.fill(0, 1000, 1100)
      input[2000] = 3e38
      input[3000] = 1e-45
      const extremes = [
        'threshold: -1e9', 'threshold: 1e9', 'threshold: -1 / 0', 'threshold: 1 / 0', 'ratio: 0.5', 'ratio: 0', 'ratio: -3', 'ratio: 1 / 0',
        'knee: -5', 'knee: 1e300', 'knee: 1 / 0', 'attack: 0', 'attack: -5', 'attack: 1e12', 'attack: 1 / 0', 'release: 0', 'release: -5', 'release: 1e12',
        'release: 1 / 0', 'attack: 0, release: 0', 'attack: 0.01, release: 0.01', 'makeup: 1e9', 'makeup: -1e9', 'mix: 1e9', 'mix: -1e9',
      ]
      for (const options of extremes) {
        const [output] = play(`compress([in[0]], { ${options} })`, [input])
        expect(output!.every(Number.isFinite)).toBe(true)
        expect(output!.subarray(1000, 1100).every((y) => y === 0)).toBe(true)
      }
      // A ratio below 1 does nothing, instead of making loud signals louder.
      for (const ratio of [1, 0.5, 0, -3]) expect([...play(`compress([in[0]], { ratio: ${ratio} })`, [input])[0]!]).toEqual([...input])
      // Times of 0 or less are instant.
      expect(play('compress([in[0]], { attack: -5, release: -5 })', [input])).toEqual(play(`compress([in[0]], { ${instant} })`, [input]))
    })

    test('the options can move on every sample', () => {
      const moves = [noise(9600), noise(9600).reverse()]
      const [output] = play('compress([in[0]], { threshold: -30 + 30 * in[1], ratio: 3 + 3 * in[1], knee: 9 * in[1], attack: 300 * in[1], release: 900 * in[1], mix: in[1] })', moves, { outputs: 1 })
      // Without makeup, it only ever turns down.
      output!.forEach((y, i) => expect(Math.abs(y)).toBeLessThanOrEqual(Math.abs(moves[0]![i]!)))
      // Times that move but stay the same are no different from fixed ones.
      expect(play('compress([in[0]], { attack: 480 + 0 * in[0], release: 4800 + 0 * in[0] })', [moves[0]!])).toEqual(play('compress([in[0]])', [moves[0]!]))
    })
  })

  describe('compressBus', () => {
    /** The reduction in dB that a key gives, from a steady signal. */
    const getBusReductions = (options: string, key: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
      play(`compressBus([in[0]], { key: [in[1]], ${options} })`, [steady(1, key.length), key], { outputs: 1, sampleRate })[0]!.map((y) => -toDb(y))
    /** A level that is loud up to a sample, and silent after it. */
    const burst = (loud: number, silent: number) => Float32Array.from({ length: loud + silent }, (_, i) => (i < loud ? 1 : 0))
    /** After how many ms the reduction has fallen to a part of what it is at a sample. */
    function getFallTime(reductions: Float64Array, from: number, part = Math.exp(-1), sampleRate = 48000): number {
      const count = reductions.subarray(from).findIndex((value) => value <= reductions[from]! * part)
      expect(count).toBeGreaterThan(0)
      return (count / sampleRate) * 1000
    }
    const ratios = [2, 4, 10]

    test.each([44100, 48000, 96000])('gets to the ratio above the knee, which is wider for a lower one, at a sample rate of %d Hz', (sampleRate) => {
      for (const ratio of ratios) {
        const width = 20 / ratio
        const lowest = -20 - 20 / (ratio * (ratio + 1))
        const getEnd = (level: number) => getBusReductions(`ratio: ${ratio}, attack: 0`, steady(toGain(level)), sampleRate).at(-1)!
        // Exactly nothing below the knee, and exactly the ratio above it.
        expect(Math.abs(getEnd(lowest - 0.01))).toBe(0)
        for (const level of [lowest + width + 0.01, -10, 0, 12]) expect(getEnd(level)).toBeCloseTo((level + 20) * (1 - 1 / ratio), 5)
        // In the knee, what comes out is on a parabola, as in the loop of the hardware.
        const knee = 40 / (ratio * (ratio + 1))
        for (const part of [0.1, 0.5, 0.9]) {
          const level = lowest + width * part
          const reduction = getEnd(level)
          expect(reduction).toBeCloseTo(((ratio - 1) * (level - reduction + 20 + knee / 2) ** 2) / (2 * knee), 5)
        }
      }
    })

    test.each([44100, 48000, 96000])('goes 63%% of the way in the attack, with any ratio, at a sample rate of %d Hz', (sampleRate) => {
      for (const ratio of ratios) for (const attack of [0.1, 0.3, 1, 3, 10, 30]) {
        const end = 20 * (1 - 1 / ratio)
        const reductions = getBusReductions(`ratio: ${ratio}, attack: msToSamples(${attack})`, steady(1, sampleRate / 2), sampleRate)
        const samples = (attack * sampleRate) / 1000
        for (const count of [1, 2, 3]) {
          const index = Math.ceil(samples * count) - 1
          expect(reductions[index]!).toBeCloseTo(end * (1 - Math.exp(-(index + 1) / samples)), 4)
        }
        // It never goes too far, and never back.
        expect(reductions.every((value, i) => value <= end + 1e-9 && value >= (reductions[i - 1] ?? 0) - 1e-9)).toBe(true)
        expect(reductions.at(-1)!).toBeCloseTo(end, 5)
      }
    })

    test('takes longer for what is only just above the threshold', () => {
      const getTime = (level: number) => {
        const reductions = getBusReductions('ratio: 2', steady(toGain(level), 48000))
        return reductions.findIndex((value) => value >= reductions.at(-1)! * (1 - Math.exp(-1))) / 48
      }
      expect(getTime(0)).toBeCloseTo(10, 1)
      expect(getTime(-20)).toBeGreaterThan(13)
    })

    test.each([44100, 48000, 96000])('falls by 63%% in the release without the automatic one, at a sample rate of %d Hz', (sampleRate) => {
      for (const release of [100, 300, 600, 1200]) {
        // However long it was turned down.
        for (const ms of [50, 1000]) {
          const loud = (ms * sampleRate) / 1000
          const reductions = getBusReductions(`attack: 0, release: msToSamples(${release}), autoRelease: 0`, burst(loud, sampleRate * 1.5), sampleRate)
          expect(getFallTime(reductions, loud - 1, Math.exp(-1), sampleRate)).toBeCloseTo(release, 1)
        }
      }
    })

    test('the release stops at once where the level still needs it', () => {
      const key = steady(1, 48000)
      key.fill(toGain(-10), 24000)
      const reductions = getBusReductions('autoRelease: 0, release: 4800', key)
      expect(reductions[23999]!).toBeCloseTo(10, 6)
      // From 10 to 5 dB, at the speed that would lead to 0.
      expect(reductions[24000 + 2400]!).toBeCloseTo(10 * Math.exp(-0.5), 2)
      for (const i of [3400, 10000, 23999]) expect(reductions[24000 + i]!).toBeCloseTo(5, 6)
    })

    test.each([44100, 48000, 96000])('the automatic release is fast after a hit and slow after a dense passage, at a sample rate of %d Hz', (sampleRate) => {
      const getTimes = (ms: number, silence: number) => {
        const loud = Math.round((ms * sampleRate) / 1000)
        const reductions = getBusReductions('attack: 0', burst(loud, sampleRate * silence), sampleRate)
        return getFallTime(reductions, loud - 1, Math.exp(-1), sampleRate)
      }
      const times = [getTimes(5, 1), getTimes(100, 1), getTimes(400, 3), getTimes(1000, 6), getTimes(5000, 6)]
      expect(times[0]!).toBeGreaterThan(45)
      expect(times[0]!).toBeLessThan(55)
      expect(times[4]!).toBeGreaterThan(4000)
      expect(times[4]!).toBeLessThan(5000)
      for (let i = 1; i < times.length; i++) expect(times[i]!).toBeGreaterThan(times[i - 1]!)
    })

    test('the parts of the automatic release fall with 45 ms and 5 s', () => {
      // After 20 s, the split between them no longer changes: the slow part has 5000 / 16 of 5000 / 16 + 45 * 15 / 16.
      const reductions = getBusReductions('attack: 0', burst(960000, 96000))
      const slow = (10 * 5000) / (5000 + 45 * 15)
      for (const ms of [0, 20, 45, 100, 500, 1900]) {
        expect(reductions[960000 - 1 + ms * 48]!).toBeCloseTo((10 - slow) * Math.exp(-ms / 45) + slow * Math.exp(-ms / 5000), 3)
      }
    })

    test('takes the nearest step', () => {
      const input = noise(9600)
      const getOutput = (options: string) => play(`compressBus([in[0]], { ${options} })`, [input])[0]!
      const check = (options: string, step: string) => expect(getOutput(options)).toEqual(getOutput(step))
      for (const [values, step] of [[['-1 / 0', '0', '1', '2.8'], 2], [['2.9', '4', '6.3'], 4], [['6.4', '20', '1 / 0'], 10]] as const) {
        for (const value of values) check(`ratio: ${value}`, `ratio: ${step}`)
      }
      for (const [values, step] of [[[-5, 0, 0.17], 0.1], [[0.18, 0.5], 0.3], [[0.6, 1.7], 1], [[1.8, 5.4], 3], [[5.5, 17], 10], [[17.5, 1e9], 30]] as const) {
        for (const value of values) check(`attack: msToSamples(${value})`, `attack: msToSamples(${step})`)
      }
      for (const [values, step] of [[[-5, 0, 173], 100], [[174, 424], 300], [[425, 848], 600], [[849, 1e9], 1200]] as const) {
        for (const value of values) check(`autoRelease: 0, release: msToSamples(${value})`, `autoRelease: 0, release: msToSamples(${step})`)
      }
      // They all differ.
      const count = (outputs: Float64Array[]) => new Set(outputs.map((output) => output.join())).size
      expect(count(ratios.map((ratio) => getOutput(`ratio: ${ratio}`)))).toBe(3)
      expect(count([0.1, 0.3, 1, 3, 10, 30].map((ms) => getOutput(`attack: msToSamples(${ms})`)))).toBe(6)
      expect(count([100, 300, 600, 1200].map((ms) => getOutput(`autoRelease: 0, release: msToSamples(${ms})`)))).toBe(4)
      // The automatic one leaves no use for the other.
      check('release: 0', 'release: 1e9')
    })

    test('has the defaults that the docs name', () => {
      const input = noise(9600)
      const [output] = play('compressBus([in[0]])', [input])
      expect(output).toEqual(play('compressBus([in[0]], { threshold: -20, ratio: 2, attack: 480, release: 14400, autoRelease: 1, makeup: 0, mix: 1, key: [in[0]] })', [input])[0]!)
      const [manual] = play('compressBus([in[0]], { autoRelease: 0 })', [input])
      expect(manual).toEqual(play('compressBus([in[0]], { release: 14400, autoRelease: 0 })', [input])[0]!)
    })

    test('hardly reacts to a click, unlike compress', () => {
      const key = burst(48, 9600)
      const highest = (call: string) => play(call, [steady(1, key.length), key], { outputs: 1 })[0]!.reduce((peak, y) => Math.max(peak, -toDb(y)), 0)
      expect(highest('compressBus([in[0]], { key: [in[1]], ratio: 4 })')).toBeLessThan(1.5)
      expect(highest('compress([in[0]], { key: [in[1]], ratio: 4 })')).toBeGreaterThan(11)
    })

    test('turns down tones of any pitch by nearly as much as a steady level', () => {
      for (const hz of [50, 200, 1000, 5000]) {
        const getRange = (options: string) => {
          const end = getBusReductions(options, sine(hz, 1, 96000)).subarray(72000)
          return [Math.min(...end), Math.max(...end)] as const
        }
        // 15 dB with a steady level.
        for (const [options, low, high] of [['ratio: 4', 13.3, 14.3], ['ratio: 4, attack: 0', 14.4, 15.01], ['ratio: 4, attack: 9999, autoRelease: 0, release: 0', 11.2, 12]] as const) {
          const [lowest, highest] = getRange(options)
          expect(lowest).toBeGreaterThan(low)
          expect(highest).toBeLessThan(high)
        }
      }
    })

    test('stays stable with the fastest attack and the highest ratio', () => {
      for (const sampleRate of [44100, 48000, 96000, 192000]) {
        const key = Float32Array.from({ length: 9600 }, (_, i) => (i < 100 || i >= 5000 ? 1000 : 0))
        const reductions = getBusReductions('ratio: 10, attack: 0, autoRelease: 0, release: 0', key, sampleRate)
        for (let i = 1; i < 100; i++) expect(reductions[i]!).toBeGreaterThanOrEqual(reductions[i - 1]! - 1e-9)
        expect(reductions[9599]!).toBeCloseTo(72, 6)
        expect(reductions.every((value) => value >= 0 && value <= 72 + 1e-9)).toBe(true)
      }
    })

    test('leaves what is below the knee exactly as it is', () => {
      const input = noise(4800, toGain(-23.4))
      expect([...play('compressBus([in[0]])', [input])[0]!]).toEqual([...input])
    })

    test('gives all channels the gain of the loudest one', () => {
      const [left, right] = [noise(4800), noise(4800, 0.1).reverse()]
      const [a, b] = play('compressBus([in[0], in[1]])', [left, right])
      const gains = play('compressBus([in[2]], { key: [in[0], in[1]] })', [left, right, steady(1)], { outputs: 1 })[0]!
      gains.forEach((gain, i) => {
        expect(a![i]).toBe(left[i]! * gain)
        expect(b![i]).toBe(right[i]! * gain)
      })
      expect(play('compressBus([in[1], in[0]])', [left, right])).toEqual([b!, a!])
      const outputs = play('compressBus([in[0], in[0], in[0]])', [left], { outputs: 3 })
      for (const output of outputs) expect(output).toEqual(play('compressBus([in[0]])', [left])[0]!)
    })

    test('listens only to the key', () => {
      const [signal, silence] = [noise(4800), steady(0)]
      expect([...play('compressBus([in[0]], { key: [in[1]] })', [signal, silence], { outputs: 1 })[0]!]).toEqual([...signal])
      // The level of the signal does not matter.
      const [ducked] = play('compressBus([in[0]], { key: [in[1], 0], attack: 0 })', [steady(0.01), steady(1)], { outputs: 1 })
      expect(toDb(ducked!.at(-1)! / Math.fround(0.01))).toBeCloseTo(-10, 6)
    })

    test('makeup is in dB, and only for the compressed signal in the mix', () => {
      const input = noise(4800)
      const [wet] = play('compressBus([in[0]])', [input])
      for (const mix of [-1, 0, 0.25, 0.5, 1, 2]) for (const makeup of [0, 6]) {
        const amount = Math.min(Math.max(mix, 0), 1)
        const [output] = play(`compressBus([in[0]], { mix: ${mix}, makeup: ${makeup} })`, [input])
        output!.forEach((y, i) => expect(y).toBeCloseTo(input[i]! + (wet![i]! * toGain(makeup) - input[i]!) * amount, 12))
        if (amount === 0) expect([...output!]).toEqual([...input])
      }
    })

    test('silence stays silent, and the gain is back after it', () => {
      const input = steady(0, 240000)
      input.fill(1, 0, 4800)
      input[239999] = 0.01
      const [output] = play('compressBus([in[0]], { autoRelease: 0, release: 0 })', [input])
      expect(output!.subarray(4800, 239999).every((y) => y === 0)).toBe(true)
      expect(output![239999]).toBe(input[239999]!)
    })

    test('stays finite with extreme options and levels', () => {
      const input = noise(4800)
      input.fill(0, 1000, 1100)
      input[2000] = 3e38
      input[3000] = 1e-45
      const values = ['-1 / 0', '-1e300', '-5', '0', '1e300', '1 / 0']
      for (const name of ['threshold', 'ratio', 'attack', 'release', 'autoRelease', 'autoRelease: 0, release', 'makeup', 'mix']) for (const value of values) {
        const [output] = play(`compressBus([in[0]], { ${name}: ${value} })`, [input])
        expect(output!.every(Number.isFinite)).toBe(true)
        expect(output!.subarray(1000, 1100).every((y) => y === 0)).toBe(true)
        if (name !== 'makeup') output!.forEach((y, i) => expect(Math.abs(y)).toBeLessThanOrEqual(Math.abs(input[i]!)))
      }
    })

    test('recovers from an infinite level', () => {
      const key = steady(0, 48000)
      key[10] = Infinity
      const reductions = getBusReductions('autoRelease: 0, release: 0, attack: 0', key)
      expect(reductions.every(Number.isFinite)).toBe(true)
      expect(reductions[47999]!).toBeLessThan(1)
    })

    test('the options can move on every sample, and the gain never jumps', () => {
      const moves = [noise(9600), noise(9600).reverse()]
      const all = 'threshold: -30 + 30 * in[1], ratio: 6 + 6 * in[1], attack: 1500 * in[1], release: 60000 * in[1], autoRelease: in[1] > 0, mix: in[1]'
      const [output] = play(`compressBus([in[0]], { ${all} })`, moves, { outputs: 1 })
      output!.forEach((y, i) => expect(Math.abs(y)).toBeLessThanOrEqual(Math.abs(moves[0]![i]!)))
      // Steps that are switched in a steady level: the reduction moves there with the attack or the release.
      const key = steady(1, 48000)
      const switched = play(
        'compressBus([in[0]], { ratio: in[1] > 0 ? 10 : 2, attack: in[1] > 0 ? 1440 : 480, release: in[1] > 0 ? 4800 : 57600, autoRelease: in[1] > 0 })',
        [key, Float32Array.from({ length: 48000 }, (_, i) => (Math.floor(i / 6000) % 2 ? 1 : -1))], { outputs: 1 },
      )[0]!.map((y) => -toDb(y))
      const largest = switched.reduce((step, value, i) => (i > 6000 ? Math.max(step, Math.abs(value - switched[i - 1]!)) : step), 0)
      expect(largest).toBeLessThan(0.02)
      expect(largest).toBeGreaterThan(0.001)
    })
  })

  describe('limit', () => {
    /** What the ceiling is as a gain, computed by the language itself. */
    const getHighest = (ceiling: number) => run(`out[0] = dbToGain(${ceiling}) + 0 * in[0];`, steady(0, 1))[0]!
    const getPeak = (output: Float64Array) => output.reduce((peak, y) => Math.max(peak, Math.abs(y)), 0)
    /** Loud signals of all kinds, of a second each. */
    function getSignals(sampleRate: number): Float32Array<ArrayBuffer>[] {
      const make = (get: (i: number) => number) => Float32Array.from({ length: sampleRate }, (_, i) => get(i))
      const random = noise(sampleRate)
      return [
        make((i) => 5 * random[i]!),
        make((i) => (i % 997 === 0 ? 20 : i % 101 === 0 ? -3 : 0.3)),
        make((i) => (Math.floor(i / 3000) % 2 ? -8 : 0.5)),
        make((i) => i / 5000),
        make((i) => random[Math.floor(i / 300)]! * 6 * random[i]!),
        ...[30, 440, 9000].map((hz) => make((i) => 4 * Math.sin((2 * Math.PI * hz * i) / sampleRate))),
      ]
    }

    test.each([44100, 48000, 96000])('never goes beyond the ceiling at a sample rate of %d Hz', (sampleRate) => {
      const signals = getSignals(sampleRate)
      for (const [ceiling, lookahead, release] of [[0, 5, 100], [-6, 5, 0], [3, 1, 20], [-0.3, 0.1, 5], [-12, 0, 50], [0, 20, 1000]] as const) {
        const time = Math.floor((lookahead * sampleRate) / 1000)
        const highest = getHighest(ceiling)
        const options = `{ ceiling: ${ceiling}, lookahead: msToSamples(${lookahead}), release: msToSamples(${release}) }`
        for (const signal of signals) {
          // The steady second channel is far below the ceiling, so it shows the gain.
          const [output, steadied] = play(`limit([in[0], in[1]], ${options})`, [signal, steady(2 ** -20, sampleRate)], { sampleRate })
          expect(getPeak(output!)).toBeLessThanOrEqual(highest)
          expect(getPeak(output!)).toBeGreaterThan(highest * 0.95)
          // The gain alone is enough, so the last limit has nothing to do but rounding.
          let unlimited = 0
          for (let i = time; i < sampleRate; i++) unlimited = Math.max(unlimited, Math.abs(signal[i - time]!) * steadied![i]! * 2 ** 20)
          expect(unlimited).toBeLessThan(highest * (1 + 1e-9))
        }
      }
    })

    test('never goes beyond a ceiling that moves', () => {
      const [signal, moves] = [noise(48000, 6), noise(48000)]
      const steps = moves.map((_, i) => moves[Math.floor(i / 700)]!)
      for (const move of [moves, steps]) {
        for (const lookahead of [0, 1, 240]) {
          const call = `limit([in[0]], { ceiling: -12 + 12 * in[1], lookahead: ${lookahead}, release: 2000 * in[1] })`
          const [output] = play(call, [signal, move], { outputs: 1 })
          const highest = run('out[0] = dbToGain(-12 + 12 * in[0]);', move)
          expect(output!.every((y, i) => Math.abs(y) <= highest[i]!)).toBe(true)
        }
      }
    })

    test('only delays what is not beyond the ceiling', () => {
      const input = noise(9600)
      input[5000] = 1
      for (const [lookahead, time] of [[0, 0], [-5, 0], [0.9, 0], [1, 1], [2, 2], [3, 3], [100, 100], [240.7, 240], [1023, 1023], [4096, 4096], [1e9, 4096], ['1 / 0', 4096]] as const) {
        const [output] = play(`limit([in[0]], { lookahead: ${lookahead} })`, [input])
        expect([...output!]).toEqual([...new Float32Array(time), ...input.subarray(0, 9600 - time)])
      }
    })

    test.each([[44100, 220], [48000, 240], [96000, 480]])('is late by 5 ms by default, which at %d Hz is %d samples', (sampleRate, time) => {
      const input = steady(0, 1000)
      input[0] = 0.5
      expect(play('limit([in[0]])', [input], { sampleRate })[0]!.indexOf(0.5)).toBe(time)
    })

    test('has the defaults that the docs name', () => {
      const input = noise(9600, 3)
      expect(play('limit([in[0]])', [input])).toEqual(play('limit([in[0]], { ceiling: 0, lookahead: 240, release: 4800 })', [input]))
    })

    test('has the gain down exactly when a peak comes out, without corners on the way', () => {
      const [clicks, level] = [steady(0), steady(0.5)]
      clicks[1000] = 10
      const reductions = getReductions(play('limit([in[0], in[1]])', [clicks, level])[1]!, level).map((x, i) => (i < 240 ? 0 : x))
      expect(reductions[999]!).toBeCloseTo(0, 12)
      expect(reductions[1240]!).toBeCloseTo(20, 6)
      expect(Math.max(...reductions)).toBe(reductions[1240]!)
      const slopes = reductions.map((x, i) => x - (reductions[i - 1] ?? 0))
      expect(slopes.subarray(1000, 1241).every((slope) => slope >= -1e-9)).toBe(true)
      // The steepest slope is twice that of a straight line, and each step to it is small.
      expect(Math.max(...slopes)).toBeLessThan((2.1 * 20) / 240)
      expect(Math.max(...slopes.map((x, i) => Math.abs(x - (slopes[i - 1] ?? 0))))).toBeLessThan(0.002)
    })

    test.each([44100, 48000, 96000])('goes 63%% of the way back in the release at a sample rate of %d Hz', (sampleRate) => {
      const input = Float32Array.from({ length: 2 * sampleRate }, (_, i) => (i < sampleRate ? 10 : 0.5))
      for (const release of [50, 100, 300]) {
        const reductions = getReductions(play(`limit([in[0]], { lookahead: 0, release: msToSamples(${release}) })`, [input], { sampleRate })[0]!, input)
        const time = (release * sampleRate) / 1000
        for (const count of [1, 2, 3]) expect(reductions[sampleRate + time * count - 1]!).toBeCloseTo(20 * Math.exp(-count), 6)
      }
    })

    test('is back to the exact signal after a while, however long it was limiting', () => {
      const input = noise(480000)
      for (let i = 0; i < 400000; i++) input[i]! *= 7
      const [output] = play('limit([in[0]], { release: 480 })', [input])
      expect([...output!.subarray(440000)]).toEqual([...input.subarray(440000 - 240, 480000 - 240)])
    })

    test('hardly distorts tones', () => {
      /** The part of a tone that is not its first harmonic, in dB. The whole length is a number of periods. */
      function getDistortion(y: Float64Array, hz: number): number {
        let [re, im, power] = [0, 0, 0]
        y.forEach((value, i) => {
          re += (value * Math.cos((2 * Math.PI * hz * i) / 48000) * 2) / y.length
          im += (value * Math.sin((2 * Math.PI * hz * i) / 48000) * 2) / y.length
          power += (value * value) / y.length
        })
        const tone = (re * re + im * im) / 2
        return 10 * Math.log10(Math.max(power - tone, 1e-30) / tone)
      }
      for (const [hz, most] of [[50, -60], [100, -120], [1000, -120]] as const) {
        expect(getDistortion(play('limit([in[0]])', [sine(hz, 4, 96000)])[0]!.subarray(48000), hz)).toBeLessThan(most)
      }
    })

    test('gives all channels the gain of the loudest one', () => {
      const [loud, quiet] = [noise(4800, 4), noise(4800, 0.1).reverse()]
      const [a, b, gains] = play('limit([in[0], in[1], in[2]])', [loud, quiet, steady(2 ** -20)])
      for (let i = 240; i < 4800; i++) {
        expect(a![i]).toBeCloseTo(loud[i - 240]! * gains![i]! * 2 ** 20, 8)
        expect(b![i]).toBeCloseTo(quiet[i - 240]! * gains![i]! * 2 ** 20, 12)
      }
      const [mono] = play('limit([in[0]])', [loud])
      expect(a).toEqual(mono!)
      for (const output of play(`limit([${Array(5).fill('in[0]').join(', ')}])`, [loud], { outputs: 5 })) expect(output).toEqual(mono!)
    })

    test('stays finite and within the ceiling with extreme options and levels', () => {
      const input = noise(9600, 2)
      input.fill(0, 5000, 7000)
      input[2000] = 3e38
      input[3000] = 1e-45
      for (const options of ['ceiling: -1e9', 'ceiling: -1 / 0', 'ceiling: -300', 'release: 0', 'release: -5', 'release: 1e12', 'release: 1 / 0', 'release: 0.01', 'lookahead: 0, release: 0', 'lookahead: 4096']) {
        const [output] = play(`limit([in[0]], { ${options} })`, [input])
        expect(output!.every((y) => Math.abs(y) <= 1)).toBe(true)
        if (!options.includes('4096')) expect(output!.subarray(5240, 7000).every((y) => y === 0)).toBe(true)
      }
      for (const ceiling of ['1e9', '1 / 0']) {
        expect([...play(`limit([in[0]], { ceiling: ${ceiling}, lookahead: 0 })`, [input])[0]!]).toEqual([...input])
      }
      // Numbers of the patch itself can be larger than any input.
      const [output] = play('limit([in[0] * 1e300])', [input])
      expect(output!.every((y) => Math.abs(y) <= 1)).toBe(true)
      // An infinite one gives the ceiling.
      expect(getPeak(play('limit([1 / in[0]], { lookahead: 0 })', [steady(0)])[0]!)).toBe(1)
    })

    test('the lookahead has to be fixed', () => {
      const { patch } = compile("const { limit } = useLib('std_dynamics'); const time = createParam(0, 500, 240); out[0] = limit([in[0]], { lookahead: time })[0];", standardLibs)
      expect(patch).toBeNull()
    })
  })

  describe('noiseGate', () => {
    /** The gain of the gate for a key. */
    const getGains = (options: string, key: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
      play(`noiseGate([in[1]], { key: [in[0]], ${options} })`, [key, steady(1, key.length)], { outputs: 1, sampleRate })[0]!
    /** Levels in dB, each for a number of samples. */
    const steps = (...levels: [db: number, length: number][]) => Float32Array.from(levels.flatMap(([db, length]) => Array<number>(length).fill(toGain(db))))
    const abrupt = `${instant}, hold: 0, range: 1 / 0`

    test('opens at the threshold and closes below it by the hysteresis', () => {
      const levels = [-60, -40.1, -39.9, -45.9, -46.1, -40.1, -39.9, -41, -60, 0]
      const key = steps(...levels.map((db): [number, number] => [db, 10]))
      const getStates = (options: string) => levels.map((_, i) => getGains(`${abrupt}, ${options}`, key).subarray(i * 10, i * 10 + 10)).map((gains) => {
        expect(new Set(gains).size).toBe(1)
        return gains[0]
      })
      expect(getStates('')).toEqual([0, 0, 1, 1, 0, 0, 1, 1, 0, 1])
      expect(getStates('hysteresis: 0')).toEqual([0, 0, 1, 0, 0, 0, 1, 0, 0, 1])
      expect(getStates('hysteresis: -10')).toEqual(getStates('hysteresis: 0'))
      expect(getStates('hysteresis: 30')).toEqual([0, 0, 1, 1, 1, 1, 1, 1, 1, 1])
      expect(getStates('threshold: -50')).toEqual([0, 1, 1, 1, 1, 1, 1, 1, 0, 1])
      expect(getStates('threshold: -20')).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
    })

    test('has the defaults that the docs name', () => {
      const input = noise(24000).map((x, i) => x * toGain(-80 * Math.sin(i / 3000) ** 2))
      expect(play('noiseGate([in[0]])', [input])).toEqual(play('noiseGate([in[0]], { threshold: -40, hysteresis: 6, attack: 48, hold: 2400, release: 4800, range: 80, key: [in[0]] })', [input]))
    })

    test('does not chatter while the level hovers between the thresholds', () => {
      const key = steps([-45.9, 4800], [-39.9, 10], [-45.9, 40000]).map((x, i) => x * (i < 4810 ? 1 : 1 + 0.9 * Math.abs(Math.sin(i * i))))
      const gains = getGains(`${abrupt}`, key)
      expect(gains.subarray(0, 4800).every((gain) => gain === 0)).toBe(true)
      expect(gains.subarray(4800).every((gain) => gain === 1)).toBe(true)
    })

    test.each([44100, 48000, 96000])('stays open for low tones at a sample rate of %d Hz', (sampleRate) => {
      for (const hz of [20, 50, 100, 1000]) {
        // Loud enough to open it, and then between the thresholds, once with peaks on both sides and once on one only.
        for (const shape of [(x: number) => x, (x: number) => Math.max(x, 0)]) {
          const key = Float32Array.from({ length: sampleRate * 2 }, (_, i) => toGain(i < sampleRate / 2 ? -30 : -43) * shape(Math.sin((2 * Math.PI * hz * i) / sampleRate)))
          expect(getGains('', key, sampleRate).subarray(sampleRate / 4).every((gain) => gain === 1)).toBe(true)
        }
      }
    })

    test.each([44100, 48000, 96000])('goes 63%% of the way in the attack and in the release at a sample rate of %d Hz', (sampleRate) => {
      const key = steps([-100, 100], [0, sampleRate], [-100, 2 * sampleRate])
      for (const [attack, hold, release] of [[10, 50, 100], [1, 0, 50], [50, 200, 20]] as const) {
        const gains = getGains(`attack: msToSamples(${attack}), hold: msToSamples(${hold}), release: msToSamples(${release}), range: 40`, key, sampleRate)
        const closing = 100 + sampleRate + (hold * sampleRate) / 1000
        expect(gains[99]!).toBeCloseTo(0.01, 12)
        // It is open until the hold is over, and closes from the next sample on.
        expect(gains.subarray(closing - 100, closing).every((gain) => gain === 1)).toBe(true)
        expect(gains[closing]!).toBeLessThan(1)
        for (const count of [1, 2, 3]) {
          const [opened, closed] = [(attack * sampleRate * count) / 1000, (release * sampleRate * count) / 1000]
          // At 44.1 kHz, some of the times are not whole numbers of samples.
          expect(gains[100 + Math.round(opened) - 1]!).toBeCloseTo(1 - 0.99 * Math.exp(-Math.round(opened) / (opened / count)), 9)
          expect(gains[closing + Math.round(closed) - 1]!).toBeCloseTo(0.01 + 0.99 * Math.exp(-Math.round(closed) / (closed / count)), 9)
        }
      }
    })

    test('the hold starts over at each peak above the lower threshold', () => {
      const key = steady(0)
      key[100] = 1
      key[190] = toGain(-45)
      key[270] = toGain(-47)
      const gains = getGains(`${instant}, hold: 100.5, range: 1 / 0`, key)
      expect([gains.indexOf(1), gains.lastIndexOf(1)]).toEqual([100, 290])
      expect(gains.subarray(100, 291).every((gain) => gain === 1)).toBe(true)
    })

    test('starts from where it is when it opens again', () => {
      const gains = getGains('attack: 100, hold: 0, release: 1000', steps([-100, 10], [0, 50], [-100, 300], [0, 200]))
      const slopes = gains.map((gain, i) => gain - (gains[i - 1] ?? gain))
      expect(slopes.subarray(60, 360).every((slope) => slope < 0)).toBe(true)
      expect(slopes.subarray(360).every((slope) => slope > 0)).toBe(true)
      expect(Math.max(...slopes.map(Math.abs))).toBeLessThan(0.011)
    })

    test('turns down by the range', () => {
      const input = noise(4800, 0.001)
      for (const range of [80, 20, 6]) {
        const [output] = play(`noiseGate([in[0]], { range: ${range} })`, [input])
        output!.forEach((y, i) => expect(y).toBeCloseTo(input[i]! * toGain(-range), 15))
      }
      expect(play('noiseGate([in[0]], { range: 1 / 0 })', [input])[0]!.every((y) => y === 0)).toBe(true)
      for (const range of [0, -20]) expect([...play(`noiseGate([in[0]], { range: ${range} })`, [input])[0]!]).toEqual([...input])
    })

    test('the open gate leaves the signal exactly as it is, and the closed one is silent with an infinite range', () => {
      const input = steps([0, 48000], [-60, 192000]).map((x, i) => x * Math.sin(i))
      for (const attack of [0, 48, 1000]) {
        const [output] = play(`noiseGate([in[0]], { attack: ${attack}, range: 1 / 0 })`, [input])
        const start = attack * 21 + 10
        expect([...output!.subarray(start, 50000)]).toEqual([...input.subarray(start, 50000)])
      }
      const closed = getGains('release: 100, range: 1 / 0', input)
      expect(closed.subarray(200000).every((gain) => gain === 0)).toBe(true)
    })

    test('gives all channels the gain of the loudest one', () => {
      const [left, right] = [noise(9600).map((x, i) => (i % 5000 < 1000 ? x : 0)), noise(9600, 0.001).reverse()]
      const [a, b] = play('noiseGate([in[0], in[1]])', [left, right])
      const gains = getGains('', left)
      gains.forEach((gain, i) => {
        expect(a![i]).toBe(left[i]! * gain)
        expect(b![i]).toBe(right[i]! * gain)
      })
      expect(play('noiseGate([in[1], in[0]])', [left, right])).toEqual([b!, a!])
      const [mono] = play('noiseGate([in[0]])', [left])
      expect(a).toEqual(mono!)
      for (const output of play(`noiseGate([${Array(5).fill('in[0]').join(', ')}])`, [left], { outputs: 5 })) expect(output).toEqual(mono!)
    })

    test('listens only to the key', () => {
      const [signal, silence] = [noise(4800), steady(0)]
      const [closed] = play('noiseGate([in[0]], { key: [in[1]], range: 1 / 0 })', [signal, silence], { outputs: 1 })
      expect(closed!.every((y) => y === 0)).toBe(true)
      const [open] = play('noiseGate([in[0]], { key: [0, in[1]], attack: 0 })', [signal, steady(1)], { outputs: 1 })
      expect([...open!]).toEqual([...signal])
    })

    test('stays finite with extreme options and levels, and never makes anything louder', () => {
      const input = noise(9600)
      input.fill(0, 5000, 7000)
      input[2000] = 3e38
      input[3000] = 1e-45
      const extremes = ['threshold', 'hysteresis', 'attack', 'hold', 'release', 'range'].flatMap((name) => ['0', '-5', '0.01', '1e12', '-1e12', '1 / 0', '-1 / 0'].map((value) => `${name}: ${value}`))
      for (const options of [...extremes, 'threshold: 1 / 0, hysteresis: 1 / 0', 'threshold: -1 / 0, hysteresis: -1 / 0', abrupt]) {
        const [output] = play(`noiseGate([in[0]], { ${options} })`, [input])
        expect(output!.every((y, i) => Math.abs(y) <= Math.abs(input[i]!))).toBe(true)
      }
      // Times of 0 or less are instant.
      expect(getGains('attack: -5, hold: -5, release: -5', input)).toEqual(getGains(`${instant}, hold: 0`, input))
      // Without a threshold it is always open, even in silence, and with one that nothing reaches it never opens.
      expect(getGains('attack: 0, threshold: -1 / 0', input).every((gain) => gain === 1)).toBe(true)
      expect(getGains('range: 1 / 0, threshold: 1 / 0', input).every((gain) => gain === 0)).toBe(true)
    })

    test('the options can move on every sample', () => {
      const moves = [noise(9600), noise(9600).reverse()]
      const [output] = play('noiseGate([in[0]], { threshold: -30 + 30 * in[1], hysteresis: 9 * in[1], attack: 300 * in[1], hold: 100 * in[1], release: 900 * in[1], range: 50 * in[1] })', moves, { outputs: 1 })
      output!.forEach((y, i) => expect(Math.abs(y)).toBeLessThanOrEqual(Math.abs(moves[0]![i]!)))
      // Options that move but stay the same are no different from fixed ones.
      expect(play('noiseGate([in[0]], { threshold: -40 + 0 * in[0], attack: 48 + 0 * in[0], hold: 2400 + 0 * in[0], release: 4800 + 0 * in[0], range: 80 + 0 * in[0] })', [moves[0]!])).toEqual(play('noiseGate([in[0]])', [moves[0]!]))
    })
  })

  describe('transients', () => {
    /** The gain in dB for a key. */
    const getChanges = (options: string, key: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
      play(`transients([in[1]], { key: [in[0]], ${options} })`, [key, steady(1, key.length)], { outputs: 1, sampleRate })[0]!.map(toDb)
    /** Hits of a tone, twice a second for 2 seconds, which fall by 60 dB per second. */
    const hits = (sampleRate = 48000, hz = 200) =>
      Float32Array.from({ length: 2 * sampleRate }, (_, i) => {
        const time = (i % (sampleRate / 2)) / sampleRate
        return toGain(-60 * time) * Math.cos(2 * Math.PI * hz * time)
      })
    const getPart = (difference: number) => difference ** 2 / (difference ** 2 + 16)

    test.each([44100, 48000, 96000])('gets to the amounts at each hit and in its tail at a sample rate of %d Hz', (sampleRate) => {
      const key = hits(sampleRate)
      const ms = sampleRate / 1000
      for (const amount of [24, 12, -6, -24]) {
        const [starts, tails] = [getChanges(`attack: ${amount}`, key, sampleRate), getChanges(`sustain: ${amount}`, key, sampleRate)]
        for (const hit of [0, 500, 1000, 1500]) {
          // From silence it is all of the amount, and over the end of the last hit nearly all.
          expect(starts[hit * ms]! / amount).toBeGreaterThan(0.97)
          expect(starts[Math.round((hit + 10) * ms)]! / amount).toBeGreaterThan(0.8)
          expect(starts[Math.round((hit + 100) * ms)]! / amount).toBeCloseTo(0, 9)
          expect(tails[hit * ms]! / amount).toBeCloseTo(0, 9)
          expect(tails[Math.round((hit + 20) * ms)]! / amount).toBeCloseTo(0, 9)
          expect(tails[Math.round((hit + 450) * ms)]! / amount).toBeGreaterThan(0.8)
        }
      }
    })

    test.each([44100, 48000, 96000])('goes by how far a level that rises in 30 ms is behind, at a sample rate of %d Hz', (sampleRate) => {
      const changes = getChanges('attack: 10', steady(0.5, sampleRate), sampleRate)
      for (const ms of [1, 5, 20, 40, 100]) {
        const count = Math.round((ms * sampleRate) / 1000)
        expect(changes[count - 1]!).toBeCloseTo(10 * getPart(-toDb(1 - Math.exp(-count / (0.03 * sampleRate)))), 9)
      }
    })

    test.each([44100, 48000, 96000])('goes by how fast a tail falls, at a sample rate of %d Hz', (sampleRate) => {
      for (const speed of [10, 20, 60]) {
        const key = Float32Array.from({ length: 2 * sampleRate }, (_, i) => toGain((-speed * i) / sampleRate))
        // The levels that fall in 200 and in 15 ms are behind by what the tail falls in these times.
        expect(getChanges('sustain: 10', key, sampleRate)[2 * sampleRate - 1]!).toBeCloseTo(10 * getPart(speed * 0.185), 2)
      }
    })

    test('does the same at any input level', () => {
      const options = 'attack: 12, sustain: -9'
      const changes = getChanges(options, hits())
      for (const level of [-80, -40, 20]) {
        const others = getChanges(options, hits().map((x) => x * toGain(level)))
        expect(Math.max(...others.map((change, i) => Math.abs(change - changes[i]!)))).toBeLessThan(0.01)
      }
    })

    test('leaves steady tones alone, whatever their pitch is', () => {
      for (const hz of [20, 25.3, 49.7, 100, 1000]) {
        const changes = getChanges('attack: 24, sustain: 24', sine(hz, 0.5, 96000)).subarray(48000)
        expect(Math.max(...changes.map(Math.abs))).toBeLessThan(0.001)
      }
    })

    test('hardly follows the waves of a low tone that fades out', () => {
      const key = Float32Array.from({ length: 24000 }, (_, i) => Math.exp(-i / 4800) * Math.sin((2 * Math.PI * 50 * i) / 48000))
      const changes = getChanges('sustain: 12', key)
      // It rises smoothly while the tone fades out, by little more than a tenth of a dB per ms.
      const slopes = changes.map((change, i) => change - (changes[i - 1] ?? change)).subarray(4800)
      expect(Math.min(...slopes)).toBeGreaterThan(-0.002 / 48)
      expect(Math.max(...slopes)).toBeLessThan(0.15 / 48)
    })

    test('does not turn up the noise after a tail for long', () => {
      const key = hits().map((x, i) => (i < 24000 ? x : 0) + 0.001 * Math.sin(i * i * 1.7))
      const changes = getChanges('sustain: 24', key)
      expect(Math.max(...changes.subarray(0, 24000))).toBeGreaterThan(20)
      expect(Math.max(...changes.subarray(24000 + 48000))).toBeLessThan(0.5)
    })

    test('never goes beyond the larger amount, which is limited to 24 dB', () => {
      const key = noise(48000).map((x, i) => x * toGain(-60 * Math.sin(i / 900) ** 2))
      for (const [attack, sustain] of [[24, 24], [6, 12], [-24, -24], [-6, -12], [24, -24]] as const) {
        const changes = getChanges(`attack: ${attack}, sustain: ${sustain}`, key)
        expect(Math.max(...changes)).toBeLessThanOrEqual(Math.max(attack, sustain, 0) + 1e-9)
        expect(Math.min(...changes)).toBeGreaterThanOrEqual(Math.min(attack, sustain, 0) - 1e-9)
      }
      expect(getChanges('attack: 99, sustain: -99', key)).toEqual(getChanges('attack: 24, sustain: -24', key))
      expect(getChanges('attack: 1 / 0, sustain: -1 / 0', key)).toEqual(getChanges('attack: 24, sustain: -24', key))
    })

    test('leaves the signal exactly as it is with amounts of 0, which are the defaults', () => {
      const input = hits()
      for (const options of ['{}', '{ attack: 0, sustain: 0 }', '{ attack: 0 * in[0], sustain: 0 * in[0] }']) expect([...play(`transients([in[0]], ${options})`, [input])[0]!]).toEqual([...input])
      expect(play('transients([in[0]], { attack: 6 })', [input])).toEqual(play('transients([in[0]], { attack: 6, sustain: 0, key: [in[0]] })', [input]))
    })

    test('gives all channels the gain of the loudest one', () => {
      const [left, right] = [hits(), noise(96000, 0.0001)]
      const options = '{ attack: 9, sustain: 9 }'
      const [a, b] = play(`transients([in[0], in[1]], ${options})`, [left, right])
      const [mono] = play(`transients([in[0]], ${options})`, [left])
      const gains = getChanges('attack: 9, sustain: 9', left).map(toGain)
      // Only where the left one is surely louder.
      for (let i = 0; i < 12000; i++) {
        expect(a![i]).toBe(mono![i]!)
        expect(b![i]).toBeCloseTo(right[i]! * gains[i]!, 12)
      }
      expect(play(`transients([in[1], in[0]], ${options})`, [left, right])).toEqual([b!, a!])
      for (const output of play(`transients([${Array(5).fill('in[0]').join(', ')}], ${options})`, [left], { outputs: 5 })) expect(output).toEqual(mono!)
    })

    test('listens only to the key', () => {
      const [output] = play('transients([in[0]], { attack: 12, sustain: 12, key: [in[1]] })', [hits(), steady(0, 96000)], { outputs: 1 })
      expect([...output!]).toEqual([...hits()])
    })

    test('stays finite with silence, extreme levels and options that move on every sample', () => {
      expect(play('transients([in[0]], { attack: 24, sustain: 24 })', [steady(0)])[0]!.every((y) => y === 0)).toBe(true)
      const input = noise(9600)
      input.fill(0, 5000, 7000)
      input[2000] = 3e38
      input[3000] = 1e-45
      const [output] = play('transients([in[0]], { attack: 50 * in[1], sustain: -50 * in[1] })', [input, noise(9600).reverse()], { outputs: 1 })
      expect(output!.every((y, i) => Math.abs(y) <= Math.abs(input[i]!) * toGain(24.001))).toBe(true)
    })

    test('recovers from an infinite level', () => {
      const key = hits()
      key[100] = Infinity
      const changes = getChanges('attack: 12, sustain: 12', key)
      expect(changes.every(Number.isFinite)).toBe(true)
      expect(changes[72000]!).toBeGreaterThan(10)
    })
  })

  describe('compressBands', () => {
    /** The same from splitBands and compress, with settings for each band. */
    function playByHand(settings: string[], { freqs = '[200, 2000]', signal = ['in[0]'], key = signal }: { freqs?: string; signal?: string[]; key?: string[] }, inputs: Float32Array<ArrayBuffer>[], sampleRate = 48000) {
      const split = (channels: string[]) => `[${channels.map((channel) => `splitBands(${channel}, freqs)`).join(', ')}]`
      const source = `const { splitBands } = useLib('std_filters'); const { compress } = useLib('std_dynamics'); const freqs = ${freqs};
        const x = ${split(signal)}; const k = ${split(key)};
        ${settings.map((options, i) => `const y${i} = compress(makeList(x.length, fn(c) => x[c][${i}]), { ${options ? `${options}, ` : ''}key: makeList(k.length, fn(c) => k[c][${i}]) });`).join('\n')}
        ${signal.map((_, c) => `let sum${c} = 0; ${settings.map((_, i) => `sum${c} += y${i}[${c}];`).join(' ')} out[${c}] = sum${c};`).join('\n')}`
      const { patch, diagnostics } = compile(source, standardLibs)
      expect(describeDiagnostics(source, diagnostics)).toEqual([])
      const { bytes, ...rest } = patch!
      return new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, inputs[0]!.length).process(inputs)
    }
    /** The untouched bands, added up. */
    const playSum = (input: Float32Array<ArrayBuffer>, freqs = '[200, 2000]', sampleRate = 48000) =>
      run(`const { splitBands } = useLib('std_filters'); let sum = 0; for (const band of splitBands(in[0], ${freqs})) sum += band; out[0] = sum;`, input, sampleRate)
    /** The level of a frequency in dB, for a signal with whole periods of it. */
    function getLevel(signal: Float64Array | Float32Array, hz: number, sampleRate = 48000): number {
      let [re, im] = [0, 0]
      signal.forEach((y, i) => {
        const angle = (2 * Math.PI * hz * i) / sampleRate
        re += y * Math.cos(angle)
        im += y * Math.sin(angle)
      })
      return toDb(Math.hypot(re, im))
    }
    const add = (...signals: Float32Array[]) => signals[0]!.map((_, i) => signals.reduce((sum, signal) => sum + signal[i]!, 0)) as Float32Array<ArrayBuffer>
    /** Only in the highest band, where it has the level 1, as a steady level has in the lowest. */
    const alternating = (length: number, gain = 1) => Float32Array.from({ length }, (_, i) => (i % 2 ? -gain : gain))
    const getErrors = (options: string) => {
      const source = `const { compressBands } = useLib('std_dynamics'); out[0] = compressBands([in[0]], { ${options} })[0];`
      const { patch, diagnostics } = compile(source, standardLibs)
      expect(patch).toBeNull()
      return describeDiagnostics(source, diagnostics).join()
    }

    test.each([44100, 48000, 96000])('has a flat sum while no band is reduced, and with a mix of 0, at a sample rate of %d Hz', (sampleRate) => {
      for (const freqs of ['[]', '[500]', '[200, 2000]', '[100, 800, 6000]', '[60, 250, 1000, 5000]']) {
        for (const [gain, options] of [[0.01, ''], [1, 'mix: 0'], [1, `bands: makeList(${freqs}.length + 1, fn(i) => ({ ratio: 1 })), mix: 0.5`]] as const) {
          const input = new Float32Array(sampleRate)
          input[0] = gain
          const [output] = play(`compressBands([in[0]], { freqs: ${freqs}, ${options} })`, [input], { sampleRate })
          expect(output).toEqual(playSum(input, freqs, sampleRate))
          for (const hz of [20, 60, 200, 450, 1000, 2000, 6000, 20000]) expect(getLevel(output!, hz, sampleRate)).toBeCloseTo(toDb(gain), 3)
        }
      }
    })

    test('has the defaults that the docs name, for any number of bands', () => {
      const input = noise(9600)
      const defaults: Record<string, [number, number, number][]> = {
        '[]': [[-21, 10, 100]],
        '[500]': [[-18, 20, 200], [-24, 5, 50]],
        '[200, 2000]': [[-18, 20, 200], [-21, 10, 100], [-24, 5, 50]],
        '[100, 500, 1000, 5000]': [[-18, 20, 200], [-19.5, 20 / Math.SQRT2, 200 / Math.SQRT2], [-21, 10, 100], [-22.5, 10 / Math.SQRT2, 100 / Math.SQRT2], [-24, 5, 50]],
      }
      for (const [freqs, bands] of Object.entries(defaults)) {
        const settings = bands.map(([threshold, attack, release]) => `threshold: ${threshold}, ratio: 2, knee: 6, attack: ${attack * 48}, release: ${release * 48}`)
        const [output] = play(`compressBands([in[0]], { freqs: ${freqs} })`, [input])
        const [expected] = playByHand(settings, { freqs }, [input])
        output!.forEach((y, i) => expect(y).toBeCloseTo(expected![i]!, 12))
      }
      expect(play('compressBands([in[0]])', [input])).toEqual(play('compressBands([in[0]], { freqs: [200, 2000], bands: [{}, {}, {}], makeup: 0, mix: 1 })', [input]))
    })

    test('takes settings for each band, and the defaults for those left out', () => {
      const input = noise(9600)
      const [output] = play('compressBands([in[0]], { bands: [{ threshold: -30, ratio: 4 }, {}, { knee: 0, attack: 48, release: 960, makeup: 3 }] })', [input])
      const settings = [
        'threshold: -30, ratio: 4, attack: 960, release: 9600',
        'threshold: -21, ratio: 2, attack: 480, release: 4800',
        'threshold: -24, ratio: 2, knee: 0, attack: 48, release: 960, makeup: 3',
      ]
      expect(output).toEqual(playByHand(settings, {}, [input])[0]!)
    })

    test('follows the curve in the lowest and in the highest band', () => {
      for (const level of [-40, -26, -24, -20, -12, 0]) {
        const bands = 'bands: [{ threshold: -24, ratio: 4 }, {}, { threshold: -15, ratio: 3, knee: 12 }]'
        const [low, high] = [steady(toGain(level), 96000), alternating(96000, toGain(level))].map((input) => play(`compressBands([in[0]], { ${bands} })`, [input])[0]!.at(-1)!)
        expect(toDb(Math.abs(low!))).toBeCloseTo(getCurve(level, -24, 4, 6), 3)
        expect(toDb(Math.abs(high!))).toBeCloseTo(getCurve(level, -15, 3, 12), 3)
      }
    })

    test.each([44100, 48000, 96000])('goes 63%% of the way in the times of the band at a sample rate of %d Hz', (sampleRate) => {
      const second = sampleRate
      const [attack, release] = [50, 100]
      for (const place of [0, 1]) {
        // The threshold moves instead of the level, because the crossover would round off a step.
        const input = place ? alternating(3 * second) : steady(1, 3 * second)
        const isLow = input.map((_, i) => (i >= second && i < 2 * second ? 1 : 0)) as Float32Array<ArrayBuffer>
        const settings = `{ threshold: in[1] ? -16 : 0, ratio: 4, knee: 0, attack: msToSamples(${attack}), release: msToSamples(${release}) }`
        const [output] = play(`compressBands([in[0]], { freqs: [5000], bands: [${place ? `{}, ${settings}` : `${settings}, {}`}] })`, [input, isLow], { outputs: 1, sampleRate })
        const reductions = output!.map((y) => -toDb(Math.abs(y)))
        // 12 dB in the end. The first sample is already one step on the way.
        expect(reductions[second - 1]!).toBeCloseTo(0, 3)
        expect(reductions[2 * second - 1]!).toBeCloseTo(12, 3)
        for (const count of [1, 2, 3]) {
          expect(reductions[second + Math.round((attack * sampleRate) / 1000) * count - 1]!).toBeCloseTo(12 * (1 - Math.exp(-count)), 1)
          expect(reductions[2 * second + Math.round((release * sampleRate) / 1000) * count - 1]!).toBeCloseTo(12 * Math.exp(-count), 1)
        }
      }
    })

    test('a loud tone in one band leaves the others alone', () => {
      // None is an overtone of another one, because the loud one is distorted a little.
      const tones = [40, 650, 12010]
      for (const loud of tones) {
        const input = add(...tones.map((hz) => sine(hz, hz === loud ? 1 : 0.01, 96000)))
        const untouched = playSum(input).subarray(48000)
        const output = play('compressBands([in[0]])', [input])[0]!.subarray(48000)
        const whole = play('compress([in[0]])', [input])[0]!.subarray(48000)
        for (const hz of tones) {
          const change = getLevel(output, hz) - getLevel(untouched, hz)
          if (hz === loud) expect(change).toBeLessThan(-7)
          // The slopes of the bands let up to 1% of a tone into the next one, where it is turned down too.
          else expect(Math.abs(change)).toBeLessThan(0.1)
          // A single compressor turns all of them down.
          expect(getLevel(whole, hz) - getLevel(input.subarray(48000), hz)).toBeLessThan(-10)
        }
      }
    })

    test('links the channels within each band, for lists of any length', () => {
      const [left, right] = [noise(4800), noise(4800, 0.1).reverse()]
      const settings = [[-18, 960, 9600], [-21, 480, 4800], [-24, 240, 2400]].map(([threshold, attack, release]) => `threshold: ${threshold}, ratio: 2, attack: ${attack}, release: ${release}`)
      const both = play('compressBands([in[0], in[1]])', [left, right])
      expect(both).toEqual(playByHand(settings, { signal: ['in[0]', 'in[1]'] }, [left, right]))
      const [mono] = play('compressBands([in[0]])', [left])
      for (const count of [2, 3]) {
        for (const output of play(`compressBands([${Array(count).fill('in[0]').join(', ')}])`, [left], { outputs: count })) expect(output).toEqual(mono!)
      }
      // The loud lows of one side only turn down the lows of the other one.
      const inputs = [sine(40, 1, 96000), add(sine(40, 0.01, 96000), sine(12000, 0.01, 96000))]
      const output = play('compressBands([in[0], in[1]])', inputs)[1]!.subarray(48000)
      const untouched = playSum(inputs[1]!).subarray(48000)
      expect(getLevel(output, 40) - getLevel(untouched, 40)).toBeLessThan(-7)
      expect(Math.abs(getLevel(output, 12000) - getLevel(untouched, 12000))).toBeLessThan(0.02)
    })

    test('listens to the same band of the key', () => {
      const [signal, silence, key] = [noise(4800), steady(0), noise(4800).reverse()]
      expect(play('compressBands([in[0]], { key: [in[1]] })', [signal, silence], { outputs: 1 })[0]!).toEqual(playSum(signal))
      // It can have another number of channels.
      const settings = [[-18, 960, 9600], [-21, 480, 4800], [-24, 240, 2400]].map(([threshold, attack, release]) => `threshold: ${threshold}, ratio: 2, attack: ${attack}, release: ${release}`)
      expect(play('compressBands([in[0], in[1]], { key: [in[2]] })', [signal, silence, key], { outputs: 2 })).toEqual(
        playByHand(settings, { signal: ['in[0]', 'in[1]'], key: ['in[2]'] }, [signal, silence, key]).slice(0, 2),
      )
      // The signal as its own key is no different from none.
      expect(play('compressBands([in[0]], { key: [in[0]] })', [signal])).toEqual(play('compressBands([in[0]])', [signal]))
    })

    test('splits nothing twice without a key', () => {
      const getSize = (options: string) => compile(`const { compressBands } = useLib('std_dynamics'); out[0] = compressBands([in[0]]${options})[0];`, standardLibs).patch!.bytes.length
      expect(getSize('')).toBeLessThan(getSize(', { key: [in[0]] }') * 0.8)
    })

    test('adds the makeup of a band and that of all, only for the compressed signal', () => {
      const input = noise(4800)
      const [plain] = play('compressBands([in[0]])', [input])
      const [louder] = play('compressBands([in[0]], { makeup: 6 })', [input])
      louder!.forEach((y, i) => expect(y).toBeCloseTo(plain![i]! * toGain(6), 12))
      const [sum] = play('compressBands([in[0]], { makeup: 6, bands: [{}, { makeup: -2 }, { makeup: 3 }] })', [input])
      const [each] = play('compressBands([in[0]], { bands: [{ makeup: 6 }, { makeup: 4 }, { makeup: 9 }] })', [input])
      expect(sum).toEqual(each!)
      expect(play('compressBands([in[0]], { makeup: 6, mix: 0 })', [input])[0]!).toEqual(playSum(input))
    })

    test('mix goes from the untouched bands to the compressed ones', () => {
      const input = noise(4800)
      const dry = playSum(input)
      const [wet] = play('compressBands([in[0]])', [input])
      for (const mix of [-1, 0, 0.25, 0.5, 1, 2]) {
        const amount = Math.min(Math.max(mix, 0), 1)
        const [output] = play(`compressBands([in[0]], { mix: ${mix} })`, [input])
        output!.forEach((y, i) => expect(y).toBeCloseTo(dry[i]! + (wet![i]! - dry[i]!) * amount, 12))
      }
    })

    test('settings that do not fit are errors', () => {
      expect(getErrors('bands: [{}, {}]')).toContain('"bands" has 2 items')
      expect(getErrors('bands: [{}, {}, {}, {}]')).toContain('"signals" has 3 items')
      expect(getErrors('freqs: [500], bands: [{}, {}, {}]')).toContain('"signals" has 2 items')
      expect(getErrors('bands: [{ treshold: -30 }, {}, {}]')).toContain('has no option "treshold"')
      expect(getErrors('bands: [{ mix: 0.5 }, {}, {}]')).toContain('has no option "mix"')
      expect(getErrors('threshold: -30')).toContain('has no option "threshold"')
    })

    test('silence stays silent, and the gain is back after it', () => {
      expect(play('compressBands([in[0]])', [steady(0)])[0]!.every((y) => y === 0)).toBe(true)
      const input = new Float32Array(240000)
      input.fill(1, 0, 4800)
      input[192000] = 0.01
      const click = new Float32Array(48000)
      click[0] = 0.01
      const [output] = play('compressBands([in[0]])', [input])
      const expected = playSum(click)
      output!.subarray(192000).forEach((y, i) => expect(y).toBeCloseTo(expected[i]!, 9))
    })

    test('stays finite with extreme options and levels', () => {
      const input = noise(4800)
      input.fill(0, 1000, 1100)
      input[2000] = 3e38
      input[3000] = 1e-45
      const settings = [
        'threshold: -1 / 0', 'threshold: 1 / 0', 'ratio: 0', 'ratio: -3', 'ratio: 1 / 0', 'knee: -5', 'knee: 1 / 0', 'attack: 0', 'attack: -5', 'attack: 1 / 0',
        'release: 0', 'release: -5', 'release: 1 / 0', 'attack: 0, release: 0', 'makeup: 1e9', 'makeup: -1e9',
      ].map((options) => `bands: [{ ${options} }, { ${options} }, { ${options} }]`)
      for (const options of [...settings, 'makeup: 1e9', 'makeup: -1e9', 'mix: 1e9', 'mix: -1e9', 'freqs: [0, 1e9]', 'freqs: [-100, 0]', 'freqs: [2000, 200]', 'key: [0]']) {
        expect(play(`compressBands([in[0]], { ${options} })`, [input])[0]!.every(Number.isFinite)).toBe(true)
      }
    })

    test('the options can move on every sample', () => {
      const moves = [noise(9600), noise(9600).reverse()]
      const band = '{ threshold: -30 + 30 * in[1], ratio: 3 + 3 * in[1], knee: 9 * in[1], attack: 300 * in[1], release: 900 * in[1], makeup: 6 * in[1] }'
      const [output] = play(`compressBands([in[0]], { freqs: [300 + 200 * in[1], 3000 + 2000 * in[1]], bands: [${band}, ${band}, ${band}], makeup: 6 * in[1], mix: in[1] })`, moves, { outputs: 1 })
      expect(output!.every((y) => Math.abs(y) < 20)).toBe(true)
      // Options that move but stay the same are no different from fixed ones.
      const still = '{ attack: 480 + 0 * in[0], release: 4800 + 0 * in[0] }'
      expect(play(`compressBands([in[0]], { freqs: [200 + 0 * in[0], 2000 + 0 * in[0]], bands: [${still}, ${still}, ${still}] })`, [moves[0]!])).toEqual(
        play('compressBands([in[0]], { bands: makeList(3, fn(i) => ({ attack: 480, release: 4800 })) })', [moves[0]!]),
      )
    })
  })

  describe('followLevel', () => {
    test.each([44100, 48000, 96000])('goes 63%% of the way in the attack and in the release at a sample rate of %d Hz', (sampleRate) => {
      const input = Float32Array.from({ length: 2 * sampleRate }, (_, i) => (i < sampleRate ? -0.5 : 0))
      const levels = follow('attack: msToSamples(10), release: msToSamples(100)', input, sampleRate)
      expect(levels[sampleRate / 100 - 1]!).toBeCloseTo(0.5 * (1 - Math.exp(-1)), 9)
      expect(levels[sampleRate - 1]!).toBeCloseTo(0.5, 9)
      expect(levels[sampleRate + sampleRate / 10 - 1]!).toBeCloseTo(0.5 * Math.exp(-1), 9)
    })

    test('gives the peak level of a tone, whatever its pitch is', () => {
      for (const hz of [100, 440, 3000]) {
        const levels = follow('', sine(hz, 0.5)).subarray(24000)
        expect(Math.min(...levels)).toBeGreaterThan(0.5 * 0.93)
        expect(Math.max(...levels)).toBeLessThanOrEqual(0.5)
      }
    })

    test('has the defaults that the docs name, and takes the loudest channel', () => {
      const input = noise(4800)
      expect(follow('', input)).toEqual(follow('attack: 240, release: 4800', input))
      expect(run("const { followLevel } = useLib('std_dynamics'); out[0] = followLevel([in[0] * 0.3, 0, -in[0]]);", input)).toEqual(follow('', input))
    })

    test('is the level itself without times, and exactly 0 after a long silence', () => {
      const input = noise(4800)
      expect([...follow('attack: 0, release: -1', input)]).toEqual([...input].map(Math.abs))
      const gap = steady(0, 96000)
      gap[0] = 1
      const levels = follow('attack: 5, release: 100', gap)
      expect(levels[95999]).toBe(0)
      expect(levels.every((level) => level >= 0 && level <= 1)).toBe(true)
    })
  })
})

describe('env', () => {
  const use = (name: string) => `const { ${name} } = useLib('std_env');`
  const play = (call: string, input: number[]) => [...run(`${use(call.slice(0, call.indexOf('(')))} out[0] = ${call};`, new Float32Array(input))]
  /** A trigger on each of the given samples. */
  const trigsAt = (length: number, ...places: number[]) => Array.from({ length }, (_, i) => Number(places.includes(i)))

  function expectClose(values: number[], expected: number[]): void {
    expect(values.length).toBe(expected.length)
    for (const [i, value] of values.entries()) expect(value).toBeCloseTo(expected[i]!, 9)
  }

  test('ad rises to 1 and falls to 0, from the sample of the trigger on', () => {
    expectClose(play('ad(in[0], { attack: 4, decay: 2, bend: 0 })', trigsAt(10, 1)), [0, 0, 0.25, 0.5, 0.75, 1, 0.5, 0, 0, 0])
    expectClose(play('ad(in[0], { attack: 2.5, decay: 2, bend: 0 })', trigsAt(7, 0)), [0, 0.4, 0.8, 0.75, 0.25, 0, 0])
  })

  test('ad has the shape of segments with a curve', () => {
    const source = (bend: string, amount: number) => `${use('ad')} const timer = createTimer(); timer.restart(in[0]);
      const last = createZbuf(); last.write(ad(in[0], { attack: 480, decay: 9600${bend} }));
      out[0] = last.read() - segments(timer.read(), 0, 480, 1, 9600, curve(0, ${amount}));`
    for (const [bend, amount] of [['', 4], [', bend: 4', 4], [', bend: -3', -3]] as const) {
      const difference = run(source(bend, amount), new Float32Array(trigsAt(12000, 100)))
      expect(difference.every((value) => Math.abs(value) < 1e-9)).toBe(true)
    }
  })

  test('ad is exactly 0 before the first trigger and after the end, and reaches 1', () => {
    for (const [attack, decay] of [[3, 7], [49, 1000], [143.3, 4800.7], [4800, 9600]] as const) {
      const values = play(`ad(in[0], { attack: ${attack}, decay: ${decay} })`, trigsAt(16000, 10))
      const end = 10 + Math.ceil(attack + decay)
      expect(values.slice(0, 11).every((value) => value === 0)).toBe(true)
      expect(values.slice(11, end).every((value) => value > 0 && value <= 1)).toBe(true)
      expect(values.slice(end).every((value) => value === 0)).toBe(true)
      if (Number.isInteger(attack)) expect(values[10 + attack]).toBeCloseTo(1, 9)
    }
  })

  test('ad starts from the level reached so far, during the attack and the decay', () => {
    const call = 'ad(in[0], { attack: 4, decay: 4, bend: 0 })'
    expectClose(play(call, trigsAt(12, 0, 3)), [0, 0.25, 0.5, 0.5, 0.625, 0.75, 0.875, 1, 0.75, 0.5, 0.25, 0])
    expectClose(play(call, trigsAt(12, 0, 7)), [0, 0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.5, 0.625, 0.75, 0.875, 1])
  })

  test('ad takes a gate as one trigger, when it opens', () => {
    const call = 'ad(in[0], { attack: 2, decay: 2, bend: 0 })'
    expectClose(play(call, [1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 0]), [0, 0.5, 1, 0.5, 0, 0, 0, 0, 0, 0.5, 1])
  })

  test('ad takes lengths of 0 or below as a jump', () => {
    for (const none of [0, -5]) {
      expectClose(play(`ad(in[0], { attack: ${none}, decay: 2, bend: 0 })`, trigsAt(5, 1)), [0, 1, 0.5, 0, 0])
      expectClose(play(`ad(in[0], { attack: 2, decay: ${none}, bend: 0 })`, trigsAt(5, 1)), [0, 0, 0.5, 0, 0])
      for (const loop of [0, 1]) expect(play(`ad(in[0], { attack: ${none}, decay: ${none}, loop: ${loop} })`, trigsAt(5, 1))).toEqual([0, 0, 0, 0, 0])
    }
  })

  test('ad loops from the start, without a trigger', () => {
    const loop = (attack: number, decay: number) => play(`ad(0, { attack: ${attack}, decay: ${decay}, bend: 0, loop: 1 })`, trigsAt(9))
    expectClose(loop(2, 2), [0, 0.5, 1, 0.5, 0, 0.5, 1, 0.5, 0])
    expectClose(loop(0, 2), [1, 0.5, 1, 0.5, 1, 0.5, 1, 0.5, 1])
    expectClose(loop(2, 0), [0, 0.5, 0, 0.5, 0, 0.5, 0, 0.5, 0])
  })

  test('a loop of ad keeps its length, also if that is a fraction', () => {
    const [attack, decay] = [10.3, 40.45]
    const values = play(`ad(0, { attack: ${attack}, decay: ${decay}, bend: 0, loop: 1 })`, trigsAt(48000))
    const expected = values.map((_, i) => {
      const time = i % (attack + decay)
      return time < attack ? time / attack : 1 - (time - attack) / decay
    })
    // Close to the ends, rounding decides on which side a sample is. The level is almost the same there.
    expect(values.every((value, i) => Math.abs(value - expected[i]!) < 1e-4)).toBe(true)
  })

  test('a loop of ad stays within 0 and 1 if it is shorter than a sample', () => {
    const values = play('ad(in[0], { attack: 0.3, decay: 0.2, loop: 1 })', trigsAt(100, 50))
    expect(values.every((value) => value >= 0 && value <= 1)).toBe(true)
  })

  test('a trigger restarts a loop of ad from its level, and later rounds start at 0', () => {
    const values = play('ad(in[0], { attack: 4, decay: 2, bend: 0, loop: 1 })', trigsAt(12, 3))
    expectClose(values, [0, 0.25, 0.5, 0.5, 0.625, 0.75, 0.875, 1, 0.5, 0, 0.25, 0.5])
  })

  test('ad finishes its round when the loop is switched off, and starts when it is switched on', () => {
    const values = play('ad(0, { attack: 2, decay: 2, bend: 0, loop: in[0] })', [0, 0, 1, 0, 0, 0, 0, 0, 1, 1])
    expectClose(values, [0, 0, 0, 0.5, 1, 0.5, 0, 0, 0, 0.5])
  })

  test('ad goes on from the same place in the shape when a length changes', () => {
    // The decay gets four times as long in the middle, and then the attack changes, which is over.
    const values = play('ad(in[0] == 1, { attack: in[0] == 3 ? 100 : 2, decay: in[0] >= 2 ? 8 : 2, bend: 0 })', [1, 0, 0, 0, 2, 2, 3, 3, 3])
    expectClose(values, [0, 0.5, 1, 0.5, 0.375, 0.25, 0.125, 0, 0])
    // Within the attack, whose last half sample leaves another half for the decay.
    expectClose(play('ad(in[0] == 1, { attack: in[0] == 2 ? 8 : 2, decay: 2, bend: 0 })', [1, 0, 2, 2, 0, 0]), [0, 0.5, 0.625, 0.75, 0.75, 0.25])
  })

  test('ad does not come back after its end when a length grows', () => {
    const values = play('ad(in[0] == 1, { attack: 1, decay: in[0] == 2 ? 1000 : 2 })', [1, 0, 0, 0, 2, 2, 2])
    expect(values.slice(3)).toEqual([0, 0, 0, 0])
  })

  test('ad has a curve for the attack too, which is a straight line without one', () => {
    const source = (name: string, amount: number) => `${use(name)} const timer = createTimer(); timer.restart(in[0]);
      const last = createZbuf(); last.write(${name}(in[0], { attack: 4800, decay: 480, attackBend: ${amount} })${name === 'ad' ? '' : '.level'});
      out[0] = last.read() - segments(timer.read(), 0, 4800, curve(1, ${amount}), 480, curve(0, 4));`
    for (const name of ['ad', 'adWithEnd']) {
      for (const amount of [4, 0, -3]) {
        const difference = run(source(name, amount), new Float32Array(trigsAt(6000, 100)))
        expect(difference.every((value) => Math.abs(value) < 1e-9), `${name} ${amount}`).toBe(true)
      }
    }
  })

  /** What the end gives, and a check that the level is that of ad. */
  const findEnds = (options: string, input: number[]) => {
    const values = (name: string, member = '') => [...run(`${use(name)} out[0] = ${name}(in[0] == 1, { ${options} })${member};`, new Float32Array(input))]
    expect(values('adWithEnd', '.level')).toEqual(values('ad'))
    return values('adWithEnd', '.end')
  }

  test('adWithEnd has the level of ad, and a trigger on the first sample at 0', () => {
    expect(findEnds('attack: 2, decay: 2', trigsAt(12, 1))).toEqual(trigsAt(12, 5))
    expect(findEnds('attack: 2.5, decay: 2', trigsAt(12, 1))).toEqual(trigsAt(12, 6))
    // One that starts again before its end gives none, also on the very sample on which it would end.
    expect(findEnds('attack: 2, decay: 2', trigsAt(12, 1, 4))).toEqual(trigsAt(12, 8))
    expect(findEnds('attack: 2, decay: 2', trigsAt(12, 1, 5))).toEqual(trigsAt(12, 9))
  })

  test('adWithEnd gives a trigger after each round of a loop, and after the last one', () => {
    expect(findEnds('attack: 2, decay: 2, loop: 1', trigsAt(13))).toEqual(trigsAt(13, 4, 8, 12))
    // On from the third sample up to the fourth.
    expect(findEnds('attack: 2, decay: 2, loop: in[0] == 2', [0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toEqual(trigsAt(12, 6))
  })

  /** A gate that is open from one sample up to another. */
  const gateAt = (length: number, from: number, to: number) => Array.from({ length }, (_, i) => Number(i >= from && i < to))

  test('ar rises to 1, stays there and falls to 0, from the samples on which the gate changes', () => {
    expectClose(play('ar(in[0], { attack: 4, release: 2, bend: 0 })', gateAt(12, 1, 8)), [0, 0, 0.25, 0.5, 0.75, 1, 1, 1, 1, 0.5, 0, 0])
    expectClose(play('ar(in[0], { attack: 2.5, release: 2.5, bend: 0 })', gateAt(9, 0, 4)), [0, 0.4, 0.8, 1, 1, 0.6, 0.2, 0, 0])
  })

  test('adsr falls to the sustain level and stays there until the gate closes', () => {
    const call = (attack: number) => `adsr(in[0], { attack: ${attack}, decay: 2, sustain: 0.6, release: 3, bend: 0 })`
    expectClose(play(call(2), gateAt(12, 1, 7)), [0, 0, 0.5, 1, 0.8, 0.6, 0.6, 0.6, 0.4, 0.2, 0, 0])
    // The decay gets the rest of the sample in which the attack ends.
    expectClose(play(call(1.5), gateAt(6, 0, 6)), [0, 2 / 3, 0.9, 0.7, 0.6, 0.6])
  })

  test('adsr has the shape of segments with a curve, in the decay and the release', () => {
    const source = (bend: string, amount: number) => `${use('adsr')}
      const opened = createTimer(); opened.restart(in[0]); const closed = createTimer(); closed.restart(!in[0]);
      const last = createZbuf(); last.write(adsr(in[0], { attack: 480, decay: 2400, sustain: 0.3, release: 4800${bend} }));
      out[0] = last.read() - (opened.read() < closed.read()
        ? segments(opened.read(), 0, 480, 1, 2400, curve(0.3, ${amount}))
        : segments(closed.read(), 0.3, 4800, curve(0, ${amount})));`
    for (const [bend, amount] of [['', 4], [', bend: 4', 4], [', bend: -3', -3]] as const) {
      // Before the gate opens for the first time, the timers give a release that adsr does not have.
      const difference = run(source(bend, amount), new Float32Array(gateAt(12000, 100, 6000))).slice(101)
      expect(difference.every((value) => Math.abs(value) < 1e-9)).toBe(true)
    }
  })

  test('ar bends the release by 4 if bend is left out', () => {
    const call = (bend: string) => play(`ar(in[0], { attack: 5, release: 50${bend} })`, gateAt(80, 0, 20))
    expect(call('')).toEqual(call(', bend: 4'))
    expect(call('')).not.toEqual(call(', bend: 3'))
  })

  test('ar and adsr are exactly 0 before the gate and after the release', () => {
    for (const [attack, release] of [[3, 7], [49, 1000], [143.3, 4800.7]] as const) {
      for (const call of [`ar(in[0], { attack: ${attack}, release: ${release} })`, `adsr(in[0], { attack: ${attack}, decay: 99.9, sustain: 0.7, release: ${release} })`]) {
        const values = play(call, gateAt(8000, 10, 1000))
        const end = 1000 + Math.ceil(release)
        expect(values.slice(0, 11).every((value) => value === 0)).toBe(true)
        expect(values.slice(11, end).every((value) => value > 0 && value <= 1)).toBe(true)
        expect(values[999]).toBe(call.startsWith('ar') ? 1 : 0.7)
        expect(values.slice(end).every((value) => value === 0)).toBe(true)
      }
    }
  })

  test('a gate that closes during the attack or the decay releases from the level reached so far', () => {
    const call = 'adsr(in[0], { attack: 4, decay: 4, sustain: 0.2, release: 2, bend: 0 })'
    expectClose(play(call, gateAt(7, 0, 3)), [0, 0.25, 0.5, 0.5, 0.25, 0, 0])
    expectClose(play(call, gateAt(10, 0, 7)), [0, 0.25, 0.5, 0.75, 1, 0.8, 0.6, 0.6, 0.3, 0])
    expectClose(play('ar(in[0], { attack: 4, release: 2, bend: 0 })', gateAt(7, 0, 3)), [0, 0.25, 0.5, 0.5, 0.25, 0, 0])
  })

  test('a gate that opens during the release starts the attack from the level reached so far', () => {
    const gate = [1, 1, 1, 0, 0, 0, 1, 1, 1, 1, 1, 1]
    expectClose(play('ar(in[0], { attack: 2, release: 4, bend: 0 })', gate), [0, 0.5, 1, 1, 0.75, 0.5, 0.5, 0.75, 1, 1, 1, 1])
    expectClose(play('adsr(in[0], { attack: 2, decay: 2, sustain: 0.4, release: 4, bend: 0 })', gate), [0, 0.5, 1, 1, 0.75, 0.5, 0.5, 0.75, 1, 0.7, 0.4, 0.4])
  })

  test('a gate of one sample only releases from where the attack got to', () => {
    expect(play('ar(in[0], { attack: 4, release: 4 })', trigsAt(6, 1))).toEqual([0, 0, 0, 0, 0, 0])
    expectClose(play('ar(in[0], { attack: 0, release: 2, bend: 0 })', trigsAt(6, 1)), [0, 1, 1, 0.5, 0, 0])
    // During a release, it starts that again, from the level reached so far.
    expectClose(play('ar(in[0], { attack: 4, release: 4, bend: 0 })', [1, 1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0]), [0, 0.25, 0.5, 0.75, 1, 1, 0.75, 0.75, 0.75, 0.5625, 0.375, 0.1875, 0])
  })

  test('any level other than 0 keeps the gate open', () => {
    expectClose(play('ar(in[0], { attack: 2, release: 2, bend: 0 })', [0.5, 2, -1, 3, 0, 0, 0]), [0, 0.5, 1, 1, 1, 0.5, 0])
  })

  test('adsr takes a sustain of 0 and 1', () => {
    const call = (sustain: number) => play(`adsr(in[0], { attack: 2, decay: 2, sustain: ${sustain}, release: 2, bend: 0 })`, gateAt(9, 0, 6))
    expectClose(call(0), [0, 0.5, 1, 0.5, 0, 0, 0, 0, 0])
    expect(call(0).slice(4)).toEqual([0, 0, 0, 0, 0])
    expectClose(call(1), [0, 0.5, 1, 1, 1, 1, 1, 0.5, 0])
  })

  test('adsr follows a sustain that moves at once, but not during the release', () => {
    // The input is the sustain level while the gate is open, and the release starts from the last one.
    const call = 'adsr(in[0] < 2, { attack: 1, decay: 2, sustain: in[0], release: 2, bend: 0 })'
    expectClose(play(call, [0.5, 0.5, 0.5, 0.25, 0.75, 0.5, 2, 3, 4]), [0, 1, 0.75, 0.25, 0.75, 0.5, 0.5, 0.25, 0])
  })

  test('ar and adsr take lengths of 0 or below as a jump', () => {
    for (const none of [0, -5]) {
      expect(play(`ar(in[0], { attack: ${none}, release: ${none} })`, gateAt(5, 1, 3))).toEqual([0, 1, 1, 0, 0])
      const adsr = (attack: number, decay: number, release: number) =>
        play(`adsr(in[0], { attack: ${attack}, decay: ${decay}, sustain: 0.5, release: ${release}, bend: 0 })`, gateAt(8, 1, 5))
      expectClose(adsr(none, 2, 2), [0, 1, 0.75, 0.5, 0.5, 0.5, 0.25, 0])
      expectClose(adsr(2, none, 2), [0, 0, 0.5, 0.5, 0.5, 0.5, 0.25, 0])
      expectClose(adsr(2, 2, none), [0, 0, 0.5, 1, 0.75, 0, 0, 0])
      expectClose(adsr(none, none, none), [0, 0.5, 0.5, 0.5, 0.5, 0, 0, 0])
    }
  })

  test('adsr goes on from the same place in the shape when a length changes', () => {
    // From 2 on, all of the lengths are four times as long. The gate is open at 0 and 2.
    const call = 'adsr(in[0] == 0 || in[0] == 2, { attack: in[0] >= 2 ? 8 : 2, decay: in[0] >= 2 ? 8 : 2, sustain: 0.5, release: in[0] >= 2 ? 8 : 2, bend: 0 })'
    expectClose(play(call, [0, 0, 2, 2, 0, 0, 0]), [0, 0.5, 0.625, 0.75, 0.875, 0.625, 0.5])
    expectClose(play(call, [0, 0, 0, 0, 2, 2, 2]), [0, 0.5, 1, 0.75, 0.6875, 0.625, 0.5625])
    expectClose(play(call, [0, 0, 0, 0, 0, 1, 1, 3, 3, 1, 1]), [0, 0.5, 1, 0.75, 0.5, 0.5, 0.25, 0.1875, 0.125, 0, 0])
  })

  test('ar and adsr do not come back after the release when it grows', () => {
    for (const call of ['ar(in[0] == 1, { attack: 1,', 'adsr(in[0] == 1, { attack: 1, decay: 1, sustain: 0.5,']) {
      const values = play(`${call} release: in[0] == 2 ? 1000 : 2 })`, [1, 1, 1, 1, 0, 0, 0, 2, 2, 2])
      expect(values.slice(6)).toEqual([0, 0, 0, 0])
    }
  })

  test('curvePosition goes from 0 to 1 once the gate opens, and is 1 before and after', () => {
    expectClose(play('curvePosition(in[0], { length: 4 })', gateAt(8, 1, 8)), [1, 0, 0.25, 0.5, 0.75, 1, 1, 1])
    expectClose(play('curvePosition(in[0], { length: 2.5 })', gateAt(5, 0, 5)), [0, 0.4, 0.8, 1, 1])
    for (const length of [3, 7, 49, 143.3, 4800.7]) {
      const values = play(`curvePosition(in[0], { length: ${length} })`, trigsAt(6000, 10))
      const end = 10 + Math.ceil(length)
      expect(values.slice(0, 10).every((value) => value === 1)).toBe(true)
      expect(values[10]).toBe(0)
      expect(values.slice(10, end).every((value) => value >= 0 && value < 1)).toBe(true)
      expect(values.slice(end).every((value) => value === 1)).toBe(true)
    }
  })

  test('a curve that ends at 0 is exactly 0 before the gate and after the end', () => {
    const values = [...run(`${use('curvePosition')} const shape = createParamCurve(0, 1, [[0, 0.5], [0.3, 1], [1, 0, 4]]);
      out[0] = shape.read(curvePosition(in[0], { length: 49, loopEnd: 0.3 }));`, new Float32Array(gateAt(200, 10, 100)))]
    expect(values.slice(0, 10).every((value) => value === 0)).toBe(true)
    expect(values.slice(10, 134).every((value) => value > 0)).toBe(true)
    expect(values.slice(136).every((value) => value === 0)).toBe(true)
  })

  test('curvePosition holds at the end of a loop without a size until the gate closes', () => {
    const expected = [0, 0.25, 0.5, 0.5, 0.5, 0.5, 0.75, 1, 1]
    expectClose(play('curvePosition(in[0], { length: 4, loopEnd: 0.5 })', gateAt(9, 0, 5)), expected)
    expectClose(play('curvePosition(in[0], { length: 4, loopStart: 0.5, loopEnd: 0.5 })', gateAt(9, 0, 5)), expected)
    // A start beyond the end counts as the end.
    expectClose(play('curvePosition(in[0], { length: 4, loopStart: 0.75, loopEnd: 0.5 })', gateAt(9, 0, 5)), expected)
    // The hold has exactly its position, also if the steps do not add up to it.
    expect(play('curvePosition(in[0], { length: 7.3, loopEnd: 0.3 })', gateAt(9, 0, 9)).slice(3)).toEqual([0.3, 0.3, 0.3, 0.3, 0.3, 0.3])
  })

  test('curvePosition goes round in the loop, and on from where it is once the gate closes', () => {
    const call = 'curvePosition(in[0], { length: 8, loopStart: 0.25, loopEnd: 0.75 })'
    expectClose(play(call, gateAt(17, 0, 12)), [0, 1, 2, 3, 4, 5, 2, 3, 4, 5, 2, 3, 4, 5, 6, 7, 8].map((step) => step / 8))
    // Without an end, the loop ends at 1.
    expectClose(play('curvePosition(in[0], { length: 4, loopStart: 0.5 })', gateAt(9, 0, 7)), [0, 0.25, 0.5, 0.75, 0.5, 0.75, 0.5, 0.75, 1])
    // The whole curve, for as long as the gate is open.
    expectClose(play('curvePosition(in[0], { length: 4, loopStart: 0 })', gateAt(12, 0, 9)), [0, 0.25, 0.5, 0.75, 0, 0.25, 0.5, 0.75, 0, 0.25, 0.5, 0.75])
  })

  test('a gate that closes on the end of the loop still goes round once', () => {
    const call = 'curvePosition(in[0], { length: 8, loopStart: 0.25, loopEnd: 0.75 })'
    expectClose(play(call, gateAt(9, 0, 6)), [0, 1, 2, 3, 4, 5, 2, 3, 4].map((step) => step / 8))
    expectClose(play(call, gateAt(9, 0, 5)), [0, 1, 2, 3, 4, 5, 6, 7, 8].map((step) => step / 8))
  })

  test('a loop of curvePosition keeps its length, also if that is a fraction', () => {
    const [length, start, end] = [103.37, 0.2, 0.61]
    const values = play(`curvePosition(in[0], { length: ${length}, loopStart: ${start}, loopEnd: ${end} })`, gateAt(48000, 0, 48000))
    const size = (end - start) * length
    const difference = values.map((value, i) => {
      const time = i < end * length ? i : start * length + ((i - end * length) % size)
      const distance = Math.abs(value - time / length)
      // Close to the ends, rounding decides on which side a sample is.
      return Math.min(distance, Math.abs(distance - (end - start)))
    })
    expect(Math.max(...difference)).toBeLessThan(1e-5)
  })

  test('curvePosition stays in a loop that is shorter than a sample', () => {
    const values = play('curvePosition(in[0], { length: 10, loopStart: 0.5, loopEnd: 0.53 })', gateAt(100, 0, 100))
    expect(values.slice(6).every((value) => value >= 0.5 && value < 0.53 + 1e-9)).toBe(true)
    expect(new Set(values.slice(6)).size).toBeGreaterThan(1)
  })

  test('a gate that closes before the loop goes through without a stop, also after a single sample', () => {
    for (const to of [2, 3, 4]) {
      const call = 'curvePosition(in[0], { length: 5, loopStart: 0.6, loopEnd: 0.8 })'
      expectClose(play(call, gateAt(8, 1, to)), [1, 0, 0.2, 0.4, 0.6, 0.8, 1, 1])
    }
  })

  test('a gate that opens again before the end goes back to the start', () => {
    const call = 'curvePosition(in[0], { length: 4, loopEnd: 0.5 })'
    expectClose(play(call, [1, 1, 1, 1, 0, 0, 1, 1, 1, 1]), [0, 0.25, 0.5, 0.5, 0.5, 0.75, 0, 0.25, 0.5, 0.5])
    expectClose(play(call, [1, 0, 1, 0, 0, 0, 0]), [0, 0.25, 0, 0.25, 0.5, 0.75, 1])
  })

  test('a restart goes back to the start, whether the gate is open or not', () => {
    const call = 'curvePosition(in[0] == 1 || in[0] == 2, { length: 4, loopStart: 0, loopEnd: 1, restart: in[0] >= 2 })'
    expectClose(play(call, [1, 1, 1, 1, 1, 1, 2, 1, 1]), [0, 0.25, 0.5, 0.75, 0, 0.25, 0, 0.25, 0.5])
    expectClose(play(call, [0, 3, 0, 0, 3, 0, 0, 0, 0]), [1, 0, 0.25, 0.5, 0, 0.25, 0.5, 0.75, 1])
    // On the sample on which the gate opens or closes, it is no different.
    expectClose(play(call, [2, 1, 3, 0, 0, 0, 0]), [0, 0.25, 0, 0.25, 0.5, 0.75, 1])
  })

  test('curvePosition limits the loop to the curve', () => {
    const loop = (options: string) => play(`curvePosition(in[0], { length: 4, ${options} })`, gateAt(12, 0, 10))
    expect(loop('loopStart: -3, loopEnd: 0.5')).toEqual(loop('loopStart: 0, loopEnd: 0.5'))
    expect(loop('loopStart: 0.5, loopEnd: 7')).toEqual(loop('loopStart: 0.5, loopEnd: 1'))
    expectClose(loop('loopStart: 2, loopEnd: 7'), [0, 0.25, 0.5, 0.75, 1, 1, 1, 1, 1, 1, 1, 1])
    expectClose(loop('loopStart: -2, loopEnd: -1'), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.25])
  })

  test('curvePosition takes a length of 0 or below as a jump', () => {
    for (const none of [0, -5]) {
      expect(play(`curvePosition(in[0], { length: ${none} })`, gateAt(6, 1, 4))).toEqual([1, 1, 1, 1, 1, 1])
      expect(play(`curvePosition(in[0], { length: ${none}, loopStart: 0.25, loopEnd: 0.5 })`, gateAt(6, 1, 4))).toEqual([1, 0.5, 0.5, 0.5, 1, 1])
    }
  })

  test('curvePosition goes on from the same place when the length changes', () => {
    // From 2 on, the length is four times as long. The gate is open at 1 and 2.
    const call = 'curvePosition(in[0] == 1 || in[0] == 2, { length: in[0] >= 2 ? 16 : 4, loopStart: 0.25, loopEnd: 0.5 })'
    expectClose(play(call, [1, 1, 2, 2, 2, 2, 2, 1, 3, 3, 0, 0]), [0, 4, 5, 6, 7, 4, 5, 5, 6, 7, 11, 15].map((step) => step / 16))
    // After the end, a length that grows brings nothing back.
    expect(play('curvePosition(in[0] == 1, { length: in[0] == 2 ? 1000 : 2 })', [1, 0, 0, 0, 2, 2]).slice(2)).toEqual([1, 1, 1, 1])
  })

  test('curvePosition follows a loop that moves', () => {
    // The input is the end while the gate is open. Further back is a jump, and further on takes its time.
    // On the last sample, the end moves to 0 as the gate closes, which changes nothing any more.
    expectClose(play('curvePosition(in[0], { length: 10, loopEnd: in[0] })', [0.25, 0.25, 0.25, 0.25, 0.125, 0.5, 0.5, 0.5, 0.5, 0]),
      [0, 0.1, 0.2, 0.25, 0.125, 0.225, 0.325, 0.425, 0.5, 0.6])
    // A loop that ends before the current place goes on from its start.
    expectClose(play('curvePosition(1, { length: 8, loopStart: 0.25, loopEnd: in[0] })', [1, 1, 1, 1, 1, 1, 0.5, 0.5, 0.5]),
      [0, 1, 2, 3, 4, 5, 3, 2, 3].map((step) => step / 8))
  })
})

describe('filters', () => {
  const createImpulse = (length: number) => new Float32Array(length).fill(1, 0, 1)
  const impulse = createImpulse(16384)

  /** The level in dB and the phase in degrees that a filter gives a frequency. */
  function measure(call: string, hz: number, sampleRate: number): { level: number; phase: number } {
    return analyze(run(`const filters = useLib('std_filters'); out[0] = filters.${call};`, impulse, sampleRate), hz, sampleRate)
  }

  /** The same for the response of a filter to an impulse. */
  function analyze(response: Float64Array, hz: number, sampleRate: number): { level: number; phase: number } {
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

  describe('svf', () => {
    const outputs = ['low', 'high', 'band', 'notch', 'peak', 'allpass'] as const

    /** The levels in dB that the analog filter gives a frequency, which is `ratio` times its own. */
    function computeLevels(ratio: number, resonance: number): Record<(typeof outputs)[number], number> {
      const damping = 2 - 2 * resonance
      const db = (re: number, im: number) => 20 * Math.log10(Math.hypot(re, im) / Math.hypot(1 - ratio ** 2, damping * ratio))
      return {
        low: db(1, 0),
        high: db(ratio ** 2, 0),
        band: db(0, ratio),
        notch: db(1 - ratio ** 2, 0),
        peak: db(1 + ratio ** 2, 0),
        allpass: db(1 - ratio ** 2, -damping * ratio),
      }
    }

    test.each(places.flatMap((place) => [0, 0.293, 0.95].map((resonance) => ({ ...place, resonance }))))(
      'has the levels of the analog filter with $hz Hz, a resonance of $resonance and a sample rate of $sampleRate Hz',
      ({ hz, resonance, sampleRate }) => {
        // Long enough for a high resonance at a low frequency to fade.
        const longImpulse = createImpulse(65536)
        const warp = (frequency: number) => Math.tan((Math.PI * frequency) / sampleRate)
        for (const output of outputs) {
          const response = run(`const filters = useLib('std_filters'); out[0] = filters.svf(in[0], ${hz}, { resonance: ${resonance} }).${output};`, longImpulse, sampleRate)
          for (const frequency of [hz / 2, hz, hz * 1.3]) {
            const expected = computeLevels(warp(frequency) / warp(hz), resonance)
            const { level } = analyze(response, frequency, sampleRate)
            // At its own frequency, the notch leaves nothing but rounding errors.
            if (output === 'notch' && frequency === hz) expect(level).toBeLessThan(-100)
            else expect(level).toBeCloseTo(expected[output], 3)
          }
        }
      },
    )

    /** Loud noise, and then silence. */
    const count = 48000
    let seed = 1
    const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))
    const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
    const runSvf = (hz: string, options: string, output: string) =>
      run(`const filters = useLib('std_filters'); out[0] = filters.svf(in[0], ${hz}, { ${options} }).${output};`, noise)

    const extremes = ['-100', '0', '20', '1000', '23520', '1e9', '20 + 23500 * abs(noise())', 'noise() > 0 ? 24000 : 0']
    test.each(extremes)('stays bounded and fades at the limits of the resonance with hz = %s', (hz) => {
      for (const resonance of [-1, 0, 1, 5]) {
        for (const drive of [0, 0.1, 1, 100]) {
          // The level of the loudest output.
          const loudest = outputs.reduce((level, output) => `max(${level}, abs(y.${output}))`, '0')
          const call = `filters.svf(in[0], ${hz}, { resonance: ${resonance}, drive: ${drive} })`
          const response = run(`const filters = useLib('std_filters'); const y = ${call}; out[0] = ${loudest};`, noise)
          // The limit of the resonance is a Q of 100, and "peak" adds up two outputs.
          expect(findPeak(response)).toBeLessThan(400)
          expect(findPeak(response.subarray(-1000))).toBeLessThanOrEqual(findPeak(response.subarray(0, count)))
        }
      }
    })

    test('limits the resonance to 0.995, and is linear with no resonance if the options are left out', () => {
      expect(runSvf('1000', 'resonance: 1', 'low')).toEqual(runSvf('1000', 'resonance: 0.995', 'low'))
      const plain = run("const filters = useLib('std_filters'); out[0] = filters.svf(in[0], 1000).low;", noise)
      expect(plain).toEqual(runSvf('1000', 'resonance: 0, drive: 0', 'low'))
    })

    test('drive goes in smoothly from the linear filter, and holds back the resonance', () => {
      const linear = runSvf('1000', 'resonance: 0.95', 'band')
      const soft = runSvf('1000', 'resonance: 0.95, drive: 0.0001', 'band')
      expect(findPeak(soft.map((value, i) => value - linear[i]!))).toBeLessThan(1e-6)
      const peaks = [0, 1, 4].map((drive) => findPeak(runSvf('1000', `resonance: 0.95, drive: ${drive}`, 'band')))
      expect(peaks[1]!).toBeLessThan(peaks[0]!)
      expect(peaks[2]!).toBeLessThanOrEqual(0.25)
    })
  })

  describe.each(['lpf4', 'hpf4'])('%s', (name) => {
    const isLowpass = name === 'lpf4'

    test.each(places)('has the levels of a Butterworth filter at $hz Hz and a sample rate of $sampleRate Hz', ({ hz, sampleRate }) => {
      const response = run(`const filters = useLib('std_filters'); out[0] = filters.${name}(in[0], ${hz});`, impulse, sampleRate)
      const warp = (frequency: number) => Math.tan((Math.PI * frequency) / sampleRate)
      for (const frequency of [hz / 4, hz / 2, hz, hz * 1.3]) {
        const ratio = (warp(frequency) / warp(hz)) ** (isLowpass ? 1 : -1)
        expect(analyze(response, frequency, sampleRate).level).toBeCloseTo(-10 * Math.log10(1 + ratio ** 8), 3)
      }
      expect(analyze(response, hz, sampleRate).level).toBeCloseTo(halfPower, 4)
    })

    test('is flat on one side, and falls by 24 dB per octave on the other', () => {
      const getLevel = (hz: number) => measure(`${name}(in[0], 1000)`, hz, 96000).level
      const [passed, near, far] = isLowpass ? [[10, 100, 500], 2000, 4000] : [[2000, 10000, 40000], 500, 250]
      for (const hz of passed) expect(Math.abs(getLevel(hz))).toBeLessThan(0.02)
      expect(getLevel(near)).toBeCloseTo(-24, 0)
      expect(getLevel(far) - getLevel(near)).toBeCloseTo(-24, 0)
    })

    test.each(['-100', '0', '20', '1000', '24000', '1e9', '20 + 23500 * abs(noise())', 'noise() > 0 ? 24000 : 0'])('stays bounded and fades with hz = %s', (hz) => {
      // Loud noise, and then silence.
      const count = 48000
      let seed = 1
      const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))
      const response = run(`const filters = useLib('std_filters'); out[0] = filters.${name}(in[0], ${hz});`, noise)
      const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
      // It gets loudest, at about 30, when hz jumps between its limits.
      expect(findPeak(response)).toBeLessThan(100)
      expect(findPeak(response.subarray(-1000))).toBeLessThan(0.001)
    })
  })

  describe('splitBands', () => {
    const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
    const runBands = (freqs: string, result: string, input = impulse, sampleRate = 48000) =>
      run(`const filters = useLib('std_filters'); const bands = filters.splitBands(in[0], ${freqs}); ${result}`, input, sampleRate)
    const runBand = (freqs: string, band: number, sampleRate?: number) => runBands(freqs, `out[0] = bands[${band}];`, impulse, sampleRate)
    const runSum = (freqs: string, input?: typeof impulse, sampleRate?: number) =>
      runBands(freqs, 'let sum = 0; for (const band of bands) sum += band; out[0] = sum;', input, sampleRate)

    test.each(['[1000]', '[200, 2000]', '[100, 1000, 8000]', '[60, 200, 700, 2000, 7000]', '[900, 1000, 1100]', '[2000, 200, 500]', '[500, 500]', '[0, 1000, 1e9]', '[-100, 0]'])(
      'gives bands with a flat sum for %s',
      (freqs) => {
        for (const sampleRate of [44100, 48000, 96000]) {
          const response = runSum(freqs, impulse, sampleRate)
          for (const hz of [20, 60, 100, 200, 500, 1000, 2000, 5000, 8000, 20000]) expect(analyze(response, hz, sampleRate).level).toBeCloseTo(0, 4)
        }
      },
    )

    test.each(places)('halves the level on both sides at $hz Hz and a sample rate of $sampleRate Hz', ({ hz, sampleRate }) => {
      const warp = (frequency: number) => Math.tan((Math.PI * frequency) / sampleRate)
      const [low, high] = [0, 1].map((band) => runBand(`[${hz}]`, band, sampleRate))
      for (const frequency of [hz / 4, hz / 2, hz, hz * 1.3]) {
        const ratio = warp(frequency) / warp(hz)
        expect(analyze(low!, frequency, sampleRate).level).toBeCloseTo(-20 * Math.log10(1 + ratio ** 4), 3)
        expect(analyze(high!, frequency, sampleRate).level).toBeCloseTo(-20 * Math.log10(1 + ratio ** -4), 3)
      }
      // Both have the same phase, so they add up.
      const phases = [low!, high!].map((response) => analyze(response, hz, sampleRate).phase)
      expect(Math.cos(((phases[0]! - phases[1]!) * Math.PI) / 180)).toBeCloseTo(1, 6)
    })

    test('gives bands from low to high, which fall by 24 dB per octave', () => {
      const responses = [0, 1, 2].map((band) => runBand('[200, 5000]', band, 96000))
      const getLevel = (band: number, hz: number) => analyze(responses[band]!, hz, 96000).level
      for (const [band, hz] of [[0, 20], [1, 1000], [2, 40000]] as const) expect(getLevel(band, hz)).toBeCloseTo(0, 1)
      for (const [band, hz] of [[0, 200], [1, 200], [1, 5000], [2, 5000]] as const) expect(getLevel(band, hz)).toBeCloseTo(-6, 1)
      for (const [band, near, far] of [[0, 800, 1600], [1, 50, 25], [2, 1250, 625]] as const) expect(getLevel(band, far) - getLevel(band, near)).toBeCloseTo(-24, 0)
    })

    test('raises a frequency below the one before it to that one', () => {
      for (const band of [0, 1, 2, 3]) expect(runBand('[1000, 200, 3000]', band)).toEqual(runBand('[1000, 1000, 3000]', band))
      expect(analyze(runBand('[1000, 200]', 1), 1000, 48000).level).toBeCloseTo(-12, 1)
    })

    test('leaves the signal as it is without a frequency', () => {
      expect(runSum('[]')).toEqual(Float64Array.from(impulse))
    })

    test.each(['20 + 23500 * abs(noise())', 'noise() > 0 ? 24000 : 0'])('stays bounded and fades with frequencies that jump to %s', (hz) => {
      // Loud noise, and then silence.
      const count = 48000
      let seed = 1
      const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))
      const response = runBands(`[${hz}, ${hz}, ${hz}]`, 'let loudest = 0; for (const band of bands) loudest = max(loudest, abs(band)); out[0] = loudest;', noise)
      // It gets loudest, at about 47, when they jump between their limits.
      expect(findPeak(response)).toBeLessThan(500)
      expect(findPeak(response.subarray(-1000))).toBeLessThan(0.001)
    })
  })

  describe('ladder', () => {
    const outputs = ['low6', 'low12', 'low18', 'low24', 'band12', 'high24'] as const
    const runLadder = (hz: number | string, options: string, output: string, input: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
      run(`const filters = useLib('std_filters'); out[0] = filters.ladder(in[0], ${hz}, { ${options} }).${output};`, input, sampleRate)
    const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)

    /** Loud noise, and then silence. */
    const count = 24000
    let seed = 1
    const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))

    /** The levels in dB that the analog filter gives a frequency, which is `ratio` times its own. */
    function computeLevels(ratio: number, resonance: number, keepBass: number): Record<(typeof outputs)[number], number> {
      const feedback = 4 * resonance
      // The magnitude of (1 + i * ratio)^4 + feedback.
      const loop = Math.hypot(1 - 6 * ratio ** 2 + ratio ** 4 + feedback, 4 * ratio - 4 * ratio ** 3)
      const db = (level: number) => 20 * Math.log10(level / loop)
      const gain = 1 + keepBass * feedback
      const stage = Math.hypot(1, ratio)
      return {
        low6: db(gain * stage ** 3),
        low12: db(gain * stage ** 2),
        low18: db(gain * stage),
        low24: db(gain),
        band12: db(gain * 4 * ratio ** 2),
        high24: db(ratio ** 4),
      }
    }

    test.each(places.flatMap((place) => [[0, 0], [0.5, 1], [0.8, 0.3]].map(([resonance, keepBass]) => ({ ...place, resonance: resonance!, keepBass: keepBass! }))))(
      'has the levels of the analog filter with $hz Hz, a resonance of $resonance, $keepBass of the bass and a sample rate of $sampleRate Hz',
      ({ hz, resonance, keepBass, sampleRate }) => {
        // Long enough for a high resonance at a low frequency to fade.
        const longImpulse = createImpulse(65536)
        const warp = (frequency: number) => Math.tan((Math.PI * frequency) / sampleRate)
        for (const output of outputs) {
          const response = runLadder(hz, `resonance: ${resonance}, keepBass: ${keepBass}`, output, longImpulse, sampleRate)
          for (const frequency of [hz / 2, hz, hz * 1.3]) {
            const expected = computeLevels(warp(frequency) / warp(hz), resonance, keepBass)
            expect(analyze(response, frequency, sampleRate).level).toBeCloseTo(expected[output], 3)
          }
        }
      },
    )

    test('loses bass with resonance unless it is kept, and the highs never change', () => {
      const getLevel = (options: string, output: string, hz: number) => analyze(runLadder(1000, options, output, createImpulse(65536)), hz, 48000).level
      expect(getLevel('resonance: 0.75', 'low24', 10)).toBeCloseTo(20 * Math.log10(1 / 4), 1)
      expect(getLevel('resonance: 0.75, keepBass: 1', 'low24', 10)).toBeCloseTo(0, 1)
      for (const keepBass of [0, 1]) expect(getLevel(`resonance: 0.75, keepBass: ${keepBass}`, 'high24', 23000)).toBeCloseTo(0, 1)
    })

    test('keeps the bass without more saturation or less resonance', () => {
      // With this drive, the feedback goes up to 5% beyond 4.
      const gain = 1 + 0.5 * 4 * 0.95 * 1.05
      for (const output of outputs) {
        const plain = runLadder(1000, 'resonance: 0.95, drive: 1', output, noise)
        const kept = runLadder(1000, 'resonance: 0.95, drive: 1, keepBass: 0.5', output, noise)
        const expected = output === 'high24' ? 1 : gain
        expect(findPeak(kept.map((value, i) => value - plain[i]! * expected))).toBeLessThan(1e-9)
      }
    })

    const extremes = ['-100', '0', '20', '1000', '23520', '1e9', '20 + 23500 * abs(noise())', 'noise() > 0 ? 24000 : 0']
    test.each(extremes)('stays bounded at the limits of the options with hz = %s', (hz) => {
      for (const resonance of [-1, 0, 1, 5]) {
        for (const drive of [-1, 0, 0.1, 1, 100]) {
          for (const keepBass of [-1, 5]) {
            const loudest = outputs.reduce((level, output) => `max(${level}, abs(y.${output}))`, '0')
            const call = `filters.ladder(in[0], ${hz}, { resonance: ${resonance}, drive: ${drive}, keepBass: ${keepBass} })`
            const response = run(`const filters = useLib('std_filters'); const y = ${call}; out[0] = ${loudest};`, noise)
            const peak = findPeak(response.subarray(0, count))
            // By far the loudest is a mixed output when hz jumps between its limits.
            expect(peak).toBeLessThan(1000)
            expect(findPeak(response.subarray(-1000))).toBeLessThanOrEqual(peak)
          }
        }
      }
    })

    test.each([44100, 48000, 96000])('oscillates in tune and at a bounded level with a drive, at a sample rate of %d Hz', (sampleRate) => {
      for (const drive of [0.5, 1, 4]) {
        for (const hz of [220, 1000, 5000]) {
          const y = runLadder(hz, `resonance: 1, drive: ${drive}`, 'low24', createImpulse(3 * sampleRate), sampleRate).subarray(2 * sampleRate)
          const starts: number[] = []
          for (let i = 1; i < y.length; i++) if (y[i - 1]! < 0 && y[i]! >= 0) starts.push(i - y[i]! / (y[i]! - y[i - 1]!))
          const measured = (sampleRate * (starts.length - 1)) / (starts.at(-1)! - starts[0]!)
          expect(Math.abs(1200 * Math.log2(measured / hz))).toBeLessThan(6)
          expect(findPeak(y) * drive).toBeGreaterThan(0.05)
          expect(findPeak(y) * drive).toBeLessThan(0.2)
        }
      }
    })

    test('limits the resonance to 0.995 and fades without a drive', () => {
      const y = runLadder(1000, 'resonance: 1', 'low24', createImpulse(96000))
      expect(y).toEqual(runLadder(1000, 'resonance: 0.995', 'low24', createImpulse(96000)))
      expect(findPeak(y.subarray(-1000))).toBeLessThan(1e-4)
    })

    test('is linear with no resonance if the options are left out', () => {
      const plain = run("const filters = useLib('std_filters'); out[0] = filters.ladder(in[0], 1000).low24;", noise)
      expect(plain).toEqual(runLadder(1000, 'resonance: 0, drive: 0, keepBass: 0', 'low24', noise))
      const half = run("const filters = useLib('std_filters'); out[0] = filters.ladder(in[0] / 2, 1000).low24 * 2;", noise)
      expect(findPeak(half.map((value, i) => value - plain[i]!))).toBeLessThan(1e-12)
    })

    test('drive goes in smoothly from the linear filter, holds back the resonance and keeps silence silent', () => {
      for (const output of outputs) {
        const linear = runLadder(1000, 'resonance: 0.95', output, noise)
        const soft = runLadder(1000, 'resonance: 0.95, drive: 0.0001', output, noise)
        expect(findPeak(soft.map((value, i) => value - linear[i]!))).toBeLessThan(1e-5)
      }
      const peaks = [0, 1, 4].map((drive) => findPeak(runLadder(1000, `resonance: 0.95, drive: ${drive}`, 'low24', noise)))
      expect(peaks[1]!).toBeLessThan(peaks[0]!)
      expect(peaks[2]!).toBeLessThan(peaks[1]!)
      expect(findPeak(runLadder(1000, 'resonance: 1, drive: 1', 'low24', new Float32Array(1000)))).toBe(0)
    })

    test('has the same cutoff in an oversample block', () => {
      const play = (statement: string) => run(`const filters = useLib('std_filters'); let y = 0; ${statement} out[0] = y;`, impulse)
      const call = 'y = filters.ladder(in[0], 1000, { resonance: 0.8, drive: 0.001 }).low24;'
      for (const hz of [200, 1000, 2000]) {
        expect(analyze(play(`oversample (4) { ${call} }`), hz, 48000).level).toBeCloseTo(analyze(play(call), hz, 48000).level, 0)
      }
    })
  })

  describe('diodeLadder', () => {
    const runDiodeLadder = (hz: number | string, options: string, input: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
      run(`const filters = useLib('std_filters'); out[0] = filters.diodeLadder(in[0], ${hz}, { ${options} });`, input, sampleRate)
    const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)

    /** Loud noise, and then silence. */
    const count = 24000
    let seed = 1
    const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))

    /** The real and the imaginary part of the four stages without feedback, as what the input is divided by: (s^4 + 8 s^3 + 20 s^2 + 16 s + 2) / 2. */
    const divideBy = (w: number) => ({ re: (w ** 4 - 20 * w ** 2 + 2) / 2, im: 8 * w - 4 * w ** 3 })

    /**
     * Where the analog filter oscillates, relative to its stages, and the feedback that it takes.
     * There, the stages and the highpass together turn the phase by half a turn. `corner` is that of the highpass, relative to the oscillation.
     */
    function findOscillation(corner: number): { w: number; feedback: number } {
      let low = Math.SQRT2
      let high = 4.46
      for (let i = 0; i < 60; i++) {
        const w = (low + high) / 2
        const { re, im } = divideBy(w)
        if (corner * re < im) low = w
        else high = w
      }
      const { re, im } = divideBy(low)
      return { w: low, feedback: Math.hypot(re, im) * Math.hypot(1, corner) }
    }

    /** The level in dB that the analog filter gives a frequency, which is `ratio` times its own. */
    function computeLevel(ratio: number, corner: number, resonance: number, keepBass: number): number {
      const { w, feedback } = findOscillation(corner)
      const { re, im } = divideBy(ratio * w)
      // The highpass times the feedback: i * ratio / (i * ratio + corner).
      const amount = (resonance * feedback * ratio) / (ratio ** 2 + corner ** 2)
      const [backRe, backIm] = [amount * ratio, amount * corner]
      return 20 * Math.log10(Math.hypot(1 + keepBass * backRe, keepBass * backIm) / Math.hypot(re + backRe, im + backIm))
    }

    test('the analog filter oscillates at a feedback of 17 without the highpass', () => {
      expect(findOscillation(0).w).toBeCloseTo(Math.SQRT2, 9)
      expect(findOscillation(0).feedback).toBeCloseTo(17, 9)
    })

    test.each(places.flatMap((place) => [[0, 0], [0.5, 1], [0.8, 0.3]].map(([resonance, keepBass]) => ({ ...place, resonance: resonance!, keepBass: keepBass! }))))(
      'has the level of the analog filter with $hz Hz, a resonance of $resonance, $keepBass of the bass and a sample rate of $sampleRate Hz',
      ({ hz, resonance, keepBass, sampleRate }) => {
        // Long enough for the highpass to fade.
        const response = runDiodeLadder(hz, `resonance: ${resonance}, keepBass: ${keepBass}`, createImpulse(131072), sampleRate)
        const warp = (frequency: number) => Math.tan((Math.PI * frequency) / sampleRate)
        const corner = Math.min(((Math.PI * 92) / sampleRate) / warp(hz), 0.5)
        for (const frequency of [hz / 10, hz / 2, hz, hz * 1.3]) {
          const expected = computeLevel(warp(frequency) / warp(hz), corner, resonance, keepBass)
          expect(analyze(response, frequency, sampleRate).level).toBeCloseTo(expected, 2)
        }
      },
    )

    test('falls by 24 dB per octave, and loses the bass with resonance unless it is kept', () => {
      const getLevel = (options: string, hz: number) => analyze(runDiodeLadder(1000, options, createImpulse(65536), 96000), hz, 96000).level
      const slope = getLevel('', 16000) - getLevel('', 8000)
      expect(slope).toBeGreaterThan(-27)
      expect(slope).toBeLessThan(-22)
      expect(getLevel('', 100)).toBeCloseTo(-3, 0)
      expect(getLevel('resonance: 0.75', 200)).toBeCloseTo(-23.2, 0)
      for (const hz of [20, 55, 200]) expect(Math.abs(getLevel('resonance: 0.75, keepBass: 1', hz))).toBeLessThan(1)
    })

    const extremes = ['-100', '0', '20', '1000', '23520', '1e9', '20 + 23500 * abs(noise())', 'noise() > 0 ? 24000 : 0']
    test.each(extremes)('stays bounded at the limits of the options with hz = %s', (hz) => {
      for (const resonance of [-1, 0, 1, 5]) {
        for (const drive of [-1, 0, 0.1, 1, 100]) {
          for (const keepBass of [-1, 5]) {
            const response = runDiodeLadder(hz, `resonance: ${resonance}, drive: ${drive}, keepBass: ${keepBass}`, noise)
            const peak = findPeak(response.subarray(0, count))
            // The loudest is a kept bass when hz jumps between its limits.
            expect(peak).toBeLessThan(500)
            // An oscillation that has only started can still get a little louder, at very low frequencies above all.
            expect(findPeak(response.subarray(-1000))).toBeLessThanOrEqual(1.1 * peak)
          }
        }
      }
    })

    test.each([44100, 48000, 96000])('oscillates in tune and at a bounded level with a drive, at a sample rate of %d Hz', (sampleRate) => {
      for (const drive of [0.5, 1, 4]) {
        for (const hz of [110, 220, 1000, 5000]) {
          const y = runDiodeLadder(hz, `resonance: 1, drive: ${drive}`, createImpulse(3 * sampleRate), sampleRate).subarray(2 * sampleRate)
          const starts: number[] = []
          for (let i = 1; i < y.length; i++) if (y[i - 1]! < 0 && y[i]! >= 0) starts.push(i - y[i]! / (y[i]! - y[i - 1]!))
          const measured = (sampleRate * (starts.length - 1)) / (starts.at(-1)! - starts[0]!)
          expect(Math.abs(1200 * Math.log2(measured / hz))).toBeLessThan(6)
          expect(findPeak(y) * drive).toBeGreaterThan(0.005)
          expect(findPeak(y) * drive).toBeLessThan(0.05)
        }
      }
    })

    test('limits the resonance to 0.995 and fades without a drive', () => {
      for (const hz of [150, 1000, 15000]) {
        const y = runDiodeLadder(hz, 'resonance: 1', createImpulse(96000))
        expect(y).toEqual(runDiodeLadder(hz, 'resonance: 0.995', createImpulse(96000)))
        expect(findPeak(y.subarray(-1000))).toBeLessThan(findPeak(y.subarray(47000, 48000)) / 2)
      }
    })

    test('is linear with no resonance if the options are left out', () => {
      const plain = run("const filters = useLib('std_filters'); out[0] = filters.diodeLadder(in[0], 1000);", noise)
      expect(plain).toEqual(runDiodeLadder(1000, 'resonance: 0, drive: 0, keepBass: 0', noise))
      const half = run("const filters = useLib('std_filters'); out[0] = filters.diodeLadder(in[0] / 2, 1000) * 2;", noise)
      expect(findPeak(half.map((value, i) => value - plain[i]!))).toBeLessThan(1e-12)
    })

    test('drive goes in smoothly from the linear filter, holds back the resonance and keeps silence silent', () => {
      const linear = runDiodeLadder(1000, 'resonance: 0.95', noise)
      const soft = runDiodeLadder(1000, 'resonance: 0.95, drive: 0.0001', noise)
      expect(findPeak(soft.map((value, i) => value - linear[i]!))).toBeLessThan(1e-5)
      const peaks = [0, 1, 4].map((drive) => findPeak(runDiodeLadder(1000, `resonance: 0.95, drive: ${drive}`, noise)))
      expect(peaks[1]!).toBeLessThan(peaks[0]!)
      expect(peaks[2]!).toBeLessThan(peaks[1]!)
      expect(findPeak(runDiodeLadder(1000, 'resonance: 1, drive: 1, keepBass: 1', new Float32Array(1000)))).toBe(0)
    })

    test('has the same cutoff in an oversample block', () => {
      const play = (statement: string) => run(`const filters = useLib('std_filters'); let y = 0; ${statement} out[0] = y;`, impulse)
      const call = 'y = filters.diodeLadder(in[0], 1000, { resonance: 0.8, drive: 0.001 });'
      for (const hz of [200, 1000, 2000]) {
        expect(analyze(play(`oversample (4) { ${call} }`), hz, 48000).level).toBeCloseTo(analyze(play(call), hz, 48000).level, 0)
      }
    })
  })

  describe.each(['sallenKeyLow', 'sallenKeyHigh'] as const)('%s', (name) => {
    const runFilter = (hz: number | string, options: string, input: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
      run(`const filters = useLib('std_filters'); out[0] = filters.${name}(in[0], ${hz}, { ${options} });`, input, sampleRate)
    const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)

    /** Loud noise, and then silence. */
    const count = 24000
    let seed = 1
    const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))

    /** What makes up for half of the level that a drive takes away. */
    const computeGain = (drive: number) => (1 + drive ** 4) ** (1 / 8)

    /** The level in dB that the analog filter gives a frequency, which is `ratio` times its own. */
    function computeLevel(ratio: number, resonance: number): number {
      const input = name === 'sallenKeyLow' ? 1 : Math.hypot(ratio ** 2, (4 / 3) * ratio)
      return 20 * Math.log10(input / Math.hypot(1 - ratio ** 2, (7 / 3) * (1 - resonance) * ratio))
    }

    test.each(places.flatMap((place) => [0, 0.5, 0.9].map((resonance) => ({ ...place, resonance }))))(
      'has the level of the analog filter with $hz Hz, a resonance of $resonance and a sample rate of $sampleRate Hz',
      ({ hz, resonance, sampleRate }) => {
        // Long enough for a high resonance at a low frequency to fade.
        const response = runFilter(hz, `resonance: ${resonance}`, createImpulse(65536), sampleRate)
        const warp = (frequency: number) => Math.tan((Math.PI * frequency) / sampleRate)
        for (const frequency of [hz / 10, hz / 2, hz, hz * 1.3]) {
          expect(analyze(response, frequency, sampleRate).level).toBeCloseTo(computeLevel(warp(frequency) / warp(hz), resonance), 3)
        }
      },
    )

    test('has its slope, and keeps the level of what passes with any resonance', () => {
      const getLevel = (resonance: number, hz: number) => analyze(runFilter(1000, `resonance: ${resonance}`, createImpulse(65536), 96000), hz, 96000).level
      for (const resonance of [0, 0.5, 0.9]) {
        if (name === 'sallenKeyLow') {
          expect(getLevel(resonance, 10)).toBeCloseTo(0, 1)
          expect(getLevel(resonance, 16000) - getLevel(resonance, 8000)).toBeCloseTo(-13, 0)
        } else {
          expect(getLevel(resonance, 47000)).toBeCloseTo(0, 1)
          expect(getLevel(resonance, 20) - getLevel(resonance, 40)).toBeCloseTo(-6, 1)
        }
      }
    })

    test('solves the circuit with the clipping', () => {
      const sampleRate = 48000
      const saw = Float32Array.from({ length: 4000 }, (_, i) => 2 * ((i * 110) / sampleRate % 1) - 1)
      const clip = (value: number) => value / (1 + value ** 4) ** 0.25
      for (const [hz, drive] of [[300, 0.5], [3000, 2], [8000, 8]] as const) {
        // Below 1, so that the frequency is not corrected.
        const resonance = 0.8
        const feedback = (7 / 3) * resonance * (1.2 - 0.2 / (1 + drive ** 2))
        const g = Math.tan((Math.PI * hz) / sampleRate)
        let state1 = 0
        let state2 = 0
        let worst = 0
        const response = runFilter(hz, `resonance: ${resonance}, drive: ${drive}`, saw)
        for (const [i, x] of saw.entries()) {
          const [low, high] = name === 'sallenKeyLow' ? [x, 0] : [0, x]
          /** The level of the first lowpass if that of the second is `level2`, and how far that is from the second. */
          const tryLevel = (level2: number) => {
            const fed = (feedback * clip(drive * level2)) / drive
            const level1 = (state1 + g * (low + level2 / 3) + fed) / (1 + (4 / 3) * g)
            return { fed, level1, error: level2 - high - state2 - g * (level1 - level2) }
          }
          let [from, to] = [-1000, 1000]
          for (let step = 0; step < 60; step++) {
            const middle = (from + to) / 2
            if (tryLevel(middle).error < 0) from = middle
            else to = middle
          }
          const { fed, level1 } = tryLevel(from)
          worst = Math.max(worst, Math.abs(response[i]! / computeGain(drive) - fed / feedback))
          state1 = 2 * (level1 - fed) - state1
          state2 = 2 * (from - high) - state2
        }
        expect(worst).toBeLessThan(1e-3 / drive)
      }
    })

    const extremes = ['-100', '0', '20', '1000', '12000', '23520', '1e9', '20 + 23500 * abs(noise())', 'noise() > 0 ? 24000 : 0']
    test.each(extremes)('stays bounded at the limits of the options with hz = %s', (hz) => {
      for (const resonance of [-1, 0, 1, 5]) {
        for (const drive of [-1, 0, 0.1, 1, 100]) {
          const response = runFilter(hz, `resonance: ${resonance}, drive: ${drive}`, noise)
          const peak = findPeak(response.subarray(0, count))
          // The loudest is a linear filter when hz jumps between its limits. A drive never lets it get beyond 1 / drive, times the gain.
          expect(peak).toBeLessThanOrEqual(drive > 0 ? ((1 + 1e-9) * computeGain(drive)) / drive : 200)
          // An oscillation that has only started can still get a little louder, at very low frequencies above all.
          expect(findPeak(response.subarray(-1000))).toBeLessThanOrEqual(1.1 * peak)
        }
      }
    })

    test.each([44100, 48000, 96000])('oscillates in tune and at a bounded level with a drive, at a sample rate of %d Hz', (sampleRate) => {
      for (const drive of [0.5, 1, 4]) {
        for (const hz of [110, 1000, 5000, 10000]) {
          const y = runFilter(hz, `resonance: 1, drive: ${drive}`, createImpulse(2 * sampleRate), sampleRate).subarray(sampleRate)
          const starts: number[] = []
          for (let i = 1; i < y.length; i++) if (y[i - 1]! < 0 && y[i]! >= 0) starts.push(i - y[i]! / (y[i]! - y[i - 1]!))
          const measured = (sampleRate * (starts.length - 1)) / (starts.at(-1)! - starts[0]!)
          expect(Math.abs(1200 * Math.log2(measured / hz))).toBeLessThan(3)
          const level = (findPeak(y) * drive) / computeGain(drive)
          expect(level).toBeGreaterThan(0.6)
          expect(level).toBeLessThan(0.95)
        }
      }
    })

    test('limits the resonance to 0.995 and fades without a drive', () => {
      const y = runFilter(1000, 'resonance: 1', createImpulse(96000))
      expect(y).toEqual(runFilter(1000, 'resonance: 0.995', createImpulse(96000)))
      expect(findPeak(y.subarray(-1000))).toBeLessThan(1e-4)
    })

    test('is linear with no resonance if the options are left out', () => {
      const plain = run(`const filters = useLib('std_filters'); out[0] = filters.${name}(in[0], 1000);`, noise)
      expect(plain).toEqual(runFilter(1000, 'resonance: 0, drive: 0', noise))
      const half = run(`const filters = useLib('std_filters'); out[0] = filters.${name}(in[0] / 2, 1000) * 2;`, noise)
      expect(findPeak(half.map((value, i) => value - plain[i]!))).toBeLessThan(1e-12)
    })

    test('drive goes in smoothly from the linear filter, holds back the resonance and keeps silence silent', () => {
      const linear = runFilter(1000, 'resonance: 0.95', noise)
      const soft = runFilter(1000, 'resonance: 0.95, drive: 0.0001', noise)
      expect(findPeak(soft.map((value, i) => value - linear[i]!))).toBeLessThan(1e-5)
      const peaks = [0, 1, 4].map((drive) => findPeak(runFilter(1000, `resonance: 0.95, drive: ${drive}`, noise)))
      expect(peaks[1]!).toBeLessThan(peaks[0]!)
      expect(peaks[2]!).toBeLessThan(peaks[1]!)
      expect(findPeak(runFilter(1000, 'resonance: 1, drive: 1', new Float32Array(1000)))).toBe(0)
    })

    test('makes up for half of the level that a drive takes away', () => {
      // So quiet that nothing clips, and without resonance, which a drive raises a little.
      const quiet = noise.map((value) => value / 1000)
      const linear = runFilter(1000, '', quiet)
      for (const [drive, gain] of [[-4, 1], [0, 1], [1, 1.0905], [2, 1.425], [4, 2.001]] as const) {
        const response = runFilter(1000, `drive: ${drive}`, quiet)
        if (gain === 1) expect(response).toEqual(linear)
        expect(findPeak(response.map((value, i) => value - gain * linear[i]!))).toBeLessThan(1e-6)
      }
      // As loud as it can get.
      const loud = new Float32Array(4800).fill(1000)
      const highest = findPeak(runFilter(name === 'sallenKeyLow' ? 1000 : 0, 'drive: 4', loud))
      expect(highest).toBeCloseTo(0.5, 2)
    })

    test('has the same cutoff in an oversample block', () => {
      const play = (statement: string) => run(`const filters = useLib('std_filters'); let y = 0; ${statement} out[0] = y;`, impulse)
      const call = `y = filters.${name}(in[0], 1000, { resonance: 0.8, drive: 0.001 });`
      for (const hz of [200, 1000, 2000]) {
        expect(analyze(play(`oversample (4) { ${call} }`), hz, 48000).level).toBeCloseTo(analyze(play(call), hz, 48000).level, 0)
      }
    })
  })

  describe('comb', () => {
    const runComb = (hz: number | string, options: string, input: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
      run(`const filters = useLib('std_filters'); out[0] = filters.comb(in[0], ${hz}, { ${options} });`, input, sampleRate)
    const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)

    /** Loud noise, and then silence. */
    const count = 24000
    let seed = 1
    const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))

    /** The level in dB and the phase in degrees of a frequency from a sample on, during six periods of the lowest one. */
    function analyzeAt(response: Float64Array, start: number, hz: number, lowest: number, sampleRate: number): { level: number; phase: number } {
      const length = Math.round((6 * sampleRate) / lowest)
      const part = response.slice(start, start + length).map((value, i) => value * (1 - Math.cos((2 * Math.PI * i) / length)) ** 2)
      return analyze(part, hz, sampleRate)
    }

    /** How far the partial of a sound that fades is from a frequency, in cents, and by how many dB it fades per second. */
    function followPartial(response: Float64Array, hz: number, sampleRate: number, lowest = hz): { cents: number; fall: number } {
      const start = Math.round((2 * sampleRate) / lowest)
      const step = Math.round((3 * sampleRate) / lowest)
      const a = analyzeAt(response, start, hz, lowest, sampleRate)
      const b = analyzeAt(response, start + step, hz, lowest, sampleRate)
      const turns = (b.phase - a.phase) / 360 - (hz * step) / sampleRate
      const drift = ((turns - Math.round(turns)) * sampleRate) / step
      return { cents: 1200 * Math.log2(1 + drift / hz), fall: ((a.level - b.level) * sampleRate) / step }
    }

    test.each([44100, 48000, 96000])('is in tune with any damping at a sample rate of %d Hz', (sampleRate) => {
      for (const hz of [27.5, 110, 441.3, 2000, 5000]) {
        for (const [damping, limit] of [[0, 0.5], [0.5, 0.5], [0.8, 2], [1, 5]] as const) {
          for (const feedback of [0.7, 1, -1]) {
            // A negative feedback sounds an octave lower.
            const lowest = feedback < 0 ? hz / 2 : hz
            const response = runComb(hz, `feedback: ${feedback}, damping: ${damping}`, createImpulse(Math.ceil((14 * sampleRate) / lowest)), sampleRate)
            expect(Math.abs(followPartial(response, lowest, sampleRate).cents)).toBeLessThan(limit)
          }
        }
      }
    })

    test('starts at once, and repeats after each period with the feedback as the factor', () => {
      const response = runComb(480, 'feedback: 0.5', impulse)
      for (let i = 0; i < 1000; i++) expect(response[i]!).toBeCloseTo(i % 100 === 0 ? 0.5 ** (i / 100) : 0, 9)
      const negative = runComb(480, 'feedback: -0.5', impulse)
      for (let i = 0; i < 1000; i += 100) expect(negative[i]!).toBeCloseTo((-0.5) ** (i / 100), 9)
    })

    test('has all harmonics of hz, or the odd ones of half of it with a negative feedback', () => {
      const getLevel = (feedback: number, hz: number) => measure(`comb(in[0], 480, { feedback: ${feedback} })`, hz, 48000).level
      const loud = -20 * Math.log10(1 - 0.8)
      const quiet = -20 * Math.log10(1 + 0.8)
      for (const [hz, isHarmonic] of [[240, false], [480, true], [720, false], [960, true], [1200, false], [1440, true]] as const) {
        expect(getLevel(0.8, hz)).toBeCloseTo(isHarmonic ? loud : quiet, 4)
        expect(getLevel(-0.8, hz)).toBeCloseTo(isHarmonic ? quiet : loud, 4)
      }
    })

    test('fades by 60 dB in the time that the docs say', () => {
      for (const hz of [55, 440, 3000]) {
        const response = runComb(hz, `feedback: dbToGain(-60 / (${hz} * 0.5))`, createImpulse(24000))
        expect(followPartial(response, hz, 48000).fall).toBeCloseTo(120, hz < 1000 ? 0 : -1)
      }
    })

    test('keeps the highs for long at any pitch, unlike a delay that is read on a straight line', () => {
      const getFall = (body: string) => {
        const response = run(`${body} out[0] = y;`, createImpulse(9600))
        const lowest = 48000 / 96.5
        return analyzeAt(response, 1000, 10 * lowest, lowest, 48000).level - analyzeAt(response, 7000, 10 * lowest, lowest, 48000).level
      }
      // The time is 96.5 samples, half way between two, and the tenth harmonic at about 5000 Hz.
      const line = "const line = createDelay(2400); const y = in[0] + 0.998 * line.read(96.5); line.write(y);"
      const comb = "const filters = useLib('std_filters'); const y = filters.comb(in[0], samplerate / 96.5, { feedback: 0.998 });"
      expect(getFall(line)).toBeGreaterThan(25)
      expect(getFall(comb)).toBeLessThan(5)
    })

    test('damping does the same to each note and at each sample rate, with the lowpass where the docs say', () => {
      for (const sampleRate of [48000, 96000]) {
        for (const hz of [110, 440]) {
          const damping = 0.5
          const response = runComb(hz, `feedback: 1, damping: ${damping}`, createImpulse(Math.ceil((14 * sampleRate) / hz)), sampleRate)
          for (const harmonic of [1, 3, 6]) {
            // The level that the lowpass takes in each round, together with the limit of the feedback.
            const perRound = 10 * Math.log10(1 + (harmonic * damping ** 3 / 2) ** 2) - 20 * Math.log10(0.998)
            const fall = followPartial(response, hz * harmonic, sampleRate, hz).fall / hz
            expect(Math.abs(fall / perRound - 1)).toBeLessThan(0.1)
          }
        }
      }
    })

    const extremes = ['-100', '0', '20', '110', '12000', '23520', '1e9', '20 + 23500 * abs(noise())', 'noise() > 0 ? 24000 : 0', 'noise() > 0 ? 440 : 441']
    test.each(extremes)('stays bounded and fades at the limits of the options with hz = %s', (hz) => {
      for (const feedback of [-5, 5]) {
        for (const damping of [-1, 0.5, 5]) {
          for (const drive of [-1, 0, 1, 100]) {
            const response = runComb(hz, `feedback: ${feedback}, damping: ${damping}, drive: ${drive}`, noise)
            const peak = findPeak(response.subarray(0, count))
            // The curve through the samples can go beyond them by a quarter at most.
            expect(peak).toBeLessThanOrEqual(drive > 0 ? 1 + 1.25 / drive : 60)
            expect(findPeak(response.subarray(-1000))).toBeLessThan(peak)
          }
        }
      }
    })

    test('does not grow when hz moves in step with the loop', () => {
      // A curve through the samples would let these get louder in each round, without end.
      for (const hz of [
        '240 / (1 + 0.9 * osc.sine(1200))',
        '2400 * (1 + 0.01 * osc.sine(21600))',
        '2400 * (1 + 0.001 * osc.sine(21600))',
        '480 / (1 + 0.1 * randoms.read(100 * osc.phasor(480)))',
        '480 / (1 + 0.001 * randoms.read(100 * osc.phasor(480)))',
      ]) {
        const response = run(
          `const filters = useLib('std_filters'); const osc = useLib('std_osc'); const randoms = createTable(100, fn(i) => sin(i * i));
          out[0] = filters.comb(in[0], ${hz}, { feedback: 1 }) + 0 * randoms.read(0) * osc.phasor(1);`,
          noise,
        )
        expect(findPeak(response)).toBeLessThan(60)
        expect(findPeak(response.subarray(-1000))).toBeLessThan(findPeak(response.subarray(0, count)))
      }
    })

    test('limits its options and hz', () => {
      expect(runComb(440, 'feedback: 1', noise)).toEqual(runComb(440, 'feedback: 0.998', noise))
      expect(runComb(440, 'feedback: -1', noise)).toEqual(runComb(440, 'feedback: -0.998', noise))
      expect(runComb(440, 'damping: 2', noise)).toEqual(runComb(440, 'damping: 1', noise))
      expect(runComb(5, 'damping: 0.5', noise)).toEqual(runComb(20, 'damping: 0.5', noise))
      expect(runComb(1e9, 'damping: 0.5', noise)).toEqual(runComb(23520, 'damping: 0.5', noise))
    })

    test('has a feedback of 0.7 and is linear without damping if the options are left out, and never gets 12 dB louder then', () => {
      const plain = run("const filters = useLib('std_filters'); out[0] = filters.comb(in[0], 440);", noise)
      expect(plain).toEqual(runComb(440, 'feedback: 0.7, damping: 0, drive: 0', noise))
      const half = run("const filters = useLib('std_filters'); out[0] = filters.comb(in[0] / 2, 440) * 2;", noise)
      expect(findPeak(half.map((value, i) => value - plain[i]!))).toBeLessThan(1e-12)
      for (const time of [2.5, 20.5, 100.5, 1000.5]) {
        const response = run(`const filters = useLib('std_filters'); out[0] = filters.comb(in[0], samplerate / ${time});`, createImpulse(48000))
        expect(response.reduce((sum, value) => sum + Math.abs(value), 0)).toBeLessThan(10 ** (12 / 20))
      }
    })

    test('without feedback, the input passes as it is', () => {
      expect(runComb(440, 'feedback: 0, damping: 0.5', noise)).toEqual(Float64Array.from(noise))
    })

    test('drive goes in smoothly from the linear filter, holds back the resonance and keeps silence silent', () => {
      const linear = runComb(440, 'feedback: 0.95', noise)
      const soft = runComb(440, 'feedback: 0.95, drive: 0.0001', noise)
      expect(findPeak(soft.map((value, i) => value - linear[i]!))).toBeLessThan(1e-4)
      const peaks = [0, 1, 4].map((drive) => findPeak(runComb(440, `feedback: 0.95, drive: ${drive}`, noise)))
      expect(peaks[1]!).toBeLessThan(peaks[0]!)
      expect(peaks[2]!).toBeLessThan(peaks[1]!)
      expect(findPeak(runComb(440, 'feedback: 1, drive: 1', new Float32Array(1000)))).toBe(0)
    })

    test('has the same pitch in an oversample block', () => {
      const response = run("const filters = useLib('std_filters'); let y = 0; oversample (4) y = filters.comb(in[0], 440, { feedback: 0.99, damping: 0.4 }); out[0] = y;", createImpulse(9600))
      expect(Math.abs(followPartial(response, 440, 48000).cents)).toBeLessThan(0.5)
    })
  })

  describe('hilbert and freqShift', () => {
    const runShift = (hz: number | string, input: Float32Array<ArrayBuffer>, sampleRate = 48000) =>
      run(`const filters = useLib('std_filters'); out[0] = filters.freqShift(in[0], ${hz});`, input, sampleRate)
    const createSine = (hz: number, sampleRate: number) => Float32Array.from({ length: sampleRate }, (_, i) => Math.sin((2 * Math.PI * hz * i) / sampleRate))
    const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)

    /** The level in dB of a frequency in the second half of a sound of one second, where 0 is a sine at full scale. */
    function getLevel(sound: Float64Array, hz: number, sampleRate: number): number {
      const half = sound.length / 2
      const part = sound.slice(half).map((value, i) => (value * (1 - Math.cos((2 * Math.PI * i) / half)) * 2) / half)
      return analyze(part, hz, sampleRate).level
    }

    const count = 24000
    let seed = 1
    const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))

    test.each([44100, 48000, 96000])('im is 90 degrees behind re over the audible range at a sample rate of %d Hz, with the same level', (sampleRate) => {
      // Long enough for the allpass at the lowest frequency, a few Hz.
      const input = createImpulse(sampleRate)
      const [re, im] = ['re', 'im'].map((name) => run(`const filters = useLib('std_filters'); out[0] = filters.hilbert(in[0]).${name};`, input, sampleRate))
      for (let i = 0; i <= 40; i++) {
        const hz = 20 * 1000 ** (i / 40)
        const a = analyze(re!, hz, sampleRate)
        const b = analyze(im!, hz, sampleRate)
        expect(a.level).toBeCloseTo(0, 6)
        expect(b.level).toBeCloseTo(0, 6)
        const behind = (a.phase - b.phase + 720) % 360
        expect(Math.abs(behind - 90)).toBeLessThan(0.08)
      }
    })

    test.each([44100, 48000, 96000])('shifts up and down at a sample rate of %d Hz, with the other sideband below -63 dB', (sampleRate) => {
      for (const [hz, shift] of [[20, 10], [100, 40], [440, -150], [440, 1000], [5000, -4000], [15000, 3000], [20000, -500]] as const) {
        const sound = runShift(shift, createSine(hz, sampleRate), sampleRate)
        expect(getLevel(sound, hz + shift, sampleRate)).toBeCloseTo(0, 2)
        expect(getLevel(sound, Math.abs(hz - shift), sampleRate)).toBeLessThan(-63)
      }
    })

    test('mirrors what gets below 0 or above half the sample rate', () => {
      expect(getLevel(runShift(-300, createSine(100, 48000)), 200, 48000)).toBeCloseTo(0, 2)
      expect(getLevel(runShift(6000, createSine(20000, 48000)), 22000, 48000)).toBeCloseTo(0, 2)
    })

    test('an oversample block takes away what gets above half the sample rate', () => {
      const source = "const filters = useLib('std_filters'); let y = 0; oversample (2) y = filters.freqShift(in[0], 10000); out[0] = y;"
      expect(getLevel(runShift(10000, createSine(20000, 48000)), 18000, 48000)).toBeCloseTo(0, 2)
      expect(getLevel(run(source, createSine(20000, 48000)), 18000, 48000)).toBeLessThan(-60)
      expect(getLevel(run(source, createSine(1000, 48000)), 11000, 48000)).toBeCloseTo(0, 1)
    })

    test('0 Hz gives re, and so does a stop after a whole turn', () => {
      const re = run("const filters = useLib('std_filters'); out[0] = filters.hilbert(in[0]).re;", noise)
      expect(runShift(0, noise)).toEqual(re)
      const stopped = run("const filters = useLib('std_filters'); const time = createZbuf(); time.write(time.read() + 1); out[0] = filters.freqShift(in[0], time.read() < 4800 ? 10 : 0);", noise)
      for (let i = 4800; i < noise.length; i++) expect(Math.abs(stopped[i]! - re[i]!)).toBeLessThan(1e-10)
    })

    test('takes a hz that moves on every sample or jumps without a click', () => {
      // A slow sine has no steps of its own. The largest one is that of the highest frequency it gets.
      const input = createSine(100, 48000)
      for (const hz of ['200 * noise()', 'noise() > 0 ? 200 : -200', '200 * in[0]']) {
        const sound = runShift(hz, input).subarray(24000)
        const step = findPeak(sound.slice(1).map((value, i) => value - sound[i]!))
        expect(step).toBeLessThan((2 * Math.PI * 300 * 1.01) / 48000)
        expect(findPeak(sound)).toBeLessThan(1.01)
      }
    })

    test('limits hz to half the sample rate', () => {
      expect(runShift(1e9, noise)).toEqual(runShift(24000, noise))
      expect(runShift(-1e9, noise)).toEqual(runShift(-24000, noise))
    })

    test.each(['0', '1', '-300', '24000', '1 / 0', '48000 * noise()', '1e9 * noise()'])('stays bounded and fades with hz = %s', (hz) => {
      const sound = runShift(hz, noise)
      expect(findPeak(sound)).toBeLessThan(4)
      expect(findPeak(sound.subarray(-1000))).toBeLessThan(1e-3)
    })
  })

  describe('lowpassGate', () => {
    const trigger = (length: number, level = 1) => new Float32Array(length).fill(level, 0, 1)
    /** The gate with its level as the input, and a sound that is computed. With 1 as the sound, "level" shows how far it is open. */
    const runGate = (options: string, level: Float32Array<ArrayBuffer>, sound = '1', sampleRate = 48000) =>
      run(`const filters = useLib('std_filters'); const time = createZbuf(); time.write(time.read() + 1);
        out[0] = filters.lowpassGate(${sound}, in[0], { ${options} });`, level, sampleRate)
    const createSine = (hz: number) => `sin(2 * pi * ${hz} * time.read() / samplerate)`
    const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
    /** The peak in 20 ms from a time in ms on, in dB. */
    const getLevel = (sound: Float64Array, ms: number) => 20 * Math.log10(findPeak(sound.subarray(ms * 48, (ms + 20) * 48)))
    const modes = ['lowpass', 'level', 'both'] as const

    test.each([44100, 48000, 96000])('a trigger of one sample opens it within 10 ms, and it closes by 60 dB in the decay at a sample rate of %d Hz', (sampleRate) => {
      for (const [decay, level] of [[1000, 1], [1000, 0.25], [100, 1]] as const) {
        const open = runGate(`mode: 'level', decay: msToSamples(${decay})`, trigger(1.1 * sampleRate, level), '1', sampleRate)
        const top = open.indexOf(findPeak(open))
        expect(open[top]).toBe(level)
        expect(Math.abs((top / sampleRate) * 1000 - 10)).toBeLessThan(0.05)
        // It rises all the time, and then falls all the time.
        expect(open.every((value, i) => i === 0 || (i <= top ? value > open[i - 1]! : value < open[i - 1]!))).toBe(true)
        if (level === 1) expect(open[top + Math.round((decay / 1000) * sampleRate)]! / 0.001).toBeCloseTo(1, 2)
      }
    })

    test('closes ever more slowly', () => {
      const open = runGate("mode: 'level'", trigger(96000))
      const fall = (ms: number) => getLevel(open, ms) - getLevel(open, ms + 10)
      expect(fall(10)).toBeGreaterThan(3)
      expect(fall(100)).toBeLessThan(fall(10) / 2)
      expect(fall(500)).toBeLessThan(fall(100) / 2)
      expect(fall(1500)).toBeCloseTo(0.36, 2)
    })

    test('the level and the brightness fall together', () => {
      const [low, high] = [220, 4400].map((hz) => runGate('', trigger(48000), createSine(hz)))
      for (const [ms, least] of [[50, 4], [100, 10], [200, 20]] as const) {
        expect(getLevel(low!, ms) - getLevel(high!, ms)).toBeGreaterThan(least)
        expect(getLevel(low!, ms)).toBeLessThan(getLevel(low!, ms / 2) - 3)
      }
    })

    test('a trigger with a lower level gives a softer and darker pluck', () => {
      const [full, soft] = [1, 0.1].map((level) => [220, 4400].map((hz) => findPeak(runGate('', trigger(9600, level), createSine(hz)))))
      expect(full![0]!).toBeGreaterThan(0.95)
      expect(full![1]!).toBeGreaterThan(0.95)
      expect(soft![0]!).toBeCloseTo(0.1, 2)
      expect(soft![1]!).toBeLessThan(0.03)
    })

    test('stays open during a gate, and closes from its end on', () => {
      const open = runGate("mode: 'level', decay: 4800", new Float32Array(24000).fill(1, 0, 9600))
      expect(open.subarray(480, 9600).every((value) => value === 1)).toBe(true)
      expect(open[9600]).toBeLessThan(1)
      expect(open[9599 + 4800]).toBeCloseTo(0.001, 9)
    })

    test('follows a slow level, and takes a jump down to a lower one', () => {
      const lfo = Float32Array.from({ length: 96000 }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 96000))
      const open = runGate("mode: 'level', decay: msToSamples(50)", lfo)
      expect(findPeak(open.map((value, i) => value - lfo[i]!))).toBeLessThan(0.001)
      const jump = runGate("mode: 'level'", new Float32Array(48000).fill(0.5).fill(1, 0, 4800))
      expect(jump.subarray(4800).every((value) => value >= 0.5 && value <= 1)).toBe(true)
      expect(jump[47999]).toBe(0.5)
    })

    test('a second trigger goes on from where it is, without a click', () => {
      const level = trigger(24000)
      level[4800] = 1
      level[9600] = 0.01
      const open = runGate("mode: 'level'", level)
      const once = runGate("mode: 'level'", trigger(24000))
      expect(open.subarray(0, 4800)).toEqual(once.subarray(0, 4800))
      expect(findPeak(open.subarray(4800, 5280))).toBe(1)
      // No step is larger than the first one, when it opens from 0.
      expect(findPeak(open.slice(1).map((value, i) => value - open[i]!))).toBeLessThanOrEqual(open[0]!)
      // One below the level that it still has changes nothing.
      const without = trigger(24000)
      without[4800] = 1
      expect(open).toEqual(runGate("mode: 'level'", without))
    })

    test('is as bright as the input when it is open, up to the filter at 20000 Hz', () => {
      for (const mode of ['lowpass', 'both']) {
        const response = runGate(`mode: '${mode}'`, new Float32Array(24000).fill(1), 'time.read() == 12000 ? 1 : 0').slice(12000)
        expect(analyze(response, 100, 48000).level).toBeCloseTo(0, 3)
        expect(analyze(response, 10000, 48000).level).toBeCloseTo(-0.36, 1)
        expect(analyze(response, 20000, 48000).level).toBeCloseTo(-6.02, 1)
      }
    })

    test('each mode takes away what it should', () => {
      const half = new Float32Array(48000).fill(0.1)
      const [lowpass, level, both] = modes.map((mode) => [100, 7000].map((hz) => getLevel(runGate(`mode: '${mode}'`, half, createSine(hz)), 900)))
      // At a level of 0.1, the lowpass is at 2000 Hz.
      expect(lowpass![0]!).toBeCloseTo(0, 0)
      expect(lowpass![1]!).toBeLessThan(-22)
      expect(level![0]!).toBeCloseTo(-20, 1)
      expect(level![1]!).toBeCloseTo(-20, 1)
      expect(both![0]!).toBeCloseTo(-20, 0)
      expect(both![1]!).toBeLessThan(-42)
    })

    test('the mode can come from a param, is both if it is left out, and a misspelled one is an error', () => {
      const param = run("const filters = useLib('std_filters'); const mode = createParam({ choices: ['both', 'level'] }); out[0] = filters.lowpassGate(1, in[0], { mode });", trigger(4800))
      expect(param).toEqual(runGate("mode: 'both'", trigger(4800)))
      expect(runGate('', trigger(4800))).toEqual(param)
      expect(compile("const { lowpassGate } = useLib('std_filters'); out[0] = lowpassGate(1, 1, { mode: 'bth' });", standardLibs).patch).toBeNull()
    })

    test('is silent before the first trigger, and again once it is closed', () => {
      for (const mode of modes) {
        const silent = run(`const filters = useLib('std_filters'); out[0] = filters.lowpassGate(1 + noise(), 0, { mode: '${mode}' });`, trigger(4800))
        expect(findPeak(silent)).toBe(0)
        const sound = runGate(`mode: '${mode}', decay: 4800`, trigger(48000), '1 + noise()')
        expect(findPeak(sound.subarray(-4800))).toBeLessThan(1e-9)
      }
    })

    test('sounds the same in an oversample block', () => {
      const inside = run("const { lowpassGate } = useLib('std_filters'); let y = 0; oversample (4) y = lowpassGate(1, in[0], { mode: 'level' }); out[0] = y;", new Float32Array(24000).fill(1, 0, 4800))
      const outside = runGate("mode: 'level'", new Float32Array(24000).fill(1, 0, 4800))
      for (const ms of [100, 200, 400]) expect(getLevel(inside, ms)).toBeCloseTo(getLevel(outside, ms), 0)
    })

    /** Loud noise, and then silence. */
    const count = 12000
    let seed = 1
    const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))

    test.each(['1', '0.1', '-1', '1e9', 'abs(noise())', 'noise() > 0', '1e9 * noise()', 'in[0]'])('stays bounded and fades at all limits with a level of %s', (level) => {
      for (const mode of modes) {
        for (const decay of ['-1', '0', '4800', '1e9']) {
          for (const resonance of [-1, 0, 0.7, 5]) {
            const sound = run(`const filters = useLib('std_filters'); out[0] = filters.lowpassGate(in[0], ${level}, { decay: ${decay}, resonance: ${resonance}, mode: '${mode}' });`, noise)
            // A full resonance is a Q of 100.
            expect(findPeak(sound)).toBeLessThan(mode === 'level' ? 1.0001 : resonance > 1 ? 100 : 8)
            expect(findPeak(sound.subarray(-1000))).toBeLessThanOrEqual(findPeak(sound.subarray(0, count)))
          }
        }
      }
    })
  })

  describe('biquad', () => {
    const types = ['low', 'high', 'band', 'notch', 'allpass', 'bell', 'lowShelf', 'highShelf'] as const

    /** The coefficients b0, b1, b2, a1 and a2 as the Audio EQ Cookbook writes them, divided by a0. */
    function computeCoefficients(type: (typeof types)[number], hz: number, q: number, gain: number, sampleRate: number): number[] {
      const w = (2 * Math.PI * hz) / sampleRate
      const cos = Math.cos(w)
      const alpha = Math.sin(w) / (2 * q)
      const a = 10 ** (gain / 40)
      const root = 2 * Math.sqrt(a) * alpha
      const plain = [1 + alpha, -2 * cos, 1 - alpha]
      const [b0, b1, b2, a0, a1, a2] = {
        low: [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, ...plain],
        high: [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, ...plain],
        band: [alpha, 0, -alpha, ...plain],
        notch: [1, -2 * cos, 1, ...plain],
        allpass: [1 - alpha, -2 * cos, 1 + alpha, ...plain],
        bell: [1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, -2 * cos, 1 - alpha / a],
        lowShelf: [
          a * (a + 1 - (a - 1) * cos + root), 2 * a * (a - 1 - (a + 1) * cos), a * (a + 1 - (a - 1) * cos - root),
          a + 1 + (a - 1) * cos + root, -2 * (a - 1 + (a + 1) * cos), a + 1 + (a - 1) * cos - root,
        ],
        highShelf: [
          a * (a + 1 + (a - 1) * cos + root), -2 * a * (a - 1 + (a + 1) * cos), a * (a + 1 + (a - 1) * cos - root),
          a + 1 - (a - 1) * cos + root, 2 * (a - 1 - (a + 1) * cos), a + 1 - (a - 1) * cos - root,
        ],
      }[type] as [number, number, number, number, number, number]
      return [b0, b1, b2, a1, a2].map((value) => value / a0)
    }

    /** The difference equation, written out. */
    function filter(input: Float32Array, [b0, b1, b2, a1, a2]: number[]): number[] {
      const output: number[] = []
      input.forEach((x, i) => {
        output.push(b0! * x + b1! * (input[i - 1] ?? 0) + b2! * (input[i - 2] ?? 0) - a1! * (output[i - 1] ?? 0) - a2! * (output[i - 2] ?? 0))
      })
      return output
    }

    const findDifference = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(a).reduce((most, value, i) => Math.max(most, Math.abs(value - b[i]!)), 0)

    test.each(types)('%s gives the samples of the cookbook', (type) => {
      const settings = [[0.5, 9], [Math.SQRT1_2, -12], [8, 6]] as const
      for (const { hz, sampleRate } of places) {
        for (const [q, gain] of settings) {
          const response = run(`const filters = useLib('std_filters'); out[0] = filters.biquad(in[0], ${hz}, { type: '${type}', q: ${q}, gain: ${gain} });`, impulse, sampleRate)
          expect(findDifference(response, filter(impulse, computeCoefficients(type, hz, q, gain, sampleRate)))).toBeLessThan(1e-9)
        }
      }
    })

    test('rawBiquad computes the difference equation', () => {
      const [b0, b1, b2, a1, a2] = [0.3, -0.2, 0.7, -1.1, 0.6]
      const response = run(`const filters = useLib('std_filters'); out[0] = filters.rawBiquad(in[0], { b0: ${b0}, b1: ${b1}, b2: ${b2}, a1: ${a1}, a2: ${a2} });`, impulse)
      expect(findDifference(response, filter(impulse, [b0, b1, b2, a1, a2]))).toBeLessThan(1e-12)
    })

    test('has a q of 0.707 and no gain if they are left out', () => {
      const play = (options: string) => run(`const filters = useLib('std_filters'); out[0] = filters.biquad(in[0], 1000, { ${options} });`, impulse)
      expect(play("type: 'low'")).toEqual(play("type: 'low', q: sqrt(0.5), gain: 12"))
      for (const type of ['bell', 'lowShelf', 'highShelf']) expect(findDifference(play(`type: '${type}'`), impulse)).toBeLessThan(1e-12)
    })

    test('gives the same for a type from a menu, also from one with only some of them', () => {
      const play = (start: string, type: string) => run(`const filters = useLib('std_filters'); ${start} out[0] = filters.biquad(in[0], 1000, { type: ${type}, q: 2, gain: 6 });`, impulse)
      for (const type of types) {
        for (const choices of [types, [type, type === 'low' ? 'high' : 'low']]) {
          const menu = `const type = createParam({ choices: [${choices.map((name) => `'${name}'`).join(', ')}], default: '${type}' });`
          expect(play(menu, 'type')).toEqual(play('', `'${type}'`))
        }
      }
    })

    test('does not take a misspelled type', () => {
      const source = "const filters = useLib('std_filters'); out[0] = filters.biquad(in[0], 1000, { type: 'bel' });"
      expect(describeDiagnostics(source, compile(source, standardLibs).diagnostics).join()).toContain('has no member "bel"')
    })

    const count = 24000
    let seed = 1
    const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))
    const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)

    test.each(types)('%s stays bounded and fades, however fast everything moves', (type) => {
      for (const hz of ['-100', '0', '1e9', 'noise() > 0 ? 24000 : 0', '20 + 23500 * abs(noise())']) {
        for (const [q, gain] of [['0', '12'], ['10', '-12'], ['1e9', '0'], ['5 + 5 * noise()', '12 * noise()']]) {
          const response = run(`const filters = useLib('std_filters'); out[0] = filters.biquad(in[0], ${hz}, { type: '${type}', q: ${q}, gain: ${gain} });`, noise)
          expect(findPeak(response)).toBeLessThan(400)
          expect(findPeak(response.subarray(-1000))).toBeLessThanOrEqual(findPeak(response.subarray(0, count)))
        }
      }
    })
  })

  test.each([44100, 96000])('dcBlocker removes an offset at a sample rate of %d Hz, and nearly nothing else', (sampleRate) => {
    const offset = run("const filters = useLib('std_filters'); out[0] = filters.dcBlocker(in[0]);", new Float32Array(sampleRate).fill(0.5), sampleRate)
    expect(offset[0]).toBe(0.5)
    expect(Math.abs(offset.at(-1)!)).toBeLessThan(1e-9)
    expect(measure('dcBlocker(in[0])', 10, sampleRate).level).toBeCloseTo(halfPower, 1)
    expect(measure('dcBlocker(in[0])', 1000, sampleRate).level).toBeCloseTo(0, 1)
  })
})

describe('granular', () => {
  const second = 48000
  const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
  const findDifference = (a: Float64Array, b: Float64Array) => findPeak(a.map((value, i) => value - b[i]!))
  const getLevel = (values: ArrayLike<number>) => 10 * Math.log10(Array.from(values).reduce((sum, value) => sum + value * value, 0) / values.length)
  /** Fades in, so that it does not start with a corner. */
  const createTone = (hz: number, length: number) => Float32Array.from({ length }, (_, i) => Math.min(i / 9600, 1) ** 3 * Math.sin((2 * Math.PI * hz * i) / second))
  function createNoise(length: number): Float32Array<ArrayBuffer> {
    let seed = 1
    return Float32Array.from({ length }, () => (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1)
  }
  const noise = createNoise(2 * second)
  const other = noise.toReversed()
  /** A single grain at the start of the sample 24000, as it is. */
  const single = 'hz: 0, trig: n == 24000, scatter: 0, width: 0, mix: 1'

  /** Both sides of the grains, in a patch where "n" is the number of samples so far. */
  function play(options: string, left: Float32Array<ArrayBuffer>, right = left, sampleRate = second): [Float64Array, Float64Array] {
    const code = `const { grains } = useLib('std_granular'); const counter = createZbuf(); const n = counter.read(); counter.write(n + 1); const y = grains([in[0], in[1]], { ${options} }); out[0] = y[0] + 0 * n; out[1] = y[1];`
    const { patch, diagnostics } = compile(code, standardLibs)
    expect(describeDiagnostics(code, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, left.length)
    return instance.process([left, right]) as [Float64Array, Float64Array]
  }

  /** How much a frequency is in a part of a signal. */
  function measure(values: Float64Array, hz: number, from: number, length: number): number {
    let [re, im] = [0, 0]
    for (let i = 0; i < length; i++) {
      const y = values[from + i]! * (1 - Math.cos((2 * Math.PI * i) / length))
      re += y * Math.cos((2 * Math.PI * hz * i) / second)
      im += y * Math.sin((2 * Math.PI * hz * i) / second)
    }
    return (2 * Math.hypot(re, im)) / length
  }

  /** A click or a corner would stand out in the fourth difference, in which a slow tone almost disappears. */
  const findRoughness = (y: Float64Array) => findPeak(y.map((_, i) => (i < 4 ? 0 : y[i]! - 4 * y[i - 1]! + 6 * y[i - 2]! - 4 * y[i - 3]! + y[i - 4]!)))

  test('works without any options, and gives the same each time', () => {
    const code = "const { grains } = useLib('std_granular'); const y = grains([in[0], in[1]]); out[0] = y[0]; out[1] = y[1];"
    const { patch, diagnostics } = compile(code, standardLibs)
    expect(describeDiagnostics(code, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const create = () => new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, second, noise.length).process([noise, other])
    const result = create()
    expect(result).toEqual(create())
    const all = 'time: msToSamples(200), scatter: msToSamples(100), length: msToSamples(100), hz: 20, jitter: 1, trig: 0, semitones: 0, detune: 0, window: \'hann\', width: 1, freeze: 0, mix: 0.5, maxTime: msToSamples(3000)'
    expect(result).toEqual(play(all, noise, other))
  })

  test('a grain is a piece of the input as it was, under the window', () => {
    for (const [window, shape] of [['hann', (x: number) => Math.sin(Math.PI * x) ** 2], ['triangle', (x: number) => 1 - Math.abs(2 * x - 1)]] as const) {
      const [left, right] = play(`${single}, time: 9000, length: 4800, window: '${window}'`, noise, other)
      for (const [side, input] of [[left, noise], [right, other]] as const) {
        side.forEach((y, i) => {
          const x = (i - 24000) / 4800
          expect(y).toBeCloseTo(x < 0 || x >= 1 ? 0 : shape(x) * input[i - 9000]!, 9)
        })
      }
    }
  })

  test('the pitch changes the tone, but not the length of a grain', () => {
    for (const semitones of [-24, -7, 5, 12, 24]) {
      const [y] = play(`hz: 0, trig: n == 72000, width: 0, mix: 1, scatter: 0, time: 0, length: 9600, semitones: ${semitones}`, createTone(400, 2 * second))
      const hz = 400 * 2 ** (semitones / 12)
      // Two windows on top of each other leave 3/4.
      expect(measure(y, hz, 72000, 9600)).toBeCloseTo(0.75, 1)
      for (const wrong of [hz / 1.5, hz * 1.5]) expect(measure(y, wrong, 72000, 9600)).toBeLessThan(0.05)
      expect(findPeak(y.subarray(81600))).toBe(0)
      expect(findPeak(y.subarray(81000, 81600))).toBeGreaterThan(0)
    }
  })

  test('nothing comes back mirrored from a shift up', () => {
    const wet = 'hz: 40, length: 4800, mix: 1, width: 0, semitones: 12'
    expect(getLevel(play(wet, createTone(16000, second))[0]!.subarray(24000))).toBeLessThan(-25)
    expect(getLevel(play(wet, createTone(3000, second))[0]!.subarray(24000))).toBeGreaterThan(-8)
  })

  test('without a jitter, the grains start evenly, and with one, there are as many', () => {
    // Each grain is as short as possible, and never 0 in the middle.
    const count = (options: string) => {
      const [y] = play(`length: 48, time: 0, scatter: 0, width: 0, mix: 1, window: 'triangle', ${options}`, new Float32Array(2 * second).fill(1))
      const starts: number[] = []
      y.forEach((value, i) => i > second / 10 && value > 0 && y[i - 1] === 0 && starts.push(i))
      return starts
    }
    const even = count('hz: 20, jitter: 0')
    expect(new Set(even.slice(1).map((start, i) => start - even[i]!))).toEqual(new Set([2400]))
    const random = count('hz: 20, jitter: 1')
    expect(Math.abs(random.length - even.length)).toBeLessThanOrEqual(1)
    expect(new Set(random.slice(1).map((start, i) => start - random[i]!)).size).toBeGreaterThan(20)
    expect(count('hz: 0, trig: wrap(n, 0, 6000) == 0').length).toBe(15)
    expect(count('hz: 0')).toEqual([])
  })

  test.each([20, 40, 80, 1000])('scattered grains keep the level, at %d per second', (hz) => {
    const [left, right] = play(`hz: ${hz}, scatter: msToSamples(500), mix: 1`, noise)
    for (const side of [left, right]) {
      const change = getLevel(side.subarray(36000)) - getLevel(noise)
      expect(change).toBeGreaterThan(-4)
      expect(change).toBeLessThan(1)
    }
  })

  test('grains of the same moment add up to the input, and do not get louder', () => {
    for (const options of ['hz: 40, length: 4800', 'hz: 80, length: 4800', 'hz: 200, length: 24000, time: 0']) {
      const [y] = play(`${options}, scatter: 0, jitter: 0, width: 0, mix: 1`, noise)
      expect(getLevel(y.subarray(60000))).toBeCloseTo(getLevel(noise.subarray(20000)), 0)
      expect(findPeak(y.subarray(60000))).toBeLessThan(1.001)
    }
  })

  test('the scatter also counts for grains that are longer than the time', () => {
    const [y] = play('hz: 200, length: 24000, time: 0, scatter: 4800, width: 0, mix: 1', noise)
    // Many sounds that have nothing in common get beyond the peak of a single one.
    expect(findPeak(y.subarray(60000))).toBeGreaterThan(1.3)
    expect(getLevel(y.subarray(60000))).toBeCloseTo(getLevel(noise), 0)
  })

  test('with more than fit, the grains go on evenly instead of all at once', () => {
    const [y] = play('hz: 24000, length: 12000, scatter: 24000, jitter: 0, width: 0, mix: 1', noise)
    const levels = Array.from({ length: 20 }, (_, i) => getLevel(y.subarray(45000 + i * 2400, 47400 + i * 2400)))
    expect(Math.max(...levels) - Math.min(...levels)).toBeLessThan(2)
  })

  test('width spreads the grains, and leaves the sides as they are at 0', () => {
    const [left, right] = play('width: 0, mix: 1', noise)
    expect(left).toEqual(right)
    const [wideLeft, wideRight] = play('width: 1, mix: 1', noise)
    expect(findDifference(wideLeft, wideRight)).toBeGreaterThan(0.2)
  })

  test('a freeze goes on with what is there, and lets nothing new in', () => {
    // Two different tones, the second of which only comes once it is frozen.
    const input = createTone(500, 2 * second).map((x, i) => (i < 40000 ? x : Math.sin((2 * Math.PI * 3000 * i) / second)))
    const [y] = play('width: 0, scatter: 9600, mix: 1, freeze: n > 36000, hz: 40', input)
    expect(measure(y, 500, 60000, 36000)).toBeGreaterThan(0.05)
    expect(measure(y, 3000, 60000, 36000)).toBeLessThan(1e-4)
    expect(getLevel(y.subarray(60000))).toBeGreaterThan(-9)
    const [after] = play('width: 0, mix: 1, freeze: n > 36000 && n < 50000, hz: 40', input)
    expect(getLevel(after.subarray(80000))).toBeGreaterThan(-9)
    expect(measure(after, 500, 80000, 16000)).toBeLessThan(1e-3)
  })

  // None may get to where the input is written, or a piece of it would be cut off.
  test.each([
    ['close to the latest sample', 'time: 0, scatter: 0, semitones: 24, length: msToSamples(200), hz: 40'],
    ['close to it when it freezes', 'time: 0, scatter: 0, semitones: 12, detune: 12, hz: 40, freeze: fract(n / 12000) > 0.5'],
    ['far away', 'time: 1e9, semitones: -24, length: msToSamples(300), maxTime: msToSamples(400), hz: 40'],
    ['far away when it freezes', 'time: 0, scatter: 1e9, detune: 24, maxTime: msToSamples(300), hz: 40, freeze: fract(n / 9000) > 0.5'],
    ['while all settings move', "time: 9000 * (1 + noise()), scatter: 9000 * noise(), length: 9000 * (1 + noise()), semitones: 24 * noise(), detune: 5 * noise(), jitter: noise(), width: noise(), hz: 50 * (1 + noise())"],
    ['when the window changes', "window: fract(n / 8000) > 0.5 ? 'triangle' : 'tukey'"],
  ])('grains do not click %s', (_, options) => {
    const [y] = play(`mix: 1, ${options}`, createTone(100, 2 * second))
    expect(findPeak(y)).toBeGreaterThan(0.5)
    // A step of a tenth would be 0.3 or more.
    expect(findRoughness(y)).toBeLessThan(0.02)
  })

  test.each([44100, 96000, 192000])('works at a sample rate of %d Hz', (sampleRate) => {
    const [y] = play('mix: 1', createNoise(sampleRate), undefined, sampleRate)
    expect(getLevel(y.subarray(0.4 * sampleRate))).toBeGreaterThan(-12)
    expect(findPeak(y)).toBeLessThan(4)
  })

  test.each(['time: -5', 'length: 0', 'length: 1e9', 'hz: -5', 'hz: 1e9', 'semitones: 1e9', 'jitter: 9', 'maxTime: 1', 'width: 9'])('stays finite with %s', (options) => {
    expect(findPeak(play(`mix: 1, ${options}`, noise)[0])).toBeLessThan(6)
  })

  test('the mix goes from the dry signal to the grains in a straight line', () => {
    const [dry, part, wet] = [0, 0.25, 1].map((mix) => play(`mix: ${mix}`, noise, other))
    expect(dry).toEqual([Float64Array.from(noise), Float64Array.from(other)])
    part!.forEach((side, c) => expect(findDifference(side, side.map((_, i) => 0.75 * dry![c]![i]! + 0.25 * wet![c]![i]!))).toBeLessThan(1e-12))
  })

  test.each(['hamming', 'rectangle', 'han'])('the window %s is an error that lists the others', (window) => {
    const source = `const { grains } = useLib('std_granular'); out[0] = grains([in[0], in[1]], { window: '${window}' })[0];`
    const { patch, diagnostics } = compile(source, standardLibs)
    expect(patch).toBeNull()
    expect(describeDiagnostics(source, diagnostics)).toEqual([expect.stringContaining('"blackmanHarris" and "gaussian"')])
  })
})

describe('lists', () => {
  const lib = "const { reverse, rotate, join, slice, interleave } = useLib('std_lists');"
  /** Compiles without the warnings about the operators that are not used. */
  const compileCall = (code: string) => {
    const source = `${lib}\n${code}`
    const { patch, diagnostics } = compile(source, standardLibs)
    return { patch, errors: describeDiagnostics(source, diagnostics.filter(({ severity }) => severity === 'error')) }
  }
  const compute = (code: string, x = 0) => {
    const { patch, errors } = compileCall(code)
    expect(errors).toEqual([])
    const { bytes, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, 1)
    return instance.process([new Float32Array([x])]).map((output) => output[0]!)
  }
  /** The items of a list, in which x is the input. */
  const list = (call: string, x = 0) => {
    const [length, ...items] = compute(`const x = in[0]; const list = ${call}; out[0] = list.length + x * 0; for (let i = 0; i < list.length; i++) out[i + 1] = list[i];`, x)
    expect(items.length).toBe(length!)
    return items
  }

  test.each([
    ['reverse([1, 2, 3])', [3, 2, 1]],
    ['rotate([1, 2, 3, 4], 0)', [1, 2, 3, 4]],
    ['rotate([1, 2, 3, 4], 1)', [4, 1, 2, 3]],
    ['rotate([1, 2, 3, 4], -1)', [2, 3, 4, 1]],
    ['rotate([1, 2, 3, 4], 9)', [4, 1, 2, 3]],
    ['rotate([1, 2, 3, 4], 1.9)', [4, 1, 2, 3]],
    ['rotate([1, 2, 3, 4], -0.5)', [2, 3, 4, 1]],
    ['join([1, 2, 3], [7, 8])', [1, 2, 3, 7, 8]],
    ['slice([1, 2, 3, 4], 1, 2)', [2, 3]],
    ['slice([1, 2, 3, 4], 1.9, 2)', [2, 3]],
    ['slice([1, 2, 3, 4], 3, 2)', [4, 1]],
    ['slice([1, 2, 3, 4], -2, 2)', [3, 4]],
    ['slice([1, 2, 3], 0, 7)', [1, 2, 3, 1, 2, 3, 1]],
    ['slice([1, 2, 3], 1, 0)', []],
    ['interleave([1, 2], [7, 8])', [1, 7, 2, 8]],
    ['interleave([1, 2, 3, 4], [7])', [1, 7, 2, 3, 4]],
    ['interleave([1], [7, 8, 9])', [1, 7, 8, 9]],
    ['reverse(join([1, 2], rotate(slice([3, 4, 5, 6], 0, 3), 1)))', [4, 3, 5, 2, 1]],
  ])('%s', (call, expected) => expect(list(call)).toEqual(expected))

  test.each([
    ['reverse([])', []],
    ['rotate([], 1)', []],
    ['join([], [])', []],
    ['join([], [1])', [1]],
    ['join([1], [])', [1]],
    ['slice([], 0, 0)', []],
    ['interleave([], [])', []],
    ['interleave([], [1, 2])', [1, 2]],
    ['interleave([1, 2], [])', [1, 2]],
  ])('%s, with an empty list', (call, expected) => expect(list(call)).toEqual(expected))

  test('rotate and slice take a position that changes, and give the same as for a constant', () => {
    for (const x of [-5, -1.5, 0, 0.5, 1, 3, 4.25]) {
      expect(list('rotate([1, 2, 3, 4], x)', x)).toEqual(list(`rotate([1, 2, 3, 4], ${x})`))
      expect(list('slice([1, 2, 3, 4], x, 6)', x)).toEqual(list(`slice([1, 2, 3, 4], ${x}, 6)`))
    }
  })

  test('rotate moves a rhythm like the shift of euclid', () => {
    const steps = 'fn(i) => euclid(i, 3, 8'
    for (const shift of [-1, 2]) {
      const code = (call: string) => `const { euclid } = useLib('std_seq'); const list = ${call}; for (let i = 0; i < 8; i++) out[i] = list[i];`
      expect(compute(code(`rotate(makeList(8, ${steps})), ${shift})`))).toEqual(compute(code(`makeList(8, ${steps}, { shift: ${shift} }))`)))
    }
  })

  test('take items of any kind', () => {
    expect(compute("out[0] = rotate(['a', 'b'], 1)[0] == 'b'; out[1] = reverse([abs, sqrt])[0](4);")).toEqual([1, 2])
    expect(compute('out[0] = rotate([{ x: 1 }, { x: 2 }], in[0])[0].x; out[1] = join([1], [{ x: 5 }])[1].x;', 1)).toEqual([2, 5])
  })

  test('report a wrong call where it is', () => {
    const { errors: count } = compileCall('out[0] = slice([1, 2], 0, in[0])[0];')
    expect(count).toHaveLength(1)
    expect(count[0]).toStartWith('error 2:10 [slice([1, 2], 0, in[0])] This call does not fit "slice". The number of items in a list has to be known while compiling')
    expect(compileCall('out[0] = join([1], 2)[0];').errors).toEqual(['error 2:10 [join([1], 2)] This call does not fit "join". "b" is a number, so it has no member "length"'])
    expect(compileCall('out[0] = slice([], 0, 2)[0];').errors).toEqual(['error 2:10 [slice([], 0, 2)] This call does not fit the function. "list" has no items, so there is none to read'])
  })
})

describe('modulation', () => {
  const second = 48000
  const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
  const findDifference = (a: Float64Array, b: Float64Array) => findPeak(a.map((value, i) => value - b[i]!))
  const createImpulse = (length: number) => new Float32Array(length).fill(1, 0, 1)
  const createTone = (hz: number, length: number) => Float32Array.from({ length }, (_, i) => Math.sin((2 * Math.PI * hz * i) / second))
  /** Noise at full scale, and then silence. */
  function createNoise(length: number, end = length): Float32Array<ArrayBuffer> {
    let seed = 1
    return Float32Array.from({ length }, (_, i) => (i < end ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))
  }
  const noise = createNoise(12000)
  const other = noise.toReversed()

  /** Both sides of an effect of the lib, in a patch where "n" is the number of samples so far. */
  function play(name: string, options: string, left: Float32Array<ArrayBuffer>, right = left, sampleRate = second): [Float64Array, Float64Array] {
    const code = `const m = useLib('std_modulation'); const counter = createZbuf(); const n = counter.read(); counter.write(n + 1); const y = m.${name}([in[0], in[1]], { ${options} }); out[0] = y[0] + 0 * n; out[1] = y[1];`
    const { patch, diagnostics } = compile(code, standardLibs)
    expect(describeDiagnostics(code, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, left.length)
    return instance.process([left, right]) as [Float64Array, Float64Array]
  }

  /** The factor for the level that an impulse response gives a frequency. */
  function getGain(response: Float64Array, hz: number, sampleRate = second): number {
    const w = (2 * Math.PI * hz) / sampleRate
    const re = response.reduce((sum, value, i) => sum + value * Math.cos(w * i), 0)
    const im = response.reduce((sum, value, i) => sum + value * Math.sin(w * i), 0)
    return Math.hypot(re, im)
  }

  test.each([
    ['phaser', 'hz: 0.3, phase: 0, spread: 0.25, low: 200, high: 2000, stages: 4, feedback: 0.4, mix: 0.5'],
    ['flanger', 'hz: 0.2, phase: 0, spread: 0.25, low: 150, high: 2500, feedback: 0.4, mix: 0.5'],
    ['chorus', 'hz: 0.5, phase: 0, spread: 0.5, time: msToSamples(7), depth: 0.3, mix: 0.5'],
    ['tremolo', 'hz: 5, phase: 0, spread: 0, depth: 0.5'],
  ])('%s works without any options', (name, all) => {
    const code = `const { ${name} } = useLib('std_modulation'); const y = ${name}([in[0], in[1]]); out[0] = y[0]; out[1] = y[1];`
    const { patch, diagnostics } = compile(code, standardLibs)
    expect(describeDiagnostics(code, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, second, noise.length)
    expect(instance.process([noise, other])).toEqual(play(name, all, noise, other))
  })

  // What the effects share. The options are for a clear movement.
  describe.each([
    ['phaser', 'low: 100, high: 5000'],
    ['flanger', 'low: 100, high: 5000'],
    ['chorus', 'depth: 0.9'],
    ['tremolo', 'depth: 1'],
  ])('the LFO of %s', (name, options) => {
    test('can be replaced by a phase', () => {
      const own = play(name, `${options}, hz: 4`, noise, other)
      const phase = play(name, `${options}, hz: 0, phase: 4 * n / samplerate`, noise, other)
      own.forEach((side, c) => expect(findDifference(side, phase[c]!)).toBeLessThan(1e-6))
      expect(findDifference(own[0], play(name, `${options}, hz: 0`, noise, other)[0])).toBeGreaterThan(0.1)
    })

    test('is ahead on the right by the spread', () => {
      const [left, right] = play(name, `${options}, hz: 4, spread: 0.3`, noise)
      expect(left).toEqual(play(name, `${options}, hz: 4, spread: 0`, noise)[0])
      expect(findDifference(right, play(name, `${options}, hz: 4, phase: 0.3`, noise)[0])).toBeLessThan(1e-9)
      const [same, too] = play(name, `${options}, hz: 4, spread: 0`, noise)
      expect(same).toEqual(too)
    })

    test('can jump without a click', () => {
      const tone = createTone(100, 24000)
      const [side] = play(name, `${options}, hz: 0, phase: n < 12000 ? 0 : 0.5`, tone)
      // A click would stand out in the fourth difference, in which a slow tone almost disappears.
      const rough = side.map((_, i) => (i < 9000 ? 0 : side[i]! - 4 * side[i - 1]! + 6 * side[i - 2]! - 4 * side[i - 3]! + side[i - 4]!))
      expect(findPeak(rough)).toBeLessThan(0.001)
      expect(findPeak(side)).toBeLessThan(1.5)
    })

    test('a misspelled option is an error', () => {
      const code = `const m = useLib('std_modulation'); out[0] = m.${name}([in[0], in[1]], { spred: 0.5 })[0];`
      expect(compile(code, standardLibs).patch).toBeNull()
    })
  })

  test.each(['phaser', 'flanger', 'chorus'])('the mix of %s goes from the dry signal to the effect in a straight line', (name) => {
    const [dry, part, wet] = [0, 0.25, 1].map((mix) => play(name, `mix: ${mix}`, noise, other))
    expect(dry).toEqual([Float64Array.from(noise), Float64Array.from(other)])
    part!.forEach((side, c) => expect(findDifference(side, side.map((_, i) => 0.75 * dry![c]![i]! + 0.25 * wet![c]![i]!))).toBeLessThan(1e-12))
    expect(play(name, 'mix: 7', noise, other)).toEqual(wet!)
  })

  describe.each(['phaser', 'flanger'])('the feedback of %s', (name) => {
    test('is limited', () => {
      expect(play(name, 'feedback: 5', noise)).toEqual(play(name, 'feedback: 0.998', noise))
      expect(play(name, 'feedback: -5', noise)).toEqual(play(name, 'feedback: -0.998', noise))
    })

    // The noise ends after a quarter of the samples.
    test.each(['0.3', '1000 * noise()', '24000'])('nothing adds up, however much moves, at a hz of %s', (hz) => {
      const input = createNoise(4 * second, second)
      for (const range of ['low: 20, high: 1e9', 'low: noise() > 0 ? 20 : 1e9, high: noise() > 0 ? 20 : 1e9', 'low: 50, high: 24000, spread: noise()']) {
        for (const feedback of ['1', '-1', 'noise() > 0 ? 1 : -1']) {
          const [left, right] = play(name, `hz: ${hz}, ${range}, feedback: ${feedback}, mix: 1`, input)
          for (const side of [left, right]) {
            expect(findPeak(side)).toBeLessThan(8)
            expect(findPeak(side.subarray(3 * second))).toBeLessThan(findPeak(side) / 2)
          }
        }
      }
    })
  })

  describe('phaser', () => {
    test.each([44100, 48000, 96000, 192000])('takes frequencies out completely and makes none louder, at a sample rate of %d Hz', (sampleRate) => {
      for (const feedback of [0, 0.4, -0.7, 0.9]) {
        const still = `hz: 0, low: 1000, feedback: ${feedback}`
        const [wet] = play('phaser', `${still}, mix: 1`, createImpulse(sampleRate), undefined, sampleRate)
        const [half] = play('phaser', still, createImpulse(sampleRate), undefined, sampleRate)
        for (const hz of [20, 300, 1000, 5000, 20000]) {
          expect(getGain(wet, hz, sampleRate)).toBeCloseTo(1, 6)
          expect(getGain(half, hz, sampleRate)).toBeLessThan(1.000001)
        }
        // Where the four allpasses together turn by half a period, or by one and a half.
        for (const angle of [Math.PI / 8, (3 * Math.PI) / 8]) {
          const hz = (sampleRate / Math.PI) * Math.atan(Math.tan((Math.PI * 1000) / sampleRate) * Math.tan(angle))
          expect(getGain(half, hz, sampleRate)).toBeCloseTo(0, 6)
        }
        // In the middle, they turn by a whole period.
        expect(getGain(half, 1000, sampleRate)).toBeCloseTo(1, 6)
      }
    })

    test('sweeps from low to high', () => {
      const at = (options: string) => play('phaser', `hz: 0, spread: 0, ${options}`, noise)
      expect(findDifference(at('phase: 0.5, high: 3000')[0], at('low: 3000')[0])).toBeLessThan(1e-9)
      // In the middle of the way, as many octaves from one as from the other.
      expect(findDifference(at('phase: 0.25, low: 500, high: 2000')[0], at('low: 1000')[0])).toBeLessThan(1e-9)
    })

    test('has as many allpasses as stages, up to 16', () => {
      const chain = (count: number) => run(`const { allpass } = useLib('std_filters'); out[0] = ${Array.from({ length: count }).reduce<string>((x) => `allpass(${x}, 700)`, 'in[0]')};`, noise)
      for (const count of [1, 3, 6]) {
        const [left] = play('phaser', `hz: 0, low: 700, stages: ${count}, feedback: 0, mix: 1`, noise)
        expect(findDifference(left, chain(count))).toBeLessThan(1e-9)
      }
      expect(play('phaser', 'stages: 100', noise)).toEqual(play('phaser', 'stages: 16', noise))
      expect(play('phaser', 'stages: -3', noise)).toEqual(play('phaser', 'stages: 1', noise))
    })

    test('the number of stages has to be constant', () => {
      const code = "const m = useLib('std_modulation'); const p = createParam(1, 9, 4); out[0] = m.phaser([in[0], in[1]], { stages: p })[0];"
      expect(compile(code, standardLibs).patch).toBeNull()
    })
  })

  describe('flanger', () => {
    test('takes out what lies between the multiples of a frequency, and leaves those as they are', () => {
      for (const feedback of [0, 0.4, 0.9]) {
        const [half] = play('flanger', `hz: 0, low: 480, feedback: ${feedback}`, createImpulse(second))
        for (const hz of [480, 960, 4800]) expect(getGain(half, hz)).toBeCloseTo(1, 6)
        for (const hz of [240, 720, 5040]) expect(getGain(half, hz)).toBeCloseTo(0, 6)
      }
    })

    test('without a feedback, it is a delay of one period, limited to 20 Hz', () => {
      const delayed = (options: string) => play('flanger', `hz: 0, feedback: 0, mix: 1, ${options}`, noise)[0]
      expect(findDifference(delayed('low: 480').subarray(100), Float64Array.from(noise.subarray(0, -100)))).toBeLessThan(1e-6)
      expect(findDifference(delayed('low: 1').subarray(2400), Float64Array.from(noise.subarray(0, -2400)))).toBeLessThan(1e-6)
    })
  })

  describe('chorus', () => {
    test('is a delay whose time swings by the depth', () => {
      // On a ramp, the difference to the input is the time.
      const ramp = Float32Array.from({ length: 2 * second }, (_, i) => i / 65536)
      const [left, right] = play('chorus', 'hz: 1, time: 400, depth: 0.25, mix: 1', ramp)
      const times = [left, right].map((side) => side.map((value, i) => (ramp[i]! - value) * 65536).subarray(second))
      for (const time of times) {
        expect(time.reduce((a, b) => Math.max(a, b))).toBeCloseTo(500, 0)
        expect(time.reduce((a, b) => Math.min(a, b))).toBeCloseTo(300, 0)
      }
      // The two sides go in opposite directions.
      expect(findPeak(times[0]!.map((time, i) => time + times[1]![i]! - 800))).toBeLessThan(0.01)
    })

    test('a depth of 0 is a plain delay, and the options are limited', () => {
      const [left] = play('chorus', 'time: 300, depth: 0, mix: 1', noise)
      expect(left.subarray(300)).toEqual(Float64Array.from(noise.subarray(0, -300)))
      for (const [beyond, limit] of [['depth: 5', 'depth: 1'], ['depth: -5', 'depth: 0'], ['time: 1e9', 'time: msToSamples(50)'], ['time: -5', 'time: 2']]) {
        expect(play('chorus', beyond!, noise)).toEqual(play('chorus', limit!, noise))
      }
    })
  })

  describe('tremolo', () => {
    const ones = new Float32Array(second).fill(1)

    test('goes from the full level down by the depth, and back', () => {
      for (const depth of [0.3, 1]) {
        const levels = [0, 0.5, 1].map((phase) => play('tremolo', `hz: 0, phase: ${phase}, depth: ${depth}`, ones)[0][second - 1]!)
        for (const [i, level] of [1, 1 - depth, 1].entries()) expect(levels[i]).toBeCloseTo(level, 12)
      }
      expect(play('tremolo', 'depth: 0', noise, other)).toEqual([Float64Array.from(noise), Float64Array.from(other)])
      expect(play('tremolo', 'depth: 5', noise)).toEqual(play('tremolo', 'depth: 1', noise))
    })

    test('with a spread of 0.5, it starts on the left and goes to the right with the same power', () => {
      const [left, right] = play('tremolo', 'hz: 1, spread: 0.5, depth: 1', ones)
      expect([left[0], right[0]]).toEqual([1, expect.closeTo(0, 12)])
      expect(left[24000 + 100]).toBeLessThan(0.01)
      left.forEach((level, i) => expect(level ** 2 + right[i]! ** 2).toBeCloseTo(1, 3))
    })
  })
})

describe('noise', () => {
  const count = 2 ** 20
  const cases = [44100, 48000, 96000].flatMap((sampleRate) => [
    { name: 'pink', slope: -3, sampleRate },
    { name: 'brown', slope: -6, sampleRate },
  ])
  const play = (name: string, sampleRate: number) => run(`const noises = useLib('std_noise'); out[0] = noises.${name}();`, new Float32Array(count), sampleRate)
  const measureRms = (values: Float64Array) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length)

  /** The power at each frequency up to half the sample rate, for a number of values that is a power of 2. */
  function measurePowers(values: Float64Array): Float64Array {
    const size = values.length
    const bits = Math.log2(size)
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < size; i++) {
      let reversed = 0
      for (let bit = 0; bit < bits; bit++) reversed |= ((i >> bit) & 1) << (bits - 1 - bit)
      re[reversed] = values[i]!
    }
    for (let half = 1; half < size; half *= 2) {
      for (let k = 0; k < half; k++) {
        const cos = Math.cos((Math.PI * k) / half)
        const sin = -Math.sin((Math.PI * k) / half)
        for (let i = k; i < size; i += 2 * half) {
          const x = re[i + half]! * cos - im[i + half]! * sin
          const y = re[i + half]! * sin + im[i + half]! * cos
          re[i + half] = re[i]! - x
          im[i + half] = im[i]! - y
          re[i]! += x
          im[i]! += y
        }
      }
    }
    return Float64Array.from({ length: size / 2 }, (_, i) => re[i]! ** 2 + im[i]! ** 2)
  }

  test.each(cases)('$name falls by $slope dB per octave at a sample rate of $sampleRate Hz', ({ name, slope, sampleRate }) => {
    const powers = measurePowers(play(name, sampleRate))
    // The mean level of each octave, from the one that starts at 62.5 Hz to the one that ends at 16 kHz.
    const levels = Array.from({ length: 8 }, (_, octave) => {
      const first = Math.round((62.5 * 2 ** octave * count) / sampleRate)
      return 10 * Math.log10(powers.subarray(first, 2 * first).reduce((sum, power) => sum + power) / first)
    })
    const offsets = levels.map((level, octave) => level - slope * (octave - 4))
    for (const offset of offsets) expect(Math.abs(offset - offsets[4]!)).toBeLessThan(1.2)
  })

  test.each(cases)('$name has an RMS of -12 dB at a sample rate of $sampleRate Hz, stays from -1 to 1 and has no offset', ({ name, sampleRate }) => {
    const values = play(name, sampleRate)
    expect(Math.abs(20 * Math.log10(measureRms(values)) + 12)).toBeLessThan(0.3)
    expect(values.every((value) => Math.abs(value) <= 1)).toBe(true)
    expect(Math.abs(values.reduce((sum, value) => sum + value) / count)).toBeLessThan(0.01)
  })

  test.each(['pink', 'brown'])('each call of %s is a noise of its own', (name) => {
    const difference = run(`const noises = useLib('std_noise'); out[0] = noises.${name}() - noises.${name}();`, new Float32Array(count))
    // Independent ones add up to twice the power.
    expect(measureRms(difference) / 0.25).toBeCloseTo(Math.SQRT2, 1)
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

  test('table takes one of a list, which can change', () => {
    const waves = 'const waves = createTables([[1, 1, 1, 1], [0, 1, 0, -1]]); let w = 1;'
    expect([...play(`${waves} out[0] = osc.table(waves[w], 6000);`, 8)]).toEqual([0, 0.5, 1, 0.5, 0, -0.5, -1, -0.5])
  })

  test('saw rises from -1 to 1 with the phase of phasor, and only changes the samples next to a jump', () => {
    const values = play('out[0] = osc.saw(4800);', 20)
    values.forEach((value, i) => expect(value).toBeCloseTo(i === 10 ? 0 : (i % 10) / 5 - 1, 9))
  })

  test('pulse is high first, for the part of the time that width says', () => {
    const values = play('out[0] = osc.pulse(4800, { width: 0.35 });', 10)
    // The edge is in the middle between two samples, so both are rounded, by 0.25.
    const expected = [1.3, 1.3, 1.3, 1.05, -0.45, -0.7, -0.7, -0.7, -0.7, -0.7]
    values.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 9))
    expect(play('out[0] = osc.pulse(440);', 1000)).toEqual(play('out[0] = osc.pulse(440, { width: 0.5 });', 1000))
  })

  /** The levels of whole numbers of periods within a second of the values, which has to be periodic. */
  function measureLevels(values: Float64Array, periods: readonly number[]): number[] {
    return periods.map((count) => {
      let re = 0
      let im = 0
      values.forEach((value, i) => {
        const angle = (2 * Math.PI * ((count * i) % values.length)) / values.length
        re += value * Math.cos(angle)
        im += value * Math.sin(angle)
      })
      return (2 * Math.hypot(re, im)) / values.length
    })
  }
  const toDb = (gain: number) => 20 * Math.log10(gain)

  // The waves repeat every 4800 samples, so that each harmonic and each alias is at a multiple of 10 Hz.
  test.each(['osc.saw(HZ)', 'osc.saw(-HZ)', 'osc.pulse(HZ)', 'osc.pulse(-HZ, { width: 0.2 })', 'osc.triangle(HZ, { rise: 0 })'])('%s has little aliasing', (call) => {
    for (const hz of [1070, 2090, 4190]) {
      const values = play(`out[0] = ${call.replace('HZ', String(hz))};`, 9600).subarray(4800)
      const [fundamental] = measureLevels(values, [hz / 10])
      const others = Array.from({ length: 1000 }, (_, i) => i).filter((i) => i % (hz / 10) !== 0)
      // Without antialiasing, this is above -32 dB.
      expect(toDb(Math.max(...measureLevels(values, others)) / fundamental!), `${hz} Hz`).toBeLessThan(-46)
    }
  })

  test('saw has the harmonics of a sawtooth wave, with only the highest ones quieter', () => {
    const levels = measureLevels(play('out[0] = osc.saw(200);', 9600).subarray(4800), [20, 100, 1000])
    const losses = [1, 5, 50].map((harmonic, i) => toDb(levels[i]! / (2 / Math.PI / harmonic)))
    expect(losses[0]).toBeCloseTo(0, 2)
    expect(losses[1]).toBeCloseTo(0, 1)
    expect(losses[2]).toBeGreaterThan(-1.4)
    expect(losses[2]).toBeLessThan(-1.1)
  })

  test('saw and pulse stay in their range, and have no DC offset at any width', () => {
    for (const hz of [30, 440, 5010, -11110, 23990]) {
      expect(Math.max(...play(`out[0] = osc.saw(${hz});`, 4800).map(Math.abs))).toBeLessThanOrEqual(1)
      for (const width of [0.001, 0.1, 0.5, 0.8]) {
        const values = play(`out[0] = osc.pulse(${hz}, { width: ${width} });`, 9600).subarray(4800)
        const context = `${hz} Hz, ${width}`
        expect(Math.max(...values), context).toBeLessThanOrEqual(2 - 2 * width + 1e-9)
        expect(Math.min(...values), context).toBeGreaterThanOrEqual(-2 * width - 1e-9)
        expect(values.reduce((sum, value) => sum + value) / values.length, context).toBeCloseTo(0, 9)
      }
    }
  })

  test('pulse is silent at a width of 0 and 1, and beyond', () => {
    for (const width of [-1, 0, 1, 3]) {
      expect(Math.max(...play(`out[0] = osc.pulse(440, { width: ${width} });`, 1000).map(Math.abs))).toBeLessThan(1e-9)
    }
  })

  /** The first output of a call that gets its frequencies from the input. */
  const follow = (call: string, frequencies: number[]) => [...run(`const osc = useLib('std_osc'); out[0] = ${call};`, new Float32Array(frequencies))]

  test('saw and pulse stand still at 0 Hz, also right at the jump', () => {
    expect(follow('osc.saw(in[0])', [0, 0, 0])).toEqual([-1, -1, -1])
    expect(follow('osc.pulse(in[0])', [0, 0, 0])).toEqual([1, 1, 1])
    const values = follow('osc.saw(in[0])', [12000, 12000, 0, 0, 0, 12000])
    expect(values).toEqual([-1, -0.5, 0, 0, 0, 0])
    for (const call of ['osc.saw(in[0])', 'osc.pulse(in[0])']) {
      const stopped = follow(call, [12000, 12000, 12000, 12000, 0, 0, 0, 1e-30, -1e-30, 0])
      expect(stopped.every((value) => Math.abs(value) <= 1)).toBe(true)
    }
  })

  test('saw falls if hz is negative', () => {
    const forwards = play('out[0] = osc.saw(440);', 1000)
    play('out[0] = osc.saw(-440);', 1000).forEach((value, i) => {
      // Both start at -1, which is where one of them ends and the other begins.
      if (i > 0) expect(value).toBeCloseTo(-forwards[i]!, 9)
    })
  })

  test('saw rounds each side of a jump with the step that crosses it, when hz changes', () => {
    // The phase goes 0, 0.5, 0.9, 0.3, 0.31: the jump is a quarter of the third step after 0.9.
    const values = follow('osc.saw(in[0])', [24000, 19200, 19200, 480, 480])
    const expected = [-1, 0, 0.8 - 0.75 ** 2, -0.4 + 0.25 ** 2, -0.38]
    values.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 6))
  })

  test('saw stays in its range when hz moves fast, through 0 and beyond the limit', () => {
    const frequencies = Array.from({ length: 20000 }, (_, i) => 440 + 30000 * Math.sin(i * 0.037) * Math.sin(i * 0.0011))
    for (const call of ['osc.saw(in[0])', 'osc.pulse(in[0])']) {
      expect(follow(call, frequencies).every((value) => Math.abs(value) <= 1 + 1e-9)).toBe(true)
    }
  })

  test('triangle goes up from 0 first, and only changes the samples next to a corner', () => {
    // The first sample is that of a wave that stood still before. The corners are in the middle between two samples.
    const expected = [0.4 / 6, 0.4, 0.8 - 1 / 60, 0.8 - 1 / 60, 0.4, 0, -0.4, 1 / 60 - 0.8, 1 / 60 - 0.8, -0.4, 0, 0.4]
    play('out[0] = osc.triangle(4800);', 12).forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 9))
    expect(play('out[0] = osc.triangle(440);', 1000)).toEqual(play('out[0] = osc.triangle(440, { rise: 0.5 });', 1000))
  })

  test('triangle rises for the part of the time that rise says, and goes through 0 where sine does', () => {
    for (const rise of [0.1, 0.5, 0.8]) {
      const values = play(`out[0] = osc.triangle(48, { rise: ${rise} });`, 2000).subarray(1000)
      const rising = values.filter((value, i) => values[(i + 1) % 1000]! > value).length
      // Both corners can fall between two samples.
      expect(Math.abs(rising - 1000 * rise)).toBeLessThanOrEqual(2)
      expect(values[0]).toBeCloseTo(0, 6)
      expect(values[500]).toBeCloseTo(0, 6)
      expect(Math.max(...values)).toBeGreaterThan(0.98)
      expect(Math.min(...values)).toBeLessThan(-0.98)
    }
  })

  test('triangle is a saw at a rise of 0 and 1, and beyond', () => {
    const saw = play('out[0] = osc.saw(3000);', 208)
    // The rising one is half a period, so 8 samples, apart from saw.
    for (const [rise, sign, offset] of [[-1, -1, 0], [0, -1, 0], [1, 1, 8], [3, 1, 8]] as const) {
      const values = play(`out[0] = osc.triangle(3000, { rise: ${rise} });`, 200)
      for (let i = 1; i < 200; i++) expect(values[i]).toBeCloseTo(sign * saw[i + offset]!, 5)
    }
  })

  test.each([['osc.triangle(HZ)', -77], ['osc.triangle(-HZ, { rise: 0.2 })', -75]] as const)('%s has very little aliasing', (call, limit) => {
    // Without antialiasing, this is above -52 dB at the two higher ones.
    for (const hz of [1070, 2090, 4190]) {
      const values = play(`out[0] = ${call.replace('HZ', String(hz))};`, 9600).subarray(4800)
      const [fundamental] = measureLevels(values, [hz / 10])
      const others = Array.from({ length: 1000 }, (_, i) => i).filter((i) => i % (hz / 10) !== 0)
      expect(toDb(Math.max(...measureLevels(values, others)) / fundamental!), `${hz} Hz`).toBeLessThan(limit)
    }
  })

  test('triangle has the harmonics of a triangle wave, with only the highest ones quieter', () => {
    const levels = measureLevels(play('out[0] = osc.triangle(200);', 9600).subarray(4800), [20, 100, 1020])
    const losses = [1, 5, 51].map((harmonic, i) => toDb(levels[i]! / (8 / Math.PI ** 2 / harmonic ** 2)))
    expect(losses[0]).toBeCloseTo(0, 2)
    expect(losses[1]).toBeCloseTo(0, 1)
    expect(losses[2]).toBeGreaterThan(-1.4)
    expect(losses[2]).toBeLessThan(-1.1)
  })

  test('triangle has no DC offset at any rise', () => {
    for (const hz of [30, 440, 5010, -11110, 23990]) {
      for (const rise of [0, 0.001, 0.1, 0.5, 0.8, 1]) {
        const values = play(`out[0] = osc.triangle(${hz}, { rise: ${rise} });`, 9600).subarray(4800)
        expect(values.reduce((sum, value) => sum + value) / values.length, `${hz} Hz, ${rise}`).toBeCloseTo(0, 9)
      }
    }
  })

  test('triangle stands still at 0 Hz, also right at a corner', () => {
    for (const rise of [0, 0.5, 1]) {
      expect(follow(`osc.triangle(in[0], { rise: ${rise} })`, [0, 0, 0]).every((value) => Math.abs(value) < 1e-9)).toBe(true)
    }
    // It gets to the peak and stays there. What comes before and after a stop is rounded.
    const values = follow('osc.triangle(in[0])', [12000, 0, 0, 0, 1e-30, -1e-30, 0])
    const expected = [1 / 6, 5 / 6, 1, 1, 1, 1, 1]
    values.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 9))
  })

  test('triangle runs backwards if hz is negative', () => {
    for (const rise of [0.2, 0.5]) {
      const forwards = play(`out[0] = osc.triangle(440, { rise: ${rise} });`, 1000)
      play(`out[0] = osc.triangle(-440, { rise: ${rise} });`, 1000).forEach((value, i) => expect(value).toBeCloseTo(-forwards[i]!, 9))
    }
  })

  test('triangle is rounded in the same way while hz changes fast, through 0 and backwards', () => {
    // Each sample is the average of the wave around it, up to one sample away and weighted by how close it is.
    const frequencies = Array.from({ length: 300 }, (_, i) => Math.fround(440 + 30000 * Math.sin(i * 0.37) * Math.sin(i * 0.011)))
    const steps = frequencies.map((hz) => Math.max(-0.5, Math.min(0.5, hz / 48000)))
    for (const rise of [0.1, 0.5]) {
      const waveAt = (phase: number) => {
        const position = phase + rise / 2 - Math.floor(phase + rise / 2)
        return position < rise ? (2 * position) / rise - 1 : 1 - (2 * (position - rise)) / (1 - rise)
      }
      let phase = 0
      follow(`osc.triangle(in[0], { rise: ${rise} })`, frequencies).forEach((value, i) => {
        let average = 0
        for (let k = 0; k < 1000; k++) {
          const time = (k + 0.5) / 1000
          average += ((1 - time) * (waveAt(phase + time * steps[i]!) + waveAt(phase - time * (steps[i - 1] ?? 0)))) / 1000
        }
        expect(value).toBeCloseTo(average, 5)
        phase += steps[i]!
      })
    }
  })

  test('triangle stays in its range when hz and rise move fast', () => {
    const frequencies = Array.from({ length: 20000 }, (_, i) => 440 + 30000 * Math.sin(i * 0.037) * Math.sin(i * 0.0011))
    for (const rise of ['0', '0.001', '0.5', '1', '0.5 + 0.5 * osc.sine(700)']) {
      expect(Math.max(...follow(`osc.triangle(in[0], { rise: ${rise} })`, frequencies).map(Math.abs)), rise).toBeLessThanOrEqual(1 + 1e-9)
    }
  })

  test('saw, pulse and triangle do not get higher than half the sample rate', () => {
    for (const call of ['saw', 'pulse', 'triangle']) {
      expect(play(`out[0] = osc.${call}(30000);`, 100)).toEqual(play(`out[0] = osc.${call}(24000);`, 100))
      expect(play(`out[0] = osc.${call}(-1e9);`, 100)).toEqual(play(`out[0] = osc.${call}(-24000);`, 100))
    }
  })

  /** A call of each oscillator, with "OPTIONS" after its own ones. */
  const oscillators = ['phasor(HZ, { OPTIONS })', 'sine(HZ, { OPTIONS })', 'table(wave, HZ, { OPTIONS })', 'saw(HZ, { OPTIONS })',
    'pulse(HZ, { width: 0.3, OPTIONS })', 'triangle(HZ, { rise: 0.3, OPTIONS })',
    'fm(HZ, { ratio: 2, depth: 3, OPTIONS })']
  /** What an oscillator plays with the options. The input can be used in them. */
  const playWith = (oscillator: string, options: string, input: ArrayLike<number>, hz = '441') => {
    const call = oscillator.replace('HZ', hz).replace('OPTIONS', options)
    const wave = call.includes('wave') ? 'const wave = createTable(8, fn(i) => i * i - 9);' : ''
    return [...run(`const osc = useLib('std_osc'); ${wave} out[0] = osc.${call};`, Float32Array.from(input))]
  }
  const trigsAt = (length: number, ...places: number[]) => Array.from({ length }, (_, i) => Number(places.includes(i)))

  test.each(oscillators)('%s is the same without a phase and a reset as with 0 for both', (oscillator) => {
    const input = Array.from({ length: 2000 }, (_, i) => 440 + 30000 * Math.sin(i * 0.37) * Math.sin(i * 0.011))
    expect(playWith(oscillator, 'phase: 0, reset: 0', input, 'in[0]')).toEqual(playWith(oscillator, '', input, 'in[0]'))
  })

  test.each(oscillators)('%s starts again with a trigger, exactly as with the patch', (oscillator) => {
    for (const hz of ['441', '-5000', '12000']) {
      for (const options of ['', 'phase: 0.4,']) {
        const fromStart = playWith(oscillator, options, trigsAt(500), hz)
        const values = playWith(oscillator, `${options} reset: in[0]`, trigsAt(1000, 100, 333, 500), hz)
        expect(values.slice(0, 100)).toEqual(fromStart.slice(0, 100))
        expect(values.slice(100, 333)).toEqual(fromStart.slice(0, 233))
        expect(values.slice(333, 500)).toEqual(fromStart.slice(0, 167))
        expect(values.slice(500)).toEqual(fromStart)
      }
    }
  })

  test.each(oscillators)('%s takes a gate as one trigger, when it opens', (oscillator) => {
    const gate = Array.from({ length: 300 }, (_, i) => Number(i >= 100 && i < 200))
    expect(playWith(oscillator, 'reset: in[0]', gate)).toEqual(playWith(oscillator, 'reset: in[0]', trigsAt(300, 100)))
    expect(playWith(oscillator, 'reset: 1', gate)).toEqual(playWith(oscillator, '', gate))
  })

  test.each(oscillators)('%s is further in the wave by the phase', (oscillator) => {
    // At 480 Hz, a period has 100 samples.
    const wave = playWith(oscillator, '', trigsAt(400), '480')
    for (const [phase, samples] of [[0.25, 25], [0.5, 50], [-0.25, 75], [3.1, 10]] as const) {
      const values = playWith(oscillator, `phase: ${phase}`, trigsAt(300), '480')
      // The first sample has no step before it. Right at a jump, a rounding error decides the side.
      values.slice(1, 200).forEach((value, i) => {
        if ((i + 1 + samples) % 100 !== 0) expect(value).toBeCloseTo(wave[i + 1 + samples]!, 9)
      })
    }
  })

  test('the phase can change on every sample', () => {
    const phases = Array.from({ length: 1000 }, (_, i) => Math.fround(Math.sin(i * 0.1) * 0.7))
    playWith(oscillators[1]!, 'phase: in[0]', phases).forEach((value, i) => {
      expect(value).toBeCloseTo(Math.sin(2 * Math.PI * ((441 * i) / 48000 + phases[i]!)), 9)
    })
  })

  test('fm has the sidebands that the ratio and the depth say', () => {
    // 1000 Hz with a modulator of 1410 Hz, which is not a multiple. The levels are Bessel functions of the depth.
    const values = play('out[0] = osc.fm(1000, { ratio: 1.41, depth: 2 });', 4800)
    const levels = measureLevels(values, [100, 241, 41, 382, 182, 523, 323])
    const expected = [0.22389, 0.57672, 0.57672, 0.35283, 0.35283, 0.12894, 0.12894]
    levels.forEach((level, i) => expect(level).toBeCloseTo(expected[i]!, 4))
    const others = Array.from({ length: 1000 }, (_, i) => i).filter((i) => (i - 100) % 141 !== 0 && (i + 100) % 141 !== 0)
    expect(Math.max(...measureLevels(values, others))).toBeLessThan(1e-6)
  })

  test('fm has a ratio and a depth of 1 and no feedback if they are left out, and is a sine without depth', () => {
    expect(play('out[0] = osc.fm(441);', 1000)).toEqual(play('out[0] = osc.fm(441, { ratio: 1, depth: 1, feedback: 0 });', 1000))
    expect(play('out[0] = osc.fm(441, { ratio: 3, depth: 0, feedback: 1 });', 1000)).toEqual(play('out[0] = osc.sine(441);', 1000))
  })

  test('fm feeds the mean of the last two samples of the modulator back into its phase', () => {
    const modulator = [0, 0]
    play('out[0] = osc.fm(441, { ratio: 1.5, depth: 2, feedback: 1.2 });', 2000).forEach((value, i) => {
      const own = (1.2 * (modulator.at(-1)! + modulator.at(-2)!)) / 2
      modulator.push(Math.sin((2 * Math.PI * 441 * 1.5 * i) / 48000 + own))
      expect(value).toBeCloseTo(Math.sin((2 * Math.PI * 441 * i) / 48000 + 2 * modulator.at(-1)!), 8)
    })
  })

  test('fm restarts its feedback too', () => {
    const oscillator = 'fm(HZ, { ratio: 1.41, depth: 3, feedback: 2, OPTIONS })'
    const values = playWith(oscillator, 'reset: in[0]', trigsAt(1000, 333))
    expect(values.slice(333)).toEqual(playWith(oscillator, '', trigsAt(667)))
  })

  test('fm stays in its range with any depth and feedback', () => {
    const input = Array.from({ length: 20000 }, (_, i) => Math.sin(i * 0.7) * 50 * Math.sin(i * 0.0011))
    const values = playWith('fm(HZ, { ratio: in[0], depth: 10 * in[0], feedback: in[0], OPTIONS })', '', input, '20000 * in[0]')
    expect(Math.max(...values.map(Math.abs))).toBeLessThanOrEqual(1 + 1e-9)
  })

  test('saw, pulse and triangle stay in their range when the phase and the reset change fast', () => {
    const input = Array.from({ length: 20000 }, (_, i) => Math.sin(i * 0.7) * 5 * Math.sin(i * 0.0011))
    for (const call of ['saw(HZ, { OPTIONS })', 'pulse(HZ, { OPTIONS })', 'triangle(HZ, { rise: 0.001, OPTIONS })']) {
      for (const hz of ['3000', '20000 * in[0]']) {
        const values = playWith(call, 'phase: in[0], reset: in[0] > 0.5', input, hz)
        expect(Math.max(...values.map(Math.abs)), call).toBeLessThanOrEqual(1 + 1e-9)
      }
    }
  })

  describe('sync', () => {
    const synced = ['sine(HZ, { OPTIONS })', 'saw(HZ, { OPTIONS })', 'pulse(HZ, { width: 0.3, OPTIONS })', 'triangle(HZ, { rise: 0.3, OPTIONS })']
    const peak = (values: ArrayLike<number>) => Math.max(...Array.from(values, Math.abs))
    /** Moves fast, through 0 and to both limits. */
    const wild = Array.from({ length: 20000 }, (_, i) => Math.fround(Math.sin(i * 0.37) * Math.sin(i * 0.011)))

    test.each(synced)('%s is exactly the same without it as with 0 or below, also if that is not constant', (oscillator) => {
      for (const options of ['', 'phase: 0.3 * in[0], reset: in[0] > 0.5,']) {
        const expected = playWith(oscillator, options, wild, '30000 * in[0]')
        for (const sync of ['0', '-100', '0 * in[0]', '-abs(in[0])']) {
          expect(playWith(oscillator, `${options} sync: ${sync}`, wild, '30000 * in[0]'), sync).toEqual(expected)
        }
      }
    })

    test.each(synced)('%s with it repeats with the master', (oscillator) => {
      // The master has a period of 100 samples.
      for (const hz of ['1300', '-1300', '200', '480', '960']) {
        const values = playWith(oscillator, 'phase: 0.2, sync: 480', trigsAt(1000), hz)
        for (let i = 101; i < 1000; i++) expect(values[i]).toBeCloseTo(values[i - 100]!, 7)
      }
    })

    // The wave as it would be without samples, which saw, pulse and triangle average around each one, up to one sample
    // away and weighted by how close it is.
    const shapes: [string, (place: number) => number][] = [
      ['saw(HZ, { OPTIONS })', (place) => 2 * place - 1],
      ['pulse(HZ, { width: 0.3, OPTIONS })', (place) => (place < 0.3 ? 1.4 : -0.6)],
      ['triangle(HZ, { OPTIONS })', (place) => (place < 0.25 ? 4 * place : place < 0.75 ? 2 - 4 * place : 4 * place - 4)],
    ]
    test.each(shapes)('%s restarts between two samples, and is rounded there', (oscillator, waveAt) => {
      const input = wild.slice(0, 400)
      // The last one is above hz, and the ones before are multiples, so that jumps of the wave meet the restarts.
      for (const [hz, sync, phase] of [['5000 + 4000 * in[0]', '2000 + 1500 * in[0]', 0], ['20000 * in[0]', '3100', 0.3], ['-7000', '1700', 0], ['6000', '2000', 0], ['-6000', '3000', 0], ['900', '5000', 0.6]] as const) {
        const values = playWith(oscillator, `phase: ${phase}, sync: ${sync}`, input, hz)
        const evaluate = (code: string) => playWith('phasor(HZ, { OPTIONS })', '', input, '0').map((_, i) => Number(new Function('x', `return ${code.replaceAll('in[0]', 'x')}`)(input[i])))
        const steps = evaluate(hz).map((value) => value / 48000)
        const masterSteps = evaluate(sync).map((value) => value / 48000)
        // The places on the way from each sample to the next one.
        const count = 2000
        const paths: number[][] = []
        let position = 0
        let master = 0
        steps.forEach((step, i) => {
          const part = master + masterSteps[i]! >= 1 ? (1 - master) / masterSteps[i]! : 1
          paths.push(Array.from({ length: count }, (_, k) => {
            const time = (k + 0.5) / count
            const place = phase + (time < part ? position + time * step : (time - part) * step)
            return waveAt(place - Math.floor(place))
          }))
          position = part < 1 ? (1 - part) * step : position + step
          master = (master + masterSteps[i]!) % 1
        })
        for (let i = 1; i < values.length; i++) {
          let average = 0
          for (let k = 0; k < count; k++) {
            const time = (k + 0.5) / count
            average += ((1 - time) * paths[i]![k]! + time * paths[i - 1]![k]!) / count
          }
          // The saw does not round a change of hz.
          if (oscillator.startsWith('saw')) average -= (steps[i]! - steps[i - 1]!) / 3
          expect(Math.abs(values[i]! - average), `${hz}, sample ${i}`).toBeLessThan(2e-3)
        }
      }
    })

    // The waves repeat every 4800 samples. A reset on the sample is above -35 dB at 210 Hz, and -18 dB at 2090 Hz.
    test.each([['saw(HZ, { OPTIONS })', -45], ['pulse(HZ, { OPTIONS })', -50], ['triangle(HZ, { OPTIONS })', -60], ['sine(HZ, { OPTIONS })', -56]] as const)('%s has little aliasing with it', (oscillator, limit) => {
      for (const sync of [210, 1070, 2090]) {
        const values = Float64Array.from(playWith(oscillator, `sync: ${sync}`, trigsAt(9600), String(sync * 2.6))).subarray(4800)
        const harmonics = Array.from({ length: Math.floor(10000 / sync) }, (_, i) => ((i + 1) * sync) / 10)
        const others = Array.from({ length: 999 }, (_, i) => i + 1).filter((i) => i % (sync / 10) !== 0)
        const loudest = Math.max(...measureLevels(values, harmonics))
        expect(toDb(Math.max(...measureLevels(values, others)) / loudest), `${sync} Hz`).toBeLessThan(limit)
      }
    })

    test('works within an oversample block, with less aliasing', () => {
      const measure = (code: string) => {
        const values = play(code, 9600).subarray(4800)
        const others = Array.from({ length: 999 }, (_, i) => i + 1).filter((i) => i % 107 !== 0)
        return toDb(Math.max(...measureLevels(values, others)))
      }
      const call = 'osc.saw(2782, { sync: 1070 })'
      expect(measure(`let y = 0; oversample (4) { y = ${call}; } out[0] = y;`)).toBeLessThan(measure(`out[0] = ${call};`) - 30)
    })

    test.each(synced)('%s with it starts again with a reset, together with the master', (oscillator) => {
      for (const hz of ['4410', '-5000', '700']) {
        const options = 'phase: 0.4, sync: 1234'
        const fromStart = playWith(oscillator, options, trigsAt(500), hz)
        const values = playWith(oscillator, `${options}, reset: in[0]`, trigsAt(1000, 100, 333, 500), hz)
        expect(values.slice(100, 333)).toEqual(fromStart.slice(0, 233))
        expect(values.slice(333, 500)).toEqual(fromStart.slice(0, 167))
        expect(values.slice(500)).toEqual(fromStart)
      }
    })

    test.each(synced)('%s follows a signal that rises through 0 as it does a frequency, one sample later', (oscillator) => {
      // Each master goes up through 0 at the start of its period, the saw in the middle of its way.
      for (const [master, digits] of [['osc.saw(1234, { phase: 0.5 })', 8], ['osc.triangle(1234)', 8], ['osc.sine(1234)', 2]] as const) {
        for (const hz of ['4410', '-5000', '700']) {
          const expected = playWith(oscillator, 'phase: 0.4, sync: 1234', trigsAt(2000), hz)
          const values = playWith(oscillator, `phase: 0.4, syncTo: ${master}`, trigsAt(2000), hz)
          // From the second restart on.
          for (let i = 80; i < 1999; i++) expect(values[i + 1], `${master}, ${hz}, sample ${i}`).toBeCloseTo(expected[i]!, digits)
        }
      }
    })

    test.each(synced)('%s restarts right when a gate opens, and only then', (oscillator) => {
      const gate = Array.from({ length: 600 }, (_, i) => Number(i >= 200 && i < 400))
      const plain = playWith(oscillator, '', gate)
      const values = playWith(oscillator, 'syncTo: in[0]', gate)
      expect(values.slice(0, 200)).toEqual(plain.slice(0, 200))
      // The sample of the jump is rounded.
      values.slice(201).forEach((value, i) => expect(value).toBeCloseTo(plain[i + 1]!, 9))
    })

    test.each(synced)('%s is the same with a signal that never rises through 0 as without one', (oscillator) => {
      for (const signal of ['0 * in[0]', '1 + 0 * in[0]', '-abs(in[0])', '0 * in[0] - 1 / 0', '0 * in[0] / 0']) {
        const values = playWith(oscillator, `syncTo: ${signal}`, wild)
        playWith(oscillator, '', wild).forEach((value, i) => expect(Math.abs(values[i]! - value), `${signal}, sample ${i}`).toBeLessThan(1e-9))
      }
    })

    test.each(synced)('%s stays in its range with any signal to follow', (oscillator) => {
      const limit = oscillator.startsWith('pulse') ? 1.4 : 1
      for (const [hz, options] of [['3000 + 3000 * in[0]', 'syncTo: in[0]'], ['4000 * in[0]', 'syncTo: in[0] - 0.5, phase: 2 * in[0], reset: in[0] > 0.7'], ['0', 'syncTo: in[0]']] as const) {
        expect(peak(playWith(oscillator, options, wild, hz)), hz).toBeLessThanOrEqual(limit + 0.01)
      }
    })

    test.each(synced)('%s goes on from its place when it is switched on and off', (oscillator) => {
      const isOn = Array.from({ length: 3000 }, (_, i) => Number(i % 700 >= 350))
      const plain = playWith(oscillator, '', isOn)
      // So slow that the master never gets to its end.
      playWith(oscillator, 'sync: in[0] ? 1 : 0', isOn).forEach((value, i) => expect(value).toBeCloseTo(plain[i]!, 9))
      // The first restart comes after a whole period of the master, each time. Off again, the wave goes on without one.
      const values = playWith(oscillator, 'sync: in[0] ? 200 : 0', isOn)
      values.slice(0, 350 + 239).forEach((value, i) => expect(value).toBeCloseTo(plain[i]!, 9))
      const restarted = playWith(oscillator, '', trigsAt(400))
      values.slice(350 + 241, 1050 + 239).forEach((value, i) => {
        if (i > 0 && i < 398) expect(value).toBeCloseTo(restarted[i + 1]!, 9)
      })
    })

    test.each(synced)('%s with it stays in its range, whatever changes', (oscillator) => {
      const limit = oscillator.startsWith('pulse') ? 1.4 : 1
      for (const [hz, options] of [['3000 + 3000 * in[0]', 'sync: 900 + 800 * in[0]'], ['300', 'sync: 9000 * in[0]'], ['4000 * in[0]', 'sync: in[0] > 0 ? 1500 : 0, phase: 2 * in[0], reset: in[0] > 0.7'], ['0', 'sync: 24000 * in[0]']] as const) {
        expect(peak(playWith(oscillator, options, wild, hz)), hz).toBeLessThanOrEqual(limit + 0.01)
      }
      // Up to half the sample rate and beyond, where the rounding of the sine is no longer exact.
      const highest = peak(playWith(oscillator, 'sync: 60000 * in[0], phase: in[0], reset: in[0] > 0.7', wild, '-50000 * in[0]'))
      expect(highest).toBeLessThanOrEqual(oscillator.startsWith('sine') ? 1.4 : limit + 0.01)
    })
  })
})

describe('physical', () => {
  type Input = Float32Array<ArrayBuffer>
  /** What a call gives, with "in[0]" as its input. */
  const play = (call: string, input: Input, sampleRate = 48000) =>
    run(`const physical = useLib('std_physical'); out[0] = physical.${call};`, input, sampleRate)
  /** An input that is silent, apart from triggers that are given as their heights by sample. */
  const createTrigs = (trigs: Record<number, number>, length = 48000): Input => {
    const input = new Float32Array(length)
    for (const [place, height] of Object.entries(trigs)) input[Number(place)] = height
    return input
  }
  const findPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)

  /** Loud noise, and then silence. */
  const count = 24000
  let seed = 1
  const noise = Float32Array.from({ length: 2 * count }, (_, i) => (i < count ? (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1 : 0))

  /** The level in dB and the phase in turns of a frequency from a sample on, during six periods of the lowest one. */
  function analyzeAt(sound: Float64Array, start: number, hz: number, lowest: number, sampleRate: number): { level: number; turns: number } {
    const length = Math.round((6 * sampleRate) / lowest)
    let re = 0
    let im = 0
    for (let i = 0; i < length; i++) {
      const value = sound[start + i]! * (1 - Math.cos((2 * Math.PI * i) / length)) ** 2
      const angle = (2 * Math.PI * hz * i) / sampleRate
      re += value * Math.cos(angle)
      im -= value * Math.sin(angle)
    }
    return { level: 20 * Math.log10(Math.hypot(re, im) / length), turns: Math.atan2(im, re) / (2 * Math.PI) }
  }

  /** How far a harmonic of a note is from its place, in cents, and the time in seconds in which it falls by 60 dB. */
  function followHarmonic(sound: Float64Array, lowest: number, sampleRate: number, harmonic = 1): { cents: number; seconds: number } {
    const hz = lowest * harmonic
    const start = Math.round((2 * sampleRate) / lowest)
    const step = Math.round((4 * sampleRate) / lowest)
    const a = analyzeAt(sound, start, hz, lowest, sampleRate)
    const b = analyzeAt(sound, start + step, hz, lowest, sampleRate)
    const turns = b.turns - a.turns - (hz * step) / sampleRate
    const drift = ((turns - Math.round(turns)) * sampleRate) / step
    return { cents: 1200 * Math.log2(1 + drift / hz), seconds: (60 * step) / sampleRate / (a.level - b.level) }
  }

  describe.each(['string', 'pluck'])('%s', (name) => {
    test.each([44100, 48000, 96000])('is in tune and falls by 60 dB in the decay at a sample rate of %d Hz', (sampleRate) => {
      for (const hz of [27.5, 110, 441.3, 2000, 4186]) {
        for (const damping of [0, 0.4, 1]) {
          for (const seconds of [1, 10]) {
            const options = `{ decay: secToSamples(${seconds}), damping: ${damping}, position: 0.3 }`
            const input = createTrigs({ 0: 1 }, Math.ceil((14 * sampleRate) / hz))
            const result = followHarmonic(play(`${name}(in[0], ${hz}, ${options})`, input, sampleRate), hz, sampleRate)
            expect(Math.abs(result.cents)).toBeLessThan(hz < 100 && damping === 1 ? 5 : 0.5)
            expect(Math.abs(result.seconds / seconds - 1)).toBeLessThan(0.03)
          }
        }
      }
    })

    test('damping only takes from the overtones', () => {
      const [none, some, most] = [0, 0.4, 0.8].map((damping) => {
        const sound = play(`${name}(in[0], 110, { damping: ${damping}, position: 0.13 })`, createTrigs({ 0: 1 }, 9600))
        return [1, 3, 6].map((harmonic) => followHarmonic(sound, 110, 48000, harmonic).seconds)
      })
      for (const [lowest] of [none!, some!, most!]) expect(lowest!).toBeCloseTo(3, 1)
      expect(none![2]!).toBeCloseTo(3, 1)
      // 1 + share * (n * n - 1) times as fast, with a share of 0.95 * damping^3.
      expect(some![1]!).toBeCloseTo(3 / (1 + 0.0608 * 8), 1)
      expect(some![2]!).toBeCloseTo(3 / (1 + 0.0608 * 35), 1)
      expect(most![2]!).toBeLessThan(0.3 * some![2]!)
    })

    test('position leaves out the overtones that do not move there', () => {
      const getLevels = (position: number) => {
        const sound = play(`${name}(in[0], 480, { damping: 0, position: ${position} })`, createTrigs({ 0: 1 }, 4800))
        return [1, 2, 3, 4, 5].map((harmonic) => analyzeAt(sound, 1000, 480 * harmonic, 480, 48000).level)
      }
      const middle = getLevels(0.5)
      for (const even of [1, 3]) expect(middle[even]!).toBeLessThan(middle[4]! - 50)
      const quarter = getLevels(0.25)
      expect(quarter[3]!).toBeLessThan(quarter[4]! - 50)
      expect(quarter[1]!).toBeGreaterThan(quarter[4]!)
      const mirrored = getLevels(0.7)
      getLevels(0.3).forEach((level, i) => expect(level).toBeCloseTo(mirrored[i]!, 1))
    })

    test('has the defaults of the docs, and limits its options and hz', () => {
      const input = name === 'pluck' ? createTrigs({ 0: 1 }, 9600) : noise
      const same = (a: string, b: string) => expect(play(`${name}(in[0], ${a})`, input)).toEqual(play(`${name}(in[0], ${b})`, input))
      same('440', '440, { decay: secToSamples(3), damping: 0.4, position: 0.15 }')
      same('440, { decay: -5, damping: 2, position: 2 }', '440, { decay: 1, damping: 1, position: 0.99 }')
      same('440, { decay: 1e12, damping: -1, position: -1 }', '440, { decay: secToSamples(100), damping: 0, position: 0.01 }')
      same('5', '20')
      same('1e9', '23520')
    })

    test('has the same pitch in an oversample block', () => {
      const input = createTrigs({ 0: 1, 1: 1, 2: 1 }, 9600)
      const sound = run(`const physical = useLib('std_physical'); let y = 0; oversample (4) y = physical.${name}(in[0] > 0.5, 440); out[0] = y;`, input)
      expect(Math.abs(followHarmonic(sound, 440, 48000).cents)).toBeLessThan(0.5)
    })
  })

  describe('string', () => {
    test('starts at once, and what goes in comes back turned over after the position, and then after each period', () => {
      const sound = play('string(in[0], 480, { damping: 0, decay: 1000, position: 0.25 })', createTrigs({ 0: 1 }, 400))
      const round = 0.001 ** (100 / 1000)
      sound.forEach((value, i) => {
        const rounds = Math.floor(i / 100)
        expect(value).toBeCloseTo(i % 100 === 0 ? round ** rounds : i % 100 === 25 ? -(round ** rounds) : 0, 6)
      })
    })

    test('keeps no offset, and is linear', () => {
      const constant = play('string(in[0], 440, { decay: 4800 })', new Float32Array(48000).fill(1))
      expect(findPeak(constant.subarray(-1000))).toBeLessThan(1e-6)
      const whole = play('string(in[0], 440)', noise)
      const half = play('string(in[0] / 2, 440)', noise)
      expect(findPeak(whole.map((value, i) => value - 2 * half[i]!))).toBeLessThan(1e-11)
    })

    test('stays bounded and fades at the limits of its options', () => {
      const extremes = ['-100', '0', '110', '12000', '1e9', '20 + 23500 * abs(noise())', 'noise() > 0 ? 24000 : 0', 'noise() > 0 ? 440 : 441']
      for (const hz of extremes) {
        for (const decay of ['0', '1e12']) {
          for (const damping of [0, 1]) {
            for (const position of [0, 0.5]) {
              const sound = play(`string(in[0], ${hz}, { decay: ${decay}, damping: ${damping}, position: ${position} })`, noise)
              const peak = findPeak(sound.subarray(0, count))
              expect(peak).toBeLessThan(1000)
              // At its limit, the decay is far longer than this. What rings on must not get louder.
              expect(findPeak(sound.subarray(-1000))).toBeLessThanOrEqual(peak)
            }
          }
        }
      }
    })

    test('does not grow when hz moves in step with the loop, however little', () => {
      for (const hz of [
        '240 / (1 + 0.9 * osc.sine(1200))',
        '2400 * (1 + 0.01 * osc.sine(21600))',
        '2400 * (1 + 0.00001 * osc.sine(21600))',
        '2400 * (1 + 0.0000003 * osc.sine(21600))',
        '2400 * (1 + 0.00000001 * osc.sine(21600))',
        '2400 * (1 + 0.000001 * osc.sine(2400))',
        '480 * (1 + 0.000001 * osc.pulse(480))',
        '480 / (1 + 0.1 * noise())',
      ]) {
        const code = `const physical = useLib('std_physical'); const osc = useLib('std_osc');
          out[0] = physical.string(in[0], ${hz}, { decay: 1e12, damping: 0 }) + 0 * osc.phasor(1);`
        const sound = run(code, noise)
        expect(findPeak(sound)).toBeLessThan(100)
        expect(findPeak(sound.subarray(-1000))).toBeLessThan(findPeak(sound.subarray(count, count + 1000)))
      }
    })

    test('keeps its decay with a vibrato', () => {
      const getLevel = (hz: string) => {
        const code = `const physical = useLib('std_physical'); const osc = useLib('std_osc'); out[0] = physical.string(in[0], ${hz}) + 0 * osc.phasor(1);`
        return findPeak(run(code, createTrigs({ 0: 1 })).subarray(-4800))
      }
      expect(getLevel('440 * (1 + 0.006 * osc.sine(5))') / getLevel('440')).toBeCloseTo(1, 1)
    })
  })

  describe('pluck', () => {
    test.each([44100, 48000, 96000])('gets loud and not beyond 1 at a sample rate of %d Hz', (sampleRate) => {
      for (const hz of [27.5, 73.68, 110, 441.3, 1500]) {
        for (const options of ['', 'damping: 0, decay: 1e12, position: 0.02', 'damping: 0, decay: 1e12, position: 0.05', 'position: 0.5', 'damping: 1']) {
          const peak = findPeak(play(`pluck(in[0], ${hz}, { ${options} })`, createTrigs({ 10: 1 }, sampleRate / 2), sampleRate))
          expect(peak).toBeLessThanOrEqual(1)
          if (!options.includes('0.0')) expect(peak).toBeGreaterThan(0.38)
        }
      }
    })

    test('is as loud at any sample rate', () => {
      for (const hz of [55, 440]) {
        const levels = [44100, 48000, 96000].map((sampleRate) => {
          const sound = play(`pluck(in[0], ${hz})`, createTrigs({ 0: 1 }, Math.ceil((9 * sampleRate) / hz)), sampleRate)
          return analyzeAt(sound, Math.round((2 * sampleRate) / hz), hz, hz, sampleRate).level
        })
        for (const level of levels) expect(Math.abs(level - levels[0]!)).toBeLessThan(0.1)
      }
    })

    test('is silent before the first trigger and once it has faded out', () => {
      const sound = play('pluck(in[0], 220, { decay: 9600 })', createTrigs({ 100: 1 }))
      expect(sound.subarray(0, 101).every((value) => value === 0)).toBe(true)
      expect(findPeak(sound.subarray(15000, 16000))).toBeGreaterThan(0)
      expect(sound.subarray(16200).every((value) => value === 0)).toBe(true)
    })

    test('a softer pluck is quieter and darker, and the strength is limited to 1', () => {
      const [full, half, over] = [1, 0.5, 3].map((height) => play('pluck(in[0], 110)', createTrigs({ 0: height }, 9600)))
      expect(findPeak(half!) / findPeak(full!)).toBeCloseTo(0.5, 1)
      const getHighs = (sound: Float64Array) =>
        analyzeAt(sound, 900, 2200, 110, 48000).level - analyzeAt(sound, 900, 110, 110, 48000).level
      expect(getHighs(half!)).toBeLessThan(getHighs(full!) - 3)
      expect(over!).toEqual(full!)
      expect(findPeak(play('pluck(in[0], 110)', createTrigs({ 0: -1 }, 9600)))).toBe(0)
    })

    test('gives the same at each trigger after a silence, and with a gate', () => {
      const sound = play('pluck(in[0], 220, { decay: 4800 })', createTrigs({ 0: 1, 20011: 1 }))
      expect([...sound.subarray(20011, 29000)]).toEqual([...sound.subarray(0, 8989)])
      const gate = play('pluck(in[0], 220, { decay: 4800 })', new Float32Array(48000).fill(1))
      expect([...gate.subarray(0, 8989)]).toEqual([...sound.subarray(0, 8989)])
    })

    test('keeps the hz and the options that a note starts with', () => {
      const moving = 'pluck(in[0], in[0] ? 220 : 333, { decay: in[0] ? 24000 : 99, damping: in[0] ? 0.4 : 1, position: in[0] ? 0.15 : 0.5 })'
      const fixed = 'pluck(in[0], 220, { decay: 24000, damping: 0.4, position: 0.15 })'
      expect(play(moving, createTrigs({ 0: 1 }))).toEqual(play(fixed, createTrigs({ 0: 1 })))
    })

    test('a trigger during a note neither jumps nor goes beyond 1, and leaves nothing of the last note', () => {
      const other = play('pluck(in[0], 330)', createTrigs({ 0: 1 }, 9000))
      for (let place = 200; place < 6000; place += 277) {
        const input = createTrigs({ 0: 1, [place]: 1 }, 15000)
        const code = `const physical = useLib('std_physical'); const seq = useLib('std_seq');
          out[0] = physical.pluck(in[0], seq.advance(2, in[0]) == 0 ? 110 : 330);`
        const sound = run(code, input)
        expect(findPeak(sound)).toBeLessThanOrEqual(1)
        // On the trigger, it still has the level of the last sample.
        expect(Math.abs(sound[place]! - sound[place - 1]!)).toBeLessThan(1e-9)
        // After 20 ms, it is the new note alone, also with another pitch.
        for (let i = 960; i < 9000; i += 7) expect(Math.abs(sound[place + i]! - other[i]!)).toBeLessThan(1e-8)
      }
    })

    test('stays within -1 and 1 with extreme options', () => {
      for (const hz of ['-50', '0', '20', '30000', '1e9']) {
        for (const options of ['decay: 0', 'decay: 1e12, damping: 0', 'damping: 9', 'position: -1', 'position: 9']) {
          const sound = play(`pluck(in[0], ${hz}, { ${options} })`, createTrigs({ 0: 1, 1000: 1, 1001: 0, 1002: 1 }, 4800))
          expect(sound.every((value) => Math.abs(value) <= 1)).toBe(true)
        }
      }
    })
  })

  const materials = ['wood', 'metal', 'glass', 'bell', 'skin']

  describe.each(['modes', 'strike'])('%s', (name) => {
    test.each([44100, 48000, 96000])('each resonance is in tune and falls by 60 dB in its time at a sample rate of %d Hz', (sampleRate) => {
      for (const hz of [27.5, 441.3, 3000]) {
        for (const ratio of [1, 2.756, 5.4]) {
          for (const damping of [0, 0.5, 1]) {
            const pitch = hz * ratio
            // As many times faster as the harmonic of a string with this number.
            const seconds = 2 / (1 + 0.95 * damping ** 3 * (ratio ** 2 - 1))
            // High ones have too few samples in a period to measure just a few of them.
            const periods = pitch > 1000 ? 16 : 1
            if (pitch * seconds < 15 * periods) continue
            const options = `{ ratios: [${ratio}], decay: secToSamples(2), damping: ${damping} }`
            const sound = play(`${name}(in[0], ${hz}, ${options})`, createTrigs({ 0: 1 }, Math.ceil(((13 * periods + 5) * sampleRate) / pitch)), sampleRate)
            // The mallet of strike has left by then.
            const result = followHarmonic(sound.subarray(Math.ceil((5 * sampleRate) / pitch)), pitch / periods, sampleRate, periods)
            expect(Math.abs(result.cents)).toBeLessThan(0.1)
            expect(Math.abs(result.seconds / seconds - 1)).toBeLessThan(0.01)
          }
        }
      }
    })

    test('a material has its own ratios, decay and damping', () => {
      // The strongest resonance besides the lowest one, and the time in seconds in which that falls by 60 dB.
      const expected = { wood: [3.93, 0.6], metal: [2.756, 4], glass: [2.32, 1.5], skin: [1.594, 0.8] }
      for (const [material, [ratio, seconds]] of Object.entries(expected)) {
        const sound = play(`${name}(in[0], 200, { material: '${material}', hardness: 1 })`.replace(name === 'modes' ? ', hardness: 1' : '', ''), createTrigs({ 0: 1 }, 24000))
        const getLevel = (factor: number) => analyzeAt(sound, 200, 200 * factor, 20, 48000).level
        expect(getLevel(ratio!)).toBeGreaterThan(getLevel(ratio! - 0.25) + 10)
        expect(getLevel(ratio!)).toBeGreaterThan(getLevel(ratio! + 0.25) + 10)
        const fall = getLevel(1) - analyzeAt(sound, 5000, 200, 20, 48000).level
        expect((60 * 4800) / 48000 / fall / seconds!).toBeCloseTo(1, 1)
      }
      // The hum of the bell is an octave below hz.
      const bell = play(`${name}(in[0], 200, { material: 'bell' })`, createTrigs({ 0: 1 }, 24000))
      const levels = [0.5, 0.75, 1].map((factor) => analyzeAt(bell, 200, 200 * factor, 20, 48000).level)
      for (const i of [0, 2]) expect(levels[i]!).toBeGreaterThan(levels[1]! + 30)
    })

    test('a bell clangs and then hums', () => {
      const sound = play(`${name}(in[0], 220, { material: 'bell' })`, createTrigs({ 0: 1 }, 5 * 48000))
      // Long enough to tell the fifth from the third.
      const getLevels = (seconds: number) => [0.5, 1, 1.183, 1.506, 2, 3.011].map((ratio) => analyzeAt(sound, 200 + seconds * 48000, 220 * ratio, 22, 48000).level)
      const [hum, note, third, fifth, octave, twelfth] = getLevels(0) as [number, number, number, number, number, number]
      expect(third).toBeLessThan(note - 3)
      expect(fifth).toBeLessThan(third - 6)
      expect(octave).toBeGreaterThan(third)
      expect(twelfth).toBeGreaterThan(fifth + 6)
      const later = getLevels(4)
      expect(later[0]!).toBeGreaterThan(Math.max(...later.slice(1)) + 15)
      // The hum takes about twice as long as the note, which takes 5 seconds.
      expect((60 * 4) / (hum - later[0]!)).toBeCloseTo(5 * (1 + 10 * 0.95 * 0.5 ** 3), 0)
    })

    test('own ratios are treated the same with any material', () => {
      const input = createTrigs({ 0: 1 }, 4800)
      const [metal, bell] = ['metal', 'bell'].map((material) =>
        play(`${name}(in[0], 220, { material: '${material}', ratios: [0.5, 1, 1.2], decay: 9000, damping: 0.5 })`, input))
      expect(bell).toEqual(metal)
    })

    test('has the defaults of the docs, and limits its options and hz', () => {
      const input = createTrigs({ 0: 1 }, 4800)
      const same = (a: string, b: string) => expect(play(`${name}(in[0], ${a})`, input)).toEqual(play(`${name}(in[0], ${b})`, input))
      same('440', "440, { material: 'metal', decay: secToSamples(4), damping: 0.25, position: 0.15 }")
      const decays = { wood: [0.6, 0.5], metal: [4, 0.25], glass: [1.5, 0.3], bell: [5, 0.5], skin: [0.8, 0.6] }
      for (const [material, [seconds, damping]] of Object.entries(decays)) {
        same(`440, { material: '${material}' }`, `440, { material: '${material}', decay: secToSamples(${seconds}), damping: ${damping} }`)
      }
      same('440, { decay: -5, damping: 2, position: 2 }', '440, { decay: 1, damping: 1, position: 0.99 }')
      same('440, { decay: 1e12, damping: -1, position: -1 }', '440, { decay: secToSamples(100), damping: 0, position: 0.01 }')
      same('5', '20')
      same('1e9', '23520')
      if (name === 'strike') {
        same('440', '440, { hardness: 0.5 }')
        same('440, { hardness: 9 }', '440, { hardness: 1 }')
        same('440, { hardness: -9 }', '440, { hardness: 0 }')
      }
    })

    test('position leaves out every second resonance in the middle, and both sides are the same', () => {
      const getLevels = (position: number) => {
        const sound = play(`${name}(in[0], 480, { ratios: [1, 2, 3, 4], damping: 0, position: ${position} })`, createTrigs({ 0: 1 }, 4800))
        return [1, 2, 3, 4].map((ratio) => analyzeAt(sound, 1000, 480 * ratio, 480, 48000).level)
      }
      const middle = getLevels(0.5)
      for (const even of [1, 3]) expect(middle[even]!).toBeLessThan(middle[2]! - 50)
      const mirrored = getLevels(0.7)
      getLevels(0.3).forEach((level, i) => expect(level).toBeCloseTo(mirrored[i]!, 6))
    })

    test('leaves out what is above half the sample rate, and ratios of 0 or below', () => {
      const input = createTrigs({ 0: 1 }, 4800)
      const same = (a: string, b: string) => {
        const [x, y] = [a, b].map((ratios) => play(`${name}(in[0], 5000, { ratios: ${ratios}, position: 0.3 })`, input))
        x!.forEach((value, i) => expect(value).toBeCloseTo(y![i]!, 9))
      }
      same('[1, 2, 4.8, 7, 100]', '[1, 2]')
      same('[1, 2, 0, -1]', '[1, 2]')
      expect(findPeak(play(`${name}(in[0], 5000, { ratios: [5, 0] })`, input))).toBe(0)
    })

    test('a param can pick the material', () => {
      const input = createTrigs({ 0: 1 }, 4800)
      const code = `const physical = useLib('std_physical'); const material = createParam({ choices: ['wood', 'bell'], default: 'bell' });
        out[0] = physical.${name}(in[0], 440, { material });`
      const fixed = play(`${name}(in[0], 440, { material: 'bell' })`, input)
      run(code, input).forEach((value, i) => expect(value).toBeCloseTo(fixed[i]!, 12))
    })

    test('has the same pitch in an oversample block', () => {
      const input = createTrigs({ 0: 1, 1: 1, 2: 1 }, 9600)
      const sound = run(`const physical = useLib('std_physical'); let y = 0; oversample (4) y = physical.${name}(in[0] > 0.5, 440, { ratios: [1] }); out[0] = y;`, input)
      expect(Math.abs(followHarmonic(sound, 440, 48000).cents)).toBeLessThan(0.5)
    })
  })

  describe('modes', () => {
    test('has about the same level for all notes and sample rates', () => {
      // A sine burst of 4 ms at the pitch, so that it is the same sound at any sample rate.
      const levels = [44100, 48000, 96000].map((sampleRate) => {
        const input = Float32Array.from({ length: sampleRate / 5 }, (_, i) => (i < sampleRate / 250 ? Math.sin((2 * Math.PI * 500 * i) / sampleRate) : 0))
        return findPeak(play('modes(in[0], 500)', input, sampleRate))
      })
      for (const level of levels) expect(level / levels[0]!).toBeCloseTo(1, 1)
      for (const material of materials) {
        for (const hz of [110, 440, 1760]) {
          const peak = findPeak(play(`modes(in[0], ${hz}, { material: '${material}' })`, noise.map((value, i) => (i < 192 ? value : 0))))
          expect(peak).toBeGreaterThan(0.05)
          expect(peak).toBeLessThan(1)
        }
      }
    })

    test('keeps next to no offset, and is linear', () => {
      const constant = play('modes(in[0], 440)', new Float32Array(480000).fill(1))
      expect(findPeak(constant.subarray(-1000))).toBeLessThan(1e-3)
      const whole = play('modes(in[0], 440)', noise)
      const half = play('modes(in[0] / 2, 440)', noise)
      expect(findPeak(whole.map((value, i) => value - 2 * half[i]!))).toBeLessThan(1e-11)
    })

    test('stays bounded and never grows by itself at the limits of its options, however hz moves', () => {
      const extremes = ['-100', '0', '110', '1e9', '20 + 23500 * abs(noise())', 'noise() > 0 ? 24000 : 0', '440 * (1 + 0.5 * osc.sine(440))', '440 * (1 + 0.5 * osc.sine(880))']
      for (const hz of extremes) {
        for (const decay of ['0', '1e12']) {
          for (const damping of [0, 1]) {
            const code = `const physical = useLib('std_physical'); const osc = useLib('std_osc');
              out[0] = physical.modes(in[0], ${hz}, { decay: ${decay}, damping: ${damping}, position: 0.3 }) + 0 * osc.phasor(1);`
            const sound = run(code, noise)
            const peak = findPeak(sound.subarray(0, count))
            expect(peak).toBeLessThan(100)
            // The resonances can meet in another way, but each of them only gets quieter.
            expect(findPeak(sound.subarray(-1000))).toBeLessThanOrEqual(2 * peak)
          }
        }
      }
    })

    test('keeps its decay with a vibrato, and follows a jump of hz without a click', () => {
      const getSound = (hz: string) => {
        const code = `const physical = useLib('std_physical'); const osc = useLib('std_osc'); const seq = useLib('std_seq');
          const age = createZbuf(); age.write(age.read() + 1);
          out[0] = physical.modes(in[0], ${hz}, { ratios: [1] }) + 0 * osc.phasor(age.read()) + 0 * seq.hold(1, 1);`
        return run(code, createTrigs({ 0: 1 }))
      }
      const still = getSound('440')
      const moving = getSound('440 * (1 + 0.006 * osc.sine(5))')
      expect(findPeak(moving.subarray(-4800)) / findPeak(still.subarray(-4800))).toBeCloseTo(1, 2)
      const jump = getSound('age.read() < 20000 ? 440 : 660')
      const getStep = (sound: Float64Array) => sound.reduce((most, value, i) => (i > 10 ? Math.max(most, Math.abs(value - sound[i - 1]!)) : most), 0)
      expect(getStep(jump)).toBeLessThan(1.6 * getStep(still))
      expect(followHarmonic(jump.subarray(20010), 660, 48000).cents).toBeCloseTo(0, 1)
    })
  })

  describe('strike', () => {
    test.each([44100, 48000, 96000])('gets loud and not beyond 1 at a sample rate of %d Hz', (sampleRate) => {
      for (const material of materials) {
        for (const hz of [27.5, 110, 441.3, 1500, 9000, 20000]) {
          for (const options of ['', 'damping: 0, decay: 1e12, position: 0.5', 'position: 0.02', 'hardness: 0', 'hardness: 1, damping: 0, position: 0.5']) {
            const peak = findPeak(play(`strike(in[0], ${hz}, { material: '${material}', ${options} })`, createTrigs({ 10: 1 }, sampleRate / 10), sampleRate))
            expect(peak).toBeLessThanOrEqual(1)
            expect(peak).toBeGreaterThan(0.25)
          }
        }
      }
    })

    test('stays below 1 with single resonances near half the sample rate', () => {
      for (let hz = 1000; hz < 24000; hz += 487) {
        for (const hardness of [0, 1]) {
          expect(findPeak(play(`strike(in[0], ${hz}, { ratios: [1], hardness: ${hardness}, decay: 1e12 })`, createTrigs({ 0: 1 }, 2400)))).toBeLessThanOrEqual(1)
        }
      }
    })

    test('is as loud at any sample rate', () => {
      for (const hz of [55, 440]) {
        const levels = [44100, 48000, 96000].map((sampleRate) => {
          const sound = play(`strike(in[0], ${hz})`, createTrigs({ 0: 1 }, Math.ceil((9 * sampleRate) / hz)), sampleRate)
          return analyzeAt(sound, Math.round((2 * sampleRate) / hz), hz, hz, sampleRate).level
        })
        for (const level of levels) expect(Math.abs(level - levels[0]!)).toBeLessThan(0.2)
      }
    })

    test('is silent before the first trigger and once it has faded out', () => {
      const sound = play('strike(in[0], 220, { decay: 9600 })', createTrigs({ 100: 1 }))
      expect(sound.subarray(0, 101).every((value) => value === 0)).toBe(true)
      expect(findPeak(sound.subarray(15000, 16000))).toBeGreaterThan(0)
      expect(sound.subarray(16500).every((value) => value === 0)).toBe(true)
    })

    test('a softer hit is quieter and darker, a harder mallet is brighter, and the strength is limited to 1', () => {
      const [full, half, over] = [1, 0.5, 3].map((height) => play('strike(in[0], 220)', createTrigs({ 0: height }, 9600)))
      expect(findPeak(half!) / findPeak(full!)).toBeCloseTo(0.45, 1)
      const getHighs = (sound: Float64Array) =>
        analyzeAt(sound, 900, 220 * 2.756, 55, 48000).level - analyzeAt(sound, 900, 220, 55, 48000).level
      expect(getHighs(half!)).toBeLessThan(getHighs(full!) - 3)
      expect(over!).toEqual(full!)
      expect(findPeak(play('strike(in[0], 220)', createTrigs({ 0: -1 }, 9600)))).toBe(0)
      const [soft, hard] = [0.2, 1].map((hardness) => play(`strike(in[0], 220, { hardness: ${hardness} })`, createTrigs({ 0: 1 }, 9600)))
      expect(getHighs(soft!)).toBeLessThan(getHighs(full!) - 3)
      expect(getHighs(hard!)).toBeGreaterThan(getHighs(full!) + 1)
    })

    test('gives the same at each trigger after a silence, and with a gate', () => {
      const sound = play('strike(in[0], 220, { decay: 4800 })', createTrigs({ 0: 1, 20011: 1 }))
      expect([...sound.subarray(20011, 29000)]).toEqual([...sound.subarray(0, 8989)])
      const gate = play('strike(in[0], 220, { decay: 4800 })', new Float32Array(48000).fill(1))
      expect([...gate.subarray(0, 8989)]).toEqual([...sound.subarray(0, 8989)])
    })

    test('keeps the hz and the options that a note starts with', () => {
      const moving = `strike(in[0], in[0] ? 220 : 333, { ratios: [1, in[0] ? 2 : 3], decay: in[0] ? 24000 : 99, damping: in[0] ? 0.4 : 1,
        position: in[0] ? 0.15 : 0.5, hardness: in[0] ? 0.7 : 0 })`
      const fixed = 'strike(in[0], 220, { ratios: [1, 2], decay: 24000, damping: 0.4, position: 0.15, hardness: 0.7 })'
      expect(play(moving, createTrigs({ 0: 1 }))).toEqual(play(fixed, createTrigs({ 0: 1 })))
    })

    test('a trigger during a note neither jumps nor goes beyond 1, and leaves nothing of the last note', () => {
      const other = play('strike(in[0], 330)', createTrigs({ 0: 1 }, 9000))
      // Also while the mallet still touches.
      for (const place of [2, 9, 30, ...Array.from({ length: 20 }, (_, i) => 200 + 277 * i)]) {
        const code = `const physical = useLib('std_physical'); const seq = useLib('std_seq');
          out[0] = physical.strike(in[0], seq.advance(2, in[0]) == 0 ? 110 : 330);`
        const sound = run(code, createTrigs({ 0: 1, [place]: 1 }, 15000))
        expect(findPeak(sound)).toBeLessThanOrEqual(1)
        // On the trigger, it still has the level of the last sample.
        expect(Math.abs(sound[place]! - sound[place - 1]!)).toBeLessThan(1e-9)
        // After 20 ms, it is the new note alone, also with another pitch.
        for (let i = 960; i < 9000; i += 7) expect(Math.abs(sound[place + i]! - other[i]!)).toBeLessThan(1e-8)
      }
    })

    test('stays within -1 and 1 with extreme options', () => {
      for (const hz of ['-50', '0', '20', '30000', '1e9']) {
        for (const options of ['decay: 0', 'decay: 1e12, damping: 0', 'damping: 9', 'position: -1', 'hardness: 9', 'hardness: -9', 'ratios: [0.001, 1, 1e9]']) {
          const sound = play(`strike(in[0], ${hz}, { ${options} })`, createTrigs({ 0: 1, 1000: 1, 1001: 0, 1002: 1 }, 4800))
          expect(sound.every((value) => Math.abs(value) <= 1)).toBe(true)
        }
      }
    })
  })
})

describe('random', () => {
  const lib = "const random = useLib('std_random');"
  const steps = (count: number, first = 0) => Float32Array.from({ length: count }, (_, i) => first + i)
  /** What an expression gives for each input. */
  const list = (expression: string, input: Float32Array<ArrayBuffer>) => [...run(`${lib} out[0] = ${expression};`, input)]
  const count = 100000

  /** How often each of the whole numbers below `size` comes. */
  function tally(values: readonly number[], size: number): number[] {
    const counts = Array<number>(size).fill(0)
    for (const value of values) {
      expect(Number.isInteger(value) && value >= 0 && value < size).toBe(true)
      counts[value]!++
    }
    return counts
  }

  /** Chi-squared in standard deviations from its mean, for numbers that should all come equally often. */
  function measureUnevenness(counts: readonly number[]): number {
    const expected = counts.reduce((sum, n) => sum + n) / counts.length
    const free = counts.length - 1
    return (counts.reduce((sum, n) => sum + (n - expected) ** 2 / expected, 0) - free) / Math.sqrt(2 * free)
  }

  const calls = ['randomAt(in[0])', 'randomAt(in[0], { seed: 7 })', 'randomAt(-in[0], { seed: -7 })', 'randomAt(3, { seed: in[0] })', 'randomTrig(1)']
  test.each(calls)('%s is even, and neighbors are independent', (call) => {
    const values = list(`random.${call}`, steps(count))
    expect(values.every((value) => value >= 0 && value < 1)).toBe(true)
    expect(measureUnevenness(tally(values.map((value) => Math.floor(value * 100)), 100))).toBeLessThan(4)
    for (const lag of [1, 2, 8]) {
      const pairs = values.slice(lag).map((value, i) => Math.floor(value * 16) * 16 + Math.floor(values[i]! * 16))
      expect(measureUnevenness(tally(pairs, 256))).toBeLessThan(4)
    }
  })

  test('randomAt is exact, also for large steps and seeds', () => {
    const size = 67108859n
    const modulo = (x: bigint) => ((x % size) + size) % size
    const scramble = (x: bigint) => [12345701n, 45678923n, 31415927n].reduce((y, offset) => modulo((y + offset) ** 3n), x)
    for (const [first, seed] of [[0, 0], [-500, 3], [67108300, -1], [16777216 * 512, 1e12]] as const) {
      const values = list(`random.randomAt(in[0] + ${first}, { seed: ${seed} })`, steps(1000))
      values.forEach((value, i) => expect(value).toBe(Number(scramble(modulo(scramble(modulo(BigInt(seed))) + BigInt(first + i)))) / Number(size)))
    }
  })

  test('randomAt rounds down, and has a seed of 0 if it is left out', () => {
    const values = list('random.randomAt(in[0] / 4)', steps(400, -200))
    expect(values).toEqual(list('random.randomAt(floor(in[0] / 4), { seed: 0.9 })', steps(400, -200)))
    expect(new Set(values).size).toBe(100)
  })

  test('randomTrig keeps its number until the next trigger', () => {
    const values = list('random.randomTrig(in[0])', new Float32Array([0, 0, 1, 0, 0, 1, 1, 0]))
    expect(values.slice(0, 2)).toEqual([0, 0])
    expect(new Set(values.slice(2, 5)).size).toBe(1)
    expect(new Set(values).size).toBe(4)
    expect(values[7]).toBe(values[6]!)
  })

  test('pick divides the range from 0 to 1 by the weights', () => {
    const tenths = Float32Array.from({ length: 10 }, (_, i) => (i + 0.5) / 10)
    expect(list('random.pick([6, 3, 1], in[0])', tenths)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 2])
    expect(list('random.pick([0.1, 0, -5, 0.1, 0], in[0])', tenths)).toEqual([0, 0, 0, 0, 0, 3, 3, 3, 3, 3])
  })

  test('pick never gives a weight of 0 at the ends, unless there is no other', () => {
    const ends = new Float32Array([0, 1])
    expect(list('random.pick([0, 0.1, 0.2, 0.3, 0], in[0])', ends)).toEqual([1, 3])
    expect(list('random.pick([0, 0, 0], in[0])', ends)).toEqual([0, 0])
    expect(list('random.pick([2], in[0])', ends)).toEqual([0, 0])
  })

  test('pick follows weights that change', () => {
    expect(list('random.pick([in[0], 1 - in[0]], 0.5)', new Float32Array([1, 0, 0.75, 0.25]))).toEqual([0, 1, 0, 1])
  })

  test.each([2, 3, 8])('pickOther never repeats one of %d positions, and is even', (length) => {
    const values = list(`random.pickOther(${length}, random.randomAt(in[0]), 1)`, steps(count))
    expect(values.every((value, i) => value !== values[i - 1])).toBe(true)
    const moves = values.slice(1).map((value, i) => (value - values[i]! + length) % length - 1)
    if (length > 2) expect(measureUnevenness(tally(moves, length - 1))).toBeLessThan(4)
    expect(measureUnevenness(tally(values, length))).toBeLessThan(4)
  })

  test('pickOther waits for a trigger, and takes the ends of the range', () => {
    const input = new Float32Array([0, 0, 1, 0, 1, 1])
    expect(list('random.pickOther(4, 1, in[0])', input)).toEqual([0, 0, 3, 3, 2, 1])
    expect(list('random.pickOther(4, 0, in[0])', input)).toEqual([0, 0, 0, 0, 1, 2])
    expect(list('random.pickOther(1, 0.5, in[0])', input)).toEqual([0, 0, 0, 0, 0, 0])
  })

  test.each([1, 2, 3, 8, 16])('shuffleAt gives all of %d positions once per round, each equally often in each place', (length) => {
    const rounds = 6000
    const values = list(`random.shuffleAt(in[0], ${length}, { seed: 4 })`, steps(rounds * length, -10 * length))
    const places = Array.from({ length }, () => [] as number[])
    for (let i = 0; i < values.length; i += length) {
      const round = values.slice(i, i + length)
      expect(new Set(round).size).toBe(length)
      round.forEach((value, place) => places[place]!.push(value))
    }
    if (length > 1) for (const place of places) expect(measureUnevenness(tally(place, length))).toBeLessThan(4.5)
  })

  test('shuffleAt gives all orders of three equally often', () => {
    const values = list('random.shuffleAt(in[0], 3)', steps(60000))
    const orders = Array.from({ length: 20000 }, (_, i) => values.slice(3 * i, 3 * i + 3).join(''))
    const counts = Map.groupBy(orders, (order) => order)
    expect(counts.size).toBe(6)
    expect(measureUnevenness([...counts.values()].map((same) => same.length))).toBeLessThan(4)
  })

  test('shuffleAt depends on the step and the seed only, however they move', () => {
    const inOrder = list('random.shuffleAt(in[0], 8, { seed: 2 })', steps(64))
    const jumps = Float32Array.from({ length: 200 }, (_, i) => (i * 37) % 64)
    expect(list('random.shuffleAt(in[0], 8, { seed: 2 })', jumps)).toEqual([...jumps].map((step) => inOrder[step]!))
    // Goes to another seed and back within a step.
    const seeds = Float32Array.from({ length: 30 }, (_, i) => i % 3)
    const bySeed = [0, 1, 2].map((seed) => list(`random.shuffleAt(5, 8, { seed: ${seed} })`, steps(1))[0]!)
    expect(list('random.shuffleAt(5, 8, { seed: in[0] })', seeds)).toEqual([...seeds].map((seed) => bySeed[seed]!))
  })

  test('walk stays between its limits, moves by up to the step and gets everywhere', () => {
    const values = list('random.walk(random.randomAt(in[0]), 1, { low: -3, high: 5, step: 1 })', steps(count))
    const moves = values.slice(1).map((value, i) => Math.abs(value - values[i]!))
    expect(values.reduce((most, value) => Math.max(most, value))).toBeGreaterThan(4.9)
    expect(values.every((value) => value >= -3 && value <= 5)).toBe(true)
    expect(moves.every((move) => move <= 1 + 1e-9)).toBe(true)
    const counts = tally(values.map((value) => Math.min(Math.floor(value + 3), 7)), 8)
    for (const n of counts) expect(Math.abs(n / count - 1 / 8)).toBeLessThan(0.03)
  })

  test('walk starts in the middle, waits for a trigger and turns back at the limits', () => {
    const input = new Float32Array([0, 1, 0, 1, 1])
    expect(list('random.walk(1, in[0], { low: 0, high: 4, step: 1.5 })', input)).toEqual([2, 3.5, 3.5, 3, 3.5])
    expect(list('random.walk(0, in[0], { low: 0, high: 4, step: 1.5 })', input)).toEqual([2, 0.5, 0.5, 1, 0.5])
  })

  test('walk stays within any limits, also if the step is larger than their distance', () => {
    for (const [low, high] of [[0, 1], [1, 0], [2, 2]] as const) {
      const values = list(`random.walk(random.randomAt(in[0]), 1, { low: ${low}, high: ${high}, step: 100 })`, steps(1000))
      expect(values.every((value) => value >= Math.min(low, high) && value <= Math.max(low, high))).toBe(true)
    }
  })

  test('drift starts at 0 and gets to a new value at the given rate, without a jump or a corner', () => {
    // 100 samples from value to value.
    const values = list('random.drift(480)', steps(count))
    const reached = values.filter((_, i) => i % 100 === 0)
    expect(reached[0]).toBe(0)
    expect(new Set(reached).size).toBe(count / 100)
    values.forEach((value, i) => {
      const n = Math.floor(i / 100)
      const [from, to] = [reached[n]!, reached[n + 1]]
      const x = (i % 100) / 100
      if (to !== undefined) expect(value).toBeCloseTo(from + (to - from) * x * x * (3 - 2 * x), 6)
    })
  })

  test('drift spreads its values evenly from -1 to 1', () => {
    const values = list('random.drift(48000)', steps(count)).slice(1)
    expect(values.every((value) => value >= -1 && value <= 1)).toBe(true)
    const counts = tally(values.map((value) => Math.min(Math.floor((value + 1) * 8), 15)), 16)
    expect(Math.abs(measureUnevenness(counts))).toBeLessThan(4)
  })

  test('drift takes any rate', () => {
    expect(list('random.drift(-480)', steps(1000))).toEqual(list('random.drift(480)', steps(1000)))
    expect(list('random.drift(1000000)', steps(1000))).toEqual(list('random.drift(48000)', steps(1000)))
    // Stands still while the rate is 0, and goes on from there.
    const [before, ...rest] = list('random.drift(in[0])', new Float32Array([4800, 4800, 4800, 0, 0, 0, 4800])).slice(3)
    expect(before).not.toBe(0)
    expect(rest).toEqual([before!, before!, before!])
  })

  /** The value of a register with the newest bit first. */
  const toValue = (bits: readonly number[]) => bits.reduce((sum, bit, i) => sum + bit / 2 ** (i + 1), 0)
  /** The newest 32 bits of a value of shiftReg, the newest first. */
  const toBits = (value: number) => Array.from({ length: 32 }, (_, i) => Math.floor(value * 2 ** (i + 1)) % 2)
  const lengths = Array.from({ length: 32 }, (_, i) => i + 1)

  test('shiftReg brings back the oldest bit exactly, for every length, chance and seed', () => {
    const flips = list('random.randomAt(in[0])', steps(300))
    for (const length of lengths) {
      for (const chance of [0, 0.3, 1]) {
        const values = list(`random.shiftReg(random.randomAt(in[0]), 1, { length: ${length}, chance: ${chance}, seed: ${length} })`, steps(300))
        let bits = toBits(values[0]!)
        const expected = flips.map((flip, i) => {
          const oldest = bits[length - 1]!
          if (i > 0) bits = [flip < chance ? 1 - oldest : oldest, ...bits.slice(0, 31)]
          return toValue(bits)
        })
        expect(values).toEqual(expected)
      }
    }
  })

  test('shiftReg repeats after its length at 0 and after twice as long at 1, but not earlier', () => {
    const findPeriod = (values: readonly number[]) => lengths.concat(lengths.map((n) => n + 32)).find((n) => values.slice(n).every((value, i) => value === values[i]))
    for (const length of lengths) {
      for (const chance of [0, 1]) {
        const values = list(`random.shiftReg(0.5, 1, { length: ${length}, chance: ${chance} }) >= 0.5`, steps(200))
        expect(findPeriod(values)).toBe(length * (chance + 1))
      }
    }
  })

  test('shiftReg is random at a chance of 0.5', () => {
    const values = list('random.shiftReg(random.randomAt(in[0]), 1, { length: 8, chance: 0.5 })', steps(count))
    expect(values.every((value) => value >= 0 && value < 1)).toBe(true)
    // Neighbors share their bits, so only every eighth value is independent.
    const apart = values.filter((_, i) => i % 8 === 0).map((value) => Math.floor(value * 100))
    expect(measureUnevenness(tally(apart, 100))).toBeLessThan(4)
  })

  test('shiftReg moves on the sample of the trigger, and starts with 0', () => {
    const values = list('random.shiftReg(0, in[0], { length: 8, chance: 0 })', new Float32Array([0, 0, 1, 0, 1, 1, 0]))
    const [first, second, third] = list('random.shiftReg(0, 1, { length: 8, chance: 0 })', steps(3)) as [number, number, number]
    expect(values).toEqual([0, 0, first, first, second, third, third])
    expect(new Set(values).size).toBe(4)
  })

  test('shiftReg limits the length from 1 to 32, and rounds it down', () => {
    const play = (length: number) => list(`random.shiftReg(0, 1, { length: ${length}, chance: 0 })`, steps(100))
    for (const [length, same] of [[0, 1], [-3, 1], [8.9, 8], [33, 32], [1000, 32]] as const) expect(play(length)).toEqual(play(same))
  })

  test('shiftReg only takes another length on the next trigger', () => {
    // The length changes on every sample, but only the first one has a trigger.
    expect(new Set(list('random.shiftReg(0, in[0] == 0, { length: in[0] + 1, chance: 0 })', steps(40))).size).toBe(1)
    const changed = list('random.shiftReg(0, 1, { length: in[0] < 20 ? 16 : 5, chance: 0 }) >= 0.5', steps(60))
    const before = list('random.shiftReg(0, 1, { length: 16, chance: 0 }) >= 0.5', steps(20))
    expect(changed.slice(0, 20)).toEqual(before)
    changed.slice(20).forEach((bit, i) => expect(bit).toBe(changed[15 + i]!))
  })

  test('shiftReg leaves a loop of equal bits', () => {
    // Flips every bit that is not the wanted one, and then waits for the chance.
    for (const wanted of [0, 1]) {
      const source = `${lib}
        const newest = createZbuf();
        const isFilling = in[0] < 40;
        // With a length of 1, the oldest bit is also the newest.
        const chance = isFilling ? newest.read() != ${wanted} : in[0] == 60;
        const x = random.shiftReg(0, 1, { length: 1, chance });
        newest.write(x >= 0.5);
        out[0] = x;`
      const values = [...run(source, steps(62))]
      const stuck = wanted ? 1 - 2 ** -32 : 0
      expect(values.slice(40, 60).every((value) => value === stuck)).toBe(true)
      expect(values[60]).toBe(wanted ? 0.5 - 2 ** -32 : 0.5)
    }
  })

  test('shiftReg starts again with the bits of a new seed, which never gives equal bits only', () => {
    const play = (seed: string) => list(`random.shiftReg(0, 1, { length: 8, chance: 0, seed: ${seed} })`, steps(20))
    // Fractions belong to the same seed.
    expect(play('in[0] < 10 ? in[0] / 10 : 5')).toEqual([...play('0').slice(0, 10), ...play('5').slice(0, 10)])
    // A new seed on every sample gives its first value, in which the two newest bits are 1 and 0.
    const starts = list('random.shiftReg(0, 1, { length: 8, chance: 0, seed: in[0] })', steps(10000))
    expect(starts.every((value) => value >= 0.5 && value < 0.75)).toBe(true)
    expect(measureUnevenness(tally(starts.map((value) => Math.floor((value - 0.5) * 400)), 100))).toBeLessThan(4)
  })

  /** What shiftReg gives, for inputs of 0 or 1 for a trigger, plus 2 for a reset, and a length for each. */
  const followLoop = (inputs: readonly number[], lengthAt: (i: number) => number, chance: number, flips: readonly number[], first: number) => {
    let bits: number[] | null = null
    let step = 0
    let isFirst = false
    return inputs.map((input, i) => {
      isFirst ||= input >= 2
      if (input % 2 === 0) return bits ? toValue(bits) : 0
      const length = lengthAt(i)
      const move = (isFlipped: boolean) => {
        const oldest = bits![length - 1]!
        bits = [isFlipped ? 1 - oldest : oldest, ...bits!.slice(0, 31)]
      }
      if (bits) {
        for (; isFirst && step < length - 1; step++) move(false)
        move(flips[i]! < chance)
        step = step + 1 < length ? step + 1 : 0
      } else {
        bits = toBits(first)
      }
      isFirst = false
      return toValue(bits)
    })
  }

  test('shiftReg goes back to the first step after a reset, and keeps what has changed', () => {
    const inputs = Array.from({ length: 600 }, (_, i) => (i % 3 === 0 ? 1 : 0) + ([100, 200, 201, 333, 334, 336, 450].includes(i) ? 2 : 0))
    const flips = list('random.randomAt(in[0])', steps(600))
    for (const length of lengths) {
      const [first] = list('random.shiftReg(0, 1, { length: 8, chance: 0, seed: 3 })', steps(1))
      for (const chance of [0, 0.2, 1]) {
        const source = `${lib}
          const time = createZbuf();
          time.write(time.read() + 1);
          out[0] = random.shiftReg(random.randomAt(time.read()), in[0] == 1 || in[0] == 3, { length: ${length}, chance: ${chance}, seed: 3, reset: in[0] >= 2 });`
        expect([...run(source, Float32Array.from(inputs))], `length ${length}, chance ${chance}`).toEqual(followLoop(inputs, () => length, chance, flips, first!))
      }
    }
  })

  test('shiftReg finds the first step after a reset when the length has changed', () => {
    const inputs = Array.from({ length: 400 }, (_, i) => (i % 37 === 36 ? 3 : 1))
    const [first] = list('random.shiftReg(0, 1, { length: 8, chance: 0 })', steps(1))
    for (const [a, b] of [[16, 5], [5, 16], [32, 1], [7, 12]] as const) {
      const source = `${lib}
        const time = createZbuf();
        time.write(time.read() + 1);
        const length = wrap(time.read(), 0, 50) < 25 ? ${a} : ${b};
        out[0] = random.shiftReg(0, 1, { length, chance: 0, reset: in[0] == 3 });`
      expect([...run(source, Float32Array.from(inputs))]).toEqual(followLoop(inputs, (i) => (i % 50 < 25 ? a : b), 0, inputs.map(() => 0), first!))
    }
  })

  test('shiftReg plays the first step again for as long as the reset holds', () => {
    const values = list('random.shiftReg(0, 1, { length: 8, chance: 0, reset: in[0] >= 40 && in[0] < 45 })', steps(60))
    expect(values.slice(40, 45)).toEqual(Array(5).fill(values[32]!))
    expect(values.slice(45, 60)).toEqual(values.slice(33, 48 - 8).concat(values.slice(32, 40)))
  })

  test('markov follows the weights in the row of the current state', () => {
    const weights = [[0, 1, 3], [2, 0, 2], [5, 4, 1]]
    const values = list(`random.markov(${JSON.stringify(weights)}, random.randomAt(in[0]), 1)`, steps(count))
    weights.forEach((row, state) => {
      const counts = tally(values.slice(1).filter((_, i) => values[i] === state), 3)
      const total = counts.reduce((sum, n) => sum + n)
      const sum = row.reduce((a, b) => a + b)
      row.forEach((weight, next) => {
        if (weight === 0) expect(counts[next]).toBe(0)
        else expect(Math.abs(counts[next]! / total - weight / sum)).toBeLessThan(0.02)
      })
    })
  })

  const circle = '[[0, 1, 0], [0, 0, 1], [1, 0, 0]]'

  test('markov gives the start with the first trigger, and moves on the sample of the others', () => {
    const input = new Float32Array([0, 1, 0, 1, 1, 0, 1])
    expect(list(`random.markov(${circle}, 0.5, in[0])`, input)).toEqual([0, 0, 0, 1, 2, 2, 0])
    expect(list(`random.markov(${circle}, 0.5, in[0], { start: 2 })`, input)).toEqual([2, 2, 2, 0, 1, 1, 2])
  })

  test('markov takes any number as the start, like the index of a list', () => {
    for (const [start, state] of [[1.9, 1], [3, 0], [-1, 2]] as const) {
      expect(list(`random.markov(${circle}, 0.5, in[0], { start: ${start} })`, new Float32Array([0, 1, 1]))).toEqual([state, state, (state + 1) % 3])
    }
  })

  test('markov starts over with the next trigger after a reset', () => {
    // 1 is a trigger, 2 a reset, and 3 both at once.
    const call = `random.markov(${circle}, 0.5, in[0] == 1 || in[0] == 3, { start: 1, reset: in[0] >= 2 })`
    expect(list(call, new Float32Array([1, 1, 2, 0, 1, 1, 1, 3, 1]))).toEqual([1, 2, 2, 2, 1, 2, 0, 1, 2])
  })

  test('markov stays in a state without a weight above 0, until it has one or starts over', () => {
    expect(list('random.markov([[0, 1, 0], [0, 0, 1], [0, -1, 0]], 0.5, 1)', steps(5))).toEqual([0, 1, 2, 2, 2])
    expect(list('random.markov([[0, 1, 0], [0, 0, 1], [0, in[0] >= 5, 0]], 0.5, 1)', steps(7))).toEqual([0, 1, 2, 2, 2, 1, 2])
    expect(list('random.markov([[0, 1, 0], [0, 0, 1], [0, 0, 0]], 0.5, 1, { reset: in[0] == 4 })', steps(7))).toEqual([0, 1, 2, 2, 0, 1, 2])
  })

  test('markov only looks at the weights on a trigger', () => {
    // The weights send it to the other state on every sample, but only some have a trigger.
    const input = new Float32Array([1, 0, 0, 1, 0, 1])
    expect(list('random.markov([[0, 1], [1, 0]], 0.5, in[0])', input)).toEqual([0, 0, 0, 1, 1, 0])
  })

  test('markov takes the weights from a matrix, which can change', () => {
    const source = `${lib} const grid = createParamMatrix(['a', 'b'], ['a', 'b'], 0, 1, [[0, 1], [1, 0]]);
      out[0] = random.markov(makeList(grid), 0.5, 1);`
    const { patch, diagnostics } = compile(source, standardLibs)
    expect(diagnostics).toEqual([])
    const { bytes, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, 4)
    const play = () => [...instance.process([new Float32Array(4)])[0]!]
    expect(play()).toEqual([0, 1, 0, 1])
    // From now on, b stays.
    instance.setParam(2, 0)
    instance.setParam(3, 1)
    expect(play()).toEqual([1, 1, 1, 1])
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

describe('seq', () => {
  const lib = "const seq = useLib('std_seq');"
  /** The samples with a trigger, which has to be exactly 1. */
  const findTriggers = (samples: Float64Array) => {
    expect([...new Set(samples)].filter((value) => value !== 0 && value !== 1)).toEqual([])
    return [...samples.keys()].filter((i) => samples[i] === 1)
  }
  /** The triggers for an input, whose values are the time or the gate. */
  const trigger = (call: string, values: number[]) => findTriggers(run(`${lib} out[0] = seq.${call};`, new Float32Array(values)))

  test('stepTrig gives a trigger when the time goes past a whole number', () => {
    expect(trigger('stepTrig(in[0])', [0, 0.25, 0.5, 0.75, 1, 1.25, 1.75, 2.25, 2.5])).toEqual([1, 5, 7])
  })

  test('stepTrig gives one trigger for several steps at once', () => {
    expect(trigger('stepTrig(in[0])', [0, 0.5, 4.5, 4.75])).toEqual([1, 2])
  })

  test('stepTrig waits for the next step if it starts in the middle of one', () => {
    expect(trigger('stepTrig(in[0])', [3.5, 3.75, 4.25, 4.5])).toEqual([2])
  })

  test('stepTrig gives none while the time stands still or goes backwards', () => {
    for (const time of [0, 1, 1.5]) expect(trigger('stepTrig(in[0])', Array(5).fill(time))).toEqual([])
    expect(trigger('stepTrig(in[0])', [2.5, 1.5, 0.5, -0.5])).toEqual([])
  })

  test('stepTrig only notices a jump back that lands on a whole number', () => {
    expect(trigger('stepTrig(in[0])', [3.5, 0, 0.5])).toEqual([2])
    expect(trigger('stepTrig(in[0])', [3.5, 0.25, 0.5])).toEqual([])
  })

  test('stepTrig follows the beats, and starts again with Play', () => {
    const { patch } = compile(`${lib} out[0] = seq.stepTrig(beats * 4);`, standardLibs)
    const { bytes, ...rest } = patch!
    const transport = new Transport(48000)
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, 100, [], transport)
    const samples = new Float64Array(48000)
    // At 120 bpm, a sixteenth note takes 6000 samples. Stops in the third one, and starts again at 24000.
    const changes = new Map([[0, true], [15000, false], [24000, true]])
    for (let i = 0; i < samples.length; i += 100) {
      if (changes.has(i)) transport.set({ tempo: 120, isPlaying: changes.get(i)! }, i)
      transport.moveTo(i)
      samples.set(instance.process([])[0]!, i)
    }
    const triggers = findTriggers(samples)
    const expected = [0, 6000, 12000, 24000, 30000, 36000, 42000]
    expect(triggers).toHaveLength(expected.length)
    triggers.forEach((sample, i) => expect(Math.abs(sample - expected[i]!)).toBeLessThanOrEqual(1))
  })

  /** A time that counts up in steps, with a number of samples for each. */
  const countSteps = (steps: number, perStep: number) => Array.from({ length: steps * perStep }, (_, i) => i / perStep)
  /** The samples that something gives for each step, taken in the middle of it. */
  const readSteps = (code: string, steps: number, first = 0) =>
    [...run(`${lib} ${code}`, Float32Array.from({ length: steps }, (_, i) => first + i + 0.5))]

  test('stepTrig spreads a count of triggers over each step', () => {
    // Each comes one sample after its place, because the time has to go past that.
    expect(trigger('stepTrig(in[0], { count: 4 })', countSteps(2, 16))).toEqual([1, 5, 9, 13, 17, 21, 25, 29])
    expect(trigger('stepTrig(in[0], { count: 3 })', countSteps(1, 12))).toHaveLength(3)
    expect(trigger('stepTrig(in[0], { count: 1 })', countSteps(3, 16))).toEqual(trigger('stepTrig(in[0])', countSteps(3, 16)))
  })

  test('stepTrig takes another count for each step, with 0 for a rest', () => {
    expect(trigger('stepTrig(in[0], { count: [2, 0, 1, 4, 1][in[0]] })', countSteps(5, 16))).toEqual([1, 9, 33, 49, 53, 57, 61, 65])
  })

  test('stepTrig rounds the count down, and gives none below 1', () => {
    expect(trigger('stepTrig(in[0], { count: 2.9 })', countSteps(1, 16))).toEqual([1, 9])
    for (const count of [0.9, 0, -0.5, -1, -2.5]) expect(trigger(`stepTrig(in[0], { count: ${count} })`, countSteps(3, 16))).toEqual([])
  })

  test('stepTrig gives no extra trigger when the count changes in the middle of a step', () => {
    expect(trigger('stepTrig(in[0], { count: in[0] < 0.6 ? 1 : 4 })', countSteps(1, 16))).toEqual([1, 13])
    expect(trigger('stepTrig(in[0], { count: in[0] < 0.6 ? 4 : 1 })', countSteps(1, 16))).toEqual([1, 5, 9])
  })

  test('trigProbability lets a trigger through if the random number is below the chance', () => {
    expect(trigger('trigProbability(in[0], 0.5, 0.4)', [0, 1, 1, 0])).toEqual([1, 2])
    expect(trigger('trigProbability(in[0], 0.5, 0.5)', [0, 1, 1, 0])).toEqual([])
    const count = (chance: number) => {
      const source = `${lib} const random = useLib('std_random'); const trig = in[0]; out[0] = seq.trigProbability(trig, ${chance}, random.randomTrig(trig));`
      return findTriggers(run(source, new Float32Array(4000).fill(1))).length
    }
    expect(count(0)).toBe(0)
    expect(count(1)).toBe(4000)
    expect(count(0.25) / 4000).toBeCloseTo(0.25, 1)
  })

  test.each([
    ['3, 8', 'x..x..x.'],
    ['5, 8', 'x.x.xx.x'],
    ['7, 16', 'x..x.x.x..x.x.x.'],
    ['3, 8, { shift: 1 }', '.x..x..x'],
    ['3, 8, { shift: 2 }', 'x.x..x..'],
    ['3, 8, { shift: -1 }', '..x..x.x'],
    ['3, 8, { shift: 9.5 }', '.x..x..x'],
    ['3.9, 8.9', 'x..x..x.'],
    ['0, 8', '........'],
    ['8, 8', 'xxxxxxxx'],
    ['12, 8', 'xxxxxxxx'],
  ])('euclid(step, %s) gives %s', (args, expected) => {
    const length = expected.length
    // Two rounds, and one before 0.
    const steps = readSteps(`out[0] = seq.euclid(in[0], ${args});`, 3 * length, -length)
    expect(steps.map((isHit) => (isHit ? 'x' : '.')).join('')).toBe(expected.repeat(3))
  })

  test('euclid always has the number of hits, with gaps that differ by one step at most', () => {
    for (let length = 1; length <= 16; length++) {
      for (let hits = 1; hits <= length; hits++) {
        const steps = readSteps(`out[0] = seq.euclid(in[0], ${hits}, ${length});`, 2 * length)
        const places = steps.flatMap((isHit, step) => (isHit ? [step] : []))
        expect(places).toHaveLength(2 * hits)
        const gaps = places.slice(1).map((place, i) => place - places[i]!)
        expect(Math.max(...gaps) - Math.min(...gaps), `${hits} in ${length}`).toBeLessThanOrEqual(1)
      }
    }
  })

  test('swing moves every other step later, and stretches the time in between', () => {
    const swing = (amount: number, times: number[]) => [...run(`${lib} out[0] = seq.swing(in[0], ${amount});`, new Float32Array(times))]
    expect(swing(0.5, [0, 0.75, 1.5, 1.75, 2, 2.75, 3.5])).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3])
    expect(swing(-0.5, [0, 0.25, 0.5, 1.25, 2])).toEqual([0, 0.5, 1, 1.5, 2])
    expect(swing(0.5, [-2, -0.5])).toEqual([-2, -1])
    const times = countSteps(6, 16)
    expect(swing(0, times)).toEqual(times)
    for (const amount of [-0.9, 0.2, 1 / 3, 0.9]) {
      const swung = swing(amount, times)
      expect(swung.slice(1).every((time, i) => time > swung[i]!)).toBe(true)
    }
  })

  test('swing makes the triggers of stepTrig later', () => {
    expect(trigger('stepTrig(seq.swing(in[0], 0.25))', countSteps(4, 16))).toEqual([1, 21, 33, 53])
  })

  /** The time that stretch gives for others. */
  const stretch = (lengths: string, times: number[]) => [...run(`${lib} out[0] = seq.stretch(in[0], ${lengths});`, new Float32Array(times))]

  test('stretch gives each length a whole number, and goes on counting after the last one', () => {
    expect(stretch('[4, 1, 2]', [0, 1, 2, 3, 4, 4.5, 5, 6, 7, 9, 11])).toEqual([0, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4])
    expect(stretch('[4, 1, 2]', [-7, -5, -3, -2, -1])).toEqual([-3, -2.5, -2, -1, -0.5])
    const times = countSteps(6, 16)
    expect(stretch('[1, 1, 1, 1]', times)).toEqual(times)
  })

  test('stretch skips a length of 0 or below, and stays at 0 if there is no other', () => {
    expect(stretch('[2, 0, 1]', [0, 1, 2, 2.5, 3, 4])).toEqual([0, 0.5, 2, 2.5, 3, 3.5])
    expect(stretch('[2, -3, 1]', [0, 1, 2, 2.5, 3, 4])).toEqual([0, 0.5, 2, 2.5, 3, 3.5])
    expect(stretch('[0, 1, 1]', [0, 0.5, 1, 1.5, 2])).toEqual([1, 1.5, 2, 2.5, 4])
    expect(stretch('[0, 0]', [0, 1, 2.5])).toEqual([0, 0, 0])
  })

  test('stretch gives one trigger for each length, and none for one that is skipped', () => {
    const times = countSteps(12, 16)
    expect(trigger('stepTrig(seq.stretch(in[0], [3, 1, 2]))', times)).toEqual([1, 49, 65, 97, 145, 161])
    expect(trigger('stepTrig(seq.stretch(in[0], [3, 0, 1, 2]))', times)).toEqual([1, 49, 65, 97, 145, 161])
    expect(trigger('stepTrig(seq.stretch(in[0], [0, 3, 1, 2, 0]))', times)).toEqual([1, 49, 65, 97, 145, 161])
  })

  test('stretch never goes back while the time goes on, also with lengths that are rounded', () => {
    const times = countSteps(200, 40)
    const stretched = stretch('[0.1, 0.7, 1 / 3]', times)
    expect(stretched.slice(1).every((time, i) => time >= stretched[i]!)).toBe(true)
    // 176 whole rounds of 17 / 15, and all three steps of the next one have begun.
    expect(trigger('stepTrig(seq.stretch(in[0], [0.1, 0.7, 1 / 3]))', times)).toHaveLength(3 * 176 + 2)
  })

  test('stretch takes lengths that change', () => {
    // 1 and 2 at first, and then 2 and 2.
    expect(stretch('[in[0] < 4 ? 1 : 2, 2]', [0, 1, 2, 3, 4, 5, 6])).toEqual([0, 1, 1.5, 2, 2, 2.5, 3])
  })

  /** The time that jump gives for others. */
  const jump = (lengths: string, next: string, times: number[]) => [...run(`${lib} out[0] = seq.jump(in[0], ${lengths}, ${next});`, new Float32Array(times))]

  test('jump gives the same as stretch if each length leads to the next one', () => {
    const times = countSteps(200, 16)
    for (const lengths of ['[4, 1, 2]', '[3, 0.5, 0.25, 7]', '[2]']) {
      const expected = stretch(lengths, times)
      jump(lengths, 'fn(i, count) => i + 1', times).forEach((time, i) => expect(time).toBeCloseTo(expected[i]!, 8))
    }
  })

  test('jump goes where the function says, and always further on', () => {
    // 0, 2, 1, and then 1 again and again.
    expect(jump('[2, 1, 4]', 'fn(i, count) => [2, 1, 1][i]', [0, 1, 2, 4, 6, 6.5, 7, 7.5, 8])).toEqual([0, 0.5, 2, 2.5, 4, 4.5, 7, 7.5, 10])
    expect(trigger('stepTrig(seq.jump(in[0], [2, 1, 4], fn(i, count) => [2, 1, 1][i]))', countSteps(9, 16))).toEqual([1, 33, 97, 113, 129])
  })

  test('jump tells the function where it is and counts the jumps', () => {
    // The number of the jump leads from 0 to 1, 2, 3 and round to 0.
    expect(jump('[1, 1, 1, 1]', 'fn(i, count) => count', [0, 1, 2, 3, 4, 5]).map((time) => time % 4)).toEqual([0, 1, 2, 3, 0, 1])
    expect(jump('[1, 1, 1, 1]', 'fn(i, count) => i - 1.5', [0, 1, 2, 3]).map((time) => time % 4)).toEqual([0, 2, 0, 2])
  })

  test('jump can stay in a length that never ends', () => {
    expect(jump('[1, 1e9]', 'fn(i, count) => 1', [0, 0.5, 1, 50, 1000]).map(Math.floor)).toEqual([0, 0, 1, 1, 1])
  })

  test('jump starts over when the time goes back', () => {
    expect(jump('[2, 4]', 'fn(i, count) => count', [0, 2, 4, 6, 0, 1, 2, 4])).toEqual([0, 1, 1.5, 2, 0, 0.5, 1, 1.5])
  })

  test('jump catches up by one length per sample, with a single trigger at the end', () => {
    // One round of 7, then 2 and 1, and a quarter of the 4.
    expect(jump('[2, 1, 4]', 'fn(i, count) => i + 1', Array(8).fill(11))).toEqual([1, 2, 3, 4, 5.25, 5.25, 5.25, 5.25])
    expect(trigger('stepTrig(seq.jump(in[0], [2, 1, 4], fn(i, count) => i + 1))', Array(8).fill(11))).toEqual([4])
  })

  test('jump gives no trigger for a length of 0 or below', () => {
    const times = countSteps(6, 16)
    expect(trigger('stepTrig(seq.jump(in[0], [2, 0, 1], fn(i, count) => i + 1))', times)).toEqual([1, 33, 49, 81])
    expect(jump('[0, -1]', 'fn(i, count) => i + 1', times).every(Number.isInteger)).toBe(true)
  })

  test.each([
    ['4', [0, 1, 2, 3, 2, 1]],
    ['4.9', [0, 1, 2, 3, 2, 1]],
    ['3', [0, 1, 2, 1]],
    ['2', [0, 1]],
    ['1', [0]],
    ['0', [0]],
  ])('bounce(step, %s) goes back and forth', (length, expected) => {
    // Two rounds, and one before 0.
    const steps = readSteps(`out[0] = seq.bounce(in[0], ${length});`, 3 * expected.length, -expected.length)
    expect(steps).toEqual([...expected, ...expected, ...expected])
  })

  test.each<[order: string, length: string, steps: number[]]>([
    ['0', '4', [0, 1, 2, 3]],
    ['1', '4', [0, 3, 2, 1]],
    ['2', '4', [0, 1, 2, 3, 2, 1]],
    ['1.9', '4.9', [0, 3, 2, 1]],
    ...['0', '1', '2', '3'].flatMap((order) => ['1', '0', '-3'].map((length): [string, string, number[]] => [order, length, [0]])),
  ])('pickStep(count, length, order) with an order of %s and a length of %s', (order, length, expected) => {
    // Two rounds, and one before 0.
    const steps = readSteps(`out[0] = seq.pickStep(in[0], ${length}, ${order});`, 3 * expected.length, -expected.length)
    expect(steps).toEqual([...expected, ...expected, ...expected])
  })

  test('pickStep takes its random order from randomAt, and begins with 0', () => {
    const steps = readSteps('out[0] = seq.pickStep(in[0], 5, 3);', 1000, -100)
    const random = [...run("const { randomAt } = useLib('std_random'); out[0] = floor(randomAt(in[0]) * 5);", Float32Array.from({ length: 1000 }, (_, i) => i - 100))]
    expect(steps).toEqual(random.map((step, i) => (i === 100 ? 0 : step)))
    expect(new Set(steps)).toEqual(new Set([0, 1, 2, 3, 4]))
  })

  test('hold keeps the value of the last trigger', () => {
    const counter = 'const count = createZbuf(1); count.write(count.read() + 1);'
    const values = run(`${lib} ${counter} out[0] = seq.hold(count.read(), in[0]);`, new Float32Array([0, 0, 1, 0, 0, 1, 1, 0]))
    expect([...values]).toEqual([0, 0, 3, 3, 3, 6, 7, 7])
  })

  test('advance moves on with each trigger and goes round', () => {
    expect([...run(`${lib} out[0] = seq.advance(3, in[0]);`, new Float32Array([0, 1, 0, 1, 1, 0, 1, 1]))]).toEqual([0, 0, 0, 1, 2, 2, 0, 1])
    expect([...run(`${lib} out[0] = seq.advance(2.5, in[0]);`, new Float32Array(5).fill(1))]).toEqual([0, 1, 0, 1, 0])
  })

  test('advance starts over with the next trigger after a reset', () => {
    // 1 is a trigger, 2 a reset, and 3 both at once.
    const values = run(`${lib} out[0] = seq.advance(4, in[0] == 1 || in[0] == 3, { reset: in[0] >= 2 });`, new Float32Array([1, 1, 1, 2, 0, 1, 1, 3, 1]))
    expect([...values]).toEqual([0, 1, 2, 2, 2, 0, 1, 0, 1])
  })

  test('gateTrig gives a trigger when a gate opens', () => {
    expect(trigger('gateTrig(in[0])', [0, 1, 1, 1, 0, 0, 1, 0, 1, 1])).toEqual([1, 6, 8])
    expect(trigger('gateTrig(!in[0])', [1, 1, 0, 0, 1])).toEqual([2])
  })

  test('gateTrig gives a trigger at once for a gate that is open from the start', () => {
    expect(trigger('gateTrig(in[0])', [1, 1, 0])).toEqual([0])
  })

  test('gateTrig takes any value but 0 as an open gate', () => {
    expect(trigger('gateTrig(in[0])', [0, -0.5, 2, NaN, 0.1, -0, 1e-40, 1e-40])).toEqual([1, 6])
    expect(findTriggers(run(`${lib} out[0] = seq.gateTrig(1e-310);`, new Float32Array(4)))).toEqual([0])
  })

  test('a timer takes a gate and its trigger alike', () => {
    const gate = Float32Array.from({ length: 200 }, (_, i) => Number(i % 50 > 20))
    const difference = run(`${lib} const a = createTimer(); a.restart(in[0]); const b = createTimer(); b.restart(seq.gateTrig(in[0])); out[0] = a.read() != b.read();`, gate)
    expect(findTriggers(difference)).toEqual([])
  })
})

describe('shapers', () => {
  const sampleRate = 48000
  const compileCall = (call: string) => `const shapers = useLib('std_shapers'); out[0] = ${call};`
  const play = (call: string, input: Float32Array<ArrayBuffer>) => run(compileCall(call), input)
  /** Single values, which are the same as 32-bit floats. */
  const shape = (call: string, ...input: number[]) => [...play(call, new Float32Array(input))]
  const sine = (hz: number, gain = 1, length = sampleRate) => Float32Array.from({ length }, (_, i) => gain * Math.sin((2 * Math.PI * ((hz * i) % sampleRate)) / sampleRate))
  const getMean = (values: Float64Array) => values.reduce((sum, value) => sum + value) / values.length
  const getPeak = (values: Float64Array) => values.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)
  const toDb = (gain: number) => 20 * Math.log10(gain)

  /** The level of a sine with whole periods in the values. */
  function measureLevel(values: Float64Array, periods: number): number {
    let [re, im] = [0, 0]
    for (const [i, value] of values.entries()) {
      const angle = (2 * Math.PI * ((periods * i) % values.length)) / values.length
      re += value * Math.cos(angle)
      im += value * Math.sin(angle)
    }
    return (2 * Math.hypot(re, im)) / values.length
  }

  /** The levels of the first harmonics of a sine that goes through a shape, once the offset is gone. */
  function measureHarmonics(call: string, gain: number, count: number, hz = 200): number[] {
    const values = play(call, sine(hz, gain, 2 * sampleRate)).subarray(sampleRate)
    return Array.from({ length: count }, (_, i) => measureLevel(values, hz * (i + 1)))
  }

  /** What is below 20 kHz and no harmonic, relative to the harmonics, in dB, for a sine of about 5 kHz. */
  function measureAliasing(call: string, amount: number): number {
    const [length, periods] = [2048, 213]
    const input = Float32Array.from({ length: 16 * length }, (_, i) => Math.sin((2 * Math.PI * ((periods * i) % length)) / length))
    const source = `const shapers = useLib('std_shapers'); let y = 0; oversample (${amount}) { y = ${call}; } out[0] = y;`
    // An offset that is removed inside takes a while to fade.
    const values = run(source, input).subarray(-length)
    let [harmonics, others] = [0, 0]
    for (let i = 1; i < (20000 * length) / sampleRate; i++) {
      const power = measureLevel(values, i) ** 2
      if (i % periods === 0) harmonics += power
      else others += power
    }
    return 10 * Math.log10(others / harmonics)
  }

  test('softClip is a cubic curve up to an input of 1.5, and stays at the limit beyond', () => {
    const curve = (x: number) => x - (x ** 3 * 4) / 27
    const inputs = [0, 0.25, 0.5, 0.75, 1, 1.25]
    shape('shapers.softClip(in[0])', ...inputs).forEach((y, i) => expect(y).toBeCloseTo(curve(inputs[i]!), 15))
    expect(shape('shapers.softClip(in[0])', 1.5, 2, 1000, -1.5, -2, -1000)).toEqual([1, 1, 1, -1, -1, -1])
    // The curve is flat where it reaches the limit, so there is no corner.
    expect((1 - shape('shapers.softClip(in[0])', 1.5 - 2 ** -10)[0]!) * 2 ** 10).toBeLessThan(0.001)
  })

  test('hardClip changes nothing up to the limit', () => {
    expect(shape('shapers.hardClip(in[0])', 0, 0.25, -0.75, 1, -1, 1.25, -1.25, 1000, -1000)).toEqual([0, 0.25, -0.75, 1, -1, 1, -1, 1, -1])
  })

  test('saturate without a bias is exactly tanh, whatever the signal is', () => {
    const input = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i * i) * 3 + 1)
    expect(play('shapers.saturate(in[0])', input)).toEqual(run('out[0] = tanh(in[0]);', input))
    expect(play('shapers.saturate(in[0], { drive: 9 })', input)).toEqual(run('out[0] = tanh(in[0] * dbToGain(9));', input))
  })

  test('saturate with a bias is tanh, moved sideways, without the offset', () => {
    // The first sample is before the offset starts to fade.
    for (const [x, bias] of [[0.5, 0.25], [-2, 0.5], [3, 1], [-3, 1], [0, 1]] as const) {
      expect(shape(`shapers.saturate(in[0], { bias: ${bias} })`, x)[0]).toBeCloseTo(Math.tanh(x + bias) - Math.tanh(bias), 14)
    }
    for (const bias of [0.2, 0.5, 1]) {
      const values = play(`shapers.saturate(in[0], { drive: 6, bias: ${bias} })`, sine(100, 1, 2 * sampleRate)).subarray(sampleRate)
      expect(getMean(values)).toBeCloseTo(0, 9)
    }
    expect(play('shapers.saturate(in[0], { bias: 1 })', new Float32Array(100)).every((y) => y === 0)).toBe(true)
  })

  test('the bias of saturate adds even harmonics, the more the higher it is', () => {
    const second = [0, 0.2, 0.5, 1].map((bias) => {
      const [first, second] = measureHarmonics(`shapers.saturate(in[0], { bias: ${bias} })`, 2, 2)
      return toDb(second! / first!)
    })
    expect(second[0]).toBeLessThan(-140)
    ;[-23, -15, -9].forEach((level, i) => expect(Math.abs(second[i + 1]! - level)).toBeLessThan(0.7))
  })

  test('the bias of saturate makes quiet signals quieter, by 7.5 dB at most', () => {
    for (const [bias, level] of [[0, 0], [0.5, -2.1], [1, -7.5]] as const) {
      const [first] = measureHarmonics(`shapers.saturate(in[0], { bias: ${bias} })`, 0.001, 1)
      expect(toDb(first! / 0.001)).toBeCloseTo(level, 1)
    }
  })

  test('saturate stays below 1.8 with any bias, and gets to 1.2 with a steady sine', () => {
    const pulses = Float32Array.from({ length: sampleRate }, (_, i) => (i % 4800 < 50 ? 1 : -1))
    for (const bias of [0.25, 0.5, 1]) {
      const call = `shapers.saturate(in[0], { drive: 40, bias: ${bias} })`
      expect(getPeak(play(call, pulses))).toBeLessThan(1 + Math.tanh(bias) + 1e-3)
      for (const drive of [6, 12, 24]) {
        expect(getPeak(play(`shapers.saturate(in[0], { drive: ${drive}, bias: ${bias} })`, sine(100, 1, 2 * sampleRate)).subarray(sampleRate))).toBeLessThan(1.2)
      }
    }
  })

  test.each(['softClip', 'hardClip', 'saturate'])('the drive of %s is in dB, without a make-up', (name) => {
    const input = sine(100, 0.7, 480)
    for (const drive of [-12, 0, 6, 30]) {
      expect(play(`shapers.${name}(in[0], { drive: ${drive} })`, input)).toEqual(play(`shapers.${name}(in[0] * dbToGain(${drive}))`, input))
    }
    // No drive makes the result infinite or NaN.
    expect(shape(`shapers.${name}(in[0], { drive: 100000 })`, 0, 1, -1)).toEqual([0, 1, -1])
    expect(shape(`shapers.${name}(in[0], { drive: -100000 })`, 1)[0]).toBeCloseTo(0, 15)
  })

  test.each<[string, (x: number) => number]>([
    ['softClip', (x) => (Math.abs(x) < 1.5 ? x - (x ** 3 * 4) / 27 : Math.sign(x))],
    ['hardClip', (x) => Math.min(Math.max(x, -1), 1)],
  ])('%s with a bias is its curve, moved sideways, without the offset', (name, curve) => {
    // The first sample is before the offset starts to fade.
    for (const [x, bias] of [[0.5, 0.25], [-2, 0.5], [3, 1], [-3, 1], [0, 1]] as const) {
      expect(shape(`shapers.${name}(in[0], { bias: ${bias} })`, x)[0]).toBeCloseTo(curve(x + bias) - curve(bias), 14)
    }
    for (const bias of [0.2, 0.5, 1]) {
      const call = `shapers.${name}(in[0], { drive: 6, bias: ${bias} })`
      expect(getMean(play(call, sine(100, 1, 2 * sampleRate)).subarray(sampleRate))).toBeCloseTo(0, 9)
      const [first, second] = measureHarmonics(call, 1, 2)
      expect(toDb(second! / first!)).toBeGreaterThan(-26)
    }
    const input = sine(100, 2, 4800)
    expect(play(`shapers.${name}(in[0], { bias: 0 })`, input)).toEqual(play(`shapers.${name}(in[0])`, input))
    for (const [beyond, end] of [[-1, 0], [2, 1]]) {
      expect(play(`shapers.${name}(in[0], { bias: ${beyond} })`, input)).toEqual(play(`shapers.${name}(in[0], { bias: ${end} })`, input))
    }
    // Without a bias, nothing is kept, so NaN is gone at once.
    expect(shape(`shapers.${name}(in[0])`, NaN, 0.5)[1]).toBeCloseTo(curve(0.5), 15)
  })

  test('the options can move on every sample', () => {
    const input = sine(100, 1, 4800)
    const moving = 'const move = createZbuf(); move.write(move.read() + 1 / 4800); const t = move.read();'
    const playMoving = (call: string) => run(`${moving} ${compileCall(call)}`, input)
    const plain = run(`${moving} out[0] = tanh(in[0] * dbToGain(t * 20));`, input)
    expect(playMoving('shapers.saturate(in[0], { drive: t * 20 })')).toEqual(plain)
    // The offset of the shape moves with the bias, but silence stays silent.
    expect(run(`${moving} ${compileCall('shapers.saturate(in[0], { drive: t * 20, bias: t })')}`, new Float32Array(4800)).every((y) => y === 0)).toBe(true)
    // Beyond the range, the bias stays at the end.
    for (const [beyond, end] of [[-1, 0], [2, 1]]) {
      expect(play(`shapers.saturate(in[0], { bias: ${beyond} })`, input)).toEqual(play(`shapers.saturate(in[0], { bias: ${end} })`, input))
    }
    const crushed = playMoving('shapers.bitcrush(in[0], { bits: 1 + t * 3 })')
    ;[1, 2, 3].forEach((bits, i) => {
      expect(crushed.subarray(i * 1600 + 1, (i + 1) * 1600 - 1)).toEqual(play(`shapers.bitcrush(in[0], { bits: ${bits} })`, input).subarray(i * 1600 + 1, (i + 1) * 1600 - 1))
    })
  })

  test('bitcrush rounds to steps that are the same on both sides of 0', () => {
    expect(shape('shapers.bitcrush(in[0], { bits: 1 })', 0, 0.49, 0.51, 1, -0.49, -0.51, -1).map((y) => y + 0)).toEqual([0, 0, 1, 1, 0, -1, -1])
    expect(shape('shapers.bitcrush(in[0], { bits: 2 })', 0.2, 0.3, 0.7, 0.8, -0.2, -0.3, -0.7, -0.8).map((y) => y + 0)).toEqual([0, 0.5, 0.5, 1, 0, -0.5, -0.5, -1])
    for (const bits of [1, 2, 3, 4, 8]) {
      const ramp = Float32Array.from({ length: 4097 }, (_, i) => i / 2048 - 1)
      const values = new Set([...play(`shapers.bitcrush(in[0], { bits: ${bits} })`, ramp)].map((y) => y + 0))
      expect(values.size).toBe(2 ** bits + 1)
      expect([Math.min(...values), Math.max(...values)]).toEqual([-1, 1])
    }
    // It does not clip.
    expect(shape('shapers.bitcrush(in[0], { bits: 2 })', 2.1, -3.4)).toEqual([2, -3.5])
  })

  test('bitcrush takes whole bits from 1 to 24', () => {
    const input = sine(441, 0.9, 480)
    const crush = (bits: number) => play(`shapers.bitcrush(in[0], { bits: ${bits} })`, input)
    for (const [bits, whole] of [[4.9, 4], [1.5, 1], [0, 1], [-3, 1], [100, 24]] as const) expect(crush(bits)).toEqual(crush(whole))
    expect(crush(24)).toEqual(new Float64Array(input))
    expect(play('shapers.bitcrush(in[0])', input)).toEqual(new Float64Array(input))
    expect(getPeak(crush(23).map((y, i) => y - input[i]!))).toBeLessThanOrEqual(2 ** -23)
  })

  test('bitcrush holds each sample until the next one is due, also without bits', () => {
    const ramp = Float32Array.from({ length: 48000 }, (_, i) => i)
    const hold = (hz: number) => play(`shapers.bitcrush(in[0], { hz: ${hz} })`, ramp)
    // Whole divisions of the sample rate always hold for the same number of samples.
    for (const length of [2, 3, 7, 10, 48]) expect(hold(sampleRate / length)).toEqual(new Float64Array(ramp.map((i) => i - (i % length))))
    // The others alternate, so that the rate is right on average.
    for (const hz of [11025, 32000, 700.5]) {
      const values = hold(hz)
      expect(Math.abs(new Set(values).size - hz)).toBeLessThanOrEqual(1)
      const holds = values.map((value, i) => i - value)
      expect(Math.max(...holds)).toBe(Math.ceil(sampleRate / hz) - 1)
    }
    for (const hz of [48000, 96000]) expect(hold(hz)).toEqual(new Float64Array(ramp))
    // At 0, it stays at the first sample.
    for (const hz of [0, -100]) expect(play(`shapers.bitcrush(in[0], { hz: ${hz} })`, ramp.map((i) => i + 5)).every((y) => y === 5)).toBe(true)
  })

  test('bitcrush rounds what it holds', () => {
    const input = sine(441, 0.9, 480)
    expect(play('shapers.bitcrush(in[0], { bits: 3, hz: 9000 })', input)).toEqual(play('shapers.bitcrush(shapers.bitcrush(in[0], { hz: 9000 }), { bits: 3 })', input))
  })

  /** The curves of wavefold. */
  const folds = {
    sine: Math.sin,
    triangle: (x: number) => {
      const place = (((x + 1) % 4) + 4) % 4
      return place < 2 ? place - 1 : 3 - place
    },
  }
  const foldNames = ['sine', 'triangle'] as const

  test('wavefold is a sine if it has no type, or a triangle with corners at -1 and 1', () => {
    const input = sine(100, 3, 480)
    expect(play('shapers.wavefold(in[0])', input)).toEqual(run('out[0] = sin(in[0]);', input))
    expect(play("shapers.wavefold(in[0], { type: 'sine', drive: 9 })", input)).toEqual(run('out[0] = sin(in[0] * dbToGain(9));', input))
    expect(shape("shapers.wavefold(in[0], { type: 'triangle' })", 0, 0.5, 1, 1.5, 2, 3, 5, -0.5, -1, -1.5, -3)).toEqual([0, 0.5, 1, 0.5, 0, -1, 1, -0.5, -1, -0.5, 1])
    play("shapers.wavefold(in[0], { type: 'triangle', drive: 20 })", input).forEach((y, i) => expect(y).toBeCloseTo(folds.triangle(input[i]! * 10), 12))
  })

  test.each(foldNames)('wavefold with a %s stays from -1 to 1 without a bias, at any drive', (type) => {
    for (const drive of [0, 12, 40, 100, 100000]) {
      expect(getPeak(play(`shapers.wavefold(in[0], { type: '${type}', drive: ${drive} })`, sine(441)))).toBeLessThanOrEqual(1)
    }
    expect(shape(`shapers.wavefold(in[0], { type: '${type}', drive: -100000 })`, 1)[0]).toBeCloseTo(0, 15)
  })

  test.each(foldNames)('wavefold with a %s keeps its level within about 3 dB while the drive moves', (type) => {
    const levels = [3, 6, 9, 12, 15, 18, 21, 24].map((drive) => {
      const values = play(`shapers.wavefold(in[0], { type: '${type}', drive: ${drive} })`, sine(100))
      return 10 * Math.log10(getMean(values.map((y) => y * y)))
    })
    expect(Math.max(...levels) - Math.min(...levels)).toBeLessThan(3)
    expect(Math.min(...levels)).toBeGreaterThan(-6)
  })

  test.each(foldNames)('the bias of wavefold with a %s moves the curve by up to a quarter of a period, without the offset', (type) => {
    const quarter = type === 'sine' ? Math.PI / 2 : 1
    const fold = folds[type]
    for (const [x, bias] of [[0.5, 0.25], [-2, 0.5], [3, 1], [-3, 0.75], [0, 1]] as const) {
      // The first sample is before the offset starts to fade.
      expect(shape(`shapers.wavefold(in[0], { type: '${type}', bias: ${bias} })`, x)[0]).toBeCloseTo(fold(x + bias * quarter) - fold(bias * quarter), 14)
    }
    for (const bias of [0.25, 0.5, 1]) {
      const call = (drive: number) => `shapers.wavefold(in[0], { type: '${type}', drive: ${drive}, bias: ${bias} })`
      expect(play(call(0), new Float32Array(100)).every((y) => y === 0)).toBe(true)
      for (const drive of [0, 9, 18]) {
        const values = play(call(drive), sine(100, 1, 2 * sampleRate))
        expect(getPeak(values)).toBeLessThan(2)
        expect(getMean(values.subarray(sampleRate))).toBeCloseTo(0, 9)
        expect(getPeak(values.subarray(sampleRate))).toBeLessThan(1.45)
      }
    }
  })

  test.each(foldNames)('wavefold with a %s has odd harmonics without a bias, and even ones with a bias of 1', (type) => {
    for (const drive of [6, 18]) {
      const [odd, even] = [0, 1].map((bias) => measureHarmonics(`shapers.wavefold(in[0], { type: '${type}', drive: ${drive}, bias: ${bias} })`, 1, 6))
      for (let i = 0; i < 6; i += 2) {
        expect(even![i]).toBeLessThan(1e-6)
        expect(odd![i + 1]).toBeLessThan(1e-6)
      }
      expect(Math.max(...odd!)).toBeGreaterThan(0.2)
      expect(Math.max(...even!)).toBeGreaterThan(0.2)
    }
  })

  test('the bias of wavefold makes quiet signals quieter with the sine, but not with the triangle', () => {
    const measure = (type: string, bias: number) => toDb(measureHarmonics(`shapers.wavefold(in[0], { type: '${type}', bias: ${bias} })`, 0.001, 1)[0]! / 0.001)
    expect(measure('sine', 0.5)).toBeCloseTo(-3, 1)
    expect(measure('sine', 0.75)).toBeCloseTo(-8.3, 1)
    for (const bias of [0, 0.5, 0.9]) expect(measure('triangle', bias)).toBeCloseTo(0, 2)
  })

  test('the options of wavefold can move, and beyond the range, the bias stays at the end', () => {
    const input = sine(100, 1, 4800)
    const moving = 'const move = createZbuf(); move.write(move.read() + 1 / 4800); const t = move.read();'
    expect(run(`${moving} ${compileCall('shapers.wavefold(in[0], { drive: t * 20 })')}`, input)).toEqual(run(`${moving} out[0] = sin(in[0] * dbToGain(t * 20));`, input))
    for (const type of foldNames) {
      expect(run(`${moving} ${compileCall(`shapers.wavefold(in[0], { type: '${type}', drive: t * 20, bias: t })`)}`, new Float32Array(4800)).every((y) => Math.abs(y) < 1e-14)).toBe(true)
      for (const [beyond, end] of [[-1, 0], [2, 1]]) {
        expect(play(`shapers.wavefold(in[0], { type: '${type}', bias: ${beyond} })`, input)).toEqual(play(`shapers.wavefold(in[0], { type: '${type}', bias: ${end} })`, input))
      }
    }
  })

  test('the type of wavefold can come from a param, and has to be one of the two', () => {
    const input = sine(100, 3, 480)
    const choose = (choices: string) => run(`const type = createParam({ choices: ${choices} }); ${compileCall('shapers.wavefold(in[0], { type, bias: 0.3 })')}`, input)
    expect(choose("['sine', 'triangle']")).toEqual(play('shapers.wavefold(in[0], { bias: 0.3 })', input))
    expect(choose("['triangle', 'sine']")).toEqual(play("shapers.wavefold(in[0], { type: 'triangle', bias: 0.3 })", input))
    const { patch, diagnostics } = compile(compileCall("shapers.wavefold(in[0], { type: 'square' })"), standardLibs)
    expect(patch).toBeNull()
    expect(diagnostics.map(({ message }) => message).join()).toContain('square')
  })

  test.each([
    ['softClip(in[0], { drive: 14 })', [-19, -43, -63, -80]],
    ['hardClip(in[0], { drive: 14 })', [-18, -35, -44, -60]],
    ['saturate(in[0], { drive: 14 })', [-21, -48, -94, -98]],
    ['saturate(in[0], { drive: 14, bias: 0.5 })', [-20, -46, -94, -97]],
    ['wavefold(in[0], { drive: 14 })', [-18, -88, -91, -91]],
    ["wavefold(in[0], { drive: 14, type: 'triangle' })", [-1, -19, -29, -43]],
  ] as const)('%s aliases less in an oversample block', (call, limits) => {
    ;[1, 2, 4, 8].forEach((amount, i) => {
      const aliasing = measureAliasing(`shapers.${call}`, amount)
      expect(aliasing, `${amount}`).toBeLessThan(limits[i]!)
      if (amount === 1) expect(aliasing).toBeGreaterThan(-30)
    })
  })

  test('the filters of an oversample block take peaks beyond the limit', () => {
    const getBlockPeak = (options: string) => getPeak(run(`const { hardClip } = useLib('std_shapers'); let y = 0; oversample (4${options}) { y = hardClip(in[0], { drive: 20 }); } out[0] = y;`, sine(5001)))
    expect(getBlockPeak('')).toBeGreaterThan(1.1)
    expect(getBlockPeak(", { filter: 'lowLatency' }")).toBeGreaterThan(1.3)
  })
})

describe('tables', () => {
  const lib = "const tables = useLib('std_tables');"
  const count = 'const last = createZbuf(-1); const n = last.read() + 1; last.write(n);'
  const order = [0, 1, 2, 3, 4, 5, 6, 7]
  const sort = (items: number[]) => [...items].sort((a, b) => a - b)

  /** The items of a table that is shuffled at the start of each round but the first, once per round. */
  function shuffleRounds(args: string, rounds: number, length = 8): number[][] {
    const random = args.includes('random.') ? "const random = useLib('std_random');" : ''
    const source = `${lib} ${random} ${count} const items = createTable(${length}, fn(i) => i);
      const trig = n > 0 && wrap(n, 0, ${length}) == 0; tables.shuffle(items, ${args}); out[0] = items.read(n);`
    const values = [...run(source, new Float32Array(rounds * length))]
    return Array.from({ length: rounds }, (_, round) => values.slice(round * length, (round + 1) * length))
  }

  test('shuffle mixes the items on each trigger, and loses none', () => {
    const rounds = shuffleRounds('random.randomTrig(trig), trig', 20)
    expect(rounds[0]).toEqual(order)
    for (const round of rounds) expect(sort(round)).toEqual(order)
    expect(new Set(rounds.map(String)).size).toBe(20)
  })

  test('shuffle gives every order equally often', () => {
    const source = `${lib} const items = createTable(4); for (let i = 0; i < 4; i++) items.write(i, i);
      tables.shuffle(items, noise() * 0.5 + 0.5, 1); out[0] = items.read(0) * 64 + items.read(1) * 16 + items.read(2) * 4 + items.read(3);`
    const counts = new Map<number, number>()
    for (const value of run(source, new Float32Array(48000))) counts.set(value, (counts.get(value) ?? 0) + 1)
    expect(counts.size).toBe(24)
    // 2000 of each are expected, with a standard deviation of 44.
    for (const times of counts.values()) expect(Math.abs(times - 2000)).toBeLessThan(220)
  })

  test('shuffle repeats with the same random number', () => {
    const [, first] = shuffleRounds('0.3, trig', 2)
    expect(shuffleRounds('0.3, trig', 2)[1]).toEqual(first!)
    expect(shuffleRounds('0.4, trig', 2)[1]).not.toEqual(first!)
    for (const random of [0, 1]) expect(sort(shuffleRounds(`${random}, trig`, 2)[1]!)).toEqual(order)
  })

  test('shuffle moves fewer items with a lower amount', () => {
    const countMoved = (amount: number) => {
      const rounds = shuffleRounds(`random.randomTrig(trig), trig, { amount: ${amount} }`, 1000, 16)
      for (const round of rounds) expect(sort(round)).toEqual(rounds[0]!)
      return rounds.slice(1).reduce((sum, round, i) => sum + round.filter((item, k) => item !== rounds[i]![k]).length, 0) / 999
    }
    expect(countMoved(0)).toBe(0)
    expect(countMoved(-1)).toBe(0)
    const moved = [0.1, 0.5, 1].map(countMoved)
    expect(moved[0]).toBeGreaterThan(1.5)
    expect(moved[0]).toBeLessThan(3.5)
    expect(moved[1]).toBeGreaterThan(moved[0]!)
    // On average, one item stays where it is.
    expect(moved[2]).toBeCloseTo(15, 0)
    expect(shuffleRounds('0.3, trig, { amount: 2 }', 2)).toEqual(shuffleRounds('0.3, trig', 2))
  })

  test('shuffle leaves a table with one item alone', () => {
    expect([...run(`${lib} const items = createTable([5]); tables.shuffle(items, 0.5, 1); out[0] = items.read(0);`, new Float32Array(3))]).toEqual([5, 5, 5])
  })

  test('follow starts with the sliders, and copies those that move', () => {
    const { patch, diagnostics } = compile(`${lib} ${count} const drawn = createParamTable(4, 0, 100, [1, 2, 3, 4]); const items = createTable(4);
      tables.follow(items, drawn, { reset: in[0] == 1 }); if (in[0] == 2) items.write(1, 50); out[0] = items.read(n);`, standardLibs)
    expect(diagnostics).toEqual([])
    const { bytes, ...rest } = patch!
    // The first slider is set before the first sample, like one that is saved with the patch.
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, 4, [[0, 9]])
    const play = (first = 0) => [...instance.process([new Float32Array([first, 0, 0, 0])])[0]!]
    expect(play()).toEqual([9, 2, 3, 4])
    expect(play(2)).toEqual([9, 50, 3, 4])
    instance.setParam(2, 33)
    expect(play()).toEqual([9, 50, 33, 4])
    expect(play(1)).toEqual([9, 2, 33, 4])
    play(2)
    instance.setParam(1, 7)
    expect(play()).toEqual([9, 7, 33, 4])
    play(2)
    instance.reset()
    expect(play()).toEqual([9, 7, 33, 4])
  })

  test('follow repeats a shorter table, and cuts off a longer one', () => {
    const follow = (count: number, items: string) =>
      [...run(`${lib} const last = createZbuf(); last.write(last.read() + 1); const source = createTable(${items}); const items = createTable(${count});
        tables.follow(items, source); out[0] = items.read(last.read());`, new Float32Array(count))]
    expect(follow(5, '[1, 2]')).toEqual([1, 2, 1, 2, 1])
    expect(follow(2, '[1, 2, 3]')).toEqual([1, 2])
  })

  test.each(['shuffle(drawn, 0.5, in[0])', 'follow(drawn, items)'])('%s cannot write to sliders', (call) => {
    const { patch, diagnostics } = compile(`${lib} const drawn = createParamTable(4, 0, 1, 0); const items = createTable(4); tables.${call}; out[0] = drawn.read(0) + items.read(0);`, standardLibs)
    expect(patch).toBeNull()
    expect(diagnostics.map(({ message }) => message).join()).toContain('is a param table, which only its sliders can change')
  })
})

describe('utils', () => {
  /** What a call gives for l and r, which are the inputs, and x, which is the third one. */
  const play = (call: string, l = 0, r = 0, x = 0) => {
    const source = `const utils = useLib('std_utils'); const l = in[0]; const r = in[1]; const x = in[2]; const result = ${call}; out[0] = result[0] + 0 * (l + r + x); out[1] = result[1];`
    const { patch, diagnostics } = compile(source, standardLibs)
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    const { bytes, ...rest } = patch!
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, 48000, 1)
    return instance.process([l, r, x].map((value) => new Float32Array([value]))).map((output) => output[0]!)
  }
  // As the inputs are 32-bit floats, these are what the patch gets.
  const [l, r] = [Math.fround(0.3), Math.fround(-0.7)]
  const positions = Array.from({ length: 41 }, (_, i) => Math.fround(i / 20 - 1))

  test('toStereo and toMono', () => {
    expect(play('utils.toStereo(l)', l)).toEqual([l, l])
    expect(play('[utils.toMono([l, r]), utils.toMono(utils.toStereo(l))]', l, r)).toEqual([(l + r) * 0.5, l])
    expect(play('utils.toStereo(utils.toMono([l, r]))', 1, -1)).toEqual([0, 0])
  })

  test('panMono is exactly on one side at the ends, and equally loud on both in the middle', () => {
    expect(play('utils.panMono(l, x)', l, 0, -1)).toEqual([l, 0])
    expect(play('utils.panMono(l, x)', l, 0, 1)).toEqual([0, l])
    const [left, right] = play('utils.panMono(l, x)', 1, 0, 0)
    expect(left).toBe(right!)
    expect(left).toBeCloseTo(Math.SQRT1_2, 14)
  })

  test('panMono has the same power everywhere, and moves to the right', () => {
    const values = positions.map((x) => play('utils.panMono(l, x)', 1, 0, x))
    for (const [left, right] of values) expect(left! ** 2 + right! ** 2).toBeCloseTo(1, 14)
    values.slice(1).forEach(([left, right], i) => {
      expect(left).toBeLessThan(values[i]![0]!)
      expect(right).toBeGreaterThan(values[i]![1]!)
    })
  })

  test('balanceStereo only turns down the opposite side, in a straight line', () => {
    for (const x of positions) expect(play('utils.balanceStereo([l, r], x)', l, r, x)).toEqual([l * Math.min(1 - x, 1), r * Math.min(1 + x, 1)])
    expect(play('utils.balanceStereo([l, r], x)', l, r, 0)).toEqual([l, r])
    expect(play('utils.balanceStereo([l, r], x)', 0.5, 0.25, 1)).toEqual([0, 0.25])
    expect(play('utils.balanceStereo([l, r], x)', 0.5, 0.25, -1)).toEqual([0.5, 0])
  })

  test('toMidSide gives the average and half the difference, and fromMidSide takes them back', () => {
    expect(play('utils.toMidSide([l, r])', 0.75, 0.25)).toEqual([0.5, 0.25])
    expect(play('utils.fromMidSide([l, r])', 0.5, 0.25)).toEqual([0.75, 0.25])
    expect(play('utils.toMidSide([l, r])', l, l)).toEqual([l, 0])
    for (const [a, b] of [[l, r], [1, -1], [0, 0.1], [1e-3, 0.9]].map((pair) => pair.map(Math.fround))) {
      const back = play('utils.fromMidSide(utils.toMidSide([l, r]))', a, b)
      expect(back[0]).toBeCloseTo(a!, 14)
      expect(back[1]).toBeCloseTo(b!, 14)
    }
  })

  test('widenStereo is mono at 0, leaves the signal as it is at 1, and multiplies the side', () => {
    const mid = (l + r) * 0.5
    expect(play('utils.widenStereo([l, r], x)', l, r, 0)).toEqual([mid, mid])
    expect(play('utils.widenStereo([l, r], x)', l, r, 1)).toEqual([l, r])
    for (const x of [0.25, 0.5, 2, 3]) {
      const wide = play('utils.widenStereo([l, r], x)', l, r, x)
      const expected = play('utils.fromMidSide([utils.toMono([l, r]), utils.toMidSide([l, r])[1] * x])', l, r, x)
      wide.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 14))
    }
  })

  test('mixStereo fades in a straight line, and is exact at both ends', () => {
    const mix = (x: number) => play('utils.mixStereo([l, r], [0.1, 0.9], x)', l, r, x)
    expect(mix(0)).toEqual([l, r])
    expect(mix(1)).toEqual([0.1, 0.9])
    expect(play('utils.mixStereo([l, r], [1, 0], x)', 0, 1, 0.5)).toEqual([0.5, 0.5])
    expect(play('utils.mixStereo([l, r], [1, 0], x)', 0, 1, 0.25)).toEqual([0.25, 0.75])
    // The same signal on both sides of the mix keeps its level.
    for (const x of [0.1, 0.5, 0.7]) expect(play('utils.mixStereo([l, l], [l, l], x)', l, 0, x)[0]).toBeCloseTo(l, 14)
  })

  test('gainStereo and addStereo', () => {
    expect(play('utils.gainStereo([l, r], x)', l, r, -3)).toEqual([l * -3, r * -3])
    expect(play('utils.gainStereo([l, r], x)', l, r, 1)).toEqual([l, r])
    expect(play('utils.addStereo([l, r], [2, 4])', 0.5, 0.25)).toEqual([2.5, 4.25])
  })

  describe('splitStereo and sumStereo', () => {
    const lib = "const utils = useLib('std_utils'); const filters = useLib('std_filters');"
    /** Both outputs of a patch for a stereo input. */
    const runStereo = (code: string, input: Float32Array<ArrayBuffer>[], sampleRate = 48000) => {
      const { patch, diagnostics } = compile(`${lib} ${code}`, standardLibs)
      expect(diagnostics.filter(({ severity }) => severity === 'error')).toEqual([])
      const { bytes, ...rest } = patch!
      return new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, input[0]!.length).process(input)
    }
    const runSum = (freqs: string, input: Float32Array<ArrayBuffer>[], sampleRate?: number) =>
      runStereo(`const sum = utils.sumStereo(utils.splitStereo([in[0], in[1]], ${freqs})); out[0] = sum[0]; out[1] = sum[1];`, input, sampleRate)

    let seed = 1
    const createNoise = () => Float32Array.from({ length: 4096 }, () => (seed = (seed * 48271) % 2147483647) / 1073741823.5 - 1)
    const noises = [createNoise(), createNoise()]
    const silence = new Float32Array(4096)
    const lists = [['[]', 1], ['[1000]', 2], ['[200, 2000]', 3], ['[60, 200, 700, 2000, 7000]', 6], ['[500 + 400 * in[0], 3000]', 3]] as const

    test.each(lists)('the bands for %s are those of splitBands for each side', (freqs, count) => {
      const [length] = runStereo(`const bands = utils.splitStereo([in[0], in[1]], ${freqs}); out[0] = bands.length; out[1] = in[1];`, noises)
      expect(length![0]).toBe(count)
      for (let band = 0; band < count; band++) {
        const actual = runStereo(`const band = utils.splitStereo([in[0], in[1]], ${freqs})[${band}]; out[0] = band[0]; out[1] = band[1];`, noises)
        const expected = runStereo(`out[0] = filters.splitBands(in[0], ${freqs})[${band}]; out[1] = filters.splitBands(in[1], ${freqs})[${band}];`, noises)
        expect(actual).toEqual(expected)
      }
    })

    test.each(['[]', '[1000]', '[200, 2000]', '[60, 200, 700, 2000, 7000]'])('the sum has a flat level on both sides for %s', (freqs) => {
      const impulse = new Float32Array(16384).fill(1, 0, 1)
      for (const sampleRate of [44100, 48000, 96000]) {
        for (const response of runSum(freqs, [impulse, impulse.map((value) => value * -0.5)], sampleRate).map((side, i) => (i ? side.map((value) => value * -2) : side))) {
          for (const hz of [20, 60, 200, 700, 1000, 2000, 7000, 20000]) {
            const w = (2 * Math.PI * hz) / sampleRate
            const re = response.reduce((sum, value, i) => sum + value * Math.cos(w * i), 0)
            const im = response.reduce((sum, value, i) => sum + value * Math.sin(w * i), 0)
            expect(20 * Math.log10(Math.hypot(re, im))).toBeCloseTo(0, 4)
          }
        }
      }
    })

    test('the sides do not mix', () => {
      const freqs = '[200, 2000]'
      const [left, right] = runSum(freqs, noises)
      const [onlyLeft, silentRight] = runSum(freqs, [noises[0]!, silence])
      const [silentLeft, onlyRight] = runSum(freqs, [silence, noises[1]!])
      expect(onlyLeft).toEqual(left!)
      expect(onlyRight).toEqual(right!)
      for (const side of [silentLeft!, silentRight!]) expect(side.every((value) => value === 0)).toBe(true)
    })

    test('without a frequency, the signal stays as it is', () => {
      expect(runSum('[]', noises)).toEqual(noises.map((side) => Float64Array.from(side)))
    })

    test('sumStereo adds up any number of signals, and gives silence for none', () => {
      expect(play('utils.sumStereo([])', l, r)).toEqual([0, 0])
      expect(play('utils.sumStereo([[l, r]])', l, r)).toEqual([l, r])
      expect(play('utils.sumStereo([[l, r], [2, 4]])', 0.5, 0.25)).toEqual(play('utils.addStereo([l, r], [2, 4])', 0.5, 0.25))
      expect(play('utils.sumStereo([[l, r], [2, 4], [8, 16], [32, 64]])', 0.5, 0.25)).toEqual([42.5, 84.25])
    })
  })

  test.each([
    ['panMono(l, x)', -1, 1],
    ['balanceStereo([l, r], x)', -1, 1],
    ['mixStereo([l, r], [0.1, 0.9], x)', 0, 1],
    ['widenStereo([l, r], x)', 0, Infinity],
  ])('%s limits x', (call, low, high) => {
    expect(play(`utils.${call}`, l, r, low - 0.5)).toEqual(play(`utils.${call}`, l, r, low))
    if (high < Infinity) expect(play(`utils.${call}`, l, r, high + 0.5)).toEqual(play(`utils.${call}`, l, r, high))
  })

  test('report a number in the place of a stereo signal where it is', () => {
    const source = "const { toMono } = useLib('std_utils'); out[0] = toMono(in[0]);"
    const { patch, diagnostics } = compile(source, standardLibs)
    expect(patch).toBeNull()
    expect(describeDiagnostics(source, diagnostics)).toEqual([expect.stringContaining('[toMono(in[0])] This call does not fit "toMono"')])
  })
})

describe('modulate', () => {
  /** Moves each of the values by the share at the same index, with the range as constants or as what a signal gives. */
  function modulate(values: number[], shares: number[], { min, max, mid }: { min: number; max: number; mid?: number }, isChanging = false): number[] {
    // In tables, because the inputs only have 32 bits.
    const write = (value: number) => (isChanging ? `${value} + 0 * in[0]` : String(value))
    const options = [`min: ${write(min)}`, `max: ${write(max)}`, ...(mid === undefined ? [] : [`mid: ${write(mid)}`])]
    const source = `const { modulate } = useLib('std_utils');
      const values = createTable([${values.join(', ')}]);
      const shares = createTable([${shares.join(', ')}]);
      const count = createZbuf();
      count.write(count.read() + 1);
      out[0] = modulate(values.read(count.read()), shares.read(count.read()), { ${options.join(', ')} }) + 0 * in[0];`
    return [...run(source, new Float32Array(values.length))]
  }

  /** What a knob would show after the same movement. */
  function turn(value: number, by: number, { min, max, mid }: { min: number; max: number; mid?: number }): number {
    const param = { min, max, mid } as Parameters<typeof getPosition>[0]
    return getValueAt(param, Math.min(Math.max(getPosition(param, value) + by, 0), 1))
  }

  const steps = Array.from({ length: 13 }, (_, i) => i / 10 - 0.1)
  const shares = [-2, -1, -0.99, -0.5, -0.03, -1e-9, 0, 1e-9, 0.03, 0.5, 0.99, 1, 2]
  const pairs = steps.flatMap((step) => shares.map((by) => [step, by] as const))

  const ranges: { min: number; max: number; mid?: number }[] = [
    { min: 20, max: 15000, mid: 548 }, { min: 20, max: 15000, mid: 14000 }, { min: 0, max: 1, mid: 0.1 }, { min: 0, max: 1, mid: 0.9 },
    { min: -60, max: 0, mid: -20 }, { min: -5, max: 5, mid: 1 }, { min: 0, max: 1, mid: 1e-6 }, { min: 0, max: 1, mid: 1 - 1e-6 },
    // Straight, or almost.
    { min: 0, max: 1 }, { min: -3, max: 17 }, { min: 0.1, max: 0.7 }, { min: 0, max: 1, mid: 0.5 }, { min: 0.1, max: 0.7, mid: 0.4 },
    ...[1e-15, 1e-13, 1e-12, 1e-11, 1e-9, 1e-6, 1e-3].flatMap((offset) => [{ min: 0, max: 1, mid: 0.5 + offset }, { min: 0, max: 1, mid: 0.5 - offset }]),
  ]

  test.each(ranges)('moves a value like the knob of a param with %j', (range) => {
    const size = range.max - range.min
    const values = pairs.map(([step]) => range.min + step * size)
    for (const isChanging of [false, true]) {
      const results = modulate(values, pairs.map(([, by]) => by), range, isChanging)
      results.forEach((result, i) => {
        const [value, by] = [values[i]!, pairs[i]![1]]
        expect(Math.abs(result - turn(value, by, range)) / size).toBeLessThan(3e-13)
        expect(result >= range.min && result <= range.max).toBe(true)
        // Not even a rounding error, and only limited to the range.
        if (by === 0) expect(result).toBe(Math.min(Math.max(value, range.min), range.max))
      })
    }
  })

  test('moves by the same octaves everywhere if mid is the geometric mean', () => {
    const range = { min: 20, max: 20480, mid: 640 }
    const values = [20, 55, 640, 3000, 10000]
    modulate(values, values.map(() => 0.1), range).forEach((result, i) => expect(result / values[i]!).toBeCloseTo(2, 12))
    modulate(values.slice(1), values.slice(1).map(() => -0.1), range).forEach((result, i) => expect(result / values[i + 1]!).toBeCloseTo(0.5, 12))
  })

  test('is a straight line without mid, exactly as with one in the middle', () => {
    expect(modulate([0.5, 0.5, 0.25, 2], [0.25, -0.25, 1, -0.25], { min: 0, max: 1 })).toEqual([0.75, 0.25, 1, 0.75])
    const range = { min: 0.1, max: 0.7 }
    const values = pairs.map(([step]) => step)
    const amounts = pairs.map(([, by]) => by)
    expect(modulate(values, amounts, range)).toEqual(modulate(values, amounts, { ...range, mid: (range.min + range.max) / 2 }))
  })

  test('gives a number in the range even if mid is not inside, or the range is empty', () => {
    for (const mid of [-1, 0, 1, 2]) {
      expect(modulate([0.5, 0.5, 0.5], [-0.3, 0, 0.3], { min: 0, max: 1, mid }, true).every((value) => value >= 0 && value <= 1)).toBe(true)
    }
    expect(modulate([0, 3, 5], [-1, 0, 1], { min: 3, max: 3 }, true)).toEqual([3, 3, 3])
  })

  test('reports missing and misspelled options', () => {
    const check = (options: string) => {
      const source = `const { modulate } = useLib('std_utils'); out[0] = modulate(in[0], 0.1, ${options});`
      return describeDiagnostics(source, compile(source, standardLibs).diagnostics).map((message) => message.replace(/^.*?\] /, ''))
    }
    expect(check('{ min: 0, max: 1, middle: 0.2 }')).toEqual(['"modulate" has no option "middle". It has "min", "max" and "mid"'])
    expect(check('{ min: 0 }')).toEqual(['"modulate" needs the option "max"'])
    expect(check('3')).toEqual(['The options of "modulate" have to be in braces, as in "{ min: 1 }"'])
  })
})

describe('windows', () => {
  const cosines = (x: number, ...amounts: number[]) => amounts.reduce((sum, amount, i) => sum + (-1) ** i * amount * Math.cos(2 * Math.PI * i * x), 0)
  const bell = (x: number) => Math.exp(-0.5 * ((x - 0.5) / 0.15) ** 2)

  /** The usual formulas, from 0 to 1. */
  const formulas = {
    hann: (x: number) => cosines(x, 0.5, 0.5),
    sine: (x: number) => Math.sin(Math.PI * x),
    triangle: (x: number) => 1 - Math.abs(2 * x - 1),
    tukey: (x: number) => (Math.abs(x - 0.5) < 0.25 ? 1 : cosines(2 * x, 0.5, 0.5)),
    blackman: (x: number) => cosines(x, 0.42, 0.5, 0.08),
    blackmanHarris: (x: number) => cosines(x, 0.35875, 0.48829, 0.14128, 0.01168),
    gaussian: (x: number) => (bell(x) - bell(0)) / (1 - bell(0)),
    hamming: (x: number) => cosines(x, 0.54, 0.46),
    rectangle: () => 1,
  }
  const types = Object.keys(formulas) as (keyof typeof formulas)[]
  // Exact as 32-bit floats, and so are their distances to 1.
  const places = Float32Array.from({ length: 257 }, (_, i) => i / 256)

  const play = (options: string, input: Float32Array<ArrayBuffer>) => run(`const { window } = useLib('std_windows'); out[0] = window(in[0]${options});`, input)

  test.each(types)('%s follows its formula, and is 1 in the middle', (type) => {
    const values = play(`, { type: '${type}' }`, places)
    values.forEach((value, i) => expect(value).toBeCloseTo(formulas[type](places[i]!), 12))
    expect(values[128]).toBeCloseTo(1, 14)
  })

  test.each(types)('%s is the same in both directions, never below 0, and 0 outside', (type) => {
    const values = play(`, { type: '${type}' }`, places)
    expect([...values].reverse()).toEqual([...values])
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0)
    expect(play(`, { type: '${type}' }`, new Float32Array([-1e-6, 1 + 1e-6, -0.5, 1.5, -100, 100, -Infinity, Infinity])).every((value) => value === 0)).toBe(true)
  })

  test('all but three types end at exactly 0', () => {
    const ends = types.map((type) => [type, play(`, { type: '${type}' }`, new Float32Array([0, 1]))[1]])
    expect(Object.fromEntries(ends)).toEqual({
      hann: 0, sine: 0, triangle: 0, tukey: 0, blackman: 0, blackmanHarris: 0.00006, gaussian: 0, hamming: 0.08, rectangle: 1,
    })
  })

  test('it is a Hann window without a type', () => {
    expect(play('', places)).toEqual(play(", { type: 'hann' }", places))
  })

  test('at half overlap, hann and triangle add up to 1, and so do the squares of sine', () => {
    const half = places.subarray(0, 129)
    const add = (type: string, power: number) => {
      const values = play(`, { type: '${type}' }`, places)
      return [...half].map((_, i) => values[i]! ** power + values[i + 128]! ** power)
    }
    for (const sum of [...add('hann', 1), ...add('triangle', 1), ...add('sine', 2)]) expect(sum).toBeCloseTo(1, 12)
  })

  test('the type can change while it plays', () => {
    const names = types.map((type) => `'${type}'`).join(', ')
    const input = new Float32Array(types.length).fill(0.125)
    const source = `const { window } = useLib('std_windows'); const n = createZbuf(); n.write(n.read() + 1); out[0] = window(in[0], { type: [${names}][n.read()] });`
    expect([...run(source, input)]).toEqual(types.map((type) => play(`, { type: '${type}' }`, input)[0]!))
  })

  test('it can fill a table while compiling', () => {
    const source = "const { window } = useLib('std_windows'); const shape = createTable(257, fn(i) => window(i / 256, { type: 'blackman' })); out[0] = shape.read(in[0] * 256);"
    run(source, places).forEach((value, i) => expect(value).toBeCloseTo(formulas.blackman(places[i]!), 12))
  })

  test('a misspelled type is an error', () => {
    const source = "const { window } = useLib('std_windows'); out[0] = window(in[0], { type: 'han' });"
    const { patch, diagnostics } = compile(source, standardLibs)
    expect(patch).toBeNull()
    expect(describeDiagnostics(source, diagnostics)).toHaveLength(1)
  })
})
