import { countFiles } from '../runtime/abi'
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { createFileMemory } from '../engine/file-memory'
import { WasmPatch } from '../engine/patch'
import { Transport } from '../engine/transport'
import { standardLibs } from '../libs'
import { standardMachines } from '../machines'
import { pickParams } from '../machines/pick-params'
import type { ParamInfo } from '../runtime/abi'
import { check } from './checker'
import type { Diagnostic } from './diagnostics'
import type { IrPatch, IrStatement } from './ir'
import { tokenize } from './lexer'
import { moveToBlockBody } from './once-per-block'
import { parse } from './parser'
import { describeDiagnostics } from './test-utils'
import { generateWasm } from './wasm-backend'

const blockSize = 128

/** For patches with audio files. */
const noiseFile = { left: Float32Array.from({ length: 5000 }, (_, i) => Math.sin(i ** 1.7)), right: Float32Array.from({ length: 5000 }, (_, i) => Math.cos(i ** 1.6)) }

/** What the checker makes of a patch, before anything is moved. */
function translate(source: string): { ir: IrPatch; params: ParamInfo[] } {
  const diagnostics: Diagnostic[] = []
  const parseCode = (code: string) => ({ source: code, key: 0, program: parse(tokenize(code, diagnostics), diagnostics), diagnostics, isStandard: true })
  // Each only once, as in `compile`, because the checker goes through the code again for each new object.
  const libs = new Map(Array.from(standardLibs, ([name, code]) => [name, { ...parseCode(code), name }]))
  const { ir, params } = check(parse(tokenize(source, diagnostics), diagnostics), diagnostics, {
    findLib: (name) => libs.get(name) ?? null,
    findMachine: (name) => (standardMachines.has(name) ? parseCode(standardMachines.get(name)!.code) : null),
  })
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  return { ir, params }
}

/** Plays a patch while the params, the tempo and the input change, and returns all outputs. */
function play(ir: IrPatch, params: ParamInfo[], blocks: number): Float64Array {
  const { channels } = ir
  const transport = new Transport(48000)
  const fileCount = countFiles(params)
  const files = createFileMemory(Array.from({ length: fileCount }, () => noiseFile))
  const instance = new WasmPatch({ module: new WebAssembly.Module(generateWasm(ir)), channels, fileCount, files }, 48000, blockSize, [], transport)
  const samples = new Float64Array(blocks * channels.outputs * blockSize)
  for (let block = 0; block < blocks; block++) {
    const start = block * blockSize
    if (block % 50 === 0) transport.set({ tempo: 100 + block, isPlaying: true }, start)
    if (block % 20 === 19) for (const [id, value] of pickParams(params, block)) instance.setParam(id, value)
    transport.moveTo(start)
    const input = Array.from({ length: channels.inputs }, (_, channel) => Float32Array.from({ length: blockSize }, (_, i) => Math.sin((start + i) ** 1.5 * 0.001 + channel) * (block % 40 < 20 ? 0.8 : 0.05)))
    instance.process(input).forEach((output, channel) => samples.set(output, (block * channels.outputs + channel) * blockSize))
  }
  return samples
}

function expectSameResult(source: string, blocks = 100): IrPatch {
  const { ir, params } = translate(source)
  const moved = moveToBlockBody(ir)
  const [expected, result] = [play(ir, params, blocks), play(moved, params, blocks)]
  // Tells -0 from 0, and equals NaN with NaN. Only the first difference, because there can be many.
  const different = result.findIndex((sample, i) => !Object.is(sample, expected[i]))
  expect(different).toBe(-1)
  return moved
}

const kinds = (statements: IrStatement[]) => statements.map(({ kind }) => kind)

const params = 'const a = createParam(0, 1, 0.3); const b = createParam(1, 9, 2);\n'

describe('what only depends on params is computed once per block', () => {
  test('in a part of an expression', () => {
    const { blockBody, body } = expectSameResult(`${params}out[0] = in[0] * pow(a, b);`)
    expect(blockBody.length).toBeGreaterThan(0)
    expect(kinds(body)).toEqual(['setOutput'])
  })

  test('with the tempo, but not with the beats', () => {
    expect(expectSameResult('out[0] = in[0] * sin(tempo);').blockBody.length).toBeGreaterThan(0)
    expect(expectSameResult('out[0] = in[0] * sin(beats);').blockBody).toEqual([])
  })

  test('not for a signal or a state', () => {
    expect(expectSameResult('out[0] = sin(in[0]);').blockBody).toEqual([])
    expect(expectSameResult('const z = createZbuf(); z.write(z.read() + 0.01); out[0] = sin(z.read());').blockBody).toEqual([])
  })

  test('not for a few cheap operations', () => {
    expect(expectSameResult(`${params}out[0] = in[0] * (a + b);`).blockBody).toEqual([])
  })

  test('for the items of a param table, but not of one that a patch writes', () => {
    const { blockBody } = expectSameResult(`const b = createParam(0, 3, 1); const t = createParamTable(4, 0, 1, 0.5); out[0] = in[0] * exp(t.read(b));`)
    expect(blockBody.length).toBeGreaterThan(0)
    // Computing the index moves, but reading the item does not.
    const written = expectSameResult('const t = createTable(4); t.write(0, in[0]); out[0] = exp(t.read(0));')
    expect(JSON.stringify(written.blockBody)).not.toContain('readTable')
    expect(JSON.stringify(written.body)).toContain('readTable')
  })
})

describe('gives the same result for a variable', () => {
  test('that changes between two uses', () => {
    expectSameResult(`${params}let x = exp(a); out[0] = in[0] * x; x = pow(x, b); out[1] = in[0] * x; x *= sin(b); out[2] = in[0] + x;`)
  })

  test('that a param assigns in a branch', () => {
    const { body } = expectSameResult(`${params}let x = exp(a); if (b > 4) x = sin(x * b); else if (b > 2) x *= 3; out[0] = in[0] * x;`)
    expect(kinds(body)).toEqual(['setOutput'])
  })

  test('that a signal assigns in a branch', () => {
    expectSameResult(`${params}let x = exp(a); if (in[0] > 0) { x = sin(b * 5); out[1] = x; } out[0] = x;`)
  })

  test('that the steps of an oversample assign', () => {
    expectSameResult(`${params}let x = exp(a); let y = 0; oversample (4) { x = x * pow(a, b); y = tanh(in[0] * x + exp(b / 9)); } out[0] = y;`)
  })
})

test('a branch that a param turns off leaves nothing behind, and one that a signal turns off still works', () => {
  expectSameResult(`${params}if (a > 0.5) { const z = createZbuf(); z.write(z.read() * pow(a, b) + in[0]); out[0] = z.read(); }`)
  expectSameResult(`${params}if (in[0] > 0.2) { out[0] = in[0] * pow(a, b); } else { out[0] = log(b) * in[0]; }`)
})

test.each(Array.from(standardMachines, ([name, { code }]) => [name, code] as const))('the machine %s sounds the same', (_, code) => {
  expectSameResult(code)
})

const recipes = (await Bun.file(join(import.meta.dir, '../docs/recipes.md')).text()).split(/^### /m).slice(1)

test.each(recipes.map((recipe) => [recipe.split('\n')[0]!, /^```c\n([^]*?)^```$/m.exec(recipe)![1]!] as const))('the recipe "%s" sounds the same', (_, code) => {
  expectSameResult(code)
})
