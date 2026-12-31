import { evaluateConstant } from '../constants'
import { createConstant } from '../ir'
import type { DelayLine, State } from '../patch-builder'
import type { Expression } from '../syntax'
import type { CodeChecker } from './context'
import { describeItemCount, describePath } from './messages'
import type { NameChecker } from './names'
import type { Reporter } from './reporter'
import type { ValueTracker } from './value-tracker'
import { isFileList, isMemory, isStoreList, type PassedValue, type Delay, type Store, type StoreList, type Table, type Zbuf } from './values'

/** For what stands for a zbuf that is not known yet. */
const unknownState: State = { read: createConstant(0), write: (value) => ({ kind: 'setState', state: NaN, value }) }
const unknownLine: DelayLine = { readAt: () => createConstant(0), write: () => [] }

export type OwnerChecker = ReturnType<typeof createOwnerChecker>

/**
 * Creates what looks up whose member, method or item is meant. Unlike a value, that can also be a
 * zbuf, a delay, a timer, a table, a matrix, a curve or a scope, or a list of zbufs, delays or tables.
 */
export function createOwnerChecker(
  { reportMismatch, reportValue }: Reporter,
  { createUnknown, findUnknown, isUndecided }: ValueTracker,
  { findVariable, checkVariable }: NameChecker,
  { checkValue, checkExpression, pickTable, pickFile }: CodeChecker,
) {
  /** What an expression stands for in front of a dot, as the list of a loop or in a call. Null if there was an error. */
  function checkOwner(expression: Expression): PassedValue | null {
    // One of the sides of a file of a list.
    if (expression.kind === 'item' && isFileItem(expression.receiver)) {
      const sides = checkOwner(expression.receiver)
      return sides && isStoreList(sides) ? checkStoreItem(sides, describePath(expression.receiver) ?? sides.name, expression.index) : null
    }
    if (expression.kind !== 'reference') return checkValue(expression)
    const content = findVariable(expression.name).variable?.content
    if (!isMemory(content)) return checkValue(expression)
    const variable = checkVariable(expression)
    if (!variable) return null
    variable.isUsed = true
    if (!expression.index) return content
    return isFileList(content) ? pickFile(content, expression.name, expression.index) : isStoreList(content) ? checkStoreItem(content, expression.name, expression.index) : content
  }

  /** Whether an expression stands for a file of a list, as in "samples[2]". */
  function isFileItem(expression: Expression): boolean {
    return expression.kind === 'reference' && expression.index !== null && isFileList(findVariable(expression.name).variable?.content)
  }

  /** Null if there was an error. */
  function checkStoreItem(list: StoreList, name: string, index: Expression): Store | null {
    if (list.itemKind === 'table') {
      const value = checkValue(index)
      return value && pickTable(list, name, index, value)
    }
    const checkedIndex = checkExpression(index)
    if (!checkedIndex) return null
    if (isUndecided(checkedIndex)) return createStandIn(list)
    const value = evaluateConstant(checkedIndex)
    if (value === null) {
      reportMismatch(
        `Which ${list.itemKind} of a list is meant has to be known while compiling, so the index cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables. Only a list of values or of tables can have an index that changes`,
        index.span,
      )
      return null
    }
    const position = checkPosition(list.items?.length ?? null, name, index, value)
    if (position === null) return null
    return list.items ? list.items[position]! : createStandIn(list)
  }

  /**
   * What stands for an item of a list as long as it is not known which one is meant. Each time another
   * one, because it can be another one in a call or a pass. Nothing of this code gets into the patch,
   * so it has no index in the IR.
   */
  function createStandIn({ itemKind, name, declaration, builder, block, oversampling, standIns }: StoreList): Zbuf | Delay | Table {
    const base = { name: `${name}[...]`, list: name, declaration, isRead: false, writes: [], isPassedOn: false, builder, block, oversampling, pending: null }
    let item: Zbuf | Delay | Table
    if (itemKind === 'zbuf') {
      item = { kind: 'zbuf', ...base, state: unknownState, initial: null }
    } else {
      const length = createUnknown()
      findUnknown(length)!.use = 'number'
      if (itemKind === 'delay') item = { kind: 'delay', ...base, line: unknownLine, maximum: length }
      else item = { kind: 'table', ...base, table: NaN, offset: null, length, ends: 'wrap', hasContent: true, setBy: 'patch' }
    }
    standIns.push(item)
    return item
  }

  /**
   * The position of the item that a constant index stands for. `count` is null if the number of items
   * is not known yet, and `path` is how messages name the list, if it has a name. Null if there was an error.
   */
  function checkPosition(count: number | null, path: string | null, index: Expression, position: number): number | null {
    // Turns -0 into 0.
    if (Number.isInteger(position) && position >= 0 && position < (count ?? Infinity)) return Math.abs(position)
    const range = count === 1 ? '0' : `a whole number from 0${count === null ? '' : ` to ${count - 1}`}`
    const reason = count === null ? '' : `${path === null ? 'This list' : `"${path}"`} has ${describeItemCount(count)}, so `
    const problem = count === 0 ? `${reason}there is none to read` : `${reason}${reason ? 'the' : 'The'} index has to be ${range}, not ${position}`
    reportValue(problem, index.span)
    return null
  }

  return { checkOwner, isFileItem, createStandIn, checkPosition }
}
