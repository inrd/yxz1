import { evaluateConstant } from '../constants'
import { createConstant } from '../ir'
import type { StepFilter, Steps } from '../patch-builder'
import type { Expression, OversampleStatement } from '../syntax'
import type { BranchChecker } from './branches'
import type { CodeChecker, Place } from './context'
import { describeKind, describeUse } from './messages'
import { findMemberExpression, type ObjectChecker } from './objects'
import type { Reporter } from './reporter'
import type { SignalTracker } from './signals'
import type { ValueTracker } from './value-tracker'
import type { Value } from './values'

/** With 1, the statements run as if they stood there without it. */
const amounts: readonly number[] = [1, 2, 4, 8]

/** How often statements can run per sample if one `oversample` contains another. */
const maxTotal = 16

const example = 'oversample (4) { ... }'

const filterOption = { name: 'filter', isRequired: false, example: "'lowLatency'" }

/** Creates what checks `oversample`, which runs its statements several times per sample, as steps that go on from one another. */
export function createOversamplingChecker(
  current: Place,
  { report, reportMismatch }: Reporter,
  { isUndecided, findUnknown, requireNumber }: ValueTracker,
  { getTarget, createStepTable, downsample }: SignalTracker,
  { checkOptions }: ObjectChecker,
  { checkBranch }: BranchChecker,
  { checkValue }: CodeChecker,
) {
  function checkOversample(statement: OversampleStatement): void {
    const { builder, oversampling } = current
    const { amount, filter } = checkHeader(statement)
    // Nests in the stack as an expression does.
    current.depth++
    if (current.depth > current.deepest) current.deepest = current.depth
    current.oversampling = { total: (oversampling?.total ?? 1) * amount }
    if (current.oversampling.total > maxTotal) {
      reportMismatch(`The amounts of an "oversample" inside of another one multiply, here to ${current.oversampling.total}, but they can be up to ${maxTotal} together`, statement.headerSpan)
    }
    if (amount === 1) {
      checkBranch(statement.body, 'oversample')
    } else {
      const steps = builder.openSteps(amount, filter)
      checkBranch(statement.body, 'oversample')
      finishSteps(steps)
    }
    current.oversampling = oversampling
    current.depth--
  }

  /** Has some amount and filter even if there was an error, so that the statements can be checked all the same. */
  function checkHeader({ args, headerSpan }: OversampleStatement): { amount: number; filter: StepFilter } {
    const [amount, options] = args.map(checkValue)
    if (args.length < 1 || args.length > 2) {
      report(`"oversample" takes how often its statements run per sample, and after that only options, as in "${example}"`, headerSpan)
      return { amount: 2, filter: 'linearPhase' }
    }
    return { amount: amount ? checkAmount(amount, args[0]!) : 2, filter: options ? checkFilter(options, args[1]!) : 'linearPhase' }
  }

  /** Any of them if it is not known, or if there was an error. */
  function checkAmount(value: Value, argument: Expression): number {
    const checked = requireNumber(value, argument)
    if (!checked || isUndecided(checked)) return 2
    const amount = evaluateConstant(checked)
    if (amount !== null && amounts.includes(amount)) return amount
    reportMismatch(
      amount === null
        ? 'The amount of "oversample" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'
        : `The amount of "oversample" has to be 2, 4 or 8, or 1 for none, not ${amount}`,
      argument.span,
    )
    return 2
  }

  /** The default if it is not known, or if there was an error. */
  function checkFilter(options: Value, expression: Expression): StepFilter {
    const filter = checkOptions('oversample', [filterOption], options, expression) && options.kind === 'object' ? options.members.get('filter') : undefined
    if (!filter) return 'linearPhase'
    const unknown = findUnknown(filter)
    if (unknown && (unknown.use === null || unknown.use === 'symbol')) {
      unknown.use = 'symbol'
      return 'linearPhase'
    }
    if (filter.kind === 'symbol' && (filter.name === 'linearPhase' || filter.name === 'lowLatency')) return filter.name
    const actual = filter.kind === 'symbol' ? `'${filter.name}'` : unknown ? describeUse(unknown) : describeKind(filter)
    reportMismatch(`The option "filter" of "oversample" has to be 'linearPhase' or 'lowLatency', not ${actual}`, findMemberExpression(expression, 'filter').span)
    return 'linearPhase'
  }

  /** Ends the steps, and gives the variables and outputs from outside what they assigned. */
  function finishSteps(steps: Steps): void {
    const { builder } = current
    const results = Array.from(steps.assigned, ([key, variable]) => {
      const table = createStepTable(steps)
      steps.block.body.push({ kind: 'writeTable', table, index: steps.index, value: steps.copies.get(key)! })
      return { variable, table }
    })
    builder.closeSteps(steps)
    for (const [number, { variable, table }] of results.entries()) {
      const values = Array.from({ length: steps.amount }, (_, i) => builder.createLocal({ kind: 'readTable', type: 'sample', table, index: createConstant(i) }))
      const result = downsample(steps, number, values)
      builder.setLocal(getTarget(variable).local, result)
    }
  }

  return { checkOversample }
}
