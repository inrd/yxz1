import { describe, expect, test } from 'bun:test'
import { standardLibs } from '../libs'
import { compile, type CompileOptions } from './compile'
import { getBinSeed } from './checker/seeds'
import { WasmPatch } from '../engine/patch'
import { noiseModulus } from '../runtime/memory'
import { blockSize, check, describeDiagnostics, startPatch } from './test-utils'

const sizes = [256, 512, 1024, 2048, 4096]

type Signal = (i: number) => number

/** Plays a patch that compiles without any warning, and gives its first output for the next samples of the inputs. */
function startSource(source: string, libs?: Map<string, string>, options?: CompileOptions) {
  const { patch, diagnostics } = compile(source, libs, options)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { instance } = startPatch(patch!)
  let position = 0
  const run = (length: number, ...inputs: Signal[]) => {
    const output: number[] = []
    while (output.length < length) {
      output.push(...instance.process(inputs.map((input) => Float32Array.from({ length: blockSize }, (_, i) => input(position + i))))[0]!)
      position += blockSize
    }
    return output
  }
  return { instance, run }
}

const run = (source: string, length: number, ...inputs: Signal[]) => startSource(source).run(length, ...inputs)

/** Inputs are f32, so what is expected has to be as well. */
const mixture: Signal = (i) => (i < 0 ? 0 : Math.fround(Math.sin(i * i * 0.01) * 0.5 + Math.sin(i * 0.05) * 0.3))

/** A sine that lies on a bin, whose periods repeat with every frame. */
const sineAt = (bin: number, size: number, gain = 1): Signal => (i) => Math.sin((2 * Math.PI * ((bin * i) % size)) / size) * gain

function getLargestDifference(output: readonly number[], expected: Signal, from = 0): number {
  return Math.max(...output.slice(from).map((value, i) => Math.abs(value - expected(from + i))))
}

const spectral = (change: string, size = 1024) => `out[0] = spectral(in[0], ${change}, { size: ${size} });`

describe('without a change', () => {
  for (const size of sizes) {
    test(`gives back the signal after ${size} samples`, () => {
      for (const change of ['fn(bin) => 1', 'fn(bin) => ({ re: bin.re, im: bin.im })']) {
        expect(getLargestDifference(run(spectral(change, size), size * 4, mixture), (i) => mixture(i - size))).toBeLessThan(1e-14)
      }
    })
  }

  test('has a size of 1024 without the option', () => {
    expect(run('out[0] = spectral(in[0], fn(bin) => 1);', 4096, mixture)).toEqual(run(spectral('fn(bin) => 1'), 4096, mixture))
  })

  test('lines up with a delay of the same length', () => {
    const source = 'const dry = createDelay(1024); dry.write(in[0]); out[0] = spectral(in[0], fn(bin) => 1) - dry.read(1024);'
    expect(getLargestDifference(run(source, 4096, mixture), () => 0)).toBeLessThan(1e-14)
  })
})

describe('the function', () => {
  test('gives a gain for each bin', () => {
    const size = 1024
    const both: Signal = (i) => sineAt(20, size, 0.4)(i) + sineAt(200, size, 0.4)(i)
    const output = run(spectral('fn(bin) => bin.index < 100 ? 0.5 : 0', size), size * 4, both)
    expect(getLargestDifference(output, sineAt(20, size, 0.2), size * 2)).toBeLessThan(1e-6)
  })

  test('gets the frequency in the middle of the bin', () => {
    // 3000 Hz is the bin 64 of 1024 at 48 kHz.
    const output = run(spectral('fn(bin) => bin.frequency == 3000 && bin.index == 64 ? 1 : 0'), 4096, sineAt(64, 1024, 0.5))
    // The window spreads a sine over three bins. The middle one alone gives two thirds of its level.
    expect(getLargestDifference(output, sineAt(64, 1024, 1 / 3), 2048)).toBeLessThan(1e-6)
  })

  for (const size of sizes) {
    test(`gets a level of 1 for a sine at full scale, with a size of ${size}`, () => {
      const isClose = 'fn(bin) => bin.index == 32 ? abs(bin.level - 1) < 0.00001 : bin.index == 31 || bin.index == 33 ? abs(bin.level - 0.5) < 0.00001 : bin.level < 0.00001'
      const output = run(spectral(isClose, size), size * 4, sineAt(32, size))
      expect(getLargestDifference(output, sineAt(32, size), size * 2)).toBeLessThan(1e-4)
    })
  }

  test('can turn the phase', () => {
    // Multiplying by -i turns a sine into a negative cosine.
    const output = run(spectral('fn(bin) => ({ re: bin.im, im: -bin.re })'), 4096, sineAt(32, 1024, 0.5))
    expect(getLargestDifference(output, (i) => -Math.cos((2 * Math.PI * 32 * i) / 1024) * 0.5, 2048)).toBeLessThan(1e-6)
  })

  test('cannot give the first and the last bin an imaginary part', () => {
    const source = (im: string) => spectral(`fn(bin) => ({ re: bin.re, im: ${im} })`)
    expect(run(source('bin.index == 0 || bin.index == 512 ? 5 : bin.im'), 4096, mixture)).toEqual(run(source('bin.im'), 4096, mixture))
  })

  test('reads params, variables and arguments from around it', () => {
    const plain = run(spectral('fn(bin) => bin.index < 40 ? 0.25 : 0'), 4096, mixture)
    expect(run('const top = createParam(0, 100, 40); const gain = 0.25; out[0] = spectral(in[0], fn(bin) => bin.index < top ? gain : 0);', 4096, mixture)).toEqual(plain)
    expect(run('fn cut(x, top, change) => spectral(x, fn(bin) => bin.index < top ? change(bin) : 0); out[0] = cut(in[0], 40, fn(bin) => 0.25);', 4096, mixture)).toEqual(plain)
  })

  test('can have branches, loops and constant tables', () => {
    const plain = run(spectral('fn(bin) => bin.index < 40 ? 0.75 : 0'), 4096, mixture)
    const change = `fn(bin) {
      const gains = createTable([0.5, 0.25]);
      if (bin.index >= 40) return 0;
      let sum = 0;
      for (let i = 0; i < 2; i++) sum += gains.read(i);
      return sum;
    }`
    expect(run(spectral(change), 4096, mixture)).toEqual(plain)
  })

  test('counts frames as samples', () => {
    // 48000 Hz in steps of 256 samples.
    expect(run(spectral('fn(bin) => samplerate == 187.5 && msToSamples(1000) == 187.5'), 4096, mixture)).toEqual(run(spectral('fn(bin) => 1'), 4096, mixture))
  })
})

