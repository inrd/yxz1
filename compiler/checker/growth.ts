import { createError, type Span } from '../diagnostics'
import type { Pass, Place } from './context'
import { describeScope } from './messages'

/**
 * How much the calls of functions, the passes of loops, the items of `makeList` and the machines can
 * insert together: how many expressions are translated for them, and how many locals a patch can have
 * then. All of them can multiply without end, so this keeps compiling fast, and the patch within what
 * browsers accept.
 */
const maxInsertedExpressions = 100_000
const maxInsertedLocals = 40_000

/**
 * How many expressions can be inserted to check functions by themselves. None of that gets into the patch
 * either, and a lib has all of its functions checked, however few of them are called. All standard libs
 * together take about a third of this.
 */
const maxCheckedExpressions = 400_000

/**
 * How many expressions can be translated for the functions that give the items of tables. None of that
 * gets into the patch, so there can be more of them.
 */
const maxFillExpressions = 1_000_000

/** What was inserted so far. */
export interface Growth {
  expressions: number
  locals: number
}

const callReason = 'Each call inserts the whole body of the function, and of all functions that it calls in turn'
const repetitionReasons: Record<Pass['kind'], string> = {
  loop: 'Each pass inserts the whole body of the loop, and of all functions that it calls',
  list: 'Each item inserts the whole body of the function that gives it, and of all functions that it calls',
}

export type GrowthChecker = ReturnType<typeof createGrowthChecker>

/** Creates what keeps functions and loops from making a patch too large. Only the first problem is reported. */
export function createGrowthChecker(current: Place) {
  let isOver = false
  let fillExpressions = 0
  let checkedExpressions = 0
  /** Whether a function is being checked by itself. */
  let isChecking = false

  /** Whether nothing more can be inserted. */
  function isTooLarge(): boolean {
    const maxExpressions = isChecking ? maxCheckedExpressions : maxInsertedExpressions
    return isOver || current.insertedExpressions > maxExpressions || current.builder.locals.length > maxInsertedLocals
  }

  function measure(): Growth {
    return { expressions: current.insertedExpressions, locals: current.builder.locals.length }
  }

  /** How much of what a patch can have of either was inserted for this. The one of which it has less left counts, so the shares of its parts fit to that of the patch. */
  function getShare({ expressions, locals }: Growth, whole = measure()): number {
    const isMostlyLocals = whole.locals / maxInsertedLocals > whole.expressions / maxInsertedExpressions
    return isMostlyLocals ? locals / maxInsertedLocals : expressions / maxInsertedExpressions
  }

  function report(message: string, span: Span): void {
    if (!isOver) current.source.diagnostics.push(createError(message, span))
    isOver = true
  }

  /** For a call that is nested too deeply. `recursionProblem` explains it if it would go on without end. */
  function reportDepth(span: Span, recursionProblem: string | null): void {
    report(recursionProblem ?? `The patch gets too large with this call. ${callReason}`, current.callSpan ?? span)
  }

  /** For a call that there is no space left for. */
  function reportCallGrowth(span: Span): void {
    // With passes done already, it is rather their number that is too large.
    const pass = current.passes.find(({ index }) => index > 0)
    if (pass) return reportRepetitionGrowth(pass)
    report(`The patch gets too large with this call. ${callReason}`, current.callSpan ?? span)
  }

  /** For a machine that there is no space left for. */
  function reportMachineGrowth(span: Span): void {
    report('The patch gets too large with this machine, because each one inserts all of its code, and that of the machines that it uses in turn', span)
  }

  /** For an object or a list that is picked, and has more numbers than there is space left for. */
  function reportPickGrowth(span: Span): void {
    if (current.callSpan || current.passes.some(({ index }) => index > 0)) return reportCallGrowth(span)
    report('The patch gets too large here, because each number of an object or a list is picked separately', span)
  }

  /**
   * For a loop or a list that there is no space left for, with the span of its header or call. The
   * outermost one that has repeated anything is the most likely reason.
   */
  function reportRepetitionGrowth(next: Pick<Pass, 'kind' | 'span'>): void {
    const pass = current.passes.find(({ index }) => index > 0)
    const { scope, callSpan } = pass ?? current
    const { kind, span } = pass ?? next
    const reason = repetitionReasons[kind]
    if (callSpan) report(`The patch gets too large with this call, because of a ${kind} in ${describeScope(scope)}. ${reason}`, callSpan)
    else report(`The patch gets too large with this ${kind}. ${reason}`, span)
  }

  /** Whether no more items of tables can be computed. */
  function isFillTooLarge(): boolean {
    return isOver || fillExpressions > maxFillExpressions
  }

  /** Lets what is inserted for an item of a table count towards that limit instead of the size of the patch. */
  function countFill<Result>(translate: () => Result): Result {
    const { insertedExpressions } = current
    current.insertedExpressions = 0
    const result = translate()
    fillExpressions += current.insertedExpressions
    current.insertedExpressions = insertedExpressions
    return result
  }

  /** Lets what is inserted to check a function by itself count towards that limit instead of the size of the patch. */
  function countCheck<Result>(check: () => Result): Result {
    // One within another counts together with it.
    if (isChecking) return check()
    const { insertedExpressions } = current
    current.insertedExpressions = checkedExpressions
    isChecking = true
    const result = check()
    isChecking = false
    checkedExpressions = current.insertedExpressions
    current.insertedExpressions = insertedExpressions
    return result
  }

  function reportFillGrowth(span: Span): void {
    report('Computing the items of the tables takes too long. Use fewer items, or a function with less to compute for each', current.callSpan ?? span)
  }

  return { measure, getShare, isTooLarge, isFillTooLarge, countFill, countCheck, reportFillGrowth, reportDepth, reportCallGrowth, reportMachineGrowth, reportPickGrowth, reportRepetitionGrowth }
}
