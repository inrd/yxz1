import { describe, expect, test } from 'bun:test'
import { compile, type CompileOptions } from '../compiler/compile'
import { describeDiagnostics } from '../compiler/test-utils'
import { Crossfader } from './crossfader'
import { MemoryCopy } from './memory-copy'
import { WasmPatch } from './patch'
import { PatchPlayer } from './player'
import { createSignalBuffer, SignalWriter } from './signal-ring'

const blockSize = 128
const sampleRate = 48000

const counter = 'const count = createZbuf(); count.write(count.read() + 1); out[0] = count.read();'
const machines = { Counter: counter }

function create(source: string, own: Record<string, string> = machines, libs: Record<string, string> = {}, options: CompileOptions = {}): WasmPatch {
  const { patch, diagnostics } = compile(source, new Map(Object.entries(libs)), { machines: new Map(Object.entries(own)), ...options })
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  const { bytes, ...rest } = patch!
  return new WasmPatch({ module: new WebAssembly.Module(bytes), ...rest }, sampleRate, blockSize)
}

/** The first sample of each output in the next block. */
const play = (patch: WasmPatch, input: readonly Float32Array[] = []) => patch.process(input).map((output) => output[0]!)

/** Plays the one patch for a block, and gives what the other goes on with. */
function handOver(from: WasmPatch, to: WasmPatch): number[] {
  play(from)
  new MemoryCopy(from.memory!, to.memory!).run()
  return play(to)
}

const use = (...names: string[]) => names.map((name) => `const ${name} = useMachine('Counter');`).join(' ') + ` ${names.map((name, i) => `out[${i}] = ${name}();`).join(' ')}`

describe('what goes on', () => {
  test.each([
    ['a machine with the same name, wherever it stands', use('a', 'b'), use('c', 'b'), [128, 128]],
    ['not one that has the name of another machine', use('a'), "const a = useMachine('Other'); out[0] = a();", [0]],
    ['a machine with another name', use('a', 'b'), use('a', 'c'), [128, 128]],
    ['not machines whose names could be mixed up', use('a', 'b'), use('c', 'd'), [0, 0]],
    ['not what stands in the patch itself', counter, counter, [0]],
  ])('%s', (_, from, to, expected) => {
    const own = { ...machines, Other: `const other = createZbuf(); other.write(other.read() + 1); out[0] = other.read();` }
    expect(handOver(create(from, own), create(to, own))).toEqual(expected)
  })

  test('what stands in the patch itself, if it is asked for', () => {
    const [from, to] = [counter, `const other = createZbuf(); other.write(5); ${counter} out[1] = other.read();`].map((code) => create(code, {}, {}, { keepsMemory: true }))
    expect(handOver(from!, to!)).toEqual([128, 0])
  })

  test('a machine whose code only has another comment, and none with other code', () => {
    const start = create(use('a'))
    expect(handOver(start, create(use('a'), { Counter: `// Counts.\n\n${counter}` }))).toEqual([128])
    expect(handOver(create(use('a')), create(use('a'), { Counter: counter.replace('+ 1', '+ 2') }))).toEqual([0])
  })

  test('a machine only if the libs that it uses are the same', () => {
    const own = { Counter: `const lib = useLib('step'); ${counter.replace('+ 1', '+ lib.step')}`, Plain: counter }
    const source = "const a = useMachine('Counter'); const b = useMachine('Plain'); out[0] = a(); out[1] = b();"
    const patch = (step: number) => create(source, own, { step: `export const step = ${step};` })
    expect(handOver(patch(1), patch(1))).toEqual([128, 128])
    expect(handOver(patch(1), patch(2))).toEqual([0, 128])
  })

  test('machines inside of others, each by itself', () => {
    const outer = `const inner = useMachine('Counter'); ${counter} out[1] = inner();`
    const source = (name: string) => `const ${name} = useMachine('Outer'); const both = ${name}(); out[0] = both[0]; out[1] = both[1];`
    const patch = (name: string, inner = counter) => create(source(name), { Counter: inner, Outer: outer })
    expect(handOver(patch('a'), patch('a'))).toEqual([128, 128])
    expect(handOver(patch('a'), patch('b'))).toEqual([128, 128])
    expect(handOver(patch('a'), patch('a', counter.replace('+ 1', '+ 2')))).toEqual([128, 0])
  })
})

