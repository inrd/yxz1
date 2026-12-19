import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { compile } from './compile'
import { describeDiagnostics } from './test-utils'

const blockSize = 128
const left = Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i))
const right = Float32Array.from({ length: blockSize }, (_, i) => Math.cos(i))
const silence = new Float64Array(blockSize)

/** Compiles the source and runs it for one block. */
function run(source: string): readonly Float64Array[] {
  const { patch, diagnostics } = compile(source)
  expect(diagnostics).toEqual([])
  expect(WebAssembly.validate(patch!.bytes)).toBe(true)
  const module = new WebAssembly.Module(patch!.bytes)
  return new WasmPatch({ module, channels: patch!.channels }, 48000, blockSize).process([left, right])
}

const constant = (value: number) => new Float64Array(blockSize).fill(value)

describe('a compiled patch', () => {
  test('multiplies in f64', () => {
    expect(run('out[0] = in[0] * 0.1;')).toEqual([Float64Array.from(left, (sample) => sample * 0.1)])
    expect(run('out[0] = in[0] * in[1] * 3;')).toEqual([
      Float64Array.from(left, (sample, i) => sample * right[i]! * 3),
    ])
  })

  test('routes channels', () => {
    expect(run('out[0] = in[1];\nout[1] = in[0];')).toEqual([Float64Array.from(right), Float64Array.from(left)])
  })

  test('plays the last value assigned to an output', () => {
    expect(run('out[0] = in[0]; out[0] = 0.25;')).toEqual([constant(0.25)])
  })

  test('is silent where nothing is assigned', () => {
    expect(run('out[2] = 1;')).toEqual([silence, silence, constant(1)])
    expect(run('')).toEqual([])
    expect(run('// nothing')).toEqual([])
  })

  test('can be long', () => {
    const product = `1${' * 1'.repeat(1000)}`
    expect(run(`out[0] = ${product};\n`.repeat(200))).toEqual([constant(1)])
  })
})

describe('errors', () => {
  test.each([
    ['out[0] = in[0] + 1', ['error 1:16 [+] Unexpected character "+"']],
    ['out[0] = gain', ['error 1:14 [] Expected ";" at the end of the statement']],
    ['out[0] = 1;\nout[1] = gain;', ['error 2:10 [gain] Unknown name "gain"']],
  ])('%j gives no patch and only the errors of the first stage with any', (source, errors) => {
    const { patch, diagnostics } = compile(source)
    expect(patch).toBeNull()
    expect(describeDiagnostics(source, diagnostics)).toEqual(errors)
  })

  test('never throw, whatever the source', () => {
    const pieces = ['out', 'in', '[', ']', '0', '31', '1e999', '=', '*', ';', '\n', '//', '\ud800', '🎵', ' ']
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