test('starts from silence after a reset, and forgets NaN', () => {
  const source = spectral('fn(bin) => 1')
  const { instance, run: go } = startSource(source)
  const first = go(4096, (i) => mixture(i % 4096))
  instance.reset()
  expect(go(4096, (i) => mixture(i % 4096))).toEqual(first)
  go(128, () => NaN)
  go(4096, () => 0)
  expect(go(1024, () => 0).every((value) => value === 0)).toBe(true)
})

test('stands still while a branch does not run', () => {
  const source = 'let y = 0; if (in[1] > 0) y = spectral(in[0], fn(bin) => 1, { size: 256 }); out[0] = y;'
  // Every second sample, so that the signal is spread over twice the time.
  const output = run(source, 4096, (i) => mixture(i / 2), (i) => Number(i % 2 === 0))
  const played = output.filter((_, i) => i % 2 === 0)
  expect(getLargestDifference(played, (i) => mixture(i - 256))).toBeLessThan(1e-14)
})

test('runs in the steps of an "oversample"', () => {
  const source = 'let y = 0; oversample (2) y = spectral(in[0], fn(bin) => bin.frequency <= 48000 ? 1 : 0, { size: 256 }); out[0] = y;'
  const plain = 'const d = createDelay(128); d.write(in[0]); const x = d.read(128); let y = 0; oversample (2) y = x; out[0] = y;'
  const [output, expected] = [source, plain].map((source) => run(source, 4096, mixture))
  expect(getLargestDifference(output!, (i) => expected![i]!)).toBeLessThan(1e-12)
})

test('gives each call and each pass its own frames', () => {
  const source = 'let sum = 0; for (let i = 0; i < 2; i++) sum += spectral(in[i], fn(bin) => i + 1, { size: 256 }); out[0] = sum;'
  const output = run(source, 2048, mixture, (i) => mixture(i + 50))
  expect(getLargestDifference(output, (i) => (i < 256 ? 0 : mixture(i - 256) + 2 * mixture(i - 206)))).toBeLessThan(1e-14)
})

test('does not repeat the tables of the same size', () => {
  const count = (source: string) => compile(source).patch!.bytes.length
  const [one, two] = [count(spectral('fn(bin) => 1')), count(`${spectral('fn(bin) => 1')} out[1] = spectral(in[1], fn(bin) => 1);`)]
  expect(two - one).toBeLessThan(one / 4)
})

