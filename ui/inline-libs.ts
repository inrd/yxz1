import { getDeclarations } from '../compiler/checker/declarations'
import { isExported } from '../compiler/checker/libs'
import { compile, diagnoseLib, isSamePatch, type Libs } from '../compiler/compile'
import { hasErrors, type Span } from '../compiler/diagnostics'
import { languageNames } from '../compiler/language-names'
import { tokenize, type Token } from '../compiler/lexer'
import { parse } from '../compiler/parser'
import type { Declaration, Expression, MemberDeclaration, Statement } from '../compiler/syntax'
import { findLibUses } from './lib-uses'
import { findNameUses } from './name-uses'

export interface InlinedCode {
  /** The code as it was if there is a problem. */
  code: string
  /** Why the libs are not in it, to go on with after "because". Null if they are, or if it uses none. */
  problem: string | null
}

/** How long a line with an object can get before each member has a line of its own. */
const maxObjectLength = 100

/**
 * Puts the code of the user's own libs into that of a patch, as far as the patch uses it. The other
 * libs stay as they are. The result is only used if it compiles to the same patch.
 */
export function inlineLibs(code: string, ownLibs: Libs, otherLibs: Libs): InlinedCode {
  const names = new Set(findLibUses(code).map(({ name }) => name))
  const fail = (problem: string): InlinedCode => ({ code, problem })
  for (const name of names) if (!ownLibs.has(name) && !otherLibs.has(name)) return fail(`there is no lib "${name}"`)
  const usedLibs = new Map([...ownLibs].filter(([name]) => names.has(name)))
  if (usedLibs.size === 0) return { code, problem: null }
  for (const [name, lib] of usedLibs) if (hasErrors(diagnoseLib(lib))) return fail(`the lib "${name}" has an error`)
  if (!compile(code, new Map([...otherLibs, ...usedLibs])).patch) return fail('the patch has an error')

  const { code: inlined, neededCode } = new Inliner(code, usedLibs).inline()
  // Without what the patch does not use, which can leave values in the module that nothing reads. The
  // starting numbers of `noise` follow from names, of which some are new.
  const expected = compile(code, new Map([...otherLibs, ...neededCode]), { hasEqualSeeds: true }).patch
  const actual = compile(inlined, otherLibs, { hasEqualSeeds: true }).patch
  const isSame = expected && actual && isSamePatch(expected, actual)
  return isSame ? { code: inlined, problem: null } : fail('the patch would not play the same with them')
}

/** A text to put in the place of another one. */
interface Edit extends Span {
  text: string
}

interface ParsedCode {
  code: string
  tokens: Token[]
  statements: Statement[]
}

/** A statement of a patch that declares what `useLib` gives it. */
interface LibStatement {
  statement: Declaration | MemberDeclaration
  lib: string
  /** The exports that the patch uses through it. */
  exports: ReadonlySet<string>
}

/** Expects a patch and libs without errors. */
class Inliner {
  private readonly patch: ParsedCode
  private readonly libStatements: LibStatement[]
  /** All names that a new one could be mistaken for. */
  private readonly takenNames: Set<string>
  /** The code of each lib that is needed, as it is there. */
  private readonly neededCode = new Map<string, string>()
  /** What each export is called in the patch, by lib. */
  private readonly newNames = new Map<string, ReadonlyMap<string, string>>()

  constructor(
    code: string,
    private readonly libs: Libs,
  ) {
    this.patch = parseCode(code)
    this.libStatements = this.findLibStatements()
    this.takenNames = new Set([...languageNames, ...[code, ...libs.values()].flatMap(findNames)])
  }

  inline(): { code: string; neededCode: Libs } {
    const edits = this.libStatements.flatMap((libStatement) => this.replaceLibStatement(libStatement))
    return { code: applyEdits(this.patch.code, edits), neededCode: this.neededCode }
  }

