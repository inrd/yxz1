import { maxScopes, type ChannelCounts, type ParamInfo, type PatchMemory } from '../runtime/abi'
import type { Panel } from '../runtime/panels'
import { check, checkLib } from './checker'
import { toSeed } from './checker/seeds'
import type { FindLib, ParsedLib, ParsedSource } from './checker/libs'
import type { FindMachine, MachineInstance, PatchSize } from './checker/machines'
import { hasErrors, type Diagnostic } from './diagnostics'
import { tokenize, type Token } from './lexer'
import { panelName } from './language-names'
import { moveToBlockBody } from './once-per-block'
import { parse } from './parser'
import type { Port } from './ports'
import { generateWasm } from './wasm-backend'

export type { MachineInstance, PatchSize }

export interface CompiledPatch {
  /** A WebAssembly module with the interface in `runtime/abi.ts`. */
  bytes: Uint8Array<ArrayBuffer>
  channels: ChannelCounts
  /** Those with names, in the order of the channels. Null if the inputs have numbers instead, or if there are none. */
  inputPorts: readonly Port[] | null
  /** Those with names, in the order of the channels, so those of `cv` come last. Null if the outputs have numbers instead, or if there are none. */
  outputPorts: readonly Port[] | null
  params: ParamInfo[]
  /** How its own code wants the params to be shown. Null if it does not say. */
  panel: Panel | null
  /** The machines that it uses, in the order of their calls, each before those that it uses itself. */
  instances: MachineInstance[]
  /** What of its memory another version of the patch can go on with. */
  memory: PatchMemory
  /** For messages about a delay or a table that cannot be created when the patch starts. */
  delayNames: string[]
  tableNames: string[]
  /** For each table that holds the delays of the bins of a `spectral`, how many. Null for the others. */
  tableDelays: (number | null)[]
}

export interface CompileResult {
  /** Null if there are errors. */
  patch: CompiledPatch | null
  diagnostics: Diagnostic[]
  /** Null if there are errors, unless one of them is that this is too large. */
  size: PatchSize | null
}

/**
 * Whether two patches do the same and have the same params, so that one can stand in for the other. The machines
 * that these come from can differ, as when one is a copy of the other.
 */
export function isSamePatch(a: CompiledPatch, b: CompiledPatch): boolean {
  return (
    a.channels.inputs === b.channels.inputs &&
    // Decides which of them are fed when the patch plays by itself.
    a.inputPorts?.[0]?.isPair === b.inputPorts?.[0]?.isPair &&
    a.channels.outputs === b.channels.outputs &&
    a.channels.cv === b.channels.cv &&
    a.bytes.length === b.bytes.length &&
    a.bytes.every((byte, i) => byte === b.bytes[i]) &&
    // Plain data, always with the same order of keys.
    JSON.stringify(a.params) === JSON.stringify(b.params)
  )
}

/** The source text of the libs that a patch or a lib can use, by their names. */
export type Libs = ReadonlyMap<string, string>

/** The same for the machines that a patch can use. */
export type Machines = ReadonlyMap<string, string>

export interface LibOptions {
  /**
   * The libs that come with the app. Each only gets others of these, also if there is another lib with
   * the same name among those that everything else gets.
   */
  standardLibs?: Libs
}

export interface CompileOptions extends LibOptions {
  /** They get the same libs and machines as the patch. */
  machines?: Machines
  /** The machines that come with the app. As with libs, each only gets others of these, and only the standard libs. */
  standardMachines?: Machines
  /**
   * Gives all calls of `noise` the same starting number, which otherwise follows from the names around
   * the call. Only to compare two patches that differ in such names.
   */
  hasEqualSeeds?: boolean
  /**
   * Hands on the memory of the patch itself too, and not only that of its machines, by the names of the statements that
   * create it. For code whose statements always do the same if they have the same name.
   */
  keepsMemory?: boolean
}