describe('memory in the function', () => {
  const size = 1024
  const hop = size / 4
  /** Starts at a sample, and lies on a bin. */
  const lateSine = (bin: number, from: number): Signal => (i) => (i < from ? 0 : sineAt(bin, size, 0.4)(i))
  const getPeak = (output: readonly number[], from: number, to: number) => Math.max(...output.slice(from, to).map(Math.abs))

  // The spectrum of the frame before is that of the signal one hop earlier, but only if each bin gets back its own.
  test('keeps a zbuf for each bin from one frame to the next', () => {
    const change = 'fn(bin) { const re = createZbuf(); const im = createZbuf(); re.write(bin.re); im.write(bin.im); return { re: re.read(), im: im.read() }; }'
    expect(getLargestDifference(run(spectral(change), 6144, mixture), (i) => mixture(i - size - hop))).toBeLessThan(1e-14)
  })

  test('works with lists of zbufs, and in functions that are called more than once', () => {
    const list = `fn(bin) {
      const re = createZbufs(3);
      const im = createZbufs(3);
      re[0].write(bin.re);
      im[0].write(bin.im);
      for (let i = 1; i < 3; i++) { re[i].write(re[i - 1].read()); im[i].write(im[i - 1].read()); }
      return { re: re[2].read(), im: im[2].read() };
    }`
    const calls = 'fn last(x) { const z = createZbuf(); z.write(x); return z.read(); } fn third(x) => last(last(last(x)));'
    const expected: Signal = (i) => mixture(i - size - 3 * hop)
    expect(getLargestDifference(run(spectral(list), 6144, mixture), expected)).toBeLessThan(1e-14)
    expect(getLargestDifference(run(`${calls} ${spectral('fn(bin) => ({ re: third(bin.re), im: third(bin.im) })')}`, 6144, mixture), expected)).toBeLessThan(1e-14)
  })

  test('starts with the initial value, also after a reset', () => {
    // Only the first frame gets through, which has the samples from 0 to 255 at its end.
    const { instance, run: go } = startSource(spectral('fn(bin) { const isFirst = createZbuf(1); isFirst.write(0); return isFirst.read(); }'))
    const first = go(4096, (i) => mixture(i % 4096))
    expect(getPeak(first, size, size + hop)).toBeGreaterThan(0.01)
    // Nothing of any other frame, apart from rounding.
    expect(getPeak(first, size + hop, 4096)).toBeLessThan(1e-14)
    instance.reset()
    expect(go(4096, (i) => mixture(i % 4096))).toEqual(first)
  })

  test('leaves a zbuf of the bins as it is that a branch does not write', () => {
    const change = 'fn(bin) { const gain = createZbuf(1); if (bin.index > 100) gain.write(0); return gain.read(); }'
    const output = run(spectral(change), 8192, (i) => sineAt(20, size, 0.4)(i) + sineAt(200, size, 0.4)(i))
    expect(getLargestDifference(output, sineAt(20, size, 0.4), size * 2)).toBeLessThan(1e-6)
  })

  test('counts the frames of each bin with a timer', () => {
    const change = 'fn(bin) { const timer = createTimer(); timer.restart(bin.level > 0.1); return timer.read() < 12 ? 1 : 0; }'
    const output = run(spectral(change), 16384, (i) => lateSine(20, 0)(i) + lateSine(200, 8192)(i))
    // Each of the sines is cut 12 frames after it has started, whatever the other one does.
    expect(getPeak(output, 2048, 3072)).toBeGreaterThan(0.35)
    expect(getPeak(output, 6144, 8192)).toBeLessThan(0.001)
    expect(getPeak(output, 8192 + 2048, 8192 + 3072)).toBeGreaterThan(0.35)
    expect(getPeak(output, 8192 + 6144, 16384)).toBeLessThan(0.001)
  })

  test('smooths and crossfades for each bin, with times in frames', () => {
    // The same by hand, for a time of 20 frames.
    const byHand = 'const isStarted = createZbuf(); const last = createZbuf(); const y = isStarted.read() ? target - (target - last.read()) * exp(log(0.01) / 20) : target; isStarted.write(1); last.write(y); return y;'
    const input: Signal = (i) => lateSine(20, 0)(i) + lateSine(200, 4096)(i)
    const expected = run(spectral(`fn(bin) { const target = bin.level > 0.1 ? 1 : 0; ${byHand} }`), 16384, input)
    // 20 frames are 20 * 256 samples, which at 48 kHz are 106.66 ms.
    for (const change of ['fn(bin) => smooth(bin.level > 0.1 ? 1 : 0, 20)', 'fn(bin) => smooth(bin.level > 0.1 ? 1 : 0, msToSamples(5120 / 48))', 'fn(bin) => crossfade([0, 1], bin.level > 0.1 ? 1 : 0, 20)']) {
      expect(getLargestDifference(run(spectral(change), 16384, input), (i) => expected[i]!)).toBeLessThan(1e-9)
    }
  })

  test('counts frames in the functions of libs too', () => {
    const lib = 'export fn hold(x, ms) { const timer = createTimer(); timer.restart(x); return timer.read() < msToSamples(ms); }'
    const patch = (change: string) => `const lib = useLib('Lib'); ${spectral(change)}`
    const libs = new Map([['Lib', lib]])
    const input = lateSine(20, 0)
    const output = startSource(patch('fn(bin) => lib.hold(bin.level > 0.1, 64)'), libs).run(16384, input)
    expect(output).toEqual(run(spectral('fn(bin) { const timer = createTimer(); timer.restart(bin.level > 0.1); return timer.read() < 12; }'), 16384, input))
  })

  test('works with the standard libs', () => {
    const source = `const env = useLib('std_env'); ${spectral("fn(bin) => env.adsr(bin.level > 0.1, { attack: 1, decay: 1, sustain: 1, release: 4 })")}`
    expect(startSource(source, new Map(standardLibs), { standardLibs }).run(4096, mixture)).toHaveLength(4096)
  })
})