  private findLibStatements(): LibStatement[] {
    const { statements } = this.patch
    return statements.flatMap((statement) => {
      if (statement.kind !== 'declaration' && statement.kind !== 'memberDeclaration') return []
      const lib = findLib(statement.value)
      if (lib === null || !this.libs.has(lib)) return []
      if (statement.kind === 'memberDeclaration') return { statement, lib, exports: new Set(statement.names.map(({ name }) => name)) }
      const uses = findNameUses(statements, new Set([statement.name]))
      const members = uses.map(({ members }) => members ?? findExports(parseCode(this.libs.get(lib)!)))
      return { statement, lib, exports: new Set(members.flat()) }
    })
  }

  private replaceLibStatement({ statement, lib, exports }: LibStatement): Edit[] {
    const { code } = this.patch
    const isFirst = !this.newNames.has(lib)
    const block = isFirst ? this.createBlock(lib, statement) : null
    const names = this.newNames.get(lib)!
    const lineEnd = findLineEnd(code, statement.span.end)
    const rest = code.slice(statement.span.end, lineEnd).trim()
    // Whether nothing but a comment follows on the same line.
    const isLast = rest === '' || rest.startsWith('//')
    const start = isFirstOnLine(code, statement.span.start) ? '' : '\n'
    const end = block ? `\n// End of the lib "${lib}"` : ''
    const endsAt = isLast ? lineEnd : skipSpaces(code, statement.span.end)
    const endEdit: Edit = { start: isLast ? lineEnd : statement.span.end, end: endsAt, text: `${end}${isLast ? '' : '\n'}` }

    if (isTakenApart(statement)) {
      // The exports already have the names that the patch uses. What the user wrote next to them stays.
      const comments = [...findComments(code, statement.span), ...(isLast && rest !== '' ? [rest] : [])]
      const text = block ?? `// From the lib "${lib}" above: ${[...exports].join(', ')}`
      return [{ start: statement.span.start, end: endEdit.end, text: start + [...comments, text].join('\n') + endEdit.text }]
    }
    const { span } = statement.value
    const comments = findComments(code, span)
    const object = createObject(new Map(Array.from(names).filter(([name]) => exports.has(name))))
    const before = [...comments, ...(block === null ? [] : [block, ''])].map((line) => `${line}\n`).join('')
    const edits = [{ start: statement.span.start, end: statement.span.start, text: before && start + before }, { ...span, text: object }]
    return block === null ? edits : [...edits, endEdit]
  }

  /** The code of a lib that all statements of the patch need together, and a comment above it. */
  private createBlock(name: string, statement: Declaration | MemberDeclaration): string {
    const lib = parseCode(this.libs.get(name)!)
    const uses = this.libStatements.filter((use) => use.lib === name)
    const exports = findExports(lib).filter((name) => uses.some((use) => use.exports.has(name)))
    // The patch declares these itself, and only once.
    const keptNames = new Set(uses.flatMap(({ statement }) => (isTakenApart(statement) ? getDeclarations(statement).map(({ name }) => name) : [])))
    const needed = findNeededStatements(lib, exports)
    this.neededCode.set(name, needed.map((statement) => lib.code.slice(getStart(statement), statement.span.end)).join('\n'))

    const prefix = statement.kind === 'declaration' ? statement.name : createPrefix(name)
    const { newNames, partsNames } = this.findNewNames(needed, keptNames, prefix)
    this.newNames.set(name, new Map(exports.map((name) => [name, newNames.get(name)!])))
    const code = copyStatements(lib, needed, (statement) => renameStatement(lib, statement, newNames, partsNames.get(statement)))
    const heading = `// From the lib "${name}"${exports.length === 0 ? ', of which nothing is used' : `: ${exports.join(', ')}`}`
    return code === '' ? heading : `${heading}\n${code.startsWith('//') ? '\n' : ''}${code}`
  }

