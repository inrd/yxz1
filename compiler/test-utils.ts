import { positionAt, type Diagnostic } from './diagnostics'

/** Diagnostics with the line, the column and the piece of source they point to. */
export function describeDiagnostics(source: string, diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics.map(({ severity, message, span }) => {
    const { line, column } = positionAt(source, span.start)
    return `${severity} ${line}:${column} [${source.slice(span.start, span.end)}] ${message}`
  })
}
