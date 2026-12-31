import { describe, expect, test } from 'bun:test'
import { createFileMemory, type AudioFileData } from '../engine/file-memory'
import { WasmPatch } from '../engine/patch'
import { createScopeBuffer, ScopeReader } from '../engine/scope-buffer'
import { compile } from './compile'
import { blockSize, check, start } from './test-utils'

const ramp: AudioFileData = { left: Float32Array.of(1, 2, 3, 4), right: Float32Array.of(10, 20, 30, 40) }
const short: AudioFileData = { left: Float32Array.of(0.5, 0.25), right: Float32Array.of(5, 6) }
const single: AudioFileData = { left: Float32Array.of(7), right: Float32Array.of(8) }

/** Counts the samples in "n", from 0. */
const counter = 'const c = createZbuf(); c.write(c.read() + 1); const n = c.read();'

const compute = (source: string, files: readonly (AudioFileData | null)[], count = 1) =>
  start(source, null, files).play(Math.ceil(count / blockSize)).map((output) => output.slice(0, count))

describe('reading', () => {
  test('picks a file with an index that changes, each with its own length', () => {
    const source = `const f = createAudioFiles(8); ${counter} out[0] = f[n][0].read(n); out[1] = f[n][1].read(1); out[2] = f[n][0].length; out[3] = f.length;`
    // After the last file comes the first one again.
    expect(compute(source, [ramp, short, single], 5)).toEqual([[1, 0.25, 7, 4, 0.5], [20, 6, 8, 20, 6], [4, 2, 1, 4, 2], [3, 3, 3, 3, 3]])
  })

  test('picks with fixed indices, params and fractions', () => {
    const source = 'const f = createAudioFiles(8); const p = createParam(0, 7, 1, { step: 1 }); out[0] = f[1][1].read(0); out[1] = f[p][0].read(0); out[2] = f[0.999 * f.length + beats * 0][0].read(0); out[3] = f[3][0].read(1);'
    expect(compute(source, [ramp, short, single])).toEqual([[5], [0.5], [7], [2]])
  })

  test('stays within the files, whatever the index and the position are', () => {
    const source = 'const f = createAudioFiles(2); let i = 0 / 0; let j = -1; let k = 1 / 0; out[0] = f[i][0].read(0); out[1] = f[j][0].read(i); out[2] = f[k][1].read(k);'
    expect(compute(source, [ramp, short])).toEqual([[1], [0.5], [10]])
  })

  test('blends within a file and follows its ends', () => {
    const read = (options: string) => compute(`const f = createAudioFiles(4${options}); let i = 1; out[0] = f[i][0].read(1.5); out[1] = f[i][1].read(0.5);`, [ramp, short, single])
    expect(read('')).toEqual([[0.375], [5.5]])
    expect(read(", { ends: 'clamp' }")).toEqual([[0.25], [5.5]])
  })

  test('is a silent file if none is picked', () => {
    expect(compute(`const f = createAudioFiles(4); ${counter} out[0] = f[n][0].read(n); out[1] = f.length; out[2] = f[n][1].length;`, [])).toEqual([[0], [1], [1]])
  })

  test('works in functions, branches, loops over the sides and "oversample"', () => {
    const source = `const f = createAudioFiles(4); ${counter}
      fn side(file, i) { return file[1].read(i); }
      fn any(files, which) { return files[which][0].read(0) + files.length; }
      let sum = 0;
      if (n > 0) sum = side(f[n], 0);
      out[0] = sum; out[1] = any(f, n);
      let both = 0; for (const s of f[n]) both += s.read(0);
      out[2] = both;
      let last = 0;
      oversample (2) { last = f[1][0].read(1); }
      out[3] = last;`
    const outputs = compute(source, [ramp, short], 2)
    expect(outputs.slice(0, 3)).toEqual([[0, 5], [3, 2.5], [11, 5.5]])
  })

  test('stands next to other files and lists', () => {
    const source = 'const a = createAudioFile(); const f = createAudioFiles(2); const b = createAudioFile(); let i = 1; out[0] = a[0].read(0); out[1] = f[i][0].read(0); out[2] = b[1].read(0); out[3] = f.length;'
    const { patch } = compile(source)
    expect(patch!.params).toEqual([
      { isFile: true, name: 'a', file: 0 },
      { isFile: true, name: 'f', file: 1, count: 2 },
      { isFile: true, name: 'b', file: 3 },
    ])
    const { bytes, channels } = patch!
    const files = createFileMemory([ramp, short, null, single], new Map([[1, 1]]))
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, fileCount: 4, files }, 48000, blockSize)
    // The list has one file, so any index gives that.
    expect(instance.process([]).map((output) => output[0])).toEqual([1, 0.5, 8, 1])
  })
})