  /**
   * Finds names for what the statements of a lib declare. A statement that takes an object apart
   * cannot give its members other names, so the object gets one instead, in `partsNames`.
   */
  private findNewNames(statements: readonly Statement[], keptNames: ReadonlySet<string>, prefix: string) {
    for (let number = 1; ; number++) {
      const start = `${prefix}${number === 1 ? '' : number}_`
      const newNames = new Map<string, string>()
      const partsNames = new Map<Statement, string>()
      const added: string[] = []
      for (const statement of statements) {
        const names = getDeclarations(statement).map(({ name }) => name)
        const renamed = names.filter((name) => !keptNames.has(name))
        for (const name of names) newNames.set(name, name)
        if (renamed.length === 0) continue
        if (statement.kind === 'memberDeclaration') {
          const parts = `${start}parts${partsNames.size === 0 ? '' : partsNames.size + 1}`
          partsNames.set(statement, parts)
          added.push(parts)
          for (const name of renamed) newNames.set(name, `${parts}.${name}`)
        } else {
          for (const name of renamed) newNames.set(name, start + name)
          added.push(...renamed.map((name) => start + name))
        }
      }
      if (new Set(added).size < added.length || added.some((name) => this.takenNames.has(name))) continue
      for (const name of added) this.takenNames.add(name)
      return { newNames, partsNames }
    }
  }
}

function parseCode(code: string): ParsedCode {
  const tokens = tokenize(code, [])
  return { code, tokens, statements: parse(tokens, []).statements }
}

function findNames(code: string): string[] {
  return tokenize(code, []).flatMap(({ kind, text }) => (kind === 'name' ? text : []))
}

/** The name of the lib that a value stands for. Null if it is anything else. */
function findLib(value: Expression): string | null {
  const name = value.kind === 'call' && value.name === 'useLib' ? value.args[0] : undefined
  return name?.kind === 'symbol' ? name.name : null
}

/** Whether the exports can stand in the place of a statement under their own names. With `let`, the patch can change its variables. */
function isTakenApart({ kind, keyword }: Declaration | MemberDeclaration): boolean {
  return kind === 'memberDeclaration' && keyword === 'const'
}

function findExports({ statements }: ParsedCode): string[] {
  return statements.filter(isExported).flatMap(getDeclarations).map(({ name }) => name)
}

/** The statements of a lib that declare the names, and all that these need in turn, in the order of the lib. */
function findNeededStatements({ statements }: ParsedCode, names: readonly string[]): Statement[] {
  const owners = new Map(statements.flatMap((statement) => getDeclarations(statement).map(({ name }) => [name, statement])))
  const libNames = new Set(owners.keys())
  const needed = new Set(names.map((name) => owners.get(name)!))
  // Goes on with those that are added on the way.
  for (const statement of needed) for (const { name } of findNameUses(statement, libNames)) needed.add(owners.get(name)!)
  return statements.filter((statement) => needed.has(statement))
}

/** The start of the new names if no variable of the patch has the lib: `myOsc` for `My osc`. */
function createPrefix(lib: string): string {
  const [first = '', ...others] = lib.normalize('NFD').replace(/\p{M}/gu, '').match(/[A-Za-z0-9]+/g) ?? []
  const start = first.replace(/^[A-Z]+(?![a-z])|^[A-Z]/, (letters) => letters.toLowerCase())
  const prefix = [start, ...others.map((word) => word[0]!.toUpperCase() + word.slice(1))].join('')
  return /^[a-z]/.test(prefix) ? prefix : `lib${prefix}`
}

/** Where a statement of a lib starts, with `export`. */
function getStart(statement: Statement): number {
  return ('exportSpan' in statement ? statement.exportSpan : undefined)?.start ?? statement.span.start
}

/** A statement of a lib with the new names, and without `export`. */
function renameStatement({ code, tokens }: ParsedCode, statement: Statement, newNames: ReadonlyMap<string, string>, partsName: string | undefined): string {
  const start = getStart(statement)
  const edits: Edit[] = []
  if (start < statement.span.start) edits.push({ start, end: skipSpaces(code, start + 'export'.length), text: '' })
  for (const { name, span, isShorthand } of findNameUses(statement, new Set(newNames.keys()))) {
    const newName = newNames.get(name)!
    if (newName !== name) edits.push({ ...span, text: isShorthand ? `${name}: ${newName}` : newName })
  }
  if (statement.kind !== 'memberDeclaration') {
    for (const { name, nameSpan } of getDeclarations(statement)) edits.push({ ...nameSpan, text: newNames.get(name)! })
  } else if (partsName !== undefined) {
    const { names, span } = statement
    const opening = tokens.find((token) => token.text === '{' && token.span.start > span.start)!
    const closing = tokens.find((token) => token.text === '}' && token.span.start >= names.at(-1)!.nameSpan.end)!
    const comments = findComments(code, { start: opening.span.start, end: closing.span.end })
    edits.push({ start: span.start, end: span.start, text: comments.map((comment) => `${comment}\n`).join('') })
    edits.push({ start: opening.span.start, end: closing.span.end, text: partsName })
    const kept = names.map(({ name }) => name).filter((name) => newNames.get(name) === name)
    if (kept.length > 0) edits.push({ start: span.end, end: span.end, text: `\nconst { ${kept.join(', ')} } = ${partsName};` })
  }
  const shifted = edits.map((edit) => ({ ...edit, start: edit.start - start, end: edit.end - start }))
  return applyEdits(code.slice(start, statement.span.end), shifted)
}