/** Plays noise for a while, once with a swap to a patch with another machine in front, and once without. */
function expectToPlayOn(machine: string, blocks = 40): void {
  const own = { Machine: machine, ...machines }
  const code = "const m = useMachine('Machine'); out[0] = m(in[0]);"
  let random = 1
  const inputs = Array.from({ length: blocks * 2 }, () => [Float32Array.from({ length: blockSize }, () => (random = (random * 48271) % 2147483647) / 2 ** 30 - 1)])
  const [expected, from, to] = [create(code, own), create(code, own), create(`const first = useMachine('Counter'); const n = first(); ${code} out[1] = n;`, own)]
  let peak = 0
  inputs.forEach((input, i) => {
    const samples = Float64Array.from(expected.process(input)[0]!)
    if (i < blocks) from.process(input)
    if (i === blocks) new MemoryCopy(from.memory!, to.memory!).run()
    if (i < blocks) return
    peak = Math.max(peak, ...samples)
    expect(Float64Array.from(to.process(input)[0]!)).toEqual(samples)
  })
  expect(peak).toBeGreaterThan(0.001)
}

test.each([
  ['a delay', 'const line = createDelay(3000); line.write(in[0] + line.read(2500) * 0.5); out[0] = line.read(2500);'],
  ['a delay in a branch', 'const gate = createZbuf(); gate.write(wrap(gate.read() + 0.0007, 0, 1)); let y = 0; if (gate.read() < 0.4) { const line = createDelay(500); line.write(in[0]); y = line.read(300); } out[0] = y;'],
  ['a table that is written', 'const loop = createTable(1000); const at = createZbuf(); at.write(wrap(at.read() + 1, 0, 1000)); out[0] = loop.read(at.read()); if (in[0] > 0) { loop.write(at.read(), in[0]); }'],
  ['noise', 'out[0] = noise() * 0.5 + in[0] * 0;'],
  ['an oversample', 'let y = 0; oversample(4) { const low = createZbuf(); low.write(low.read() + (tanh(in[0] * 3) - low.read()) * 0.1); y = low.read(); } out[0] = y;'],
  ['a spectral', 'out[0] = spectral(in[0], fn(bin) => smooth(bin.level > 0.01, 9000), { size: 1024 });'],
])('%s plays on bit for bit next to another machine', (_, machine) => expectToPlayOn(machine))

describe('a machine that keeps something that is no number', () => {
  test('starts over, while the others go on', () => {
    const own = { ...machines, Broken: 'const value = createZbuf(1); value.write(value.read() * 1000); out[0] = value.read();' }
    const source = "const a = useMachine('Broken'); const b = useMachine('Counter'); out[0] = a(); out[1] = b();"
    expect(handOver(create(source, own), create(source, own))).toEqual([1, 128])
  })

  test('goes on if that is what it starts with', () => {
    const own = { Timed: `const timer = createTimer(); ${counter} timer.restart(count.read() < 0); out[1] = min(timer.read(), 1);` }
    const source = "const a = useMachine('Timed'); const both = a(); out[0] = both[0]; out[1] = both[1];"
    expect(handOver(create(source, own), create(source, own))).toEqual([128, 1])
  })
})

/** Runs a crossfader, and gives the last sample. The machine counts samples. */
function run(target: Pick<Crossfader, 'process'>, blocks: number): number {
  const output = [new Float32Array(blockSize)]
  for (let i = 0; i < blocks; i++) target.process([], output)
  return output[0]![blockSize - 1]!
}

describe('a crossfade', () => {
  const fadeBlocks = 8
  const start = () => {
    const crossfader = new Crossfader(blockSize, fadeBlocks * blockSize)
    crossfader.swap(create(use('a')))
    run(crossfader, 20)
    return crossfader
  }
  /** What the count is after a number of blocks. */
  const after = (blocks: number) => blocks * blockSize - 1

  test('does not disturb the memory, also with several changes in a row', () => {
    const crossfader = start()
    crossfader.swap(create(use('a')), true)
    expect(run(crossfader, 3)).toBe(after(23))
    crossfader.swap(create(use('b')), true)
    expect(run(crossfader, 1)).toBe(after(24))
    // Takes the place of the one before, which has not played.
    crossfader.swap(create(use('a', 'b')), true)
    expect(run(crossfader, 40)).toBe(after(64))
  })

  test('starts over when that is asked for, also if another change follows before', () => {
    const crossfader = start()
    crossfader.swap(create(use('a')), true)
    run(crossfader, 1)
    crossfader.swap(create(use('a')), false)
    crossfader.swap(create(use('a')), true)
    // The rest of the first fade, and then the new one.
    expect(run(crossfader, fadeBlocks - 1 + 20)).toBe(after(20))
  })
})

test('after a mute, a patch starts over', () => {
  // Too loud after 20 blocks.
  const own = { Counter: `${counter.replace(' out[0] = count.read();', '')} out[0] = count.read() < 2560 ? 0.5 : 100;` }
  const player = new PatchPlayer(1, sampleRate, blockSize, () => {}, new SignalWriter(createSignalBuffer(2)))
  player.swap(create(use('a'), own))
  expect(run(player, 19)).toBe(0.5)
  expect(run(player, 20)).toBe(0)
  player.swap(create(use('a'), own), true)
  expect(run(player, 19)).toBe(0.5)
})
