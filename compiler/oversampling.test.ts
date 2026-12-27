import { describe, expect, test } from 'bun:test'
import type { TransportState } from '../engine/transport'
import { standardLibs } from '../libs'
import { check as checkProgram } from './checker'
import { compile, type CompileOptions } from './compile'
import type { IrStatement } from './ir'
import { tokenize } from './lexer'
import { parse } from './parser'
import { blockSize, check, describeDiagnostics, startPatch } from './test-utils'

const amounts = [2, 4, 8]
const sampleRate = 48000

/** How much later a signal comes out than it went in. */
const delay = 32

type Signal = (i: number) => number

function startSource(source: string, options: CompileOptions = {}, transport: TransportState | null = null) {
  const { patch, diagnostics } = compile(source, standardLibs, { standardLibs, ...options })
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { instance } = startPatch(patch!, transport)
  let position = 0
  /** The first output for the next samples of the inputs. */
  const run = (length: number, ...inputs: Signal[]) => {
    const output: number[] = []
    while (output.length < length) {
      output.push(...instance.process(inputs.map((input) => Float32Array.from({ length: blockSize }, (_, i) => input(position + i))))[0]!)
      position += blockSize
    }
    return output.slice(0, length)
  }
  return { instance, run }
}

const run = (source: string, length: number, ...inputs: Signal[]) => startSource(source).run(length, ...inputs)

const sine = (hz: number, gain = 1): Signal => (i) => Math.sin((2 * Math.PI * hz * i) / sampleRate) * gain
const impulse: Signal = (i) => Number(i === 0)
const silence: Signal = () => 0

/** Puts a value through the steps. */
const wrapValue = (amount: number, value: string, options = '') => `let y = 0; oversample (${amount}${options}) { y = ${value}; } out[0] = y;`

function getLargestDifference(a: readonly number[], b: readonly number[]): number {
  return Math.max(...a.map((value, i) => Math.abs(value - b[i]!)))
}

/** The power at a whole number of periods in all of the samples. */
function getPower(samples: readonly number[], periods: number): number {
  let [re, im] = [0, 0]
  for (const [i, sample] of samples.entries()) {
    const angle = (2 * Math.PI * ((periods * i) % samples.length)) / samples.length
    re += sample * Math.cos(angle)
    im += sample * Math.sin(angle)
  }
  return re * re + im * im
}

const windowLength = 2048

/** How many samples later the energy around a frequency comes out, from the response to an impulse. */
function measureGroupDelay(response: readonly number[], hz: number): number {
  const getPhase = (radians: number) => {
    let [re, im] = [0, 0]
    for (const [i, value] of response.entries()) {
      re += value * Math.cos(radians * i)
      im += value * Math.sin(radians * i)
    }
    return Math.atan2(im, re)
  }
  const [center, distance] = [(2 * Math.PI * hz) / sampleRate, 1e-4]
  const difference = getPhase(center + distance) - getPhase(center - distance)
  return (difference - 2 * Math.PI * Math.round(difference / (2 * Math.PI))) / (2 * distance)
}

/** The power below 20 kHz that is no harmonic, relative to that of the harmonics, in dB. For a sine with an odd number of periods in the window. */
function measureAliasing(source: string, periods: number): number {
  const output = run(source, 3 * windowLength, sine((periods * sampleRate) / windowLength)).slice(-windowLength)
  let [harmonics, others] = [0, 0]
  for (let i = 1; i < (20000 * windowLength) / sampleRate; i++) {
    if (i % periods === 0) harmonics += getPower(output, i)
    else others += getPower(output, i)
  }
  return 10 * Math.log10(others / harmonics)
}

/** The gain in dB for a sine with this frequency, rounded to whole periods. */
function measureGain(source: string, hz: number): number {
  const periods = Math.round((hz * windowLength) / sampleRate)
  const output = run(source, 3 * windowLength, sine((periods * sampleRate) / windowLength)).slice(-windowLength)
  return 10 * Math.log10(getPower(output, periods)) - 20 * Math.log10(windowLength / 2)
}

