import { hasErrors, positionAt, type Diagnostic } from '../compiler/diagnostics'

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
