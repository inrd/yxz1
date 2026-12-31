import { evaluateConstant } from '../constants'
import { PatchBuilder } from '../patch-builder'
import type { CountHeader, Expression, ListHeader, Loop, OrderOperator } from '../syntax'
import type { CodeChecker, Pass, Place } from './context'
import { findDeclaredNames } from './declarations'
import type { GrowthChecker } from './growth'
import { describeKind, describePath, describeStoreItem, describeSubject, describeUse } from './messages'
import type { NameChecker } from './names'
import type { OwnerChecker } from './owners'
import type { Reporter } from './reporter'
import { undecided, type ValueTracker } from './value-tracker'
import { isFileList, isStore, isStoreList, nameValue, valueNames, type Scope, type Variable } from './values'

const comparisons: Record<OrderOperator, (counter: number, end: number) => boolean> = {
  '<': (counter, end) => counter < end,
  '<=': (counter, end) => counter <= end,
  '>': (counter, end) => counter > end,
  '>=': (counter, end) => counter >= end,
}

/** What a name in the header stands for, or the list of the loop. Null if there was an error. */
type Content = Variable['content']

/** What the counter or the name for the item is in a pass. */
interface PassInfo {
  content: Content
  label: string
}

/**
 * Creates what checks loops. The body is written out once for every pass, with variables, zbufs,
 * delays, timers and tables of its own. The IR only gets to see the result.
 */
