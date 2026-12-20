import type { PatchExports } from '../runtime/abi'
import { compile } from './compile'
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
