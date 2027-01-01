import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { createScopeBuffer, ScopeReader } from '../engine/scope-buffer'
import { maxScopes } from '../runtime/abi'
import { compile } from './compile'
import { blockSize, check, describeDiagnostics, play, start } from './test-utils'

/** A patch with what its scopes are given, one list for each signal. Its first input counts the samples. */
function prepare(source: string, machines: Record<string, string> = {}) {
  const { patch, diagnostics } = compile(source, undefined, { machines: new Map(Object.entries(machines)) })
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { bytes, channels, params } = patch!
  const buffer = createScopeBuffer(channels.scopes ?? 0)
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels }, 48000, blockSize, [], null, buffer)
  const reader = new ScopeReader(buffer)
  let count = 0
  const run = (blocks = 1) => {
    for (let i = 0; i < blocks; i++) instance.process([Float32Array.from({ length: blockSize }, () => count++)])
    return Array.from({ length: channels.scopes ?? 0 }, (_, signal) => {
      const samples = new Float32Array(blocks * blockSize)
      reader.readSamples(signal, reader.position, samples)
      return Array.from(samples)
    })
  }
  return { instance, params, channels, run }
}

const counting = Array.from({ length: blockSize }, (_, i) => i)

describe('what a scope is given', () => {
  test('arrives sample by sample, one or two signals', () => {
    const { run, params, channels } = prepare('const a = createScope(); const b = createScope({ seconds: 2, min: -1, max: 1 }); b.write(in[0] * 2, 7); a.write(in[0]); out[0] = 0;')
    expect(channels).toEqual({ inputs: 1, outputs: 1, scopes: 3 })
    expect(params).toEqual([
      { isScope: true, name: 'a', channel: 0, signals: 1, show: 'wave', seconds: 0.05, range: null },
      { isScope: true, name: 'b', channel: 1, signals: 2, show: 'wave', seconds: 2, range: { min: -1, max: 1 } },
    ])
    expect(run()).toEqual([counting, counting.map((i) => i * 2), counting.map(() => 7)])
  })

  test.each(['wave', 'spectrum', 'spectrogram'])('can be shown as a %s at first, which changes nothing else', (show) => {
    const { run, params } = prepare(`const a = createScope({ show: '${show}', seconds: 4 }); a.write(in[0]);`)
    expect(params).toMatchObject([{ show, seconds: 4, range: null }])
    expect(run()).toEqual([counting])
  })

  test('comes behind the outputs and those of "cv"', () => {
    const { run, instance, channels } = prepare('const a = createScope(); a.write(3); out.a = 0; out.b = 1; cv.c = 2;')
    expect(channels).toMatchObject({ outputs: 2, cv: 1, scopes: 1 })
    expect(run()[0]![5]).toBe(3)
    expect(instance.process([]).map((channel) => channel[0])).toEqual([0, 1])
  })

  test('stays while a branch does not run', () => {
    const { run } = prepare('const a = createScope(); if (wrap(in[0], 0, 4) == 1) a.write(in[0]); out[0] = 0;')
    expect(run()[0]).toEqual(counting.map((i) => (i === 0 ? 0 : Math.floor((i - 1) / 4) * 4 + 1)))
    // Also over the edge of a block.
    expect(run()[0]![0]).toBe(125)
  })

  test('can come from either branch', () => {
    const { run } = prepare('const a = createScope(); if (in[0] < 64) a.write(1); else a.write(2, 3); out[0] = 0;')
    const [first, second] = run()
    expect(first).toEqual(counting.map((i) => (i < 64 ? 1 : 2)))
    expect(second).toEqual(counting.map((i) => (i < 64 ? 0 : 3)))
  })

  test('can come from a function, which gets the scope', () => {
    const { run } = prepare('const a = createScope(); const b = createScope(); fn show(s, x) { s.write(x, -x); } show(a, in[0]); show(b, 5); out[0] = 0;')
    expect(run().map((signal) => signal[9])).toEqual([9, -9, 5, -5])
  })

  test('is the last step of an oversample', () => {
    const { run } = prepare('const a = createScope(); oversample (4) { const z = createZbuf(0); z.write(z.read() + 1); a.write(z.read()); out[0] = 0; }')
    expect(run()[0]!.slice(0, 3)).toEqual([3, 7, 11])
  })
})

