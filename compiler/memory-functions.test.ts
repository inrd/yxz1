import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { noiseFactor, noiseModulus } from '../runtime/memory'
import { toSeed } from './checker/seeds'
import { compile } from './compile'
import { blockSize, check, play, start } from './test-utils'

/** The first samples of every output. */
const first = (source: string, count = 8) => play(source).map((samples) => samples.slice(0, count))

/** Counts the samples from 0 on, in a zbuf outside of everything. */
const clock = 'const clock = createZbuf(); clock.write(clock.read() + 1); const n = clock.read();\n'

/** What `noise` gives with the seed of a key, computed with whole numbers. */
function expectedNoise(key: string, count = 8): number[] {
  let x = BigInt(toSeed(key))
  return Array.from({ length: count }, () => {
    x = (x * BigInt(noiseFactor)) % BigInt(noiseModulus)
    return (Number(x) * 2 - noiseModulus) * (1 / noiseModulus)
  })
}

/** The samples of a channel at a sample rate, for longer than the tests of the compiler usually play. */
function render(source: string, length: number, channel = 0, sampleRate = 48000): Float64Array {
  const { patch, diagnostics } = compile(source)
  expect(diagnostics).toEqual([])
  const instance = new WasmPatch({ module: new WebAssembly.Module(patch!.bytes), channels: patch!.channels }, sampleRate, 4096)
  const result = new Float64Array(length)
  for (let i = 0; i < length; i += 4096) result.set(instance.process([]).at(channel)!.subarray(0, Math.min(4096, length - i)), i)
  return result
}

