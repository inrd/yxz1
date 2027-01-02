import { hasErrors, positionAt, type Diagnostic } from '../compiler/diagnostics'
import type { GraphProblem } from '../graph/connections'

/** Code with what the compiler found in it. */
export interface CheckedCode {
  source: string
  diagnostics: readonly Diagnostic[]
}

export interface CheckedPatch extends CheckedCode {
  /** Undefined if there is no patch. */
  name: string | undefined
  /** Why it cannot start, although it compiled. */
  startError: string | null
}

export interface Messages {
  text: string
  /** Null if all is well. */
  severity: Diagnostic['severity'] | null
}

/**
 * What is shown below the code of a patch or a machine: errors and warnings, after a summary if there are no
 * errors. Only a machine can be read-only.
 */
export function describePatch({ source, diagnostics, startError }: CheckedPatch, isReadOnly = false): Messages {
  if (startError !== null) return { text: `Error: ${startError}`, severity: 'error' }
  return describe({ source, diagnostics }, isReadOnly ? 'Read-only: duplicate the machine to change it' : 'Compiled')
}

/** The same for a lib. If that has no errors, but the patch that plays does, says so and lists those too. */
export function describeLib(lib: CheckedCode, patch: CheckedPatch, isReadOnly = false): Messages {
  const { name, startError } = patch
  if (hasErrors(lib.diagnostics) || (startError === null && !hasErrors(patch.diagnostics))) return describe(lib, isReadOnly ? 'Read-only: duplicate the lib to change it' : 'No errors')
  const errors =
    startError === null
      ? listDiagnostics({ ...patch, diagnostics: patch.diagnostics.filter(({ severity }) => severity === 'error') }, `"${name}", `)
      : [`Error in "${name}": ${startError}`]
  const summary = `No errors in the lib, but "${name}" does not work with it:`
  return { text: [summary, ...errors, ...listDiagnostics(lib)].join('\n'), severity: 'error' }
}

export interface CheckedGraph {
  diagnostics: readonly Diagnostic[]
  problems: readonly GraphProblem[]
  startError: string | null
}

/** What a graph is shown as. */
export type GraphView = 'canvas' | 'code' | 'controls' | 'choices'

const graphHints: Record<GraphView, string> = {
  canvas: 'Double-click to add a machine, or drag one in',
  code: 'Read-only: copy it as a patch to change it',
  controls: 'Drag a bar to the left or right',
  choices: 'Switch on what you want to perform with',
}

/** The same for a graph. Its code is mostly not in sight, so there are no places in it. */
export function describeGraph({ diagnostics, problems, startError }: CheckedGraph, view: GraphView = 'canvas'): Messages {
  if (startError !== null) return { text: `Error: ${startError}`, severity: 'error' }
  const errors = diagnostics.filter(({ severity }) => severity === 'error').map(({ message }) => `Error: ${message}`)
  const missing = [...new Set(problems.map(({ message }) => message))]
  if (errors.length > 0) return { text: [...errors, ...missing].join('\n'), severity: 'error' }
  return missing.length > 0 ? { text: missing.join('\n'), severity: 'warning' } : { text: graphHints[view], severity: null }
}

/** The same for a machine whose code is open while the graph plays with it. If it has no errors itself, says what is wrong with the graph. */
export function describeGraphMachine(machine: CheckedCode, graph: CheckedGraph): Messages {
  const { text, severity } = describeGraph(graph)
  if (severity === null || hasErrors(machine.diagnostics)) return describe(machine, 'Compiled')
  return { text: ['Compiled, but the graph has problems:', text, ...listDiagnostics(machine)].join('\n'), severity }
}

function describe(code: CheckedCode, summary: string): Messages {
  const lines = listDiagnostics(code)
  if (hasErrors(code.diagnostics)) return { text: lines.join('\n'), severity: 'error' }
  return { text: [summary, ...lines].join('\n'), severity: lines.length > 0 ? 'warning' : null }
}

function listDiagnostics({ source, diagnostics }: CheckedCode, place = ''): string[] {
  return diagnostics.map(({ severity, message, span }) => {
    const { line, column } = positionAt(source, span.start)
    return `${severity === 'error' ? 'Error' : 'Warning'} in ${place}line ${line}, column ${column}: ${message}`
  })
}