describe.each(amounts)('oversample (%d)', (amount) => {
  const pass = wrapValue(amount, 'in[0]')

  test('delays by exactly 32 samples, with a linear phase', () => {
    const response = run(pass, 2 * delay + 20, impulse)
    expect(response.indexOf(Math.max(...response))).toBe(delay)
    for (let i = 1; i <= delay; i++) expect(response[delay + i]!).toBeCloseTo(response[delay - i]!, 14)
    expect(response.slice(2 * delay + 1).every((value) => value === 0)).toBe(true)
    const output = run(pass, 1000, sine(997))
    expect(getLargestDifference(output.slice(100), Array.from({ length: 900 }, (_, i) => sine(997)(i + 100 - delay)))).toBeLessThan(0.001)
  })

  test('is flat up to 20 kHz, and leaves a constant value as it is', () => {
    for (const hz of [100, 5000, 15000, 18000, 20000]) expect(Math.abs(measureGain(pass, hz))).toBeLessThan(0.02)
    expect(getLargestDifference(run(pass, 300, () => 0.75).slice(100), Array(200).fill(0.75))).toBeLessThan(1e-14)
  })

  test('takes 16 of the samples for what is computed inside', () => {
    const source = wrapValue(amount, "osc.sine(1000)")
    const output = run(`const osc = useLib('std_osc'); ${source}`, 1000)
    const direct = run("const osc = useLib('std_osc'); out[0] = osc.sine(1000);", 1000)
    expect(getLargestDifference(output.slice(100), direct.slice(100 - delay / 2))).toBeLessThan(0.001)
  })

  test('has less aliasing', () => {
    const limits = { tanh: { 2: -48, 4: -90, 8: -95 }, clip: { 2: -34, 4: -44, 8: -58 } }
    const periods = 213
    expect(measureAliasing('out[0] = tanh(in[0] * 5);', periods)).toBeGreaterThan(-24)
    expect(measureAliasing(wrapValue(amount, 'tanh(in[0] * 5)'), periods)).toBeLessThan(limits.tanh[amount as 2])
    expect(measureAliasing(wrapValue(amount, 'clamp(in[0] * 5, -1, 1)'), periods)).toBeLessThan(limits.clip[amount as 2])
  })

  test('keeps the cutoff of filters', () => {
    const lib = "const filters = useLib('std_filters'); "
    for (const filter of ['filters.lpf1(in[0], 1000)', 'filters.svf(in[0], 1000, { resonance: 0.5 }).low', "filters.biquad(in[0], 1000, { type: 'bell', gain: 12 })"]) {
      for (const hz of [250, 1000, 2000]) {
        const expected = measureGain(`${lib}out[0] = ${filter};`, hz)
        expect(Math.abs(measureGain(lib + wrapValue(amount, filter), hz) - expected)).toBeLessThan(0.15)
      }
    }
  })

  test('goes on with zbufs, delays and timers in each step', () => {
    // A constant slope passes the filter as it is, apart from the delay.
    const count = (inside: string) => run(`let y = 0; oversample (${amount}) { ${inside} } out[0] = y;`, 400).slice(200)
    const expected = Array.from({ length: 200 }, (_, i) => (i + 200 - delay / 2) * amount)
    const zbuf = 'const z = createZbuf(); y = z.read(); z.write(z.read() + 1);'
    expect(getLargestDifference(count(zbuf), expected)).toBeLessThan(1e-9)
    const line = 'const z = createZbuf(); const d = createDelay(5); z.write(z.read() + 1); d.write(z.read()); y = d.read(5);'
    expect(getLargestDifference(count(line), expected.map((value) => value - 5))).toBeLessThan(1e-9)
    const timer = 'const t = createTimer(); const isStarted = createZbuf(); isStarted.write(1); t.restart(isStarted.read() == 0); y = min(t.read(), 1e6);'
    expect(getLargestDifference(count(timer), expected.map((value) => value - 1))).toBeLessThan(1e-9)
  })

  test('holds a condition for all steps', () => {
    const source = (trigger: string) => `
      const trigger = ${trigger};
      let y = 0;
      oversample (${amount}) { const z = createZbuf(); z.write(z.read() + trigger); y = z.read(); }
      out[0] = y;`
    const trigger: Signal = (i) => Number(i === 10)
    expect(run(source('in[0] > 0.5'), 200, trigger).at(-1)).toBeCloseTo(amount, 10)
    expect(run(source('in[0] > 0.5 && !(in[0] > 2) ? 1 : 0'), 200, trigger).at(-1)).toBeCloseTo(amount, 10)
  })

  test('has the higher sample rate, and beats that move on', () => {
    const get = (value: string) => run(wrapValue(amount, value), 300).at(-1)!
    expect(get('samplerate')).toBeCloseTo(sampleRate * amount, 6)
    expect(get('msToSamples(10)')).toBeCloseTo(480 * amount, 8)
    expect(get('beatsToSamples(1)')).toBeCloseTo(24000 * amount, 6)
    expect(get('hzToSamples(100)')).toBeCloseTo(480 * amount, 8)
    const source = `let y = 0; oversample (${amount}) { const z = createZbuf(); const now = beats; y = now - z.read(); z.write(now); } out[0] = y;`
    expect(run(source, 300).at(-1)).toBeCloseTo(120 / 60 / sampleRate / amount, 12)
  })

  test('stands still in a branch that does not run', () => {
    const source = `
      out[0] = 0;
      if (in[0] > 0.5) {
        let y = 0;
        const x = in[1];
        oversample (${amount}) { const z = createZbuf(); z.write(z.read() * 0.5 + x); y = z.read(); }
        out[0] = y;
      }`
    const steady = run(source, 300, () => 1, sine(700))
    const { run: runSlow } = startSource(source)
    // Every second sample, with the same signal in those.
    const slow = runSlow(600, (i) => 1 - (i % 2), (i) => sine(700)(i / 2))
    expect(slow.filter((_, i) => i % 2 === 0)).toEqual(steady)
  })

  test('starts anew after a reset', () => {
    const source = `
      const osc = useLib('std_osc');
      let y = in[0];
      oversample (${amount}) { const d = createDelay(msToSamples(3)); const x = tanh(y * 3) + osc.saw(200) + noise() * 0.1; d.write(x + d.read(100) * 0.5); y = d.read(msToSamples(1)); }
      out[0] = y;`
    const { instance, run } = startSource(source)
    const constant = () => 0.5
    const first = run(4 * blockSize, constant)
    expect(run(4 * blockSize, constant)).not.toEqual(first)
    instance.reset()
    expect(run(4 * blockSize, constant)).toEqual(first)
  })
})

