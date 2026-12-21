import { createError, type Span } from '../diagnostics'
import type { Pass, Place } from './context'
import { describeScope } from './messages'

export type Reporter = ReturnType<typeof createReporter>

/** Creates what reports the errors, where the checker is at the moment. */
export function createReporter(current: Place) {
  let problemCount = 0

  /** How many errors were found so far, also those that were known already. */
  function countProblems(): number {
    return problemCount
  }

  /** A body that is inserted has been checked before, so only `reportInCall` finds anything new there. */
  function report(message: string, span: Span): void {
    if (!current.callSpan) add(message + describePasses(current.passes), span)
  }

  /** Reports a wrong use of memory, or of what stands in its place. If that is an argument, it only shows in the call. */
  function reportUse(message: string, span: Span): void {
    if (current.callSpan) reportMismatch(message, span)
    else report(message, span)
  }

  /** Reports what only the value of something makes wrong, so that it does not matter in code that never runs. */
  function reportValue(message: string, span: Span): void {
    if (!current.isLeftOut) reportMismatch(message, span)
  }

  /** Reports what cannot be done in more than one pass of a loop, whichever it is. */
  function reportRepetition(message: string, span: Span): void {
    if (current.callSpan) addOnce(`This call does not fit ${describeScope(current.scope)}. ${message}`, current.callSpan)
    else add(message, span)
  }

  /** Reports why a zbuf, delay or timer cannot be created. */
  function reportCreation(name: string, message: string, span: Span): void {
    reportInCall(`cannot create "${name}" in`, message, span)
  }

  /** Like `reportCreation`, for what only a value makes wrong, as in `reportValue`. */
  function reportCreationValue(name: string, message: string, span: Span): void {
    if (!current.isLeftOut) reportCreation(name, message, span)
  }

  /**
   * Reports that something is not the kind of value that it has to be. Only once per call,
   * because a single wrong value can be used in many places of a function.
   */
  function reportMismatch(message: string, span: Span): void {
    // What kind of value something is can depend on the pass of a loop.
    if (current.isLeftOut && current.passes.length > 0) return
    const problem = 'does not fit'
    const isKnown = current.source.diagnostics.some(({ message, span }) => span.start === current.callSpan?.start && message.startsWith(`This call ${problem}`))
    if (isKnown) problemCount++
    else reportInCall(problem, message, span)
  }

  /** Reports what can depend on a call. If it does, the error belongs there, and `problem` relates the call to the function. */
  function reportInCall(problem: string, message: string, span: Span): void {
    if (!current.callSpan) return report(message, span)
    if (!current.isLeftOut) addOnce(`This call ${problem} ${describeScope(current.scope)}. ${message}${describePasses(current.passes)}`, current.callSpan)
  }

  function addOnce(message: string, span: Span): void {
    const isKnown = current.source.diagnostics.some((known) => known.message === message && known.span.start === span.start && known.span.end === span.end)
    if (isKnown) problemCount++
    else add(message, span)
  }

  function add(message: string, span: Span): void {
    problemCount++
    current.source.diagnostics.push(createError(message, span))
  }

  return { countProblems, report, reportUse, reportValue, reportRepetition, reportCreation, reportCreationValue, reportMismatch, reportInCall }
}

/** In which passes of loops an error is, for the end of a message. Empty in the first ones, where it rather does not depend on the pass. */
function describePasses(passes: readonly Pass[]): string {
  return passes.some(({ index }) => index > 0) ? `. This happens at ${passes.map(({ label }) => label).join(' and ')}` : ''
}
