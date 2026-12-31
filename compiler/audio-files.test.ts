import { describe, expect, test } from 'bun:test'
import type { AudioFileData } from '../engine/file-memory'
import { compile } from './compile'
import { blockSize, check, start } from './test-utils'

const ramp: AudioFileData = { left: Float32Array.of(1, 2, 3, 4), right: Float32Array.of(10, 20, 30, 40) }
const short: AudioFileData = { left: Float32Array.of(0.5, 0.25), right: Float32Array.of(0.5, 0.25) }

/** Counts the samples in "n", from 0. */
const counter = 'const c = createZbuf(); c.write(c.read() + 1); const n = c.read();'

/** The first samples of the outputs. */
const compute = (source: string, files: readonly (AudioFileData | null)[], count = 1) =>
  start(source, null, files).play(Math.ceil(count / blockSize)).map((output) => output.slice(0, count))

describe('reading', () => {
  test('gives the samples of both sides', () => {
    expect(compute(`const f = createAudioFile(); ${counter} out[0] = f[0].read(n); out[1] = f[1].read(n);`, [ramp], 6)).toEqual([
      [1, 2, 3, 4, 1, 2],
      [10, 20, 30, 40, 10, 20],
    ])
  })

  test.each([
    ["{ ends: 'clamp' }", 6, 4],
    ["{ ends: 'clamp' }", -6, 1],
    ["{ ends: 'wrap' }", -1, 4],
    ['', 1.5, 2.5],
    ['', 3.5, 2.5],
    ["{ ends: 'clamp' }", 3.5, 4],
    ['', 0 / 0, 1],
  ])('with %s at %p', (options, position, expected) => {
    const source = `const f = createAudioFile(${options}); let p = ${Number.isNaN(position) ? '0 / 0' : position}; out[0] = f[0].read(p); out[1] = f[1].read(p);`
    expect(compute(source, [ramp])).toEqual([[expected], [expected * 10]])
  })

  test('picks the side with an index that changes', () => {
    expect(compute(`const f = createAudioFile(); ${counter} out[0] = f[n].read(n); out[1] = f[1].length;`, [ramp], 4)).toEqual([[1, 20, 3, 40], [4, 4, 4, 4]])
  })

  test('keeps several files apart, with lengths of their own', () => {
    const source = `const a = createAudioFile(); const b = createAudioFile(); ${counter} out[0] = a[1].read(n); out[1] = b[0].read(n); out[2] = b[1].length;`
    expect(compute(source, [ramp, short], 3)).toEqual([[10, 20, 30], [0.5, 0.25, 0.5], [2, 2, 2]])
  })

  test('is silent without a file', () => {
    for (const files of [[], [null]]) expect(compute(`const f = createAudioFile(); out[0] = f[0].read(5) + f[1].read(0.5); out[1] = f[0].length;`, files)).toEqual([[0], [1]])
  })

  test('works in functions, branches, "oversample" and machines', () => {
    const source = `const f = createAudioFile(); ${counter}
      fn play(sides, i) { return sides[0].read(i) + sides[1].read(i); }
      let sum = 0;
      if (n > 0) sum = play(f, n);
      out[0] = sum;
      let last = 0;
      oversample (2) { last = f[0].read(2); }
      out[1] = last;`
    expect(compute(source, [ramp], 2)[0]).toEqual([0, 22])
    const machines = new Map([['Player', 'const f = createAudioFile(); out[0] = f[1].read(2);']])
    const { patch } = compile("const p = useMachine('Player'); out[0] = p();", new Map(), { machines })
    expect(patch!.params).toEqual([{ isFile: true, name: 'p.f', file: 0 }])
  })
})

test('the memory of the patch works next to that of the files', () => {
  const source = `const f = createAudioFile(); const gain = createParam(0, 1, 1); const steps = createParamTable(4, 0, 9, 3);
    const d = createDelay(3); const t = createTable([7, 8]); const z = createZbuf(5); ${counter}
    d.write(n); t.write(1, n); z.write(n);
    out[0] = d.read(2); out[1] = t.read(1); out[2] = z.read(); out[3] = steps.read(0) * gain; out[4] = f[0].read(n);`
  const { instance, play } = start(source, null, [ramp])
  const first = play(1).map((output) => output.slice(0, 4))
  expect(first).toEqual([[0, 0, 0, 1], [0, 1, 2, 3], [5, 0, 1, 2], [3, 3, 3, 3], [1, 2, 3, 4]])
  instance.reset()
  // The file is still there after a reset.
  expect(play(1).map((output) => output.slice(0, 4))).toEqual(first)
})