describe('noise', () => {
  test('is the generator minstd_rand, scaled to -1 to 1', () => {
    expect(first('out[0] = noise();')).toEqual([expectedNoise('/out#0')])
    expect(first('const x = noise(); out[0] = x;')).toEqual([expectedNoise('/x#0')])
  })

  test('gives these exact bits, as every backend has to', () => {
    expect(first('out[0] = noise();', 3)).toEqual([[-0.4431177505492781, 0.2630632357965518, 0.32545513535172454]])
  })

  test('never reaches -1 or 1, and is symmetric', () => {
    expect(first('out[0] = 0;')).toEqual([[0, 0, 0, 0, 0, 0, 0, 0]])
    const lowest = (1 * 2 - noiseModulus) * (1 / noiseModulus)
    const highest = ((noiseModulus - 1) * 2 - noiseModulus) * (1 / noiseModulus)
    expect([lowest > -1, highest < 1, lowest === -highest]).toEqual([true, true, true])
  })

  test('has a sequence of its own in each call', () => {
    const [left, right] = first('out[0] = noise(); out[1] = noise();')
    expect([left, right]).toEqual([expectedNoise('/out#0'), expectedNoise('/out#1')])
    expect(left).not.toEqual(right)
  })

  test('keeps its sequence when noise is added further up under another name', () => {
    const [alone] = first('out[0] = noise();')
    expect(first('const a = noise(); const b = noise() + noise(); out[1] = a + b; out[0] = noise();')[0]).toEqual(alone!)
    expect(first('fn f() { return noise(); } const a = f() + f(); out[1] = a; out[0] = noise();')[0]).toEqual(alone!)
    // Under the same name, it counts on.
    expect(first('out[1] = noise(); out[0] = noise();')[0]).toEqual(expectedNoise('/out#1'))
  })

  test('is the same each time the patch is compiled or reset', () => {
    const source = 'const a = noise(); out[0] = a + noise() * 0.5;'
    const { instance, play } = start(source)
    const before = play(2)
    instance.reset()
    expect(play(2)).toEqual(before)
    expect(start(source).play(2)).toEqual(before)
  })

  test('has a sequence of its own in each pass of a loop and each call of a function', () => {
    const [a, b, c] = first('for (let i = 0; i < 3; i++) out[i] = noise();')
    expect([a, b, c]).toEqual([expectedNoise('/out#0'), expectedNoise('/out#1'), expectedNoise('/out#2')])
    const [x, y] = first('fn f() { const r = noise(); return r; } out[0] = f(); out[1] = f();')
    expect([x, y]).toEqual([expectedNoise('/out#0/r#0'), expectedNoise('/out#1/r#0')])
    const [inner] = first('fn g() { return noise(); } fn f() { const r = g(); return r; } out[0] = f();')
    expect(inner).toEqual(expectedNoise('/out#0/r#0/return#0'))
  })

  test('stands still in a branch that does not run', () => {
    const [noise, sometimes] = first(`${clock} out[0] = noise(); if (wrap(n, 0, 3) == 1) out[1] = noise();`, 12)
    const expected = expectedNoise('/out#1', 4)
    expect(sometimes).toEqual([0, expected[0]!, 0, 0, expected[1]!, 0, 0, expected[2]!, 0, 0, expected[3]!, 0])
    expect(noise).toEqual(expectedNoise('/out#0', 12))
  })

  test('stands still once a function has returned', () => {
    const source = `${clock} fn f(x) { if (x) return 0; return noise(); } out[0] = f(wrap(n, 0, 2));`
    const expected = expectedNoise('/out#0/return#0', 3)
    expect(first(source, 6)).toEqual([[expected[0]!, 0, expected[1]!, 0, expected[2]!, 0]])
  })

  test('moves on in both sides of a choice with "?", which computes both', () => {
    const [chosen] = first(`${clock} out[0] = wrap(n, 0, 2) ? noise() : noise() * 10;`, 4)
    const [a, b] = [expectedNoise('/out#0', 4), expectedNoise('/out#1', 4)]
    expect(chosen).toEqual([b[0]! * 10, a[1]!, b[2]! * 10, a[3]!])
  })

  test('is left out where a condition is known while compiling', () => {
    expect(first("const mode = 'a'; out[1] = 0; out[0] = mode == 'b' ? noise() : 0; if (mode == 'b') out[1] = noise();")).toEqual([[0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0]])
  })

  test('is never constant or fixed', () => {
    expect(check('const z = createZbuf(noise()); out[0] = z.read();')).toEqual([
      'error 1:22 [noise()] A value for "createZbuf" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables',
    ])
    expect(check('const d = createDelay(1 + noise() * 0); d.write(in[0]); out[0] = d.read(1);')[0]).toContain('has to be fixed')
    expect(check('const p = createParam(0, noise(), 0); out[0] = p;')[0]).toContain('constant')
  })

  test('can be passed to a function, and has memory of its own in each call there', () => {
    const [a] = first('fn twice(f) { return f() + f(); } out[0] = twice(noise);')
    const [x, y] = [expectedNoise('/out#0/return#0'), expectedNoise('/out#0/return#1')]
    expect(a).toEqual(x.map((value, i) => value + y[i]!))
  })

  test('takes no values', () => {
    expect(check('out[0] = noise(1);')).toEqual(['error 1:10 [noise(1)] "noise" takes no values, as in "noise()"'])
  })

  test('is spread evenly, and white', () => {
    const length = 1 << 20
    const samples = render('out[0] = noise();', length)
    const mean = samples.reduce((sum, x) => sum + x, 0) / length
    const power = samples.reduce((sum, x) => sum + x * x, 0) / length
    expect(Math.abs(mean)).toBeLessThan(0.003)
    expect(Math.abs(power - 1 / 3)).toBeLessThan(0.002)
    // As many in each tenth of the range.
    const counts = new Array<number>(10).fill(0)
    for (const x of samples) counts[Math.floor((x + 1) * 5)]!++
    for (const count of counts) expect(Math.abs(count / length - 0.1)).toBeLessThan(0.002)
    // Neighbors have nothing to do with each other, so the spectrum is flat.
    for (const lag of [1, 2, 3, 7, 100]) {
      let sum = 0
      for (let i = lag; i < length; i++) sum += samples[i]! * samples[i - lag]!
      expect(Math.abs(sum / (length - lag) / power)).toBeLessThan(0.005)
    }
  })

  test('gives two calls that have nothing to do with each other', () => {
    const length = 1 << 18
    const left = render('out[0] = noise(); out[1] = noise();', length, 0)
    const right = render('out[0] = noise(); out[1] = noise();', length, 1)
    for (const lag of [0, 1, -1, 1000]) {
      let sum = 0
      for (let i = Math.max(lag, 0); i < length + Math.min(lag, 0); i++) sum += left[i]! * right[i - lag]!
      expect(Math.abs((sum / length) * 3)).toBeLessThan(0.01)
    }
  })
})