export function createLoopChecker(
  current: Place,
  { countProblems, reportMismatch, reportValue }: Reporter,
  { createUnknown, findUnknown, isUndecided, createPassConstant, getPairHint }: ValueTracker,
  { checkNewName }: NameChecker,
  { checkOwner, createStandIn }: OwnerChecker,
  { isTooLarge, reportRepetitionGrowth }: GrowthChecker,
  { checkExpression, checkStatement }: CodeChecker,
) {
  /** The scopes of all passes outside of calls, to find what none of them uses. */
  const checkedLoops = new Map<Loop, Scope[]>()

  function checkLoop(loop: Loop): void {
    const { header } = loop
    // Nests in the stack as an expression does.
    current.depth++
    if (current.depth > current.deepest) current.deepest = current.depth
    const list = header.kind === 'list' ? checkHeader(header, () => checkOwner(header.list)) : null
    const passes = header.kind === 'count' ? findCounts(header) : list && findItems(header, list)
    // Where it never runs, there can be any number of them.
    if (passes && !current.isLeftOut) insertPasses(loop, passes, list)
    else checkBodyAlone(loop, list)
    current.depth--
  }

  function insertPasses(loop: Loop, passes: Iterable<PassInfo>, list: Content): void {
    const problemCount = countProblems()
    let index = 0
    for (const { content, label } of passes) {
      if (isTooLarge()) return reportRepetitionGrowth({ kind: 'loop', span: loop.headerSpan })
      current.translatedExpressions++
      const pass: Pass = { kind: 'loop', span: loop.headerSpan, index, label, scope: current.scope, callSpan: current.callSpan }
      current.passes.push(pass)
      checkBody(loop, content)
      current.passes.pop()
      // The other passes would only repeat it.
      if (countProblems() > problemCount) return
      index++
    }
    if (isTooLarge()) return reportRepetitionGrowth({ kind: 'loop', span: loop.headerSpan })
    if (index === 0) checkBodyAlone(loop, list)
  }

  /** Finds the errors in a loop without any passes, or with a number of them that is not known. Nothing of it gets into the patch. */
  function checkBodyAlone(loop: Loop, list: Content): void {
    // Once is enough, and a body that is inserted has been checked before.
    if (current.callSpan || checkedLoops.has(loop)) return
    const { builder } = current
    current.builder = new PatchBuilder()
    checkBody(loop, createAnyContent(loop, list))
    current.builder = builder
  }

  /** What stands for the counter or the item of any pass. */
  function createAnyContent({ header }: Loop, list: Content): Content {
    if (isStoreList(list)) return createStandIn(list)
    // With an error in the list, what the item is used for does not matter.
    if (header.kind === 'list' && !list) return null
    const content = createUnknown()
    if (header.kind === 'count') findUnknown(content)!.use = 'number'
    return content
  }

  /** Checks the body for one pass. */
  function checkBody(loop: Loop, content: Content): void {
    const { header, body } = loop
    const { name, nameSpan } = header
    const { scope } = current
    const isCount = header.kind === 'count'
    current.scope = createScope(new Set([name, ...findDeclaredNames(body)]))
    checkNewName(name, nameSpan)
    // A counter is fine without being read, because a loop can just as well only repeat something.
    current.scope.variables.set(name, { role: isCount ? 'counter' : 'const', content, isUsed: isCount })
    if (!current.callSpan) addScope(loop, current.scope)
    for (const statement of body) checkStatement(statement)
    current.scope = scope
  }

  function addScope(loop: Loop, scope: Scope): void {
    const scopes = checkedLoops.get(loop)
    if (scopes) scopes.push(scope)
    else checkedLoops.set(loop, [scope])
  }

  function createScope(declaredNames: ReadonlySet<string>): Scope {
    const { scope } = current
    return { parent: scope, block: 'loop', declaration: scope.declaration, name: scope.name, variables: new Map(), declaredNames }
  }

  /** Checks a part of the header, where the name that it declares does not exist yet. */
  function checkHeader<Result>({ name }: CountHeader | ListHeader, check: () => Result): Result {
    const { scope } = current
    current.scope = createScope(new Set([name]))
    const result = check()
    current.scope = scope
    return result
  }

  /** The passes of a loop that counts. Null if there was an error, or if their number is not known yet. */
  function findCounts(header: CountHeader): Iterable<PassInfo> | null {
    const { name, comparison, comparisonSpan, direction } = header
    const hint = `For fractions, compute them from the counter, as in "${name} / 10"`
    const [start, end, step] = checkHeader(header, () => [
      evaluateWhole('start', header.start, hint),
      evaluateNumber('end', header.end),
      evaluateWhole('step', header.step, hint),
    ])
    if (typeof step === 'number') {
      if (step === 0) {
        reportValue('The step of a loop cannot be 0, because the loop would never end', header.step.span)
        return null
      }
      const isRising = step > 0 === (direction === '+')
      if (isRising !== comparison.startsWith('<')) {
        const [change, operators] = isRising ? ['greater', '"<" or "<="'] : ['less', '">" or ">="']
        reportValue(`"${name}" gets ${change} with every pass, so the condition needs ${operators}, not "${comparison}"`, comparisonSpan)
        return null
      }
    }
    if (typeof start !== 'number' || typeof end !== 'number' || typeof step !== 'number') return null
    return count(header, start, end, direction === '+' ? step : -step)
  }

  /** Counts on demand, because there can be more passes than will fit. */
  function* count({ name, comparison }: CountHeader, start: number, end: number, step: number): Iterable<PassInfo> {
    // Adding 0 turns -0 into 0.
    for (let value = start + 0; comparisons[comparison](value, end); value += step) {
      yield { content: createPassConstant(value), label: `${name} = ${value}` }
    }
  }

  /** The passes of a loop that goes through a list. Null if there was an error, or if the list is not known yet. */
  function findItems({ name, list }: ListHeader, owner: NonNullable<Content>): Iterable<PassInfo> | null {
    const path = describePath(list)
    if (isFileList(owner)) {
      reportMismatch(`How many files ${describeSubject(list)} has is only known once the patch starts, so a loop cannot go through it`, list.span)
      return null
    }
    if (isStoreList(owner)) return owner.items?.map((item, i) => ({ content: item, label: `${name} = ${describeStoreItem(owner, path!, i)}` })) ?? null
    if (isStore(owner)) {
      reportMismatch(`${describeSubject(list)} is a ${owner.kind}, not a list, so a loop cannot go through it${owner.kind === 'table' ? `. To count through its items, write "for (let i = 0; i < ${path}.length; i++)"` : ''}`, list.span)
      return null
    }
    if (owner.kind === 'list') {
      if (!owner.isComplete) return null
      return owner.items.map((item, i) => ({
        content: nameValue(item!, name),
        label: path ? `${name} = ${path}[${i}]` : `item ${i} of the list`,
      }))
    }
    const unknown = findUnknown(owner)
    if (unknown && (unknown.use === null || unknown.use === 'list')) {
      unknown.use = 'list'
      return null
    }
    const kind = unknown ? `also used as ${describeUse(unknown)}` : `${describeKind(owner)}, not a list`
    const countHint = describeKind(owner) === valueNames.number ? `. To count, write "for (let i = 0; i < ${path ?? 4}; i++)"` : ''
    const hint = getPairHint(owner) || countHint
    reportMismatch(`${describeSubject(list)} is ${kind}, so a loop cannot go through it${hint}`, list.span)
    return null
  }

  /** A number in the header, which has to be constant. Null if there was an error. */
  function evaluateNumber(part: string, expression: Expression): number | typeof undecided | null {
    const checked = checkExpression(expression)
    if (!checked) return null
    if (isUndecided(checked)) return undecided
    const value = evaluateConstant(checked)
    if (value !== null && Number.isFinite(value)) return value
    if (value === null) {
      reportMismatch(
        'How often a loop repeats has to be known while compiling, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables',
        expression.span,
      )
    } else {
      reportValue(`The ${part} of a loop has to be finite, not ${value}`, expression.span)
    }
    return null
  }

  function evaluateWhole(part: string, expression: Expression, hint: string): number | typeof undecided | null {
    const value = evaluateNumber(part, expression)
    if (typeof value !== 'number' || Number.isSafeInteger(value)) return value
    reportValue(`The ${part} of a loop has to be a whole number, not ${value}. ${hint}`, expression.span)
    return null
  }

  return { checkedLoops, checkLoop }
}