describe.each(amounts)("oversample (%d, { filter: 'lowLatency' })", (amount) => {
  const lowLatency = ", { filter: 'lowLatency' }"
  const pass = wrapValue(amount, 'in[0]', lowLatency)
  /** For low frequencies. */
  const latency = { 2: 2.75, 4: 3.56, 8: 3.84 }[amount as 2]

  test('delays by less than 4 samples at low frequencies, and by less than 12 up to 20 kHz', () => {
    const slope = run(pass, 4000, (i) => i)
    expect(3999 - slope.at(-1)!).toBeCloseTo(latency, 1)
    const response = run(pass, 8 * windowLength, impulse)
    for (const [hz, maximum] of [[1000, 4], [5000, 4.1], [10000, 4.8], [15000, 6.4], [20000, 11.5]]) {
      expect(measureGroupDelay(response, hz!)).toBeLessThan(maximum!)
      expect(measureGroupDelay(response, hz!)).toBeGreaterThan(latency - 0.05)
    }
  })

  test('is flat up to 20 kHz, and leaves a constant value as it is', () => {
    for (const hz of [100, 5000, 15000, 18000, 20000]) expect(Math.abs(measureGain(pass, hz))).toBeLessThan(0.001)
    expect(run(pass, 3000, () => 0.75).at(-1)).toBeCloseTo(0.75, 12)
  })

  test('has as little aliasing as with a linear phase', () => {
    const limits = { tanh: { 2: -48, 4: -90, 8: -95 }, clip: { 2: -34, 4: -44, 8: -58 } }
    expect(measureAliasing(wrapValue(amount, 'tanh(in[0] * 5)', lowLatency), 213)).toBeLessThan(limits.tanh[amount as 2])
    expect(measureAliasing(wrapValue(amount, 'clamp(in[0] * 5, -1, 1)', lowLatency), 213)).toBeLessThan(limits.clip[amount as 2])
  })

  test('starts anew after a reset, and falls silent', () => {
    const { instance, run } = startSource(wrapValue(amount, 'tanh(in[0] * 3)', lowLatency))
    const first = run(4 * blockSize, () => 0.5)
    expect(run(4 * blockSize, () => 0.5)).not.toEqual(first)
    instance.reset()
    expect(run(4 * blockSize, () => 0.5)).toEqual(first)
    expect(run(16 * blockSize, silence).at(-1)).toBe(0)
  })

  test('stands still in a branch that does not run', () => {
    const source = `out[0] = 0; if (in[0] > 0.5) { const x = in[1]; oversample (${amount}${lowLatency}) out[0] = x; }`
    const steady = run(source, 300, () => 1, sine(700))
    const slow = run(source, 600, (i) => 1 - (i % 2), (i) => sine(700)(i / 2))
    expect(slow.filter((_, i) => i % 2 === 0)).toEqual(steady)
  })
})

