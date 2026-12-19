import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { compile } from './compile'
import { describeDiagnostics } from './test-utils'

const blockSize = 128
const constant = (value: number) => Array.from({ length: blockSize }, () => value)
const left = Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i))
const right = Float32Array.from({ length: blockSize }, (_, i) => Math.cos(i))
const silence = constant(0)

/** Compiles the source and runs it for one block. Plain arrays, unlike typed ones, compare NaN and -0 exactly. */
function run(source: string, sampleRate = 48000): number[][] {
  const { patch, diagnostics } = compile(source)
  expect(diagnostics).toEqual([])
  expect(WebAssembly.validate(patch!.bytes)).toBe(true)
  const module = new WebAssembly.Module(patch!.bytes)
  const instance = new WasmPatch({ module, channels: patch!.channels }, sampleRate, blockSize)
  return instance.process([left, right]).map((samples) => Array.from(samples))
}

describe('a compiled patch', () => {
  test('multiplies in f64', () => {
    expect(run('out[0] = in[0] * 0.1;')).toEqual([Array.from(left, (sample) => sample * 0.1)])
    expect(run('out[0] = in[0] * in[1] * 3;')).toEqual([
      Array.from(left, (sample, i) => sample * right[i]! * 3),
    ])
  })

  test('adds, subtracts and divides with the usual precedence', () => {
    expect(run('out[0] = in[0] - in[1] / 3 + 0.1 * in[0] - 1;')).toEqual([
      Array.from(left, (sample, i) => sample - right[i]! / 3 + 0.1 * sample - 1),
    ])
    expect(run('out[0] = 1/2; out[1] = 1 -1; out[2] = 8 / 4 / 2;')).toEqual([constant(0.5), constant(0), constant(1)])
  })

  test('divides by zero without trapping', () => {
    expect(run('out[0] = 1 / 0; out[1] = 0 / 0; out[2] = in[0] - 1 / 0; out[3] = in[0] / 0;')).toEqual([
      constant(Infinity),
      constant(NaN),
      constant(-Infinity),
      Array.from(left, (sample) => sample / 0),
    ])
  })

  test('follows parentheses', () => {
    expect(run('out[0] = (in[0] + in[1]) * 0.5; out[1] = 1 - (2 - 3);')).toEqual([
      Array.from(left, (sample, i) => (sample + right[i]!) * 0.5),
      constant(2),
    ])
  })

  test('negates, zero included', () => {
    expect(run('out[0] = -in[0]; out[1] = -1 * in[0]; out[2] = 1 - -in[0];')).toEqual([
      Array.from(left, (sample) => -sample),
      Array.from(left, (sample) => -1 * sample),
      Array.from(left, (sample) => 1 + sample),
    ])
    expect(run('out[0] = -0; out[1] = 1 / -0; out[2] = 0 - 0; out[3] = -1 * 0;')).toEqual([
      constant(-0),
      constant(-Infinity),
      constant(0),
      constant(-0),
    ])
  })

  test('recomputes variables on every sample', () => {
    expect(run('let a = in[0] * 2;\nlet b = a + 1;\na = a * b;\nout[0] = a;\na = 0;\nout[1] = b - a;')).toEqual([
      Array.from(left, (sample) => sample * 2 * (sample * 2 + 1)),
      Array.from(left, (sample) => sample * 2 + 1),
    ])
    expect(run('let a = 0; a = a + 1; out[0] = a;')).toEqual([constant(1)])
  })

  test('recomputes a const on every sample too', () => {
    expect(run('const a = in[0] * 0.5;\nlet b = a;\nb = b + a;\nconst c = b - 1;\nout[0] = c;')).toEqual([
      Array.from(left, (sample) => sample * 0.5 + sample * 0.5 - 1),
    ])
  })

  test('gives constants the value they would have when computed on every sample', () => {
    const expressions = ['-0', '1 / -0', '0 / 0', '0.1 + 0.2', '1 / 3 * 3 - 1', '-1 * 0', '1e308 * 10', '5e-324 / 2']
    for (const expression of expressions) {
      const computed = run(`out[0] = ${expression};`)
      expect(run(`const a = ${expression}; out[0] = a;`)).toEqual(computed)
      expect(run(`const a = ${expression}; const b = -a; out[0] = -b;`)).toEqual(computed)
    }
    expect(run('const a = -0; out[0] = a; out[1] = 1 / a;')).toEqual([constant(-0), constant(-Infinity)])
    expect(run('const a = 0.5; const b = a / 2; out[0] = in[0] * b;')).toEqual([
      Array.from(left, (sample) => sample * 0.25),
    ])
  })

  test('knows pi and the sample rate it runs at', () => {
    const source = 'const w = 2 * pi * 1000 / samplerate; out[0] = pi; out[1] = samplerate; out[2] = in[0] * w;'
    for (const sampleRate of [44100, 48000]) {
      const w = (2 * Math.PI * 1000) / sampleRate
      expect(run(source, sampleRate)).toEqual([
        constant(Math.PI),
        constant(sampleRate),
        Array.from(left, (sample) => sample * w),
      ])
    }
  })

  test('can have many variables', () => {
    const declarations = Array.from({ length: 9999 }, (_, i) => `let a${i + 1} = a${i} + 1;\n`)
    expect(run(`let a0 = 1;\n${declarations.join('')}out[0] = a9999;`)).toEqual([constant(10000)])
  })

  test('routes channels', () => {
    expect(run('out[0] = in[1];\nout[1] = in[0];')).toEqual([Array.from(right), Array.from(left)])
  })

  test('routes channels given by constants', () => {
    expect(run('const LEFT = 0;\nconst RIGHT = LEFT + 1;\nout[LEFT] = in[RIGHT];\nout[RIGHT] = in[RIGHT - 1];')).toEqual([
      Array.from(right),
      Array.from(left),
    ])
    expect(run('out[-0] = in[4 / 2 - 1];')).toEqual([Array.from(right)])
  })

  test('plays the last value assigned to an output', () => {
    expect(run('out[0] = in[0]; out[0] = 0.25;')).toEqual([constant(0.25)])
  })

  test('is silent where nothing is assigned', () => {
    expect(run('out[2] = 1;')).toEqual([silence, silence, constant(1)])
    expect(run('')).toEqual([])
    expect(run('// nothing')).toEqual([])
  })

  test('can be deeply nested', () => {
    expect(run(`out[0] = ${'('.repeat(999)}1${')'.repeat(999)};`)).toEqual([constant(1)])
    expect(run(`out[0] = ${'-'.repeat(999)}1;`)).toEqual([constant(-1)])
    expect(run(`const a = ${'-('.repeat(500)}1${')'.repeat(500)}; out[a] = a;`)).toEqual([silence, constant(1)])
    expect(run(`out[${'('.repeat(999)}0${')'.repeat(999)}] = 1;`)).toEqual([constant(1)])
    expect(run(`out[0] = ${'1+('.repeat(499)}1${')'.repeat(499)};`)).toEqual([constant(500)])
  })

  test('can be long', () => {
    const product = `1${' * 1'.repeat(999)}`
    expect(run(`out[0] = ${product};\n`.repeat(200))).toEqual([constant(1)])
  })
})