describe('machines', () => {
  const Meter = 'const view = createScope({ seconds: 1 }); view.write(in[0]); out[0] = in[0];'

  test('have a scope for each instance, also of a machine in a machine', () => {
    const { run, params } = prepare("const a = useMachine('Outer'); const b = useMachine('Meter'); out[0] = a(in[0]) + b(in[0] * 3);", {
      Meter,
      Outer: "const own = createScope(); const m = useMachine('Meter'); own.write(1); out[0] = m(in[0] * 2);",
    })
    const [index, names] = [10, params.map(({ name }) => name)]
    expect([...names].sort()).toEqual(['a.m.view', 'a.own', 'b.view'])
    const signals = run()
    const byName = Object.fromEntries(params.map((param) => [param.name, param.isScope && signals[param.channel]![index]]))
    expect(byName).toEqual({ 'a.m.view': 20, 'a.own': 1, 'b.view': 30 })
  })

  test('keep the last value in a branch that does not run', () => {
    const { run } = prepare("const m = useMachine('Meter'); let y = 0; if (in[0] < 10) y = m(in[0] + 1); out[0] = y;", { Meter })
    expect(run()[0]).toEqual(counting.map((i) => Math.min(i, 9) + 1))
  })

  test('can be called as a statement, also without outputs or with the scope in a machine that it uses', () => {
    const machines = { Meter, Show: 'const view = createScope(); view.write(in.a);', Outer: "const m = useMachine('Meter'); out[0] = m(in[0] * 2);", Silent: "const s = useMachine('Show'); s({ a: in[0] * 3 });" }
    expect(prepare("const m = useMachine('Meter'); m(in[0]); out[0] = 0;", machines).run()).toEqual([counting])
    expect(prepare("const m = useMachine('Show'); m({ a: in[0] }); out[0] = 0;", machines).run()).toEqual([counting])
    expect(prepare("const m = useMachine('Outer'); m(in[0]); out[0] = 0;", machines).run()).toEqual([counting.map((i) => i * 2)])
    expect(prepare("const m = useMachine('Silent'); m(in[0]); out[0] = 0;", machines).run()).toEqual([counting.map((i) => i * 3)])
  })

  test('keep the last value as a statement in a branch that does not run', () => {
    const { run } = prepare("const m = useMachine('Meter'); if (in[0] < 10) m(in[0] + 1); out[0] = 0;", { Meter })
    expect(run()[0]).toEqual(counting.map((i) => Math.min(i, 9) + 1))
  })
})

describe('the sound', () => {
  test.each([
    'const z = createZbuf(0); const y = z.read() * 0.9 + in[0] * 0.1; z.write(y); out[0] = tanh(y * 3); out[1] = noise();',
    'const d = createDelay(100); d.write(in[0]); let y = 0; if (in[0] > 0) y = d.read(50); out.a = y; cv.c = y;',
  ])('stays the same to the bit: %s', (source) => {
    const scoped = `const s = createScope(); const t = createScope(); ${source} s.write(in[0] / 0, y); if (in[0] > 0.1) t.write(sqrt(-1));`
    expect(play(scoped)).toEqual(play(source))
  })
})

test('a reset clears what a branch kept', () => {
  const { run, instance } = prepare('const a = createScope(); if (in[0] == 3) a.write(9); out[0] = 0;')
  expect(run()[0]!.at(-1)).toBe(9)
  instance.reset()
  expect(run()[0]!.at(-1)).toBe(0)
})

test('a patch can be nothing but a scope', () => {
  expect(start('const a = createScope(); a.write(in[0]);').channels).toEqual({ inputs: 1, outputs: 0, scopes: 1 })
})

