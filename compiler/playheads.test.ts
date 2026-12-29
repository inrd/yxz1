import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { createScopeBuffer, ScopeReader } from '../engine/scope-buffer'
import { compile } from './compile'
import { blockSize, check, describeDiagnostics } from './test-utils'

/** A patch with the playheads after each block. Its first input counts the samples. */
function prepare(source: string, machines: Record<string, string> = {}) {
  const { patch, diagnostics } = compile(source, undefined, { machines: new Map(Object.entries(machines)) })
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { bytes, channels, params } = patch!
  const buffer = createScopeBuffer(channels.scopes ?? 0, channels.playheads)
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels }, 48000, blockSize, [], null, buffer)
  const reader = new ScopeReader(buffer)
  let count = 0
  const read = () => Array.from({ length: channels.playheads ?? 0 }, (_, i) => reader.readPlayhead(i))
  const run = () => {
    instance.process([Float32Array.from({ length: blockSize }, () => count++)])
    return read()
  }
  const playheads = Object.fromEntries(params.flatMap((param) => (param.points || (param.items && !param.rows) ? [[param.name, param.playhead]] : [])))
  return { instance, channels, reader, read, run, playheads }
}

const table = 'const steps = createParamTable(4, 0, 1, 0.5);'

describe('what a param table shows', () => {
  test('is the item at the last sample of a block, and none before the first one', () => {
    const { channels, playheads, read, run } = prepare(`${table} steps.show(floor(in[0] / 128)); out[0] = steps.read(0);`)
    expect(channels).toEqual({ inputs: 1, outputs: 1, playheads: 1 })
    expect(playheads).toEqual({ steps: 0 })
    expect(read()).toEqual([-1])
    expect([run(), run(), run(), run(), run()]).toEqual([[0], [1], [2], [3], [0]])
  })

  test.each([
    ['1.9', 'wrap', 1], ['4', 'wrap', 0], ['-1', 'wrap', 3], ['7.5', 'wrap', 3],
    ['4', 'clamp', 3], ['-1', 'clamp', 0], ['2.9', 'clamp', 2],
    ['0 / in[1]', 'wrap', -1], ['1 / in[1]', 'wrap', -1], ['1 / in[1]', 'clamp', -1],
  ])('at the position %s with the ends "%s" is %d', (position, ends, expected) => {
    const { run } = prepare(`const steps = createParamTable(4, 0, 1, 0.5, { ends: '${ends}' }); steps.show(${position}); out[0] = steps.read(0) + 0 * in[0];`)
    expect(run()).toEqual([expected])
  })

  test('stays while a branch does not run, with none before it did', () => {
    const { run } = prepare(`${table} if (in[0] >= 128 && in[0] < 256) steps.show(2); out[0] = steps.read(0);`)
    expect([run(), run(), run()]).toEqual([[-1], [2], [2]])
  })

  test('starts over with a reset', () => {
    const { run, instance } = prepare(`${table} if (in[0] < 100) steps.show(2); out[0] = steps.read(0);`)
    expect(run()).toEqual([2])
    instance.reset()
    expect(run()).toEqual([-1])
  })

  test('comes behind the outputs, those of "cv" and the scopes, and changes none of them', () => {
    const code = (show: string) => `${table} const other = createParamTable(8, 0, 1, 0.25); const view = createScope(); view.write(in[0]); ${show} out.a = steps.read(1); cv.b = other.read(2);`
    const { run, instance, reader, channels, playheads } = prepare(code('other.show(5); steps.show(3);'))
    expect(channels).toEqual({ inputs: 1, outputs: 1, cv: 1, scopes: 1, playheads: 2 })
    expect(run()).toEqual([5, 3])
    expect(playheads).toEqual({ steps: 1, other: 0 })
    const samples = new Float32Array(blockSize)
    reader.readSamples(0, reader.position, samples)
    expect(Array.from(samples)).toEqual(Array.from({ length: blockSize }, (_, i) => i))
    expect(instance.process([])[0]![0]).toBe(0.5)
    expect(prepare(code('')).channels.playheads).toBeUndefined()
  })

  test('can be set by a function that is given the table, also one after an arrow', () => {
    const { run } = prepare(`fn play(row, i) { row.show(i); return row.read(i); } fn mark(row, i) => row.show(i); ${table} const other = createParamTable(4, 0, 1, 0); mark(other, 3); out[0] = play(steps, 1) + other.read(0) + 0 * in[0];`)
    expect(run()).toEqual([3, 1])
  })

  test('can be set in an oversample', () => {
    const { run } = prepare(`${table} let y = 0; oversample (2) { steps.show(2); y = steps.read(1); } out[0] = y + 0 * in[0];`)
    expect(run()).toEqual([2])
  })

  test('works in each instance of a machine', () => {
    const { run, playheads } = prepare("const m = useMachine('Row'); const n = useMachine('Row'); out[0] = m({ at: 1 }).x + n({ at: 2 }).x + 0 * in[0];", {
      Row: `${table} steps.show(in.at); cv.x = steps.read(0);`,
    })
    expect(run()).toEqual([1, 2])
    expect(playheads).toEqual({ 'm.steps': 0, 'n.steps': 1 })
  })
})

const curve = 'const shape = createParamCurve(-12, 12, [[0, 0], [0.5, 5], [1, 0]]);'

