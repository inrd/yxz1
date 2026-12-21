import type { ChannelCounts, ParamInfo } from '../runtime/abi'
import { check } from './checker'
import { hasErrors, type Diagnostic } from './diagnostics'
import { tokenize } from './lexer'
import { parse } from './parser'
import { generateWasm } from './wasm-backend'

export interface CompiledPatch {
  /** A WebAssembly module with the interface in `runtime/abi.ts`. */
  bytes: Uint8Array<ArrayBuffer>
  channels: ChannelCounts
  params: ParamInfo[]
  /** For messages about a delay or a table that cannot be created when the patch starts. */
  delayNames: string[]
  tableNames: string[]
}

export interface CompileResult {
  /** Null if there are errors. */
  patch: CompiledPatch | null
  diagnostics: Diagnostic[]
}

/** Whether two patches do the same and have the same params, so that one can stand in for the other. */
export function isSamePatch(a: CompiledPatch, b: CompiledPatch): boolean {
  return (
    a.channels.inputs === b.channels.inputs &&
    a.channels.outputs === b.channels.outputs &&
    a.bytes.length === b.bytes.length &&
    a.bytes.every((byte, i) => byte === b.bytes[i]) &&
    // Plain data, always with the same order of keys.
    JSON.stringify(a.params) === JSON.stringify(b.params)
  )
}

/** Compiles source text. Never throws because of what the source contains. */
export function compile(source: string): CompileResult {
  const diagnostics: Diagnostic[] = []
  // Each stage relies on the one before, so errors in one hide those of the next.
  const tokens = tokenize(source, diagnostics)
  if (hasErrors(diagnostics)) return { patch: null, diagnostics }
  const program = parse(tokens, diagnostics)
  if (hasErrors(diagnostics)) return { patch: null, diagnostics }
  const { ir, params, delayNames, tableNames } = check(program, diagnostics)
  if (hasErrors(diagnostics)) return { patch: null, diagnostics }
  return { patch: { bytes: generateWasm(ir), channels: ir.channels, params, delayNames, tableNames }, diagnostics }
}
