import { compile, type CompileResult, type Libs, type Machines } from '../compiler/compile'
import { standardLibs } from '../libs'
import { standardMachines } from '../machines'

/** The source text of what some code can use, by name. */
export interface CodeSources {
  libs: Libs
  machines: Machines
}

/** What comes with the app, which is all that a part of it can use itself. */
export const standardSources: CodeSources = {
  libs: standardLibs,
  machines: new Map(Array.from(standardMachines, ([name, { code }]) => [name, code])),
}

/** Compiles a patch or a machine. */
export function compileCode(code: string, { libs, machines }: CodeSources = standardSources): CompileResult {
  return compile(code, libs, { machines, standardLibs: standardSources.libs, standardMachines: standardSources.machines })
}