test('the length can be that of a table or a delay', () => {
  expect(compute(`const f = createAudioFile(); const t = createTable(f[0].length); t.write(0, f[1].read(1)); out[0] = t.length; out[1] = t.read(0);`, [ramp])).toEqual([[4], [20]])
})

test('is a param without an id', () => {
  const { patch } = compile('const a = createParam(0, 1, 0); const f = createAudioFile(); const b = createParam(0, 1, 0); out[0] = f[0].read(a + b);')
  expect(patch!.params.map((param) => ('id' in param ? param.id : param))).toEqual([0, { isFile: true, name: 'f', file: 0 }, 1])
})

test('a patch without files imports nothing', () => {
  expect(WebAssembly.Module.imports(new WebAssembly.Module(compile('out[0] = in[0];').patch!.bytes))).toEqual([])
})

describe('mistakes', () => {
  test.each([
    ['const f = createAudioFile(1); out[0] = f[0].read(0);', 'error 1:27 [1] The options of "createAudioFile" have to be in braces, as in "{ ends: \'clamp\' }"'],
    ['const f = createAudioFile({}, 2); out[0] = f[0].read(0);', 'error 1:11 [createAudioFile({}, 2)] "createAudioFile" takes only options, as in "const kick = createAudioFile();" or "createAudioFile({ ends: \'clamp\' })"'],
    ["const f = createAudioFile({ ends: 'stop' }); out[0] = f[0].read(0);", 'error 1:35 [\'stop\'] The option "ends" of "createAudioFile" has to be \'wrap\' or \'clamp\', not \'stop\''],
    ["const f = createAudioFile({ end: 'clamp' }); out[0] = f[0].read(0);", 'error 1:29 [end] "createAudioFile" has no option "end". It has "ends"'],
    ['const f = createAudioFile(); out[0] = f.read(0);', 'error 1:41 [read] "f" is a list of tables, so it has no "read". Read one of its items, as in "f[0].read(0)"'],
    ['const f = createAudioFile(); f[0].write(0, 1); out[0] = f[0].read(0);', 'error 1:30 [f[0].write(0, 1)] "f[0]" is from an audio file, which can only be picked on the page, so a patch cannot write to it'],
    ['const f = createAudioFile(); f.write(0, 1); out[0] = f[0].read(0);', 'error 1:32 [write] "f" is from an audio file, which can only be picked on the page, so a patch cannot write to it'],
    ['const f = createAudioFile(); f = 1; out[0] = f[0].read(0);', 'error 1:30 [f] "f" is from an audio file, which can only be picked on the page, so a patch cannot write to it'],
    ['const f = createAudioFile(); f[0] = 1; out[0] = f[0].read(0);', 'error 1:30 [f[0]] "f" is from an audio file, which can only be picked on the page, so a patch cannot write to it'],
    ['const f = createAudioFile(); out[0] = f[2].read(0);', 'error 1:41 [2] "f" has 2 items, so the index has to be a whole number from 0 to 1, not 2'],
    ['const f = createAudioFile(); f[0].show(0); out[0] = f[0].read(0);', 'error 1:35 [show] Unknown method "show". A table from an audio file has "read"'],
    ['const f = createAudioFile(); out[0] = 0;', 'warning 1:7 [f] "f" is never read'],
    ['const f = createAudioFile(); fn put(t) { t.write(0, 1); } put(f[0]); out[0] = f[0].read(0);', 'error 1:59 [put(f[0])] This call does not fit "put". "t" is from an audio file, which can only be picked on the page, so a patch cannot write to it'],
    ['let f = createAudioFile(); out[0] = f[0].read(0);', null],
    ['fn a() { const f = createAudioFile(); return f[0].read(0); } out[0] = a();', 'error 1:20 [createAudioFile()] A function cannot create an audio file. Create it above "a", and pass it in as an argument'],
    ['out[0] = createAudioFile();', 'error 1:10 [createAudioFile()] "createAudioFile" has to be the whole value of a declaration, as in "const kick = createAudioFile();"'],
    ['const f = createAudioFile(); let s = 0; for (let i = 0; i < f[0].length; i++) s += 1; out[0] = s;', 'error 1:61 [f[0].length] How often a loop repeats has to be known while compiling, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
  ])('%s', (source, message) => {
    expect(check(source)).toEqual(message === null ? [] : [message])
  })

  test('a call of a machine cannot set one', () => {
    const machines = new Map([['Player', 'const f = createAudioFile(); out[0] = f[1].read(2);']])
    const { diagnostics } = compile("const p = useMachine('Player'); out[0] = p({ f: 1 });", new Map(), { machines })
    expect(diagnostics.map(({ message }) => message)).toEqual(['"f" of "p" is an audio file, which can only be set on the page'])
  })
})
