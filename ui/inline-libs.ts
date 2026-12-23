import { getDeclarations } from '../compiler/checker/declarations'
import { isExported } from '../compiler/checker/libs'
import { compile, diagnoseLib, isSamePatch, type Libs, type Machines } from '../compiler/compile'
import { hasErrors, type Span } from '../compiler/diagnostics'
import { languageNames } from '../compiler/language-names'
import { tokenize, type Token } from '../compiler/lexer'
import { parse } from '../compiler/parser'
import type { Declaration, Expression, MemberDeclaration, Statement } from '../compiler/syntax'
import { findLibUses, findMachineUses, sortByUse } from './lib-uses'
import { findNameUses } from './name-uses'
import { findCodeAbove, getStart } from './statement-comments'

export interface InlinedCode {
  /** The code as it was if there is a problem. */
  code: string
  /** Why the libs are not in it, to go on with after "because". Null if they are, or if it uses none. */
  problem: string | null
}

/** How long a line with an object can get before each member has a line of its own. */
const maxObjectLength = 100

/**
 * Puts the code of the user's own libs into that of a patch, as far as the patch or another lib uses
 * it. The other libs stay as they are, and so do the other machines, which are those that come with the app. The result is only used if it compiles to the same patch.
 */
export function inlineLibs(code: string, ownLibs: Libs, otherLibs: Libs, otherMachines: Machines = new Map()): InlinedCode {
  const fail = (problem: string): InlinedCode => ({ code, problem })
  // The compiler takes one with the name and the code of a standard lib for that, so it can stay too.
  const libs = Array.from(ownLibs, ([name, code]) => ({ name, code })).filter(({ name, code }) => otherLibs.get(name) !== code)
  const names = new Set(findLibUses(code).map(({ name }) => name))
  const usedLibs = sortByUse(libs, libs.filter(({ name }) => names.has(name)))
  for (const { name } of [code, ...usedLibs.map(({ code }) => code)].flatMap(findLibUses)) {
    if (!ownLibs.has(name) && !otherLibs.has(name)) return fail(`there is no lib "${name}"`)
  }
  if (usedLibs.length === 0) return { code, problem: null }
  // One of the user can need the same libs, which would not be there any more.
  if (findMachineUses(code).some(({ name }) => !otherMachines.has(name))) return fail('the patch uses machines of your own')
  const allLibs = new Map([...otherLibs, ...ownLibs])
  const options = { standardLibs: otherLibs, machines: otherMachines, standardMachines: otherMachines }
  // An error is also one of the libs further back that use the lib, so this finds the one that has it.
  const wrongLib = usedLibs.find(({ name, code }) => hasErrors(diagnoseLib(code, { name, libs: allLibs, ...options })))
  if (wrongLib) return fail(`the lib "${wrongLib.name}" has an error`)
  if (!compile(code, allLibs, options).patch) return fail('the patch has an error')

  const { code: inlined, neededCode } = new Inliner(code, new Map(usedLibs.map(({ name, code }) => [name, code]))).inline()
  // Without what the patch does not use, which can leave values in the module that nothing reads. The
  // starting numbers of `noise` follow from names, of which some are new.
  const expected = compile(code, new Map([...otherLibs, ...neededCode]), { hasEqualSeeds: true, ...options }).patch
  const actual = compile(inlined, otherLibs, { hasEqualSeeds: true, ...options }).patch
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

/** A statement of a patch or a lib that declares what `useLib` gives it. */
interface LibStatement {
  statement: Declaration | MemberDeclaration
  lib: string
  /** The exports that are used through it. */
  exports: ReadonlySet<string>
}

/** What is needed of a lib, by the patch and by all other libs together. */
interface NeededLib {
  parsed: ParsedCode
  /** In the order of the lib, as are the statements. */
  exports: string[]
  statements: Statement[]
  /** Those of the statements that get something from other libs of the user. */
  libStatements: LibStatement[]
}

/** Expects a patch and libs without errors, and each lib behind those that it uses. */
class Inliner {
  private readonly patch: ParsedCode
  private readonly parsedLibs: ReadonlyMap<string, ParsedCode>
  /** Those of the patch. */
  private readonly libStatements: LibStatement[]
  private readonly neededLibs: ReadonlyMap<string, NeededLib>
  /** All names that a new one could be mistaken for. */
  private readonly takenNames: Set<string>
  /** What each export is called in the patch, by lib. Only has the libs whose code is there already. */
  private readonly newNames = new Map<string, ReadonlyMap<string, string>>()

  constructor(code: string, libs: Libs) {
    this.patch = parseCode(code)
    this.parsedLibs = new Map(Array.from(libs, ([name, code]) => [name, parseCode(code)]))
    this.libStatements = this.findLibStatements(this.patch.statements)
    this.neededLibs = this.findNeededLibs()
    this.takenNames = new Set([...languageNames, ...[code, ...libs.values()].flatMap(findNames)])
  }

  /** Also returns the code that is needed of each lib, as it is there. */
  inline(): { code: string; neededCode: Libs } {
    const edits = this.libStatements.flatMap((libStatement) => this.replaceLibStatement(libStatement))
    const neededCode = new Map(Array.from(this.neededLibs, ([name, lib]) => [name, copyNeededCode(lib)]))
    return { code: applyEdits(this.patch.code, edits), neededCode }
  }

  private findLibStatements(statements: readonly Statement[]): LibStatement[] {
    return statements.flatMap((statement) => {
      if (statement.kind !== 'declaration' && statement.kind !== 'memberDeclaration') return []
      const lib = findLib(statement.value)
      const parsed = lib === null ? undefined : this.parsedLibs.get(lib)
      if (lib === null || !parsed) return []
      if (statement.kind === 'memberDeclaration') return { statement, lib, exports: new Set(statement.names.map(({ name }) => name)) }
      const uses = findNameUses(statements, new Set([statement.name]))
      return { statement, lib, exports: new Set(uses.flatMap(({ members }) => members ?? findExports(parsed))) }
    })
  }

  private findNeededLibs(): Map<string, NeededLib> {
    const neededLibs = new Map<string, NeededLib>()
    const uses = [...this.libStatements]
    // From the back, so that all uses of a lib are known when it is its turn.
    for (const [name, parsed] of [...this.parsedLibs].reverse()) {
      const usesOfLib = uses.filter(({ lib }) => lib === name)
      if (usesOfLib.length === 0) continue
      const exports = findExports(parsed).filter((name) => usesOfLib.some((use) => use.exports.has(name)))
      const statements = findNeededStatements(parsed, exports)
      const libStatements = this.findLibStatements(statements).map((libStatement) => {
        if (!isTakenApart(libStatement.statement)) return libStatement
        // Unlike the patch, a lib need not get what it does not use.
        const used = findNameUses(statements, libStatement.exports).map(({ name }) => name)
        return { ...libStatement, exports: new Set([...libStatement.exports].filter((name) => used.includes(name))) }
      })
      neededLibs.set(name, { parsed, exports, statements, libStatements })
      uses.push(...libStatements)
    }
    return neededLibs
  }

  private replaceLibStatement(libStatement: LibStatement): Edit[] {
    const { statement, lib } = libStatement
    const { code } = this.patch
    const block = this.newNames.has(lib) ? null : this.createBlock(lib)
    const lineEnd = findLineEnd(code, statement.span.end)
    const rest = code.slice(statement.span.end, lineEnd).trim()
    // Whether nothing but a comment follows on the same line.
    const isLast = rest === '' || rest.startsWith('//')
    const start = isFirstOnLine(code, statement.span.start) ? '' : '\n'
    const end = block ? `\n${createEnd(lib)}` : ''
    const endsAt = isLast ? lineEnd : skipSpaces(code, statement.span.end)
    const endEdit: Edit = { start: isLast ? lineEnd : statement.span.end, end: endsAt, text: `${end}${isLast ? '' : '\n'}` }

    if (isTakenApart(statement)) {
      // The exports already have the names that the patch uses. What the user wrote next to them stays.
      const text = joinComments(code, statement.span, isLast ? rest : '', block ?? createReference(libStatement))
      return [{ start: statement.span.start, end: endEdit.end, text: start + text + endEdit.text }]
    }
    const { span } = statement.value
    const before = [...findComments(code, span), ...(block === null ? [] : [block, ''])].map((line) => `${line}\n`).join('')
    const edits = [{ start: statement.span.start, end: statement.span.start, text: before && start + before }, { ...span, text: this.createLibObject(libStatement) }]
    return block === null ? edits : [...edits, endEdit]
  }

  /** What stands for a lib that is not taken apart. */
  private createLibObject({ lib, exports }: LibStatement): string {
    return createObject(new Map(Array.from(this.newNames.get(lib)!).filter(([name]) => exports.has(name))))
  }

  /**
   * The code of a lib that the patch and all other libs need together, with a comment above it, and
   * without one at its end. The libs that it uses stand in front, unless they are there already.
   */
  private createBlock(name: string): string {
    const { parsed, exports, statements, libStatements } = this.neededLibs.get(name)!
    let before = ''
    for (const { lib } of libStatements) {
      if (!this.newNames.has(lib)) before += `${this.createBlock(lib)}\n${createEnd(lib)}\n\n`
    }

    const uses = this.libStatements.filter((use) => use.lib === name).map(({ statement }) => statement)
    // The patch declares these itself, and only once.
    const keptNames = new Set(uses.filter(isTakenApart).flatMap(getDeclarations).map(({ name }) => name))
    const prefix = uses[0]?.kind === 'declaration' ? uses[0].name : createPrefix(name)
    const takenApart = libStatements.filter(({ statement }) => isTakenApart(statement))
    const others = statements.filter((statement) => !takenApart.some((use) => use.statement === statement))
    const { newNames, partsNames } = this.findNewNames(others, keptNames, prefix)
    for (const { lib, exports } of takenApart) for (const name of exports) newNames.set(name, this.newNames.get(lib)!.get(name)!)
    this.newNames.set(name, new Map(exports.map((name) => [name, newNames.get(name)!])))

    const code = copyStatements(parsed, statements, (statement, comment) => {
      const libStatement = libStatements.find((use) => use.statement === statement)
      if (libStatement && isTakenApart(libStatement.statement)) return joinComments(parsed.code, statement.span, comment.trim(), createReference(libStatement))
      const object = libStatement && this.createLibObject(libStatement)
      return renameStatement(parsed, statement, newNames, partsNames.get(statement), object) + comment
    })
    const heading = `// From the lib "${name}"${exports.length === 0 ? ', of which nothing is used' : `: ${exports.join(', ')}`}`
    return before + (code === '' ? heading : `${heading}\n${code.startsWith('//') ? '\n' : ''}${code}`)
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

/** The needed statements of a lib, which get only what is needed of other libs in turn. */
function copyNeededCode({ parsed: { code }, statements, libStatements }: NeededLib): string {
  return statements
    .map((statement) => {
      const use = libStatements.find((use) => use.statement === statement)
      if (use && isTakenApart(use.statement)) return `const { ${[...use.exports].join(', ')} } = useLib('${use.lib}');`
      return code.slice(getStart(statement), statement.span.end)
    })
    .join('\n')
}

/** What stands in the place of a statement whose names come from the code of a lib further up. */
function createReference({ lib, exports }: LibStatement): string {
  return `// From the lib "${lib}" above: ${[...exports].join(', ')}`
}

function createEnd(lib: string): string {
  return `// End of the lib "${lib}"`
}

/** The comments in a statement that goes away and the one next to it, if any, with a text below them. */
function joinComments(code: string, span: Span, comment: string, text: string): string {
  return [...findComments(code, span), ...(comment === '' ? [] : [comment]), text].join('\n')
}

/** The start of the new names if no variable of the patch has the lib: `myOsc` for `My osc`. */
function createPrefix(lib: string): string {
  const [first = '', ...others] = lib.normalize('NFD').replace(/\p{M}/gu, '').match(/[A-Za-z0-9]+/g) ?? []
  const start = first.replace(/^[A-Z]+(?![a-z])|^[A-Z]/, (letters) => letters.toLowerCase())
  const prefix = [start, ...others.map((word) => word[0]!.toUpperCase() + word.slice(1))].join('')
  return /^[a-z]/.test(prefix) ? prefix : `lib${prefix}`
}

/** A statement of a lib with the new names, and without `export`. If it gets another lib, `object` stands for that. */
function renameStatement(
  { code, tokens }: ParsedCode,
  statement: Statement,
  newNames: ReadonlyMap<string, string>,
  partsName: string | undefined,
  object: string | undefined,
): string {
  const start = getStart(statement)
  const edits: Edit[] = []
  if (start < statement.span.start) edits.push({ start, end: skipSpaces(code, start + 'export'.length), text: '' })
  for (const { name, span, isShorthand } of findNameUses(statement, new Set(newNames.keys()))) {
    const newName = newNames.get(name)!
    if (newName !== name) edits.push({ ...span, text: isShorthand ? `${name}: ${newName}` : newName })
  }
  if (statement.kind === 'declaration' && object !== undefined) {
    const { span, value } = statement
    edits.push({ start: span.start, end: span.start, text: findComments(code, value.span).map((comment) => `${comment}\n`).join('') })
    edits.push({ ...value.span, text: object })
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
 * all of it, so it is there too. `copy` gets the comment next to a statement as well, or an empty text.
 */
function copyStatements({ code, statements }: ParsedCode, needed: readonly Statement[], copy: (statement: Statement, comment: string) => string): string {
  let text = needed.length > 0 ? findIntroduction(code) : ''
  let hasGap = text !== ''
  for (const [i, statement] of statements.entries()) {
    const previous = statements[i - 1]
    const above = findCodeAbove(code, statements, i)
    const { lines } = above
    if (above.hasGap) hasGap = true
    if (!needed.includes(statement)) continue
    const isOnSameLine = previous !== undefined && lines.length === 1
    const rest = code.slice(statement.span.end, findLineEnd(code, statement.span.end))
    const copied = copy(statement, rest.trim().startsWith('//') ? rest : '')
    // Either of them can have become a comment, or start with one.
    const canShareLine = isOnSameLine && needed.includes(previous) && !copied.startsWith('//') && !endsWithComment(text)
    const separator = text === '' ? '' : hasGap ? '\n\n' : canShareLine ? ' ' : '\n'
    const comments = above.comments.map((line) => `${line}\n`).join('')
    const indentation = isOnSameLine ? '' : lines.at(-1)!
    text += separator + comments + indentation + copied
    hasGap = false
  }
  return text
}

/** Whether the last line is nothing but a comment. */
function endsWithComment(text: string): boolean {
  return text.slice(text.lastIndexOf('\n') + 1).trim().startsWith('//')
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
