import type { Statement } from '../compiler/syntax'

/** Where a statement starts, with `export`. */
export function getStart(statement: Statement): number {
  return ('exportSpan' in statement ? statement.exportSpan : undefined)?.start ?? statement.span.start
}

export interface CodeAbove {
  /** The lines from the statement before up to this one. The first and the last can be parts of a line, and are the same if both statements share it. */
  lines: string[]
  /** The lines right above, up to an empty one. Without errors in the code, these are all comments. */
  comments: string[]
  /** Whether there is an empty line. */
  hasGap: boolean
}

/** What stands above one of the statements of a code, going by its index. */
export function findCodeAbove(code: string, statements: readonly Statement[], index: number): CodeAbove {
  const previous = statements[index - 1]
  // The first line between two statements can end with a comment for the one before.
  const lines = code.slice(previous?.span.end ?? 0, getStart(statements[index]!)).split('\n')
  const linesAbove = lines.slice(previous ? 1 : 0, -1)
  const emptyLine = linesAbove.findLastIndex((line) => line.trim() === '')
  return { lines, comments: linesAbove.slice(emptyLine + 1), hasGap: emptyLine >= 0 }
}

/** The text of the comment right above a statement. Empty if there is none. */
export function findCommentText(code: string, statements: readonly Statement[], index: number): string {
  const { comments } = findCodeAbove(code, statements, index)
  const lines = comments.map((line) => line.trim())
  // With errors, there can be other code in between.
  const start = lines.findLastIndex((line) => !line.startsWith('//')) + 1
  return lines.slice(start).map((line) => line.replace(/^\/\/+ ?/, '')).join('\n').trim()
}