describe('what a param curve shows', () => {
  test('is the position at the last sample of a block, and none before the first one', () => {
    const { channels, playheads, read, run } = prepare(`${curve} shape.show((in[0] + 1) / 512); out[0] = shape.read(0);`)
    expect(channels).toEqual({ inputs: 1, outputs: 1, playheads: 1 })
    expect(playheads).toEqual({ shape: 0 })
    expect(read()).toEqual([-1])
    // From 1 on, the curve is over.
    expect([run(), run(), run(), run(), run()]).toEqual([[0.25], [0.5], [0.75], [-1], [-1]])
  })

  test.each([
    ['0', 0], ['-0.001', -1], ['0.999', Math.fround(0.999)], ['1', -1], ['1.5', -1],
    ['0 / in[1]', -1], ['1 / in[1]', -1], ['-1 / in[1]', -1],
  ])('at the position %s is %d', (position, expected) => {
    const { run } = prepare(`${curve} shape.show(${position}); out[0] = shape.read(0) + 0 * in[0];`)
    expect(run()).toEqual([expected])
  })

  test('stays while a branch does not run, and starts over with a reset', () => {
    const { run, read, instance } = prepare(`${curve} if (in[0] >= 128 && in[0] < 256) shape.show(0.5); out[0] = shape.read(0);`)
    expect([run(), run(), run()]).toEqual([[-1], [0.5], [0.5]])
    instance.reset()
    expect(run()).toEqual([-1])
    expect(read()).toEqual([-1])
  })

  test('stands next to those of tables, and changes no output', () => {
    const code = (show: string) => `${table} const first = createParam(0, 1, 0); ${curve} const other = createParamCurve(0, 1, [[0, 0.25], [1, 1]]); ${show} out[0] = shape.read(0.5) + other.read(first) + steps.read(0);`
    const { run, instance, playheads } = prepare(code('other.show(0.75); steps.show(3); shape.show(0.5);'))
    expect(run()).toEqual([0.75, 3, 0.5])
    expect(playheads).toEqual({ steps: 1, shape: 2, other: 0 })
    expect(instance.process([])[0]![0]).toBe(5.75)
    expect(prepare(code('')).channels.playheads).toBeUndefined()
  })

  test('can be set by a function that is given the curve, in an oversample, and in each instance of a machine', () => {
    expect(prepare(`fn mark(c, x) => c.show(x); fn play(c, x) { c.show(x); return c.read(x); } ${curve} const other = createParamCurve(0, 1, [[0, 0], [1, 1]]); mark(other, 0.25); out[0] = play(shape, 0.5) + other.read(0) + 0 * in[0];`).run()).toEqual([0.25, 0.5])
    expect(prepare(`${curve} let y = 0; oversample (2) { shape.show(0.5); y = shape.read(0); } out[0] = y + 0 * in[0];`).run()).toEqual([0.5])
    const { run, playheads } = prepare("const m = useMachine('Shape'); const n = useMachine('Shape'); out[0] = m({ at: 0.25 }).x + n({ at: 0.5 }).x + 0 * in[0];", {
      Shape: `${curve} shape.show(in.at); cv.x = shape.read(0);`,
    })
    expect(run()).toEqual([0.25, 0.5])
    expect(playheads).toEqual({ 'm.shape': 0, 'n.shape': 1 })
  })
})

describe('errors', () => {
  test.each([
    [`${table} steps.show(); out[0] = steps.read(0);`, '"steps.show" takes one value, the position of the item that plays, as in "steps.show(step);"'],
    [`${table} steps.show(1); steps.show(2); out[0] = steps.read(0);`, '"steps" already has a "show", and a param table can only have one'],
    [`${table} for (let i = 0; i < 2; i++) steps.show(i); out[0] = steps.read(0);`, '"steps" is shown in every pass of the loop, but a param table can only have one "show"'],
    [`${table} out[0] = steps.show(1);`, '"steps.show" gives no value, so it has to be a statement of its own'],
    ['const t = createTable(4); t.write(0, 1); t.show(1); out[0] = t.read(0);', 'Unknown method "show". A table has "read" and "write"'],
    ["const m = createParamMatrix(2, 2, 0, 1, 0); m.show(1); out[0] = m.read(0, 0);", 'Unknown method "show"'],
    [`${curve} shape.show(); out[0] = shape.read(0);`, '"shape.show" takes one value, the position from 0 to 1, as in "shape.show(position);"'],
    [`${curve} shape.show(0, 1); out[0] = shape.read(0);`, '"shape.show" takes one value, the position from 0 to 1'],
    [`${curve} shape.show(0); shape.show(1); out[0] = shape.read(0);`, '"shape" already has a "show", and a curve can only have one'],
    [`${curve} for (let i = 0; i < 2; i++) shape.show(i); out[0] = shape.read(0);`, '"shape" is shown in every pass of the loop, but a curve can only have one "show"'],
    [`${curve} out[0] = shape.show(1);`, '"shape.show" gives no value, so it has to be a statement of its own'],
    [`${curve} fn f(x) { shape.show(x); return x; } out[0] = f(shape.read(0));`, '"shape" is a curve outside of the function, which cannot use it. Pass it in as an argument instead'],
    [`${curve} fn f(c) => c.show(0); f(shape); out[0] = f(shape);`, 'gives no value'],
  ])('%s', (source, message) => {
    expect(check(source).map(String).join('\n') || JSON.stringify(check(source))).toContain(message)
  })

  test('a function that shows its argument takes no other table', () => {
    const { diagnostics } = compile('fn f(t) { t.show(1); return t.read(0); } const x = createTable(4, fn(i) => i); out[0] = f(x);')
    expect(diagnostics.map(({ message }) => message).join()).toContain('Unknown method "show"')
  })

  test.each([`${table} steps.show(1);`, `${curve} shape.show(0);`])('what is only shown is reported as never read: %s', (code) => {
    const { diagnostics } = compile(`${code} out[0] = 0;`)
    expect(diagnostics.map(({ message }) => message).join()).toContain('never read')
  })
})
