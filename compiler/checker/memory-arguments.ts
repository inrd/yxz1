import { describeCount } from '../language-functions'
import type { MethodCall } from '../syntax'
import type { Place } from './context'
import { describePassed, describePath, describeStores, describeUse, getReadExample, readHints, showMethod } from './messages'
import type { Reporter } from './reporter'
import type { StoreChecker } from './stores'
import type { ValueTracker } from './value-tracker'
import { isFileList, isMemory, isStore, isStoreList, valueNames, type PassedValue, type Store, type UnknownValue } from './values'

/** The kinds of memory that have a method, by the number of values that it takes. */
const methodOwners: Partial<Record<string, Partial<Record<number, readonly Store['kind'][]>>>> = {
  read: { 0: ['zbuf', 'timer'], 1: ['delay', 'table', 'curve'], 2: ['matrix'] },
  write: { 1: ['zbuf', 'delay', 'scope'], 2: ['table', 'scope'] },
  restart: { 1: ['timer'] },
  [showMethod]: { 1: ['table', 'curve'] },
  mix: { 1: ['matrix'], 2: ['matrix'] },
}

export type MemoryArgumentChecker = ReturnType<typeof createMemoryArgumentChecker>

/**
 * Creates what checks the memory that functions are given. While a function is checked by itself, the
 * methods that it calls tell what an argument has to be. A call then passes in something that fits.
 */
export function createMemoryArgumentChecker(
  current: Place,
  { reportMismatch }: Reporter,
  { findUnknown, narrowStores }: ValueTracker,
  { addWrite }: StoreChecker,
) {
  /**
   * Notes what it means for an unknown value that a method of it is called, if that can be one of
   * memory. It can still turn out to be a function in an object. False if there was an error.
   */
  function checkMethod(unknown: UnknownValue, call: MethodCall, isStatement: boolean): boolean {
    const { receiver, method, methodSpan, args } = call
    // No other method takes an object, but a function can.
    const kinds = method !== 'mix' && args.some(({ kind }) => kind === 'object') ? undefined : methodOwners[method]?.[args.length]
    if (unknown.use !== null && unknown.use !== 'memory') return true
    const isWrite = method !== 'read' && method !== 'mix'
    // Only a call with memory can tell that a method is used in the wrong place, so that has to get there.
    if (kinds && isWrite) current.changesArguments = true
    if (!kinds || isStatement !== isWrite) {
      unknown.use = 'object'
      return true
    }
    const path = describePath(receiver)
    if (!narrowStores(unknown, kinds)) {
      const subject = path === null ? 'this' : `"${path}"`
      reportMismatch(
        `"${path === null ? '' : `${path}.`}${method}" with ${describeCount(args.length)} needs ${describeStores(kinds)}, but ${subject} is also used as ${describeStores(unknown.stores)}`,
        methodSpan,
      )
      return false
    }
    unknown.use = 'memory'
    if (isStatement && args.length === 1) addWrite({ name: path ?? '', list: null, writes: unknown.writes }, describeStores(unknown.stores), call)
    return true
  }

  /**
   * Why an argument cannot be what a call passes in, as far as memory is involved. Null if it can,
   * or if using it shows the reason better.
   */
  function findMisfit(name: string, unknown: UnknownValue, value: PassedValue): string | null {
    const { use, stores } = unknown
    if (!isMemory(value)) {
      if (use !== 'memory' || value.kind === 'object') return null
      const passed = findUnknown(value)
      if (passed && (passed.use === null || passed.use === 'object' || passed.use === 'memory')) return null
      return `"${name}" has to be ${describeStores(stores)}, not ${passed ? describeUse(passed) : describePassed(value)}`
    }
    if (use === 'object') return null
    const isFitting = isStoreList(value) || isFileList(value) ? use === null || use === 'list' : (use === null || use === 'memory') && stores.includes(value.kind)
    if (isFitting) return null
    const expected = use === null ? describeStores(stores, 'a list') : use === 'memory' ? describeStores(stores) : valueNames[use]
    const hint = use === 'number' && isStore(value) ? `. ${readHints[value.kind]} "${getReadExample(value.kind, value.name)}"` : ''
    return `"${name}" has to be ${expected}, not ${describePassed(value)}${hint}`
  }

  return { checkMethod, findMisfit }
}
