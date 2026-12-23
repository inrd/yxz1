import type { Diagnostic as EditorDiagnostic } from '@codemirror/lint'
import { diagnoseLib } from '../compiler/compile'
import { standardLibs } from '../libs'
import { compileCode, standardSources, type CodeSources } from './code-sources'

/**
 * What the compiler has to say about the code of a patch, a machine or a lib, with the libs and machines
 * that it can use, in the form the editor shows. `libName` is the name of the lib. Null for the others.
 */
export function findDiagnostics(code: string, sources: CodeSources = standardSources, libName: string | null = null): EditorDiagnostic[] {
  const diagnostics = libName === null ? compileCode(code, sources).diagnostics : diagnoseLib(code, { name: libName, libs: sources.libs, standardLibs })
  return diagnostics.map(({ severity, message, span }) => ({
    from: span.start,
    to: span.end,
    severity,
    message,
  }))
}
