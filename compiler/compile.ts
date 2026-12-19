import type { ChannelCounts } from '../runtime/abi'
import { check } from './checker'
import { hasErrors, type Diagnostic } from './diagnostics'
import { tokenize } from './lexer'
import { parse } from './parser'
import { generateWasm } from './wasm-backend'

export interface CompiledPatch {
  /** A WebAssembly module with the interface in `runtime/abi.ts`. */
  bytes: Uint8Array<ArrayBuffer>
  channels: ChannelCounts
}

export interface CompileResult {
  /** Null if there are errors. */
  patch: CompiledPatch | null
  diagnostics: Diagnostic[]
}

/** Compiles source text. Never throws because of what the source contains. */
export function compile(source: string): CompileResult {
  const diagnostics: Diagnostic[] = []
  // Each stage relies on the one before, so errors in one hide those of the next.
  const tokens = tokenize(source, diagnostics)
  if (hasErrors(diagnostics)) return { patch: null, diagnostics }
  const program = parse(tokens, diagnostics)
  if (hasErrors(diagnostics)) return { patch: null, diagnostics }
  const ir = check(program, diagnostics)
  if (hasErrors(diagnostics)) return { patch: null, diagnostics }
  return { patch: { bytes: generateWasm(ir), channels: ir.channels }, diagnostics }
}
