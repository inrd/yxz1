import type { Diagnostic as EditorDiagnostic } from '@codemirror/lint'
import { compile, diagnoseLib, type Libs } from '../compiler/compile'

/** What the compiler has to say about the code of a patch, with the libs that it can use, or of a lib, in the form the editor shows. */
export function findDiagnostics(code: string, libs: Libs = new Map(), isLib = false): EditorDiagnostic[] {
  const diagnostics = isLib ? diagnoseLib(code) : compile(code, libs).diagnostics
  return diagnostics.map(({ severity, message, span }) => ({
    from: span.start,
    to: span.end,
    severity,
    message,
  }))
}
