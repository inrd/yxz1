import { describe, expect, test } from 'bun:test'
import { compile, type CompiledPatch } from '../compiler/compile'
import { Crossfader } from '../engine/crossfader'
import { createFileMemory } from '../engine/file-memory'
import { WasmPatch, type PatchModule } from '../engine/patch'
import { Transport } from '../engine/transport'
import { standardMachines } from '../machines'
import { countFiles } from '../runtime/abi'
import { takesCable } from './connections'
import type { Graph } from './graph'
import { createFinder, createGraph, generate } from './test-utils'

const blockSize = 128
/** The number of blocks before a swap, and that of all. */
const swapAt = 150
const blocks = 300

/** Gives a wave from -1 to 1 and a gate, for all that takes a cable. */
const wave = `const phase = createZbuf(); phase.write(wrap(phase.read() + 7 / samplerate, 0, 1));
  cv.wave = phase.read() * 2 - 1; cv.gate = phase.read() < 0.5 ? 1 : 0;`

/** A tone of a second and a half, which is quieter on the right side. */
const tone = Float32Array.from({ length: 72000 }, (_, i) => 0.5 * Math.sin(i * 0.05))
const audioFile = { left: tone, right: tone.map((sample) => sample * 0.3) }

/** Each audio file is the same tone, and a list has one of them. */
function createModule({ bytes, ...rest }: CompiledPatch): PatchModule {
  const fileCount = countFiles(rest.params)
  const files = fileCount > 0 && { fileCount, files: createFileMemory(Array.from({ length: fileCount }, () => audioFile)) }
  return { module: new WebAssembly.Module(bytes), ...rest, ...files }
}

interface RunOptions {
  sampleRate?: number
  isPlaying?: boolean
  keepsMemory?: boolean
}

/** Both sides of what is heard when each of the patches takes the place of the one before, all at equal distances. */
function run(modules: readonly PatchModule[], { sampleRate = 48000, isPlaying = true, keepsMemory = true }: RunOptions = {}): Float32Array[] {
  const transport = new Transport(sampleRate)
  transport.set({ tempo: 120, isPlaying }, 0)
  const crossfader = new Crossfader(blockSize, Math.round(sampleRate * 0.02))
  const output = [0, 1].map(() => new Float32Array(blocks * blockSize))
  const input = [0, 1].map(() => new Float32Array(blockSize))
  let random = 1
  for (let block = 0; block < blocks; block++) {
    const start = block * blockSize
    const module = block % swapAt === 0 ? modules[block / swapAt] : undefined
    if (module) crossfader.swap(new WasmPatch(module, sampleRate, blockSize, [], transport), keepsMemory && block > 0)
    transport.moveTo(start)
    for (let i = 0; i < blockSize; i++) {
      random = (random * 48271) % 2147483647
      const level = (start + i) % 12000 < 6000 ? 0.3 : 0.02
      input[0]![i] = level * (random / 2 ** 30 - 1)
      input[1]![i] = level * Math.sin((start + i) * 0.05)
    }
    crossfader.process(input, output.map((channel) => channel.subarray(start, start + blockSize)))
  }
  return output
}

/** Everything that a machine gives, with a sound or a gate at each of its inputs. */
function createSetup(name: string) {
  const machine = createFinder()(name)!.patch!
  const outputs = machine.outputPorts!
  const hear = `out.signal = ${outputs.map(({ isPair }, i) => (isPair ? `in.x${i}[0] - in.x${i}[1]` : `in.x${i}`)).join(' + ')};`
  const isSound = (port: string) => /^(signal.*|[a-d])$/.test(port)
  const cables = [
    ...(machine.inputPorts ?? []).map((port) => `${isSound(port.name) ? 'in' : 'wave.gate'} > machine.${port.name}`),
    ...outputs.map((port, i) => `machine.${port.name} > hear.x${i}`),
    'hear.signal > out',
  ]
  const ownMachines = { Wave: wave, Hear: hear }
  const create = (more: readonly string[] = []) => {
    const { patch, problems } = generate(createGraph({ machine: name, wave: 'Wave', hear: 'Hear' }, [...cables, ...more]), ownMachines)
    expect(problems).toEqual([])
    return createModule(patch)
  }
  return { params: machine.params.filter(takesCable), create }
}

const getPeak = (signals: readonly Float32Array[]) => signals.flatMap((signal) => Array.from(signal)).reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0)