describe('delays in the function', () => {
  const both = (time: string, maximum = '8') =>
    `const re = createDelay(${maximum}); const im = createDelay(${maximum}); re.write(bin.re); im.write(bin.im); return { re: re.read(${time}), im: im.read(${time}) };`
  /** The same with a chain of zbufs, for whole times from 1 to 8. */
  const chain = (time: string) => `const re = createZbufs(8); const im = createZbufs(8);
    re[0].write(bin.re); im[0].write(bin.im);
    for (let i = 1; i < 8; i++) { re[i].write(re[i - 1].read()); im[i].write(im[i - 1].read()); }
    const time = ${time};
    let a = 0; let b = 0;
    for (let i = 0; i < 8; i++) { a += re[i].read() * (time == i + 1); b += im[i].read() * (time == i + 1); }
    return { re: a, im: b };`

  for (const size of sizes) {
    test(`play the frames later as a whole, with a size of ${size}`, () => {
      for (const [time, maximum] of [[1, 1], [3, 3], [3, 8], [3, 3.5]] as const) {
        const output = run(spectral(`fn(bin) { ${both(`${time}`, `${maximum}`)} }`, size), size * 6, mixture)
        expect(getLargestDifference(output, (i) => mixture(i - size - (time * size) / 4))).toBeLessThan(1e-14)
      }
    })
  }

  test('have a time for each bin, which can change', () => {
    for (const time of ['1 + floor(bin.index / 7 - 8 * floor(bin.index / 56))', '1 + floor(bin.level * 1000 - 8 * floor(bin.level * 125))']) {
      expect(run(spectral(`fn(bin) { ${both(time)} }`), 8192, mixture)).toEqual(run(spectral(`fn(bin) { ${chain(time)} }`), 8192, mixture))
    }
  })

  test('blend two frames for a time between them, and limit it', () => {
    const at = (time: string, maximum?: string) => run(spectral(`fn(bin) { ${both(time, maximum)} }`), 6144, mixture)
    const [second, third] = [at('2'), at('3')]
    const between: Signal = (i) => second[i]! * 0.75 + third[i]! * 0.25
    expect(getLargestDifference(at('2.25'), between)).toBeLessThan(1e-14)
    expect(getLargestDifference(at('9', '2.25'), between)).toBeLessThan(1e-14)
    expect(at('-5')).toEqual(at('1'))
    expect(at('100')).toEqual(at('8'))
    expect(at('0 / 0').some(Number.isNaN)).toBe(true)
  })

  test('stand still for the bins for which a branch does not run', () => {
    const patch = (body: string) => spectral(`fn(bin) { let p = 0; let q = 0; if (bin.level > 0.002) { ${body.replace('return', 'const late =')} p = late.re; q = late.im; } return { re: p, im: q }; }`)
    const output = run(patch(both('3')), 16384, mixture)
    expect(output.some((value) => Math.abs(value) > 0.01)).toBe(true)
    expect(output).toEqual(run(patch(chain('3')), 16384, mixture))
    // Written in a branch, it goes on for all bins, with silence.
    const written = 'const d = createDelay(4); if (bin.index > 100) d.write(1); return d.read(2);'
    const zbufs = 'const a = createZbuf(); const b = createZbuf(); a.write(bin.index > 100); b.write(a.read()); return b.read();'
    expect(run(spectral(`fn(bin) { ${written} }`), 4096, mixture)).toEqual(run(spectral(`fn(bin) { ${zbufs} }`), 4096, mixture))
  })

  test('work with feedback, as lists, as arguments and in libs', () => {
    const expected: Signal = (i) => mixture(i - 1024 - 512) + 0.5 * mixture(i - 1024 - 1024) + 0.25 * mixture(i - 1024 - 1536)
    const lib = 'fn feed(line, x) { const y = line.read(line.length); line.write(x + y * 0.5); return y; } export fn echo(x) { const line = createDelay(2); return feed(line, x); }'
    const inLib = `const lib = useLib('Lib'); ${spectral('fn(bin) => ({ re: lib.echo(bin.re), im: lib.echo(bin.im) })')}`
    const list = 'const lines = createDelays([2, 2]); const parts = [bin.re, bin.im]; for (let i = 0; i < 2; i++) lines[i].write(parts[i] + lines[i].read(2) * 0.5); return { re: lines[0].read(2), im: lines[1].read(2) };'
    for (const source of [inLib, spectral(`fn(bin) { ${list} }`)]) {
      expect(getLargestDifference(startSource(source, new Map([['Lib', lib]])).run(3072, mixture), expected)).toBeLessThan(1e-14)
    }
  })

  test('have times in frames, and go with several signals and other delays', () => {
    const change = `fn(a, b) { const line = createDelay(msToSamples(20)); line.write(b.level); return line.read(line.length) - line.read(3.75); }`
    const source = `const before = createDelay(100); before.write(in[0]); const t = createTable(4); t.write(1, 1); out[0] = spectral([before.read(100), in[1]], ${change}) + t.read(1) - 1;`
    // 20 ms are 3.75 frames.
    expect(getLargestDifference(run(source, 8192, mixture, mixture), () => 0)).toBe(0)
  })

  test('are emptied by a reset', () => {
    const { instance, run: go } = startSource(spectral(`fn(bin) { ${both('7')} }`))
    const input: Signal = (i) => mixture(i % 4096)
    const first = go(4096, input)
    instance.reset()
    expect(go(4096, input)).toEqual(first)
  })

  test('have a limit when the patch starts', () => {
    const create = (source: string) => {
      const { bytes, ...patch } = compile(source).patch!
      return () => new WasmPatch({ ...patch, module: new WebAssembly.Module(bytes) }, 48000, blockSize)
    }
    const line = (maximum: string) => `const a = createDelay(${maximum}); a.write(1);`
    // As many samples as a second has, instead of frames.
    expect(create(`const second = secToSamples(1); ${spectral(`fn(bin) { ${line('second')} return a.read(1); }`)}`)).toThrow(
      'At 48000 Hz, the maximum of the delay "a" is not from 1 to 19493 frames, the most for a delay that each of 513 bins has',
    )
    expect(create(spectral(`fn(bin) { ${line('msToSamples(1)')} return a.read(1); }`))).toThrow('is not from 1 to 19493 frames')
    // 103 seconds are 19312.5 frames, and leave room for less than 2 seconds.
    const long = (seconds: number) => `const b = createDelay(secToSamples(${seconds})); b.write(1); ${spectral(`fn(bin) { ${line('secToSamples(103)')} return a.read(1); }`)}`
    expect(create(long(1))).not.toThrow()
    expect(create(long(3))).toThrow('than the 10000000 samples that a patch can have. One in the function of a "spectral" counts once for each bin')
    // The limit of the tables is another one.
    expect(create(`const t = createTable(9e6); t.write(0, 1); ${long(1)}`)).not.toThrow()
  })
})

describe('noise in the function', () => {
  // All frequencies of an impulse are equally loud and in step, and stay so if all bins get the same gain.
  const impulse: Signal = (i) => (i === 512 ? 1 : 0)

  test('is another one for each bin', () => {
    const output = run(spectral('fn(bin) => noise()'), 3072, impulse)
    const energy = output.reduce((sum, value) => sum + value * value, 0)
    expect(energy).toBeGreaterThan(0.05)
    expect(output[1536]! ** 2).toBeLessThan(energy * 0.1)
  })

  test('starts with a seed for each bin', () => {
    const seeds = [1, 2, 12345].flatMap((seed) => Array.from({ length: 2049 }, (_, bin) => getBinSeed(seed, bin)))
    expect(new Set(seeds).size).toBe(seeds.length)
    expect(seeds.every((seed) => Number.isInteger(seed) && seed >= 1 && seed < noiseModulus)).toBe(true)
  })

  test('changes with each frame, and is the same after a reset', () => {
    const { instance, run: go } = startSource(spectral('fn(bin) => noise()'))
    const input: Signal = (i) => mixture(i % 256)
    const first = go(8192, input)
    expect(first.slice(4096, 4352)).not.toEqual(first.slice(4352, 4608))
    instance.reset()
    expect(go(8192, input)).toEqual(first)
  })

  test('is another one for each call, also in functions', () => {
    const [left, right] = ['0', '1'].map((channel) => {
      const source = `fn hiss() => noise(); out[0] = spectral(in[0], fn(bin) => hiss()) * ${channel} + spectral(in[0], fn(bin) => hiss()) * (1 - ${channel});`
      return run(source, 4096, mixture)
    })
    expect(left).not.toEqual(right)
    expect(run(spectral('fn(bin) => noise() - noise()'), 4096, mixture).some((value) => Math.abs(value) > 0.01)).toBe(true)
  })

  test('works with the other functions that keep something', () => {
    expect(run(spectral('fn(bin) { const line = createDelay(3); line.write(smooth(noise(), 5)); return line.read(2); }'), 4096, mixture).some((value) => Math.abs(value) > 0.001)).toBe(true)
  })
})