describe('messages', () => {
  const view = 'const v = createScope(); '
  test.each([
    [`${view}out[0] = 0;`, 'warning 1:7 [v] "v" is never written, so it shows nothing'],
    ['const v = createScope(3); v.write(1);', 'error 1:23 [3] The options of "createScope" have to be in braces, as in "{ seconds: 2 }"'],
    ['const v = createScope({ seconds: 11 }); v.write(1);', 'error 1:34 [11] A scope can show from 0.02 to 10 seconds, not 11'],
    ['const v = createScope({ min: 0 }); v.write(1);', 'error 1:23 [{ min: 0 }] The range of a scope needs both "min" and "max", as in "{ min: 0, max: 1 }". Without them, it follows the signal'],
    ['const v = createScope({ min: 1, max: 1 }); v.write(1);', 'error 1:30 [1, max: 1] The minimum of a scope has to be less than its maximum, but 1 is not less than 1'],
    ["const v = createScope({ show: 'fft' }); v.write(1);", `error 1:31 ['fft'] The option "show" of "createScope" has to be 'wave', 'spectrum' or 'spectrogram', not 'fft'`],
    ['const v = createScope({ show: 1 }); v.write(1);', `error 1:31 [1] The option "show" of "createScope" has to be 'wave', 'spectrum' or 'spectrogram', not a number`],
    ["const m = createParam({ choices: ['wave', 'spectrum'] }); const v = createScope({ show: m }); v.write(m == 'wave');", `error 1:89 [m] The option "show" of "createScope" has to be 'wave', 'spectrum' or 'spectrogram', not a param with choices`],
    [`${view}v.write();`, 'error 1:26 [v.write()] "v.write" takes one or two signals, as in "v.write(in[0]);"'],
    [`${view}v.write(1, 2, 3);`, 'error 1:26 [v.write(1, 2, 3)] "v.write" takes one or two signals, as in "v.write(in[0]);"'],
    [`${view}v.write(1); v.write(2);`, 'error 1:38 [v.write(2)] "v" is already written, and a scope can only be written once'],
    [`${view}for (let i = 0; i < 2; i++) v.write(i);`, 'error 1:54 [v.write(i)] "v" is written in every pass of the loop, but a scope can only be written once'],
    [`${view}v.write(1); out[0] = v.read();`, 'error 1:49 [read] Unknown method "read". A scope only has "write"'],
    [`${view}v.write(1); out[0] = v;`, 'error 1:47 [v] "v" is a scope, not a number. It only shows what is written to it, as in "v.write(in[0]);"'],
    [`${view}out[0] = v.write(1);`, 'error 1:35 [v.write(1)] "v.write" gives no value, so it has to be a statement of its own'],
    [`${view}v = 1;`, 'error 1:26 [v] "v" is a scope, so it cannot be assigned, only written, as in "v.write(in[0]);"'],
    [`${view}v.write(1); const l = [v];`, 'error 1:49 [v] "v" is a scope, which can only be written, or passed to a function as an argument of its own'],
    ['if (in[0] > 0) { const v = createScope(); v.write(1); }', 'error 1:28 [createScope()] A branch of an "if" cannot create a scope. Create it above the "if", which can then write it'],
    ['fn f() { const v = createScope(); v.write(1); } f();', 'error 1:20 [createScope()] A function cannot create a scope. Create it above "f", and pass it in as an argument'],
  ])('%s', (source, message) => {
    expect(check(source)).toEqual([message])
  })

  test('there can only be so many', () => {
    const create = (count: number) => Array.from({ length: count }, (_, i) => `const s${i} = createScope(); s${i}.write(i${i});`.replace(`i${i})`, `${i})`)).join(' ')
    expect(check(create(maxScopes))).toEqual([])
    expect(check(create(maxScopes + 1))[0]).toContain('A patch can have up to 32 scopes, those of its machines included, and this is one more')
  })

})
