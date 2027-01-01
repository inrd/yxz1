import type { Libs } from '../compiler/compile'
import type { Span } from '../compiler/diagnostics'
import { tokenize, type Token } from '../compiler/lexer'
import type { CodeSources } from './code-sources'
import { findPlace } from './cursor-place'
import { findCalledMachine, findDeclarableMembers, findMachineBraces, findScopeAt, listMembersAfterDot } from './cursor-scope'
import type { DocName } from './doc-index'
import { findDocumentedName } from './doc-lookup'
import { findExportComment, findExportEntry, listValidEntries } from './lib-exports'
import { findMachineEntry } from './machine-help'
import { describeMachine, describeMachineInput, describeMachineParam, readMachine } from './machine-info'
import { isMemberName } from './member-names'
import type { Description } from './name-description'
import { listArguments, listVisibleNames, type VisibleName } from './visible-names'

export interface FoundName {
  entry: Description
  span: Span
}

/**
 * Finds what describes the name at an offset of the code of a patch, a machine or a lib: a name of the language,
 * what a lib exports, a member of a bin, a machine, or an input or a param that its call sets. The entries are all names in the docs, which have
 * none for the libs of the user.
 * Null if there is nothing.
 */
export function findName(code: string, offset: number, entries: readonly DocName[], sources: CodeSources): FoundName | null {
  const { libs } = sources
  const machine = findMachine(code, offset, entries, sources)
  if (machine) return machine
  // First, because an export or a member of a bin can be called like a method.
  const known = findKnownName(code, offset, sources)
  if (known) {
    const { name, span } = known
    if (name.binMember) {
      const { usage, description } = name.binMember
      const id = entries.find(({ name }) => name === 'spectral')?.id ?? null
      return { entry: { id, name: name.name, usages: [usage], description }, span }
    }
    return { entry: findExportEntry(name, listValidEntries(entries, libs)) ?? describeExport(name, libs), span }
  }
  const found = findDocumentedName(code, offset)
  const entry = found && entries.find(({ kind, name }) => kind !== 'export' && kind !== 'machine' && name === found.entry)
  return entry ? { entry, span: found.span } : null
}

/** Describes a machine where its name stands in quotes or its variable is used, or one of its inputs or params in the braces of its call. */
function findMachine(code: string, offset: number, entries: readonly DocName[], sources: CodeSources): FoundName | null {
  const tokens = tokenize(code, [])
  const index = tokens.findIndex(({ kind, span }) => (kind === 'name' || kind === 'symbol') && span.start <= offset && offset <= span.end)
  const token = tokens[index]
  if (!token) return null
  const entry = describe(token, tokens.slice(0, index))
  return entry && { entry, span: token.span }

  function describe({ kind, text, span }: Token, before: readonly Token[]): Description | null {
    if (kind === 'symbol') {
      const [variable, equals, creator, opening] = before.slice(-4)
      const isUse = variable?.kind === 'name' && equals?.text === '=' && creator?.text === 'useMachine' && opening?.text === '('
      return isUse ? describeByName(text.slice(1, -1), variable.text) : null
    }
    const place = findPlace(before)
    if (place === 'nothing' || place === 'declared member') return null
    const scope = findScopeAt(before, tokens.slice(index + 1), span.start, sources)
    const braces = place === 'member' ? findMachineBraces(before, scope) : null
    if (braces) {
      const { machine: called, isStart } = braces
      const { inputPorts, inputs, params, startParams } = readMachine(called, sources) ?? {}
      const input = !isStart && inputPorts && inputs?.find(({ name }) => name === text)
      const id = findMachineEntry(called, sources, entries)
      if (input) return { ...describeMachineInput(input), id }
      const param = (isStart ? startParams : params)?.find(({ name }) => name === text)
      return param ? { ...describeMachineParam(param), id } : null
    }
    if (place !== 'after dot' && isMemberName(before.at(-1)?.text, code.slice(span.end))) return null
    const machine = findCalledMachine(tokens, index, scope)
    return machine === null ? null : describeByName(machine, text)
  }

  function describeByName(name: string, variable: string): Description | null {
    const description = describeMachine(name, variable, sources)
    return description && { ...description, id: findMachineEntry(name, sources, entries) }
  }
}

/** Describes an export by the code of its lib. */
function describeExport(exported: VisibleName, libs: Libs): Description {
  const { name, lib } = exported
  const args = listArguments(exported)
  const usage = args === null ? name : `${name}(${args})`
  return { id: null, name, usages: [usage], description: findExportComment(name, libs.get(lib!)!) }
}

/** The name at an offset if it stands for what a lib exports or for a member of a bin. */
function findKnownName(code: string, offset: number, sources: CodeSources): { name: VisibleName; span: Span } | null {
  const tokens = tokenize(code, [])
  // Also right after the name, where the cursor is once it is typed.
  const index = tokens.findIndex(({ kind, span }) => kind === 'name' && span.start <= offset && offset <= span.end)
  const token = tokens[index]
  if (!token) return null
  const { text, span } = token
  const name = listNamesAt().find(({ name }) => name === text)
  return name && (name.lib !== null || name.binMember) ? { name, span } : null

  /** What the name can stand for, going by what comes before it. */
  function listNamesAt(): VisibleName[] {
    const before = tokens.slice(0, index)
    const place = findPlace(before)
    if (place === 'nothing') return []
    const scope = findScopeAt(before, tokens.slice(index + 1), span.start, sources)
    if (place === 'after dot') return listMembersAfterDot(before, scope)
    if (place === 'declared member') return findDeclarableMembers(before, tokens.slice(index), scope)?.members ?? []
    return isMemberName(before.at(-1)?.text, code.slice(span.end)) ? [] : listVisibleNames(scope)
  }
}
