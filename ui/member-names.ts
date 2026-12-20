/**
 * Whether a name is that of a member or a method, going by the token before it and the code after it.
 * It can then be the same as a name of the language, but has nothing to do with it.
 */
export function isMemberName(previous: string | undefined, after: string): boolean {
  return previous === '.' || ((previous === '{' || previous === ',') && /^\s*:/.test(after))
}
