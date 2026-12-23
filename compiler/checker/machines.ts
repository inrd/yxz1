import type { Span } from '../diagnostics'
import type { IrExpression } from '../ir'
import { machineExample } from '../language-names'
import type { Call, Expression, Program } from '../syntax'
import type { ChannelChecker } from './channels'
import type { CodeChecker, Place } from './context'
import { findDeclaredNames } from './declarations'
import { createFailureTracker } from './failures'
import type { GrowthChecker } from './growth'
import type { LibChecker, ParsedSource } from './libs'
import { findItemExpression } from './params'
import type { Reporter } from './reporter'
import type { SeedTracker } from './seeds'
import type { ValueTracker } from './value-tracker'
import type { Machine, Scope, Value } from './values'

/**
 * Finds a machine by its name. Null if there is none. Gives another object with a syntax tree of its own each
 * time, because the checker keeps what it knows about a function or a loop by its place in the tree, and that can
 * differ between two instances.
 */
export type FindMachine = (name: string) => ParsedSource | null

export type MachineChecker = ReturnType<typeof createMachineChecker>

/**
 * Creates what checks `useMachine`, and inserts the code of a machine where it is called. That code is checked like
 * a patch, with names, memory, params, inputs and outputs of its own. What it is given counts as something that can
 * change with every sample, even if it is constant, so that a machine that compiles by itself also does here.
 */
export function createMachineChecker(
  current: Place,
  reporter: Reporter,
  { requireNumber }: ValueTracker,
  { enterMachine: enterChannels }: ChannelChecker,
  { isTooLarge, reportMachineGrowth }: GrowthChecker,
  { enterMachine: enterSeeds }: SeedTracker,
  { enterMachine: enterLibs }: LibChecker,
  findMachine: FindMachine,
  { checkValue, checkSourceStatement }: CodeChecker,
) {
  const { report, reportMismatch } = reporter
  const { createFailure, reportFailure } = createFailureTracker('machine', reporter)

  /** The value of a declaration with `useMachine`. Null if there was an error. */
  function checkMachineUse(name: string, { args, span }: Call): Machine | null {
    const [title] = args
    if (args.length !== 1 || title?.kind !== 'symbol') {
      report(`"useMachine" takes the name of a machine in quotes, as in "${machineExample}"`, span)
      return null
    }
    const parsed = findMachine(title.name)
    if (parsed) return { kind: 'machine', name, title: title.name, parsed, span, isCalled: false }
    report(`There is no machine "${title.name}" in the Machines tab`, span)
    return null
  }

  /** What a machine gives: a number for a single output, or a list. `path` is how messages name it. Null if there was an error. */
  function checkMachineCall(machine: Machine, args: Expression[], span: Span, path: string, isStatement: boolean): Value | null {
    const values = args.map(checkValue)
    const problem = findCallProblem(machine, args, path, isStatement)
    machine.isCalled = true
    if (problem) {
      reportMismatch(problem, span)
      return null
    }
    const inputs = args.length === 0 ? [] : checkInputs(values[0]!, args[0]!)
    if (!inputs) return null
    if (isTooLarge()) {
      reportMachineGrowth(span)
      return null
    }
    return insertMachine(machine, inputs, span, path)
  }

  /** Why a machine cannot be called like this. Null if it can. */
  function findCallProblem({ title, isCalled }: Machine, args: Expression[], path: string, isStatement: boolean): string | null {
    if (current.scope.declaration || current.callSpan) return `"${path}" is a machine, which a function cannot call. Call it outside of the function, and pass what it gives in as an argument`
    if (isInLoop(current.scope)) return `"${path}" is a machine, which a loop cannot call, because it can only be called once. Declare one for each pass, and call them outside of the loop`
    if (isCalled) return `"${path}" is already called, and a machine can only be called once. For another one, write "const other = useMachine('${title}');"`
    if (isStatement) return `"${path}" has no effect as a statement, only as a value, as in "out[0] = ${path}();"`
    return args.length > 1 ? `"${path}" takes its inputs as a single value, which is a list if there are several, as in "${getInputExample(path, 2)}"` : null
  }

  /** The signals that a call passes in. Null if there was an error. */
  function checkInputs(value: Value | null, expression: Expression): IrExpression[] | null {
    const numbers =
      value?.kind === 'list'
        ? value.items.map((item, i) => requireNumber(item, findItemExpression(expression, i)))
        : [requireNumber(value, expression)]
    return numbers.every((number) => number !== null) ? numbers : null
  }

  function insertMachine({ name, title, parsed, span: useSpan }: Machine, inputs: IrExpression[], span: Span, path: string): Value | null {
    const { source, program, diagnostics } = parsed
    const channels = program && checkMachine(name, parsed, program, inputs)
    const error = diagnostics.find(({ severity }) => severity === 'error')
    if (error) reportFailure(createFailure(title, source, error), useSpan)
    if (error || !channels) return null
    const { inputCount, outputs } = channels
    if (inputCount !== inputs.length) {
      report(`"${path}" ${describeInputs(inputCount, path, inputs.length)}`, span)
      return null
    }
    if (outputs.length === 0) {
      report(`"${path}" has no outputs, so it gives nothing`, span)
      return null
    }
    return outputs.length === 1 ? outputs[0]! : { kind: 'list', items: outputs, isComplete: true }
  }

  /** Checks the statements of a machine, in the place of its call. */
  function checkMachine(name: string, { diagnostics }: ParsedSource, { statements }: Program, inputs: IrExpression[]) {
    const { source, scope, namePrefix, isLeftOut } = current
    const outer = { source, scope, namePrefix, isLeftOut }
    const ownScope: Scope = { parent: null, block: null, declaration: null, name: null, variables: new Map(), declaredNames: findDeclaredNames(statements) }
    const leaveChannels = enterChannels(inputs.map((input) => current.builder.createLocal(input)))
    const leaveOthers = [enterSeeds(name), enterLibs()]
    Object.assign(current, {
      source: { kind: 'machine', statements, diagnostics },
      scope: ownScope,
      namePrefix: `${namePrefix}${name}.`,
      // Its errors have nothing to do with the code around the call.
      isLeftOut: false,
    })
    statements.forEach(checkSourceStatement)
    Object.assign(current, outer)
    for (const leave of leaveOthers) leave()
    return leaveChannels()
  }

  return { checkMachineUse, checkMachineCall }
}

function isInLoop(scope: Scope | null): boolean {
  return scope !== null && (scope.block === 'loop' || isInLoop(scope.parent))
}

/** How messages go on that tell how many inputs a machine has, and not as many as it was given. */
function describeInputs(count: number, path: string, given: number): string {
  if (count === 0) return `takes no inputs, but it is given ${given}. Call it as "${path}()"`
  return `takes ${count} input${count === 1 ? '' : 's'}, as in "${getInputExample(path, count)}", not ${given}`
}

function getInputExample(path: string, count: number): string {
  // With many of them, the first ones are enough to show how it goes.
  const inputs = Array.from({ length: Math.min(count, 2) }, (_, i) => `in[${i}]`).join(', ')
  return `${path}(${count === 1 ? inputs : `[${inputs}${count > 2 ? ', ...' : ''}]`})`
}
