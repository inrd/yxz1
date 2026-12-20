import { createError, type Diagnostic, type Span } from '../diagnostics'
import type { Place } from './context'
import { describeScope } from './messages'

export type Reporter = ReturnType<typeof createReporter>

/** Creates what reports the errors, where the checker is at the moment. */
export function createReporter(diagnostics: Diagnostic[], current: Place) {
  /** A body that is inserted has been checked before, so only `reportInCall` finds anything new there. */
  function report(message: string, span: Span): void {
    if (!current.callSpan) diagnostics.push(createError(message, span))
  }

  /** Reports why a zbuf, delay or timer cannot be created. */
  function reportCreation(name: string, message: string, span: Span): void {
    reportInCall(`cannot create "${name}" in`, message, span)
  }

  /**
   * Reports that something is not the kind of value that it has to be. Only once per call,
   * because a single wrong value can be used in many places of a function.
   */
  function reportMismatch(message: string, span: Span): void {
    const problem = 'does not fit'
    const isKnown = diagnostics.some(({ message, span }) => span.start === current.callSpan?.start && message.startsWith(`This call ${problem}`))
    if (!isKnown) reportInCall(problem, message, span)
  }

  /** Reports what can depend on a call. If it does, the error belongs there, and `problem` relates the call to the function. */
  function reportInCall(problem: string, message: string, span: Span): void {
    if (!current.callSpan) return report(message, span)
    const { start, end } = current.callSpan
    const callMessage = `This call ${problem} ${describeScope(current.scope)}. ${message}`
    const isKnown = diagnostics.some(({ message, span }) => message === callMessage && span.start === start && span.end === end)
    if (!isKnown) diagnostics.push(createError(callMessage, current.callSpan))
  }

  return { report, reportCreation, reportMismatch }
}