describe('reading other bins', () => {
  const size = 1024
  const same = (change: string, other: string, before = '') => expect(run(`${before} ${spectral(change)}`, 4096, mixture)).toEqual(run(spectral(other), 4096, mixture))

  test('gives the same values as the bin itself has', () => {
    same('fn(bin) => bin.read(bin.index)', 'fn(bin) => ({ re: bin.re, im: bin.im })')
    same('fn(bin) => bin.read(bin.index).level', 'fn(bin) => bin.level')
  })

  for (const size of sizes) {
    test(`shifts a sine up and down, with a size of ${size}`, () => {
      // Multiples of four turn by whole periods from one frame to the next, so nothing cancels.
      for (const shift of [8, -8]) {
        const output = run(spectral(`fn(bin) => bin.read(bin.index - ${shift})`, size), size * 4, sineAt(20, size, 0.5))
        expect(getLargestDifference(output, sineAt(20 + shift, size, 0.5), size * 2)).toBeLessThan(1e-6)
      }
    })
  }

  test('shifts by any number of bins if each frame is turned', () => {
    const change = (shift: number) => `fn(bin) {
      const frames = createZbuf();
      frames.write(wrap(frames.read() + 1, 0, 4));
      const angle = frames.read() * ${shift} * pi / 2;
      const other = bin.read(bin.index - ${shift});
      return { re: other.re * cos(angle) - other.im * sin(angle), im: other.re * sin(angle) + other.im * cos(angle) };
    }`
    for (const shift of [1, 2, 3, 5]) {
      const output = run(spectral(change(shift), size), size * 4, sineAt(20, size, 0.5)).slice(size * 2)
      // Whatever the phase is, a steady sine has the same power everywhere.
      const power = output.reduce((sum, value) => sum + value * value, 0) / output.length
      expect(power).toBeCloseTo(0.125, 5)
      const [re, im] = [Math.cos, Math.sin].map((wave) => output.reduce((sum, value, i) => sum + value * wave((2 * Math.PI * (20 + shift) * i) / size), 0) / output.length)
      expect(Math.hypot(re!, im!)).toBeCloseTo(0.25, 5)
    }
  })

  test('blurs the levels, which a sine has at three bins', () => {
    const blur = 'fn(bin) { let sum = 0; for (let i = -2; i <= 2; i++) sum += bin.read(bin.index + i).level; return abs(sum - expected(bin.index)) < 0.00001 ? 1 : 0; }'
    // 0.5, 1 and 0.5 around the bin 20, summed over five bins.
    const expected = 'const sums = [0, 0.5, 1.5, 2, 2, 2, 1.5, 0.5, 0]; fn expected(i) => i >= 16 && i <= 24 ? sums[i - 16] : 0;'
    const output = run(`${expected} ${spectral(blur)}`, 4096, sineAt(20, size))
    expect(getLargestDifference(output, sineAt(20, size), 2048)).toBeLessThan(1e-4)
  })

  test('reads what came in, not what the function gave for a bin before', () => {
    // Otherwise, the first bin would spread to all of them.
    same('fn(bin) => bin.index == 0 ? { re: 9, im: 9, level: 0 } : bin.read(bin.index - 1)', 'fn(bin) { const z = bin.read(bin.index - 1); return { re: bin.index == 0 ? 9 : z.re, im: bin.index == 0 ? 9 : z.im }; }')
    const output = run(spectral('fn(bin) => bin.read(bin.index - 4)'), 4096, sineAt(20, size, 0.5))
    expect(getLargestDifference(output, sineAt(24, size, 0.5), 2048)).toBeLessThan(1e-6)
  })

  test('rounds the index down', () => {
    same('fn(bin) => bin.read(bin.index + 0.99)', 'fn(bin) => ({ re: bin.re, im: bin.im })')
    same('fn(bin) => bin.read(bin.index - 0.01)', 'fn(bin) => bin.read(bin.index - 1)')
  })

  test('is silent past the ends, and for NaN', () => {
    // An offset lets the first bin have a level too, and the alternating sign the last one.
    const input: Signal = (i) => 0.3 + (i % 2 === 0 ? 0.2 : -0.2)
    const go = (index: string) => run(spectral(`fn(bin) => bin.read(${index}).level`), 4096, input).some((value) => value !== 0)
    for (const index of ['0', '512', '512.9']) expect(go(index)).toBe(true)
    for (const index of ['-1', '-0.001', '513', '1 / 0', '-1 / 0', '0 / 0', 'bin.index * 0 - 1', 'bin.index * 0 + 513', '(bin.index - bin.index) / 0']) expect(go(index)).toBe(false)
  })

  test('works in functions, branches, loops and lists', () => {
    const plain = 'fn(bin) => bin.read(bin.index - 1).level + bin.read(bin.index + 1).level'
    same('fn(bin) => sides(bin)', plain, 'fn at(bin, i) => bin.read(bin.index + i).level; fn sides(bin) => at(bin, -1) + at(bin, 1);')
    same('fn(bin) => sides(bin.read, bin.index)', plain, 'fn sides(read, i) => read(i - 1).level + read(i + 1).level;')
    same('fn(bin) { const at = fn(i) => bin.read(bin.index + i).level; return at(-1) + at(1); }', plain)
    same('fn(bin) { const all = makeList(3, fn(i) => bin.read(bin.index - 1 + i)); return all[0].level + all[2].level; }', plain)
    same('fn(bin) { let sum = 0; if (bin.index >= 0) sum = bin.read(bin.index - 1).level; return sum + bin.read(bin.index + 1).level; }', plain)
    same('fn(bin) { let i = bin.index - 1; const below = bin.read(i); i += 2; return below.level + bin.read(i).level; }', plain)
  })

  test('works in the functions of libs', () => {
    const libs = new Map([['Lib', 'export fn sides(bin) => bin.read(bin.index - 1).level + bin.read(bin.index + 1).level;']])
    const output = startSource(`const lib = useLib('Lib'); ${spectral('fn(bin) => lib.sides(bin)')}`, libs).run(4096, mixture)
    expect(output).toEqual(run(spectral('fn(bin) => bin.read(bin.index - 1).level + bin.read(bin.index + 1).level'), 4096, mixture))
  })

  test('can be picked, kept and given with another level', () => {
    same('fn(bin) => bin.index < 40 ? bin.read(bin.index) : bin.read(-1)', 'fn(bin) => bin.index < 40 ? 1 : 0')
    same('fn(bin) => ({ re: bin.re, im: bin.im, level: 7 })', 'fn(bin) => ({ re: bin.re, im: bin.im })')
  })
})