/**
 * Some statements of a lib, with the comments right above and next to them, and an empty line where
 * there is one in the lib. A comment at the start of the lib that belongs to no statement is about
 * all of it, so it is there too.
 */
function copyStatements({ code, statements }: ParsedCode, needed: readonly Statement[], copy: (statement: Statement) => string): string {
  let text = needed.length > 0 ? findIntroduction(code) : ''
  let hasGap = text !== ''
  for (const [i, statement] of statements.entries()) {
    const start = getStart(statement)
    const previous = statements[i - 1]
    // The first line between two statements can end with a comment for the one before.
    const lines = code.slice(previous?.span.end ?? 0, start).split('\n')
    const linesAbove = lines.slice(previous ? 1 : 0, -1)
    const emptyLine = linesAbove.findLastIndex((line) => line.trim() === '')
    if (emptyLine >= 0) hasGap = true
    if (!needed.includes(statement)) continue
    const isOnSameLine = previous !== undefined && lines.length === 1
    const separator = text === '' ? '' : hasGap ? '\n\n' : isOnSameLine && needed.includes(previous) ? ' ' : '\n'
    const comments = linesAbove.slice(emptyLine + 1).map((line) => `${line}\n`).join('')
    const indentation = isOnSameLine ? '' : lines.at(-1)!
    const rest = code.slice(statement.span.end, findLineEnd(code, statement.span.end))
    text += separator + comments + indentation + copy(statement) + (rest.trim().startsWith('//') ? rest : '')
    hasGap = false
  }
  return text
}

/** The comment that a code starts with, if an empty line follows. */
function findIntroduction(code: string): string {
  return /^\s*((?:[ \t]*\/\/.*\n)+)[ \t]*\n/.exec(code.replaceAll('\r\n', '\n'))?.[1]!.trimEnd() ?? ''
}

/** An object that gives the exports of a lib the names that they have there. */
function createObject(names: ReadonlyMap<string, string>): string {
  if (names.size === 0) return '{}'
  const members = Array.from(names, ([name, newName]) => (name === newName ? name : `${name}: ${newName}`))
  const line = `{ ${members.join(', ')} }`
  return line.length <= maxObjectLength ? line : `{\n${members.map((member) => `  ${member},\n`).join('')}}`
}

/** The comments in a part of the code. */
function findComments(code: string, { start, end }: Span): string[] {
  const part = code.slice(start, end)
  let position = 0
  return tokenize(part, []).flatMap(({ span }) => {
    const between = part.slice(position, span.start)
    position = span.end
    return between.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  })
}

function isFirstOnLine(code: string, position: number): boolean {
  return code.slice(code.lastIndexOf('\n', position - 1) + 1, position).trim() === ''
}

function findLineEnd(code: string, position: number): number {
  const end = code.indexOf('\n', position)
  return end < 0 ? code.length : end
}

function skipSpaces(code: string, position: number): number {
  while (code[position] === ' ' || code[position] === '\t') position++
  return position
}

/** The edits must not overlap. Those at the same place take effect in their order. */
function applyEdits(text: string, edits: readonly Edit[]): string {
  let edited = ''
  let position = 0
  for (const { start, end, text: replacement } of edits.toSorted((a, b) => a.start - b.start || a.end - b.end)) {
    edited += text.slice(position, start) + replacement
    position = end
  }
  return edited + text.slice(position)
}