describe('smooth', () => {
  /** A param that jumps from 0 to 1 at the start of the second block. */
  function jump(source: string, blocks = 2): number[] {
    const { instance, play } = start(`const p = createParam(0, 1, 0);\n${source}`)
    const result = play(1)[0]!
    instance.setParam(0, 1)
    return [...result, ...play(blocks - 1)[0]!]
  }

  test('starts at the first value, and gets 99% of the way in the time', () => {
    const result = jump('out[0] = smooth(p, 100);', 3)
    expect(result.slice(0, blockSize)).toEqual(new Array(blockSize).fill(0))
    expect(result[blockSize + 99]).toBeCloseTo(0.99, 12)
    expect(result[blockSize + 199]).toBeCloseTo(0.9999, 12)
    expect(first('const p = createParam(0, 1, 0.5); out[0] = smooth(p, 100);', 2)).toEqual([[0.5, 0.5]])
  })

  test('gets to the value exactly', () => {
    const result = jump('out[0] = smooth(p, 10); out[1] = smooth(1 - p, 10);', 30)
    expect(result.at(-1)).toBe(1)
    const { instance, play } = start('const p = createParam(0, 1, 0); out[0] = smooth(1 - p, 10);')
    play(1)
    instance.setParam(0, 1)
    const falling = play(40)[0]!
    expect(falling.at(-1)).toBe(0)
    // Without denormals on the way.
    expect(falling.every((x) => x === 0 || Math.abs(x) >= 1e-30)).toBe(true)
  })

  test('stays calm with a huge time, and never computes with denormals', () => {
    const { instance, play } = start('const p = createParam(0, 1, 1); out[0] = smooth(p, secToSamples(3600 * 24 * 365));')
    play(1)
    instance.setParam(0, 0)
    const result = play(4)[0]!
    expect(result[0]).toBeLessThan(1)
    expect(result.every((x, i) => i === 0 || x < result[i - 1]!)).toBe(true)
    // Tiny values of its own come close to 0 without denormals.
    const tiny = start('const p = createParam(0, 1e-29, 1e-29); out[0] = smooth(p, 1);')
    tiny.play(1)
    tiny.instance.setParam(0, 0)
    expect(tiny.play(1)[0]![0]).toBe(0)
  })

  test('follows at once with a time of 0 or less', () => {
    expect(jump('out[0] = smooth(p, 0) + smooth(p, -5);').slice(blockSize - 1, blockSize + 1)).toEqual([0, 2])
  })

  test('starts over with a reset', () => {
    const { instance, play } = start('const p = createParam(0, 1, 0); out[0] = smooth(p, 100);')
    play(1)
    instance.setParam(0, 1)
    play(1)
    instance.reset()
    expect(play(1)[0]!.slice(0, 2)).toEqual([1, 1])
  })

  test('stands still in a branch that does not run', () => {
    const source = `${clock} if (n >= 2) out[0] = smooth(n, 1); out[1] = smooth(n, 1);`
    const [late, always] = first(source, 4)
    // 1% is left after one sample.
    expect(late).toEqual([0, 0, 2, 2.99])
    // From 0 on, without standing still.
    expect(always!.map((x) => x.toFixed(6))).toEqual(['0.000000', '0.990000', '1.989900', '2.989899'])
  })

  test('has memory of its own in each call of a function and each pass of a loop', () => {
    const source = `${clock} fn f(x) { return smooth(x, 1); } out[0] = f(n) + f(n * 2); for (let i = 1; i < 3; i++) out[i] = smooth(n * i, 1);`
    const [both, single, double] = first(source, 3)
    expect(both).toEqual(single!.map((x, i) => x + double![i]!))
  })

  test('has to have a time that is fixed', () => {
    expect(check('const t = createParam(1, 100, 10); out[0] = smooth(in[0], t);')).toEqual([
      'error 1:59 [t] The time of "smooth" has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables',
    ])
    expect(check('fn f(x, t) { return smooth(x, t); } const t = createParam(1, 100, 10); out[0] = f(in[0], msToSamples(5)) + f(in[0], t);')).toEqual([
      'error 1:108 [f(in[0], t)] This call does not fit "f". The time of "smooth" has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables',
    ])
    expect(check('out[0] = smooth(in[0], msToSamples(20)) + smooth(in[0], 5);')).toEqual([])
  })

  test('gives a value that does not change as it is', () => {
    expect(check('const z = createZbuf(smooth(0.5, 100)); z.write(0); out[0] = z.read();')).toEqual([])
  })

  test('keeps NaN until a reset', () => {
    const { instance, play } = start(`${clock} const p = createParam(0, 1, 0); out[0] = smooth(p == 1 && n < 3 ? 0 / 0 : n, 10);`)
    play(1)
    instance.setParam(0, 1)
    instance.reset()
    const result = play(1)[0]!
    expect(result.slice(0, 2).every(Number.isNaN)).toBe(true)
    expect(result.every(Number.isNaN)).toBe(true)
    instance.setParam(0, 0)
    instance.reset()
    expect(play(1)[0]![0]).toBe(0)
  })
})