describe('several inputs', () => {
  const size = 1024
  const other: Signal = (i) => (i < 0 ? 0 : Math.fround(Math.sin(i * i * 0.003) * 0.4 + Math.cos(i * 0.31) * 0.2))
  const several = (inputs: string, change: string, frame = size) => `out[0] = spectral([${inputs}], ${change}, { size: ${frame} });`

  test('applies a gain to the first one, whose result is that of a single input', () => {
    const plain = run(spectral('fn(bin) => bin.level > 0.01 ? 1 : 0.1'), 4096, mixture)
    expect(run(several('in[0], in[1]', 'fn(a, b) => a.level > 0.01 ? 1 : 0.1'), 4096, mixture, other)).toEqual(plain)
    expect(run(several('in[1], in[0]', 'fn(a, b) => a.level > 0.01 ? 1 : 0.1'), 4096, other, mixture)).toEqual(plain)
    expect(run(several('in[0]', 'fn(a) => a.level > 0.01 ? 1 : 0.1'), 4096, mixture)).toEqual(plain)
  })

  for (const size of sizes) {
    test(`gives any of them back, with a size of ${size}`, () => {
      const signals = [mixture, other, sineAt(20, size, 0.3), (i: number) => mixture(i + 99)]
      for (const [i, signal] of signals.entries()) {
        const name = 'abcd'[i]
        const output = run(several('in[0], in[1], in[2], in[3]', `fn(a, b, c, d) => ({ re: ${name}.re, im: ${name}.im })`, size), size * 4, ...signals)
        // Inputs are f32.
        expect(getLargestDifference(output, (i) => (i < size ? 0 : Math.fround(signal(i - size))))).toBeLessThan(1e-14)
      }
    })
  }

  test('takes all of them from the same frame', () => {
    // The difference of the bins is that of the signals, so nothing is left if they are the same.
    expect(getLargestDifference(run(several('in[0], in[1]', 'fn(a, b) => ({ re: a.re - b.re, im: a.im - b.im })'), 4096, mixture, other), (i) => mixture(i - size) - other(i - size))).toBeLessThan(1e-14)
    expect(run(several('in[0], in[1]', 'fn(a, b) => ({ re: a.re - b.re, im: a.im - b.im })'), 4096, mixture, mixture).every((value) => value === 0)).toBe(true)
  })

  test('shapes one with the spectrum of another', () => {
    const carrier: Signal = (i) => sineAt(20, size, 0.4)(i) + sineAt(200, size, 0.4)(i)
    // The second one only has the upper of the two frequencies, and only from the middle on.
    const voice: Signal = (i) => (i < 8192 ? 0 : sineAt(200, size, 0.5)(i))
    const output = run(several('in[0], in[1]', 'fn(carrier, voice) => voice.level > 0.1 ? 1 : 0'), 16384, carrier, voice)
    expect(getLargestDifference(output.slice(0, 8192), () => 0)).toBe(0)
    expect(getLargestDifference(output, sineAt(200, size, 0.4), 8192 + size * 2)).toBeLessThan(1e-6)
  })

  test('reads other bins of each', () => {
    const output = run(several('in[0], in[1]', 'fn(a, b) => b.read(b.index - 8)'), 4096, mixture, sineAt(20, size, 0.5))
    expect(getLargestDifference(output, sineAt(28, size, 0.5), size * 2)).toBeLessThan(1e-6)
  })

  test('can be a list from elsewhere, also in functions', () => {
    const change = 'fn(a, b) => b.level'
    const plain = run(several('in[0], in[1]', change), 4096, mixture, other)
    for (const source of [
      `const both = [in[0], in[1]]; out[0] = spectral(both, ${change});`,
      `fn effect(both) => spectral(both, ${change}); out[0] = effect([in[0], in[1]]);`,
      `fn effect(both, change) => spectral(both, change); out[0] = effect([in[0], in[1]], ${change});`,
      `fn effect(x, y) => spectral([x, y], ${change}); out[0] = effect(in[0], in[1]);`,
    ]) {
      expect(run(source, 4096, mixture, other)).toEqual(plain)
    }
  })

  test('keeps the value that a variable has at the call', () => {
    const source = 'let x = in[1]; const y = spectral([in[0], x], fn(a, b) => ({ re: b.re, im: b.im })); x = 5; out[0] = y + x * 0;'
    expect(getLargestDifference(run(source, 4096, mixture, other), (i) => other(i - size))).toBeLessThan(1e-14)
  })

  test('works in an "oversample"', () => {
    const patch = (x: string) => `let y = 0; oversample (2) y = ${x}; out[0] = y;`
    const [output, expected] = [patch('spectral([in[0], in[1]], fn(a, b) => ({ re: b.re, im: b.im }))'), patch('spectral(in[1], fn(b) => 1)')].map((source) => run(source, 4096, mixture, other))
    expect(getLargestDifference(output!, (i) => expected![i]!)).toBeLessThan(1e-14)
  })

  test('starts from silence after a reset', () => {
    const { instance, run: go } = startSource(several('in[0], in[1]', 'fn(a, b) => b.level'))
    const inputs = [mixture, other].map((signal): Signal => (i) => signal(i % 4096))
    const first = go(4096, ...inputs)
    instance.reset()
    expect(go(4096, ...inputs)).toEqual(first)
  })

  test('shares the moment between channels with swapped inputs', () => {
    const source = 'fn gate(own, other) => max(own.level, other.level) > 0.01 ? 1 : 0; out[0] = spectral([in[0], in[1]], gate) - spectral([in[1], in[0]], gate);'
    expect(run(source, 4096, mixture, mixture).every((value) => value === 0)).toBe(true)
  })
})

