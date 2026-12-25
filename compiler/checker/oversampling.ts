import { translateDownsample } from '../../runtime/oversampling'
import { evaluateConstant } from '../constants'
import { createConstant } from '../ir'
import type { Steps } from '../patch-builder'
import type { OversampleStatement } from '../syntax'
import type { BranchChecker } from './branches'
import type { CodeChecker, Place } from './context'
import type { Reporter } from './reporter'
import type { SignalTracker } from './signals'
import type { ValueTracker } from './value-tracker'

/** With 1, the statements run as if they stood there without it. */
const amounts: readonly number[] = [1, 2, 4, 8]

/** How often statements can run per sample if one `oversample` contains another. */
const maxTotal = 16

const example = 'oversample (4) { ... }'

/** Creates what checks `oversample`, which runs its statements several times per sample, as steps that go on from one another. */
export function createOversamplingChecker(
  current: Place,
  { report, reportMismatch }: Reporter,
  { isUndecided }: ValueTracker,
  { getTarget, createStepTable, createLine }: SignalTracker,
  { checkBranch }: BranchChecker,
  { checkExpression }: CodeChecker,
) {
  function checkOversample(statement: OversampleStatement): void {
    const { builder, oversampling } = current
    const amount = checkAmount(statement)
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
      const steps = builder.openSteps(amount)
      checkBranch(statement.body, 'oversample')
      finishSteps(steps)
    }
    current.oversampling = oversampling
    current.depth--
  }

  /** Any of them if it is not known, or if there was an error, so that the statements can be checked all the same. */
  function checkAmount({ args, headerSpan }: OversampleStatement): number {
    const [argument] = args
    const checked = args.map(checkExpression)[0]
    if (!argument || args.length > 1) {
      report(`"oversample" takes one value, how often its statements run per sample, as in "${example}"`, headerSpan)
      return 2
    }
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

  /** Ends the steps, and gives the variables and outputs from outside what they assigned. */
  function finishSteps(steps: Steps): void {
    const { builder } = current
    const results = Array.from(steps.assigned, ([key, variable]) => {
      const table = createStepTable(steps)
      steps.block.body.push({ kind: 'writeTable', table, index: steps.index, value: steps.copies.get(key)! })
      return { variable, table }
    })
    builder.closeSteps(steps)
    for (const { variable, table } of results) {
      const values = Array.from({ length: steps.amount }, (_, i) => builder.createLocal({ kind: 'readTable', type: 'sample', table, index: createConstant(i) }))
      const result = translateDownsample(values, (value) => builder.share(value), createLine)
      builder.setLocal(getTarget(variable).local, result)
    }
  }

  return { checkOversample }
}
