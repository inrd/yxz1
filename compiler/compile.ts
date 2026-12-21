import type { ChannelCounts, ParamInfo } from '../runtime/abi'
import { check, checkLib } from './checker'
import type { ParsedSource } from './checker/libs'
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

/** The source text of the libs that a patch can use, by their names. */
export type Libs = ReadonlyMap<string, string>

export interface CompileOptions {
  /**
   * Gives all calls of `noise` the same starting number, which otherwise follows from the names around
   * the call. Only to compare two patches that differ in such names.
   */
  hasEqualSeeds?: boolean
}

/** Compiles the source text of a patch. Never throws because of what the source or a lib contains. */
export function compile(source: string, libs: Libs = new Map(), { hasEqualSeeds }: CompileOptions = {}): CompileResult {
  const { program, diagnostics } = parseSource(source)
  if (!program) return { patch: null, diagnostics }
  const { ir, params, delayNames, tableNames } = check(program, diagnostics, (name) => {
    const lib = libs.get(name)
    return lib === undefined ? null : parseSource(lib)
  }, hasEqualSeeds)
  if (hasErrors(diagnostics)) return { patch: null, diagnostics }
  return { patch: { bytes: generateWasm(ir), channels: ir.channels, params, delayNames, tableNames }, diagnostics }
}

/** The errors and warnings for the source text of a lib, whether a patch uses it or not. */
export function diagnoseLib(source: string): Diagnostic[] {
  const { program, diagnostics } = parseSource(source)
  if (program) checkLib(program, diagnostics)
  return diagnostics
}

/** Each stage relies on the one before, so errors in one hide those of the next. */
function parseSource(source: string): ParsedSource {
  const diagnostics: Diagnostic[] = []
  const tokens = tokenize(source, diagnostics)
  const program = hasErrors(diagnostics) ? null : parse(tokens, diagnostics)
  return { source, program: hasErrors(diagnostics) ? null : program, diagnostics }
}
