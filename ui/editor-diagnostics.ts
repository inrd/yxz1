import type { Diagnostic as EditorDiagnostic } from '@codemirror/lint'
import { compile, diagnoseLib } from '../compiler/compile'

/** What the compiler has to say about the code of a patch or a lib, in the form the editor shows. */
export function findDiagnostics(code: string, isLib = false): EditorDiagnostic[] {
  const diagnostics = isLib ? diagnoseLib(code) : compile(code).diagnostics
  return diagnostics.map(({ severity, message, span }) => ({
    from: span.start,
    to: span.end,
    severity,
    message,
  }))
}