/** Compiles the source text of a patch. Never throws because of what the source, a lib or a machine contains. */
export function compile(source: string, libs: Libs = new Map(), { hasEqualSeeds, keepsMemory, standardLibs, machines, standardMachines }: CompileOptions = {}): CompileResult {
  const { program, diagnostics } = parseSource(source)
  if (!program) return { patch: null, diagnostics, size: null }
  const findMachine = createMachineFinder(machines, standardMachines)
  const { ir, inputPorts, outputPorts, params, panel, instances, memory, delayNames, tableNames, tableDelays, size } = check(program, diagnostics, { findLib: createLibFinder(libs, standardLibs), findMachine, hasEqualSeeds, keepsMemory })
  if (hasErrors(diagnostics)) return { patch: null, diagnostics, size: size.code > 1 || size.scopes > maxScopes ? size : null }
  return { patch: { bytes: generateWasm(moveToBlockBody(ir)), channels: ir.channels, inputPorts, outputPorts, params, panel, instances, memory, delayNames, tableNames, tableDelays }, diagnostics, size }
}

export interface DiagnoseOptions extends LibOptions {
  /** The name of the lib, by which others can use it in turn. */
  name?: string
  /** The libs that it can use. */
  libs?: Libs
}

/** The errors and warnings for the source text of a lib, whether a patch uses it or not. */
export function diagnoseLib(source: string, { name, libs = new Map(), standardLibs = new Map() }: DiagnoseOptions = {}): Diagnostic[] {
  const isStandard = name !== undefined && standardLibs.get(name) === source
  const lib: ParsedLib = { ...parseSource(source), name: name ?? null, isStandard }
  checkLib(lib, createLibFinder(libs, standardLibs))
  return lib.diagnostics
}

/** Parses each lib only once. One with the name and the code of a standard lib counts as that. */
function createLibFinder(libs: Libs, standardLibs: Libs = new Map()): FindLib {
  const [ownLibs, parsedStandardLibs] = [new Map<string, ParsedLib>(), new Map<string, ParsedLib>()]
  return (name, user) => {
    const source = (user?.isStandard ? standardLibs : libs).get(name)
    if (source === undefined) return null
    const isStandard = source === standardLibs.get(name)
    const parsed = isStandard ? parsedStandardLibs : ownLibs
    const lib = parsed.get(name) ?? { ...parseSource(source), name, isStandard }
    parsed.set(name, lib)
    return lib
  }
}

/** Parses a machine again for each instance. One with the name and the code of a standard machine counts as that. */
function createMachineFinder(machines: Machines = new Map(), standardMachines: Machines = new Map()): FindMachine {
  return (name, user) => {
    const source = (user?.isStandard ? standardMachines : machines).get(name)
    return source === undefined ? null : { ...parseSource(source), isStandard: source === standardMachines.get(name) }
  }
}

/**
 * Stands for some code. The names of the libs and machines that it uses make no difference, so that one can get another name while what
 * uses it goes on. Nor does its panel, which can change while it plays. The libs have keys of their own, and the machines in it a memory of their own.
 */
function getKey(tokens: readonly Token[]): number {
  const isUse = (i: number) => tokens[i - 1]?.text === '(' && ['useLib', 'useMachine'].includes(tokens[i - 2]?.text ?? '')
  const isInPanel = findPanelTokens(tokens)
  return toSeed(tokens.flatMap(({ kind, text }, i) => (isInPanel(i) ? [] : kind === 'symbol' && isUse(i) ? "''" : text)).join(' '))
}

/** Tells which tokens belong to the statement with `panel`. There can only be one, as anything else is an error. */
function findPanelTokens(tokens: readonly Token[]): (i: number) => boolean {
  const start = tokens.findIndex(({ text }, i) => text === panelName && tokens[i + 1]?.text === '(' && tokens[i - 1]?.text !== '.')
  if (start < 0) return () => false
  let depth = 0
  const length = tokens.slice(start + 1).findIndex(({ kind, text }) => {
    if (kind === 'punctuator' && '([{'.includes(text)) depth++
    if (kind === 'punctuator' && ')]}'.includes(text)) depth--
    return depth === 0
  })
  // With the semicolon behind it.
  return (i) => i >= start && i <= start + 1 + length + 1
}

/** Each stage relies on the one before, so errors in one hide those of the next. */
function parseSource(source: string): ParsedSource {
  const diagnostics: Diagnostic[] = []
  const tokens = tokenize(source, diagnostics)
  const program = hasErrors(diagnostics) ? null : parse(tokens, diagnostics)
  return { source, key: getKey(tokens), program: hasErrors(diagnostics) ? null : program, diagnostics }
}