describe('oversample', () => {
  test('takes the filter from options, also those of a function, and has a linear phase without one', () => {
    const low = run(wrapValue(4, 'in[0]', ", { filter: 'lowLatency' }"), 200, impulse)
    const linear = run(wrapValue(4, 'in[0]'), 200, impulse)
    expect(low).not.toEqual(linear)
    expect(run(wrapValue(4, 'in[0]', ", { filter: 'linearPhase' }"), 200, impulse)).toEqual(linear)
    expect(run(wrapValue(4, 'in[0]', ', {}'), 200, impulse)).toEqual(linear)
    const pass = "fn pass(x, { filter = 'linearPhase' }) { let y = 0; oversample (4, { filter }) y = x; return y; }"
    expect(run(`${pass} out[0] = pass(in[0], { filter: 'lowLatency' });`, 200, impulse)).toEqual(low)
    expect(run(`${pass} out[0] = pass(in[0]);`, 200, impulse)).toEqual(linear)
  })

  test('nests filters of both kinds', () => {
    const source = "let y = 0; oversample (2) { let a = in[0]; oversample (4, { filter: 'lowLatency' }) a = a * 2; y = a; } out[0] = y;"
    const slope = run(source, 4000, (i) => i).at(-1)! / 2
    // The inner one runs at twice the rate.
    expect(3999 - slope).toBeCloseTo(delay + 3.56 / 2, 1)
  })

  /** What a patch consists of, to tell how many filters there are. */
  const translate = (source: string) => {
    const { ir } = checkProgram(parse(tokenize(source, []), []), [])
    const count = (statements: IrStatement[]): number => statements.reduce((sum, statement) => sum + (statement.kind === 'repeat' ? 1 : statement.kind === 'if' ? count(statement.whenTrue) : 0), 0)
    return { repeats: count(ir.body), tables: ir.tables.length }
  }

  test('runs as it is with an amount of 1, without any delay', () => {
    const source = (block: string) => `let y = 0; ${block} { const z = createZbuf(); y = tanh(in[0] + z.read()); z.write(y * 0.5); } out[0] = y;`
    expect(run(source('oversample (1)'), 300, sine(500))).toEqual(run(source('if (1)'), 300, sine(500)))
  })

  test('has a filter for each signal that it reads, however often, and for each that it changes', () => {
    const count = (inside: string) => translate(`
      const gain = createParam(0, 1, 1);
      const drive = dbToGain(gain * 12);
      const isLoud = in[0] > 0.5;
      const x = in[0]; const other = in[1] * 2;
      let y = 0; let z = 0;
      oversample (4) { ${inside} }
      out[0] = y + z + other;`)
    expect(count('const a = gain * drive;')).toEqual({ repeats: 1, tables: 0 })
    expect(count('y = isLoud ? gain : drive;')).toEqual({ repeats: 1, tables: 1 })
    expect(count('y = x + x * x;')).toEqual({ repeats: 1, tables: 2 })
    expect(count('y = x + in[0]; z = other;')).toEqual({ repeats: 1, tables: 5 })
  })

  test.each([
    ['a value picked by a signal', 'let v = 0.25; if (in[0] > 0) v = 0.75;'],
    ['a choice of a signal', 'const v = in[0] > 0 ? 0.75 : 0.25;'],
    ['a member', 'const o = { v: in[0] * 0.5 }; const { v } = o;'],
    ['the result of a function', 'fn half(x) { if (x > 0) return x / 2; return x; } const v = half(in[0]);'],
    ['a zbuf', 'const z = createZbuf(); z.write(in[0]); const v = z.read();'],
    ['a table that is written', 'const t = createTable(4); t.write(0, in[0]); const v = t.read(0);'],
    ['the position', 'const v = beats;'],
  ])('upsamples %s', (_, declaration) => {
    expect(translate(`${declaration} let y = 0; oversample (2) { y = v * v; } out[0] = y;`).tables).toBe(declaration.includes('createTable') ? 3 : 2)
  })

  test.each([
    ['a param', 'const v = createParam(0, 1, 0.5);'],
    ['what is computed from one', 'const p = createParam(0, 1, 0.5); let v = p * 2; if (p > 0.5) v = p;'],
    ['the tempo', 'const v = 60 / tempo;'],
    ['a comparison', 'const v = in[0] > 0;'],
    ['a trigger from a function', 'fn trig(x) { const z = createZbuf(); z.write(x > 0); return x > 0 && !z.read(); } const v = trig(in[0]);'],
    ['a trigger with an early return', 'fn trig(x) { if (x > 0) return 1; return 0; } const v = trig(in[0]);'],
    ['an amount of a matrix', "const m = createParamMatrix(['a'], ['b'], 0, 1, 0); const v = m.read('a', 'b');"],
  ])('holds %s', (_, declaration) => {
    const tables = declaration.includes('Matrix') ? 1 : 0
    expect(translate(`${declaration} let y = 0; oversample (2) { y = v * 2; } out[0] = y;`).tables).toBe(tables + 1)
  })

  test('treats an item of a constant list like one of any other list', () => {
    // The variable keeps the second list from being read from memory.
    for (const [first, items] of [['0', '1, 0, 1'], ['0.5', '1, 2, 3']]) {
      for (const index of ['p', 'p + 1', 'in[0] * 9']) {
        const get = (item: string) => run(`const p = createParam(0, 3, 1); let first = ${first}; const v = [${item}, ${items}][${index}]; let y = 0; oversample (2) { y = v * v; } out[0] = y + first + p;`, 300, sine(500))
        expect(get(first!)).toEqual(get('first'))
      }
    }
  })

  test('starts each step with the value from outside, also if a branch assigns it', () => {
    const slope: Signal = (i) => i / 1024
    const get = (inside: string) => run(`let y = in[0]; oversample (4) { ${inside} } out[0] = y;`, 400, slope).slice(100)
    const expected = Array.from({ length: 300 }, (_, i) => slope(i + 100 - delay))
    expect(getLargestDifference(get('y += 1;'), expected.map((value) => value + 1))).toBeLessThan(1e-12)
    expect(getLargestDifference(get('if (in[0] < 0) y = 5;'), expected)).toBeLessThan(1e-12)
  })

  test('takes what a variable held when it was read, although it is assigned later', () => {
    const slope: Signal = (i) => i / 1024
    const source = 'let a = in[0]; let y = 0; oversample (2) { const o = { a }; const list = [a, 1]; const b = a; a = 100; y = o.a + list[0] + b + a; } out[0] = y;'
    expect(run(source, 400, slope).at(-1)).toBeCloseTo(3 * slope(399 - delay) + 100, 10)
  })

  test('takes signals from lists, objects and functions as they are read', () => {
    const slope: Signal = (i) => i / 1024
    const get = (declaration: string, value: string) => run(`${declaration} ${wrapValue(4, value)}`, 400, slope).at(-1)!
    const x = slope(399 - delay)
    expect(get('const p = createParam(0, 1, 1, { step: 1 }); const list = [0, in[0]];', 'list[p]')).toBeCloseTo(x, 10)
    expect(get("const p = createParam({ choices: ['a', 'b'] }); const o = { a: in[0], b: 0 };", 'o[p]')).toBeCloseTo(x, 10)
    expect(get('const x = in[0]; fn get() => x;', 'get() * 2')).toBeCloseTo(2 * x, 10)
    expect(get('const list = [in[0], in[0] * 2];', 'crossfade(list, 1, 5)')).toBeCloseTo(2 * x, 10)
    expect(get("const m = createParamMatrix(['a'], ['b'], 0, 1, 1); const a = in[0];", 'm.mix({ a }).b')).toBeCloseTo(x, 10)
  })

  test('assigns outputs, together with what was there before', () => {
    const slope: Signal = (i) => i / 1024
    const x = slope(399 - delay)
    expect(run('oversample (2) { out[0] = in[0]; }', 400, slope).at(-1)).toBeCloseTo(x, 10)
    expect(run('oversample (2) out[0] += in[0];', 400, slope).at(-1)).toBeCloseTo(x, 10)
    expect(run('out[0] = in[0]; oversample (2) { out[0] += in[0]; out[0] *= 2; } out[0] += 1;', 400, slope).at(-1)).toBeCloseTo(4 * x + 1, 10)
    expect(run('if (in[0] < 0) oversample (2) out[0] = in[0];', 400, slope).at(-1)).toBe(0)
  })

  test('can be used in functions, loops and libs, each time with memory of its own', () => {
    const slope: Signal = (i) => i / 1024
    const x = slope(399 - delay)
    const drive = 'fn drive(x, amount) { let y = 0; oversample (amount) { const z = createZbuf(); z.write(x); y = x + z.read(); } return y; }'
    // The zbuf is one step behind, which is a part of a sample.
    const [step2, step8] = [1 / 1024 / 2, 1 / 1024 / 8]
    expect(run(`${drive} out[0] = drive(in[0], 2) + drive(in[0] * 10, 8);`, 400, slope).at(-1)).toBeCloseTo(22 * x - step2 - 10 * step8, 9)
    expect(run(`${drive} out[0] = in[0] < 0 ? 0 : drive(in[0], 1);`, 400, slope).at(-1)).toBeCloseTo(slope(399) + slope(398), 9)
    expect(run('for (let i = 1; i < 4; i++) { let y = 0; oversample (2) y = in[0] * i; out[0] += y; }', 400, slope).at(-1)).toBeCloseTo(6 * x, 9)
    expect(run('let y = 0; oversample (2) { for (let i = 1; i < 4; i++) y += in[0] * i; } out[0] = y;', 400, slope).at(-1)).toBeCloseTo(6 * x, 9)
    const libs = new Map([['Drive', `export ${drive}`]])
    const { patch, diagnostics } = compile("const d = useLib('Drive'); out[0] = d.drive(in[0], 4);", libs)
    expect(diagnostics).toEqual([])
    expect(WebAssembly.validate(patch!.bytes)).toBe(true)
  })

  test('can contain a machine, which then runs at the higher rate', () => {
    const machines = new Map([['Phase', 'const hz = createParam(1, 100, 10); const z = createZbuf(); z.write(z.read() + hzToPhase(hz)); out[0] = z.read() + in[0];']])
    const source = "const phase = useMachine('Phase'); const x = in[0]; let y = 0; oversample (4) { y = phase(x, { hz: 48 }); } out[0] = y;"
    expect(startSource(source, { machines }).run(400, () => 2).at(-1)).toBeCloseTo((399 - delay / 2) / 1000 + 2, 9)
    const inside = new Map([['Drive', 'oversample (4) { out[0] = in[0] * 2; }']])
    expect(startSource("const drive = useMachine('Drive'); out[0] = drive(in[0]);", { machines: inside }).run(400, () => 2).at(-1)).toBeCloseTo(4, 9)
  })

  test.each([[2, 2, 48], [2, 4, 48], [4, 2, 40], [8, 2, 36], [2, 8, 48], [4, 4, 40]])('nests %d and %d, with a delay of %d samples', (outer, inner, expected) => {
    const nest = (value: string, start = 'in[0]') => `let y = 0; oversample (${outer}) { let a = ${start}; oversample (${inner}) { a = ${value}; } y = a; } out[0] = y;`
    const response = run(nest('a'), 200, impulse)
    expect(response.indexOf(Math.max(...response))).toBe(expected)
    for (let i = 1; i < 30; i++) expect(response[expected + i]!).toBeCloseTo(response[expected - i]!, 14)
    expect(run(nest('samplerate', '0'), 300).at(-1)).toBeCloseTo(sampleRate * outer * inner, 5)
    const direct = `let y = 0; oversample (${outer}) { oversample (${inner}) { y = in[0]; } } out[0] = y;`
    expect(getLargestDifference(run(direct, 200, impulse), response)).toBeLessThan(1e-15)
  })

  test('computes a position between the samples for each step, also if nested', () => {
    const inner = 'const now = beats; const z = createZbuf(); step = now - z.read(); z.write(now);'
    const source = `let y = 0; oversample (4) { let step = 0; oversample (2) { ${inner} } y = step; } out[0] = y;`
    expect(run(source, 400).at(-1)).toBeCloseTo(2 / sampleRate / 8, 12)
  })

  test('forgets NaN once it is out of the filters', () => {
    const { run } = startSource(wrapValue(4, 'in[0]'))
    expect(run(256, (i) => (i === 5 ? NaN : 1)).some(Number.isNaN)).toBe(true)
    expect(run(256, () => 1).at(-1)).toBeCloseTo(1, 12)
    expect(run(256, silence).at(-1)).toBe(0)
  })
})

