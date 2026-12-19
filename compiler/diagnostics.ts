/** A range of the source, as string offsets. `end` is exclusive. */
export interface Span {
  start: number
  end: number
}

/** A message about the source. Only errors keep it from compiling. */
export interface Diagnostic {
  severity: 'error' | 'warning'
  message: string
  span: Span
}

export function createError(message: string, span: Span): Diagnostic {
  return { severity: 'error', message, span }
}

export function createWarning(message: string, span: Span): Diagnostic {
  return { severity: 'warning', message, span }
}

export function hasErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some(({ severity }) => severity === 'error')
}

/** The line and column of a source offset, both counted from 1. */
export function positionAt(source: string, offset: number): { line: number; column: number } {
  const lines = source.slice(0, offset).split('\n')
  return { line: lines.length, column: lines.at(-1)!.length + 1 }
}
