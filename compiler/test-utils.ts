import { countFiles } from '../runtime/abi'
import { expect } from 'bun:test'
import { createFileMemory, type AudioFileData } from '../engine/file-memory'
import { WasmPatch } from '../engine/patch'
import type { TransportState } from '../engine/transport'
import type { PatchExports } from '../runtime/abi'
import { compile, type CompiledPatch } from './compile'
import { positionAt, type Diagnostic } from './diagnostics'

/** Diagnostics with the line, the column and the piece of source they point to. */
export function describeDiagnostics(source: string, diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.map(({ severity, message, span }) => {
    const { line, column } = positionAt(source, span.start)
    return `${severity} ${line}:${column} [${source.slice(span.start, span.end)}] ${message}`
  })
}

/**
 * The results of a function of the language for any f64 values, which audio inputs cannot carry.
 * Takes a list of values for each value of a call.
 */
export function computeCalls(name: string, ...args: number[][]): number[] {
  const { patch } = compile(`out[0] = ${name}(${args.map((_, i) => `in[${i}]`).join(', ')});`)
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(patch!.bytes))
  const { memory, init, process } = exports as unknown as PatchExports
  init(48000)
  const { length } = args[0]!
  memory.grow(Math.ceil(((args.length + 1) * length * 8) / 65536))
  const signals = new Float64Array(memory.buffer)
  args.forEach((values, i) => signals.set(values, i * length))
  process(0, args.length * length * 8, length)
  return Array.from(signals.subarray(args.length * length, (args.length + 1) * length))
}

/** How many samples a started patch computes at a time. */
export const blockSize = 128

/** Samples that are different on every input, so that a mix-up shows. */
const signal = (seed: number) => Float32Array.from({ length: blockSize }, (_, i) => Math.sin(i * i * 0.01 + seed) * 0.7)

/** Starts a patch that compiles without any warning. Without a transport, it counts the beats by itself. */
export function start(source: string, transport: TransportState | null = null, files: readonly (AudioFileData | null)[] = []) {
  const { patch, diagnostics } = compile(source)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  return startPatch(patch!, transport, files)
}

export function startPatch({ bytes, channels, delayNames, tableNames, tableDelays, params }: CompiledPatch, transport: TransportState | null = null, files: readonly (AudioFileData | null)[] = []) {
  const fileCount = countFiles(params)
  const instance = new WasmPatch({ module: new WebAssembly.Module(bytes), channels, delayNames, tableNames, tableDelays, fileCount, files: files.length > 0 ? createFileMemory(files, new Map(params.flatMap((param) => (param.isFile && param.count ? [[param.file, files.length - param.file]] : [])))) : undefined }, 48000, blockSize, [], transport)
  /** The outputs of several blocks, one array per channel. */
  const play = (blocks = 4) => {
    const outputs = Array.from({ length: channels.outputs }, () => [] as number[])
    for (let i = 0; i < blocks; i++) {
      const block = instance.process(Array.from({ length: channels.inputs }, (_, channel) => signal(channel + i * 10)))
      outputs.forEach((output, channel) => output.push(...block[channel]!))
    }
    return outputs
  }
  return { instance, play, channels }
}

/** The outputs of a patch that compiles without any warning. */
export const play = (source: string) => start(source).play()

/** The errors and warnings for a patch. */
export const check = (source: string) => describeDiagnostics(source, compile(source).diagnostics)