describe('reports', () => {
  const amountProblem = 'The amount of "oversample" has to be'
  test.each([
    ['oversample (3) out[0] = in[0];', [`error 1:13 [3] ${amountProblem} 2, 4 or 8, or 1 for none, not 3`]],
    ['const a = createParam(1, 8, 2); oversample (a) out[0] = in[0];', [`error 1:45 [a] ${amountProblem} constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables`]],
    ['oversample () out[0] = in[0];', ['error 1:1 [oversample ()] "oversample" takes how often its statements run per sample, and after that only options, as in "oversample (4) { ... }"']],
    ['oversample (2, 4) out[0] = in[0];', [`error 1:16 [4] The options of "oversample" have to be in braces, as in "{ filter: 'lowLatency' }"`]],
    ["oversample (2, { filter: 'fast' }) out[0] = in[0];", [`error 1:26 ['fast'] The option "filter" of "oversample" has to be 'linearPhase' or 'lowLatency', not 'fast'`]],
    ['oversample (2, { filter: 1 }) out[0] = in[0];', [`error 1:26 [1] The option "filter" of "oversample" has to be 'linearPhase' or 'lowLatency', not a number`]],
    ["oversample (2, { filters: 'lowLatency' }) out[0] = in[0];", ['error 1:18 [filters] "oversample" has no option "filters". It has "filter"']],
    ["oversample ({ filter: 'lowLatency' }) out[0] = in[0];", [`error 1:13 [{ filter: 'lowLatency' }] This is an object, not a number`]],
    ["const p = createParam({ choices: ['linearPhase', 'lowLatency'] }); oversample (2, { filter: p }) out[0] = in[0];", [`error 1:93 [p] The option "filter" of "oversample" has to be 'linearPhase' or 'lowLatency', not a param with choices`]],
    ["fn f(x, filter) { let y = x; oversample (2, { filter }) y = x; return y; } out[0] = f(in[0], 'fast');", [`error 1:85 [f(in[0], 'fast')] This call does not fit "f". The option "filter" of "oversample" has to be 'linearPhase' or 'lowLatency', not 'fast'`]],
    ['oversample (4) { oversample (8) { out[0] = in[0]; } }', ['error 1:18 [oversample (8)] The amounts of an "oversample" inside of another one multiply, here to 32, but they can be up to 16 together']],
    ['fn f(x) { let y = x; oversample (8) y = x; return y; } oversample (8) { out[0] = f(in[0]); }', ['error 1:82 [f(in[0])] This call does not fit "f". The amounts of an "oversample" inside of another one multiply, here to 64, but they can be up to 16 together']],
    ['fn f(n) { let y = 1; oversample (n) y = 2; return y; } out[0] = f(3);', [`error 1:65 [f(3)] This call does not fit "f". ${amountProblem} 2, 4 or 8, or 1 for none, not 3`]],
    ['const z = createZbuf(); z.write(1); oversample (4) out[0] = z.read();', ['error 1:61 [z] "z" is a zbuf outside of the "oversample", which runs several times per sample and cannot use it. Read it above, into a variable, or create it inside']],
    ['const z = createZbuf(); out[0] = z.read(); oversample (1) z.write(1);', ['error 1:59 [z] "z" is a zbuf outside of the "oversample", which runs several times per sample and cannot use it. Read it above, into a variable, or create it inside']],
    ['const d = createDelays([5]); oversample (4) { out[0] = d[0].read(1); d[0].write(1); }', [
      'error 1:56 [d[0]] "d" is a list of delays outside of the "oversample", which runs several times per sample and cannot use them. Read them above, into a variable, or create them inside',
      'error 1:70 [d[0]] "d" is a list of delays outside of the "oversample", which runs several times per sample and cannot use them. Read them above, into a variable, or create them inside',
    ]],
    ['fn f(t) { let y = 0; oversample (2) y = t.read(); return y; } const t = createTimer(); t.restart(in[0]); out[0] = f(t);', ['error 1:115 [f(t)] This call does not fit "f". "t" is a timer outside of the "oversample", which runs several times per sample and cannot use it. Read it above, into a variable, or create it inside']],
    ['const t = createTable(4); oversample (2) { out[0] = t.read(0); t.write(0, 1); }', ['error 1:64 [t.write(0, 1)] "t" is a table outside of the "oversample", which can only read it. Create it inside, or write to it below']],
    ['fn f(x) { oversample (2) { return x; } return 1; } out[0] = f(1);', ['error 1:28 [return x;] An "oversample" cannot contain "return". Keep the value in a variable from outside, and return that below']],
    ['oversample (2) { const p = createParam(0, 1, 0); out[0] = p; }', ['error 1:28 [createParam(0, 1, 0)] An "oversample" cannot create a param. Create it above the "oversample", which can then read it']],
    ['oversample (2) { const a = 1; } out[0] = 1;', ['warning 1:24 [a] "a" is never read']],
    ['oversample (2) { const a = 1; out[0] = a; } out[0] = a;', ['error 1:54 [a] Unknown name "a"']],
    ['oversample 4 { out[0] = 1; }', ['error 1:12 [4] Expected "(" after "oversample", as in "oversample (4) { ... }", found "4"']],
    ['oversample (4); out[0] = 1;', ['error 1:15 [;] This "oversample" has nothing to do. A statement or a block in braces has to follow']],
    ['oversample (4) { out[0] = 1;', ['error 1:16 [{] This "oversample" has no "}" at its end']],
    ['out[0] = oversample (4) { 1 };', ['error 1:10 [oversample] An "oversample" gives no value. Assign a variable in it that is declared above, as in "let y = 0; oversample (4) { y = tanh(x); }"']],
    ['oversample (4) { fn f(x) => x; out[0] = f(1); }', ['error 1:18 [fn] A function inside an "oversample" has to be a value, as in "const f = fn(x) { return x * 2; };"']],
  ])('%s', (source, expected) => {
    expect(check(source)).toEqual(expected)
  })

  test('nothing about tables, matrices and curves that it only reads', () => {
    const source = `
      const t = createTable([1, 2]); const m = createParamMatrix(2, 2, 0, 1, 0); const c = createParamCurve(0, 1, [[0, 0], [1, 1]]);
      oversample (4) { out[0] = t.read(0) + m.read(0, 1) + c.read(in[0]) + t.length; }`
    expect(check(source)).toEqual([])
  })
})