describe('the moments at which frames are complete', () => {
  /** The samples of the first hop at which the function of the last call runs, whose gain is 1 only during a pulse. */
  const findMoments = (before: string, last: string) =>
    [31, 63, 95, 127, 159, 191, 223, 255].filter((moment) => {
      const output = run(`const pulse = in[1]; ${before} out[0] = ${last};`, 4096, () => 0.5, (i) => Number(i === moment))
      return output.some((value) => Math.abs(value) > 1e-6)
    })
  const pulsed = (gain = 1, size = 1024) => `spectral(in[0], fn(bin) => pulse * ${gain}, { size: ${size} })`

  test('are different for different functions', () => {
    expect(findMoments('', pulsed())).toEqual([255])
    expect(findMoments(`out[1] = ${pulsed(2)};`, pulsed())).toEqual([127])
    expect(findMoments(`out[1] = ${pulsed(2)}; out[2] = ${pulsed(3)};`, pulsed())).toEqual([63])
    expect(findMoments(`out[1] = ${pulsed(2)}; out[2] = ${pulsed(3)}; out[3] = ${pulsed(4)};`, pulsed())).toEqual([191])
  })

  test('are the same for the same code, so that both channels stay alike', () => {
    expect(findMoments(`out[1] = ${pulsed()};`, pulsed())).toEqual([255])
    const gate = (x: string) => `spectral(${x}, fn(bin) => bin.level > 0.02 ? 1 : 0)`
    const other = 'spectral(in[0], fn(bin) => 1)'
    for (const source of [
      `const a = ${other}; const left = ${gate('in[0]')}; const right = ${gate('in[0]')}; out[0] = left - right + a * 0;`,
      `fn effect(x) => spectral(${gate('x')}, fn(bin) => bin.level > 0.03); out[0] = effect(in[0]) - effect(in[0]);`,
    ]) {
      expect(run(source, 4096, mixture).every((value) => value === 0)).toBe(true)
    }
  })

  test('are the same within a machine, but others for each of its instances', () => {
    const gate = (x: string) => `spectral(${x}, fn(bin) => bin.level > 0.02 ? 1 : 0)`
    const machines = new Map([
      ['Gate', `out[0] = ${gate('in[0]')}; out[1] = ${gate('in[1]')};`],
      ['Outer', "const inner = useMachine('Gate'); const y = inner([in[0], in[1]]); out[0] = y[0]; out[1] = y[1];"],
    ])
    const difference = (a: string, b: string) => {
      const source = `const one = useMachine('Gate'); const two = useMachine('Gate'); const three = useMachine('Outer');
        const x = one([in[0], in[0]]); const y = two([in[0], in[0]]); const z = three([in[0], in[0]]);
        out[0] = ${a} - ${b}; out[1] = x[0] + y[0] + z[0];`
      return getLargestDifference(startSource(source, undefined, { machines }).run(4096, mixture), () => 0)
    }
    for (const name of ['x', 'y', 'z']) expect(difference(`${name}[0]`, `${name}[1]`)).toBe(0)
    for (const [a, b] of [['x', 'y'], ['x', 'z'], ['y', 'z']]) expect(difference(`${a}[0]`, `${b}[0]`)).toBeGreaterThan(1e-4)
  })

  test('do not change the delay', () => {
    const calls = Array.from({ length: 6 }, (_, i) => `sum += spectral(in[0], fn(bin) => ${i + 1});`)
    expect(getLargestDifference(run(`let sum = 0; ${calls.join(' ')} out[0] = sum;`, 6144, mixture), (i) => 21 * mixture(i - 1024))).toBeLessThan(1e-13)
  })
})

