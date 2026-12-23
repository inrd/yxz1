import { positionAt, type Diagnostic, type Span } from '../diagnostics'
import type { Reporter } from './reporter'

/** Why a source that others can use, such as a lib, cannot be used. */
export interface Failure {
  /** The names of the sources from the one that is used to the one with the problem, each used by the one before. */
  path: string[]
  /** To go on with after the name of the last one. */
  problem: string
  /** The names of those that use each other in a circle, if that is the problem. The last one uses the first one. */
  circle: string[] | null
}

/** Creates what tells why something cannot be used, also through others of its kind. `kind` is how messages name one. */
export function createFailureTracker(kind: 'lib' | 'machine', { report }: Reporter) {
  /** Those that errors tell about, by the place of the error. */
  const reported = new Map<Span, Failure>()

  /** For the first error in a source. If that tells about the failure of another one, goes on from there. */
  function createFailure(name: string, source: string, { message, span }: Diagnostic): Failure {
    const cause = reported.get(span)
    if (!cause) return { path: [name], problem: `has an error in line ${positionAt(source, span.start).line}: ${message}`, circle: null }
    return cause.circle?.includes(name) ? createCircle(name, cause.circle) : { ...cause, path: [name, ...cause.path] }
  }

  function createCircle(name: string, circle: string[]): Failure {
    const start = circle.indexOf(name)
    const names = [...circle.slice(start), ...circle.slice(0, start)]
    const uses = names.map((user, i) => `"${user}" uses "${names[(i + 1) % names.length]}"`)
    const reason = names.length === 1 ? 'it uses itself' : `${kind}s cannot use each other in a circle: ${uses.slice(0, -1).join(', ')}, and ${uses.at(-1)}`
    return { path: [name], problem: `cannot be used, because ${reason}`, circle }
  }

  function reportFailure(failure: Failure, span: Span): void {
    const { path: [first, ...others], problem } = failure
    report(`The ${kind} "${first}" ${others.map((name) => `uses "${name}", which `).join('')}${problem}`, span)
    reported.set(span, failure)
  }

  return { createFailure, createCircle, reportFailure }
}
