import type { Diagnostic as EditorDiagnostic } from '@codemirror/lint'
import { compile } from '../compiler/compile'

/** What the compiler has to say about the code, in the form the editor shows. */
export function findDiagnostics(code: string): EditorDiagnostic[] {
  return compile(code).diagnostics.map(({ severity, message, span }) => ({
    from: span.start,
    to: span.end,
    severity,
    message,
  }))
}