test('a warning does not keep a patch from compiling', () => {
  const source = 'let a = 1;\nout[0] = 1;'
  const { patch, diagnostics } = compile(source)
  expect(WebAssembly.validate(patch!.bytes)).toBe(true)
  expect(describeDiagnostics(source, diagnostics)).toEqual(['warning 1:5 [a] "a" is never read'])
})

describe('errors', () => {
  test.each([
    ['out[0] = in[0] ? 1', ['error 1:16 [?] Unexpected character "?"']],
    ['out[0] = gain', ['error 1:14 [] Expected ";" at the end of the statement']],
    ['out[0] = 1;\nout[1] = gain;', ['error 2:10 [gain] Unknown name "gain"']],
  ])('%j gives no patch and only the errors of the first stage with any', (source, errors) => {
    const { patch, diagnostics } = compile(source)
    expect(patch).toBeNull()
    expect(describeDiagnostics(source, diagnostics)).toEqual(errors)
  })

  test('never throw, however deep the nesting of brackets', () => {
    const nested = (depth: number) => `out[0] = ${'in['.repeat(depth)}0${']'.repeat(depth)};`
    const tooDeep = 'Statement has more than 1000 operators, parentheses and brackets'
    const notConstant = 'A channel has to be constant, so it cannot depend on inputs, "samplerate" or "let" variables'
    expect(compile(nested(999)).diagnostics.map(({ message }) => message)).toEqual([notConstant])
    expect(compile(nested(100000)).diagnostics.map(({ message }) => message)).toEqual([tooDeep])
  })

  test('never throw, whatever the source', () => {
    const pieces = ['out', 'in', '[', ']', '0', '31', '1e999', '=', '*', '+', '-', '/', '(', ')', ',', 'let', 'const', 'a', 'pi', 'samplerate', ';', '\n', '//', '\ud800', '🎵', ' ']
    let seed = 1
    for (let i = 0; i < 20000; i++) {
      let source = ''
      for (let length = i % 12; length > 0; length--) {
        seed = (seed * 48271) % 2147483647
        source += pieces[seed % pieces.length]
      }
      const { patch, diagnostics } = compile(source)
      if (patch) expect(WebAssembly.validate(patch.bytes)).toBe(true)
      else expect(diagnostics.length).toBeGreaterThan(0)
    }
  })
})