describe('what is shown', () => {
  /** What a patch shows after a block: the number of the file, with the place in it as a fraction. */
  const show = (source: string, files: readonly (AudioFileData | null)[] = [ramp, short]) => {
    const { patch, diagnostics } = compile(source)
    expect(diagnostics).toEqual([])
    const { bytes, channels, params } = patch!
    const [param] = params
    const buffer = createScopeBuffer(channels.scopes ?? 0, channels.playheads)
    const isList = !!param?.isFile && param.count !== undefined
    const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, fileCount: isList ? 4 : 1, files: createFileMemory(isList ? [...files, null, null].slice(0, 4) : files.slice(0, 1), new Map(isList ? [[0, files.length]] : [])) }, 48000, blockSize, [], null, buffer)
    instance.process([])
    return new ScopeReader(buffer).readPlayhead((param as { playhead: number }).playhead)
  }

  test('is the place in a file, or none', () => {
    const single = (position: string) => show(`const f = createAudioFile(); f.show(${position}); out[0] = f[0].read(0);`)
    expect(['0', '1', '3', '-1', '4', '0 / 0'].map(single)).toEqual([0, 0.25, 0.75, -1, -1, -1])
  })

  test('is the file of a list too, which goes round as when it is read', () => {
    const list = (which: string, position: string) => show(`const f = createAudioFiles(4); let i = ${which}; f.show(i, ${position}); out[0] = f[i][0].read(0);`)
    expect([list('0', '2'), list('1', '1'), list('2', '1'), list('1', '2'), list('0', '-1')]).toEqual([0.5, 1.5, 0.25, -1, -1])
  })
})

test('files that are used several times can stand before the list, in any order', () => {
  const source = `const a = createAudioFile(); const f = createAudioFiles(4); const g = createAudioFiles(2); ${counter} out[0] = f[n][0].read(1); out[1] = f[n][1].read(0); out[2] = g[n][0].read(1); out[3] = a[1].read(3);`
  const { bytes, channels } = compile(source).patch!
  const files = createFileMemory([ramp, short, ramp, single, null, single, ramp], new Map([[1, 3], [5, 2]]))
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, fileCount: 7, files }, 48000, blockSize)
  expect(instance.process([]).map((output) => Array.from(output.slice(0, 4)))).toEqual([[0.25, 2, 7, 0.25], [5, 10, 8, 5], [7, 2, 7, 2], [40, 40, 40, 40]])
})

describe('messages', () => {
  test.each([
    ['const f = createAudioFiles(); out[0] = f[0][0].read(0);', 'takes how many files there can be'],
    ['const f = createAudioFiles(0); out[0] = f[0][0].read(0);', 'has to be a whole number from 1 to 64, not 0'],
    ['const f = createAudioFiles(in[0]); out[0] = f[0][0].read(0);', 'has to be known while compiling'],
    ['const f = createAudioFiles(4); out[0] = f[4][0].read(0);', 'the index has to be a whole number from 0 to 3, not 4'],
    ['const f = createAudioFiles(4); out[0] = f[0][2].read(0);', '"f[0]" has 2 items'],
    ['const f = createAudioFiles(4); out[0] = f[0].read(0);', 'is a list of tables, so it has no "read"'],
    ['const f = createAudioFiles(4); out[0] = f.read(0);', 'is a list of audio files, so it has no "read"'],
    ['const f = createAudioFiles(4); out[0] = f[0];', 'is an audio file, which can only be used through its sides'],
    ['const f = createAudioFiles(4); out[0] = f;', 'is a list of audio files, which can only be used through its sides'],
    ['const f = createAudioFiles(4); out[0] = f[0][1];', 'is a table, not a number'],
    ['const f = createAudioFiles(4); f[0][0].write(0, 1); out[0] = f[0][0].read(0);', 'so a patch cannot write to it'],
    ['const f = createAudioFiles(4); f[0] = 1; out[0] = f[0][0].read(0);', 'so a patch cannot write to it'],
    ['const f = createAudioFiles(4); let s = 0; for (const g of f) s += g[0].read(0); out[0] = s;', 'so a loop cannot go through it'],
    ['const f = createAudioFiles(4); out[0] = 0;', '"f" is never read'],
    ['const p = createParam(0, 9, 0, { step: 1 }); const f = createAudioFiles(4); out[0] = f[p][0].read(0);', '"f" has up to 4 files'],
    ['fn a() { const f = createAudioFiles(4); return f[0][0].read(0); } out[0] = a();', 'A function cannot create a list of audio files'],
  ])('%s', (source, expected) => {
    expect(String(check(source))).toContain(expected)
  })
})
