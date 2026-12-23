import type { Diagnostic as EditorDiagnostic } from '@codemirror/lint'
import { compile, diagnoseLib, type Libs } from '../compiler/compile'
import { standardLibs } from '../libs'

/**
 * What the compiler has to say about the code of a patch or a lib, with the libs that it can use, in
 * the form the editor shows. `libName` is the name of the lib. Null for a patch.
 */
export function findDiagnostics(code: string, libs: Libs = new Map(), libName: string | null = null): EditorDiagnostic[] {
  const diagnostics = libName === null ? compile(code, libs, { standardLibs }).diagnostics : diagnoseLib(code, { name: libName, libs, standardLibs })
  return diagnostics.map(({ severity, message, span }) => ({
    from: span.start,
    to: span.end,
    severity,
    message,
  }))
}