describe('errors', () => {
  const memory = 'The function of "spectral" cannot write to a table, or use "oversample" or another "spectral"'
  const cases: [change: string, message: string][] = [
    ['fn(bin) { let y = 0; oversample (2) y = bin.level; return y; }', memory],
    ['fn(bin) { const z = createZbuf(bin.index); return z.read(); }', 'A value for "createZbuf" has to be constant'],
    ['fn(bin) { const d = createDelay(4); d.write(1); d.write(2); return d.read(2); }', 'a delay can only be written once'],
    ['fn(bin) { const d = createDelay(bin.index); return d.read(1); }', 'The maximum of a delay has to be fixed once the patch starts'],
    ['fn(bin) { const d = createDelay(0); return d.read(1); }', 'has to be from 1 to 10000000 samples, not 0'],
    ['fn(bin) { const d = createDelay(19494); return d.read(1); }', 'has to be from 1 to 19493 frames here, where each of the 513 bins has one of its own, not 19494'],
    ['fn(bin) { const d = createDelay(4881); return d.read(1); }, { size: 4096 }', 'has to be from 1 to 4880 frames here, where each of the 2049 bins has one of its own, not 4881'],
    ['fn(bin) { const a = createDelay(1e4); const b = createDelay(1e4); return a.read(1) + b.read(1); }', 'with this one they are longer. This one counts 513 times, once for each bin'],
    ['fn(bin) { const t = createTable(4); t.write(0, bin.level); return t.read(1); }', memory],
    ['fn(bin) => spectral(1, fn(other) => 1)', memory],
    ['fn(bin) => bin.phase', '"bin" has no member "phase". It has "index", "frequency", "re", "im", "level" and "read"'],
    ['fn(bin) => bin', 'has to have the members "re" and "im", and besides them at most "level"'],
    ['fn(bin) => ({ re: 1 })', 'has to have the members "re" and "im", and besides them at most "level"'],
    ['fn(bin) => ({ re: 1, im: 0, gain: 1 })', 'and besides them at most "level"'],
    ['fn(bin) => bin.read(1, 2).level', 'but the function takes one value, as in "bin.read(bin.index + 1)"'],
    ['fn(bin) => bin.read().level', '"bin.read" is called with no values'],
    ["fn(bin) => bin.read('a').level", "a symbol, not a number"],
    ['fn(bin) => bin.read(1).index', 'has no member "index". It has "re", "im" and "level"'],
    ['fn(bin) => bin.read.level', 'is a function'],
    ['fn(bin) { bin.read(1); return 1; }', '"bin.read" has no effect as a statement'],
    ["fn(bin) => 'a'", 'has to give a number, the gain of the bin, or an object with its new "re" and "im", not a symbol'],
    ['fn(bin) { }', 'has to return a gain for the bin'],
    ['fn(a, b) => 1', 'takes one value, the bin'],
    ['abs', 'takes a bin, but those of the language only take numbers'],
    ['2', 'takes a function that changes each bin, not a number'],
    ['fn(bin) => 1, { size: 1000 }', 'has to be a power of two from 256 to 4096, not 1000'],
    ['fn(bin) => 1, { size: 128 }', 'has to be a power of two from 256 to 4096, not 128'],
    ['fn(bin) => 1, { size: in[0] }', 'The size of "spectral" has to be constant'],
    ['fn(bin) => 1, { length: 512 }', '"spectral" has no option "length"'],
    ['fn(bin) => 1, 512', 'The options of "spectral" have to be in braces'],
  ]
  for (const [change, message] of cases) {
    test(change, () => {
      const problems = check(`out[0] = spectral(in[0], ${change});`)
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain(message)
    })
  }

  const wrongInputs: [args: string, message: string][] = [
    ['[in[0], in[1]], fn(a) => 1', 'takes one value for each signal in the list, so 2 here'],
    ['[in[0], in[1]], fn(a, b, c) => 1', 'takes one value for each signal in the list, so 2 here'],
    ['[in[0], in[1]], fn(a, { b = 1 }) => b', 'takes one value for each signal in the list, so 2 here'],
    ['[in[0]], fn(a, b) => 1', 'takes one value, the bin'],
    ['in[0], fn(a, b) => 1', 'For several signals, put them in a list'],
    ['[], fn(a) => 1', 'takes from 1 to 4 signals, but this list has no items'],
    ['[1, 2, 3, 4, 5], fn(a, b, c, d, e) => 1', 'takes from 1 to 4 signals, but this list has 5 items'],
    ["[in[0], 'a'], fn(a, b) => 1", "'a' is a symbol, not a number"],
    ['[in[0], [1, 2]], fn(a, b) => 1', 'is a list, not a number'],
    ['[in[0], unknown], fn(a, b) => 1', 'Unknown name "unknown"'],
    ['{ a: 1 }, fn(a, b) => 1', 'is an object, not a number'],
    ['[in[0], in[1]], fn(a, b) => spectral(1, fn(c) => 1)', memory],
  ]
  for (const [args, message] of wrongInputs) {
    test(args, () => {
      const problems = check(`out[0] = spectral(${args});`)
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain(message)
    })
  }

  test('for a function that is called with other signals than it needs', () => {
    const effect = 'fn effect(x) => spectral(x, fn(a, b) => b.level);'
    for (const [args, message] of [['in[0]', 'For several signals, put them in a list'], ['[in[0], in[1], 1]', 'so 3 here']] as const) {
      const problems = check(`${effect} out[0] = effect(${args});`)
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain(`[effect(${args})] This call does not fit "effect".`)
      expect(problems[0]).toContain(message)
    }
    expect(check('fn effect(x) => spectral(x, fn(a, b) => b.phase);')[0]).toContain('"b" has no member "phase"')
  })

  test('are reported at the call of a function that passes something on', () => {
    const [problem, ...others] = check('fn f(x, change) => spectral(x, change); out[0] = f(in[0], fn(bin) => spectral(1, fn(b) => 1));')
    expect(others).toEqual([])
    expect(problem).toContain('error 1:50 [f(in[0], fn(bin) => spectral(1, fn(b) => 1))] This call does not fit "f"')
  })

  test('for a call without a function', () => {
    expect(check('out[0] = spectral(in[0]);')[0]).toContain('"spectral" takes a signal and a function that changes each bin')
  })
})