describe.each([...standardMachines.keys()])('%s', (name) => {
  test('plays on bit for bit when the patch is swapped for itself', () => {
    const module = createSetup(name).create()
    for (const sampleRate of [44100, 48000]) {
      for (const isPlaying of [true, false]) {
        const options = { sampleRate, isPlaying }
        const expected = run([module], options)
        // Otherwise there is nothing to compare. Only these need the beats.
        if (isPlaying || !['Arpeggio', 'Beat', 'Clock', 'Pad'].includes(name)) expect(getPeak(expected)).toBeGreaterThan(0.01)
        // Without the sign of a zero, which the crossfade can lose.
        expect(run([module, module], options).every((signal, i) => signal.every((sample, k) => sample === expected[i]![k]))).toBe(true)
      }
    }
  })

  test('goes on when a cable is put into a knob', () => {
    const { params, create } = createSetup(name)
    const module = create()
    const expected = run([module])
    for (const param of params) {
      const actual = run([module, create([`wave.wave > machine.${param.name}`])])
      // NaN fails this too.
      expect(getPeak(actual), param.name).toBeLessThan(Math.max(4, getPeak(expected) * 1.5))
      // The others have no amount, so the cable sets them at once.
      if (param.isButton || param.step === 1 || param.name === 'note') continue
      const differences = actual.map((signal, i) => signal.map((sample, k) => sample - expected[i]![k]!))
      // The amount is 0, so only the new filter of an "oversample" makes a difference, which starts from silence.
      const step = differences.reduce((step, signal) => signal.reduce((step, sample, k) => Math.max(step, Math.abs(sample - (signal[k - 1] ?? 0))), step), 0)
      expect(step, param.name).toBeLessThan(0.02)
    }
  })
})

/** A small generative patch: a clock, a melody that comes from chance, a sound and an echo. */
const instances = { clock: 'Clock', loop: 'Shift Register', quant: 'Quantizer', env: 'Envelope', osc: 'Complex', gate: 'Lowpass Gate', echo: 'Tape Delay' }

describe('a graph of several machines', () => {
  const ports = (name: string) => createFinder()(name)!.patch!
  const connected = (more: Record<string, string> = {}, order = [...Object.keys(instances), ...Object.keys(more)]): Graph => {
    const all: Record<string, string> = { ...instances, ...more }
    return createGraph(Object.fromEntries(order.map((name) => [name, all[name]!])), [
      'clock.gate > loop.clock',
      `loop.${ports('Shift Register').outputPorts![0]!.name} > quant.${ports('Quantizer').inputPorts![0]!.name}`,
      `quant.${ports('Quantizer').outputPorts![0]!.name} > osc.note`,
      'clock.gate > env.gate',
      'osc.signal > gate.signal',
      'env.level > gate.level',
      'gate.signal > echo.signal',
      'echo.signal > out',
    ])
  }
  const original = createModule(generate(connected()).patch)
  const expected = run([original])

  test.each([
    ['is added', connected({ extra: 'Plate Reverb' })],
    ['is added in front', connected({ extra: 'FM' }, ['extra', ...Object.keys(instances)])],
    ['has another place', connected({}, Object.keys(instances).reverse())],
  ])('plays on bit for bit when a machine %s, and back', (_, graph) => {
    const changed = createModule(generate(graph).patch)
    expect(getPeak(expected)).toBeGreaterThan(0.01)
    expect(run([original, changed])).toEqual(expected)
    expect(run([changed, original])).toEqual(expected)
  })

  test('starts over without the memory', () => {
    expect(run([original, original], { keepsMemory: false })).not.toEqual(expected)
  })
})

test('a machine goes on when what it uses gets another name', () => {
  const echo = (lib: string, machine: string) => `const { half } = useLib('${lib}'); const pass = useMachine('${machine}');
    const line = createDelay(9000); const old = line.read(9000); line.write(half(old) + in.signal); out.signal = pass({ signal: old }).signal;`
  const create = (lib: string, machine: string, extra = '') => {
    const libs = new Map([[lib, 'export fn half(x) { return x / 2; }']])
    const machines = new Map([['Echo', echo(lib, machine)], [machine, 'const z = createZbuf(); z.write(in.signal); out.signal = z.read();']])
    const { patch } = compile(`const echo = useMachine('Echo'); out[0] = echo({ signal: in[0] }).signal${extra};`, libs, { machines })
    return createModule(patch!)
  }
  const [before, after] = [create('Lib', 'Pass'), create('Numbers', 'Through', ' * 1.5')]
  const [expected, actual] = [run([create('Lib', 'Pass', ' * 1.5')]), run([before, after])]
  const start = swapAt * blockSize + 48000 * 0.02
  expect(getPeak(expected)).toBeGreaterThan(0.01)
  expect(actual[0]!.slice(start)).toEqual(expected[0]!.slice(start))
})
