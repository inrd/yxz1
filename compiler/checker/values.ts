import type { IrExpression } from '../ir'
import { languageFunctions, type LanguageFunction } from '../language-functions'
import type { Block, DelayLine, PatchBuilder, State } from '../patch-builder'
import type { Span } from '../diagnostics'
import type { Branch, Oversampling, Pass, Source } from './context'
import type { ParsedMachine } from './machines'
import type { ScopeSignal } from './scopes'
import type { Declaration, Expression, FunctionNode, MethodCall } from '../syntax'

interface StoreBase {
  /** How messages name it. For an item of a list, that includes its index. */
  name: string
  /** The name of the list that it is an item of. Null if it is none. */
  list: string | null
  /** The function that it was created in. Null for the patch. */
  declaration: FunctionNode | null
  isRead: boolean
  /** The statements that change it, of which only one can run in a sample, except for a table. */
  writes: StoreWrite[]
  /** Whether a function takes it that is not known yet, so that anything can be done with it there. */
  isPassedOn: boolean
  /** Where it was created. At the end of this block, it takes its new value and moves on. */
  builder: PatchBuilder
  block: Block
  /** The `oversample` that it was created in. Null if there is none. */
  oversampling: Oversampling | null
  /** The local for what it is given, if that comes from a branch within its block. Null as long as none does. */
  pending: number | null
}

/** A one-sample delay. */
export interface Zbuf extends StoreBase {
  kind: 'zbuf'
  /** Holds the value written on the previous sample. */
  state: State
  /** What it holds until then. Null if that depends on the call of the function that it is in. */
  initial: number | null
}

/** Keeps more than one value, so it can be read at different times. */
export interface Delay extends StoreBase {
  kind: 'delay'
  line: DelayLine
  /** The longest time, in samples, which is also its `length`. */
  maximum: IrExpression
}

/** Counts the samples since a condition last started to hold. */
export interface Timer extends StoreBase {
  kind: 'timer'
  /** Holds the time that `read` gives. */
  time: State
  /** Holds the condition of the previous sample. */
  previous: State
}

/** Memory that can be read and written at any position. A write takes effect at once, and there can be any number of them. */
export interface Table extends StoreBase {
  kind: 'table'
  /** Its index in the IR. */
  table: number
  /** Where its items start, for one of several that share a table of the IR. Null if it has that to itself. */
  offset: IrExpression | null
  /** The number of items. */
  length: IrExpression
  /** What a position before the first item or after the last one stands for: another one from the other end, or that item. */
  ends: 'wrap' | 'clamp'
  /** Whether it can start with something else than zeros. */
  hasContent: boolean
  /** What sets the items. If it is not the patch, that can only read them: they are params with sliders, or come from an audio file. */
  setBy: 'patch' | 'sliders' | 'file'
}

/** A statement that changes a store: a `write`, or the `restart` of a timer. */
export interface StoreWrite {
  call: MethodCall
  /** What it was translated into. */
  builder: PatchBuilder
  /** The same as in the `Place` where it stands. */
  branch: Branch | null
  isLeftOut: boolean
  callSpan: Span | null
  passes: readonly Pass[]
}

/** The rows or the columns of a matrix. */
export interface MatrixSide {
  /** At least one. Their positions as text if the patch only has their number. */
  names: readonly string[]
  isNumbered: boolean
}

/** Params with a row and a column each. The patch can only read them, by themselves or to mix signals. */
export interface Matrix extends StoreBase {
  kind: 'matrix'
  /** The index in the IR of the table with the params, one row after the other. */
  table: number
  rows: MatrixSide
  columns: MatrixSide
}

/** A curve whose points are params. The patch can only read its height at a position. */
export interface Curve extends StoreBase {
  kind: 'curve'
  /** The indices in the IR of the tables with the params, whose items are those of `CurveNumbers`. */
  positions: number
  heights: number
  bends: number
}

/** Shows on the page what the patch writes to it. The patch cannot read it. */
export interface SignalScope extends StoreBase {
  kind: 'scope'
  /** In the order in which a write gives them. Empty until there is one. */
  signals: ScopeSignal[]
}

/** What keeps values from one sample to the next, or shows them, and is used through its methods. */
export type Store = Zbuf | Delay | Timer | Table | Matrix | Curve | SignalScope

/** Those that a patch can change and read, apart from a table with params. */
export type WritableStore = Exclude<Store, Matrix | Curve | SignalScope>

/** Zbufs, delays or tables that were created together. Each is used as if it had been created by itself. */
export interface StoreList {
  kind: 'storeList'
  name: string
  itemKind: 'zbuf' | 'delay' | 'table'
  /** What picks each item, in their order. Null if that is a number, or if it depends on the call of the function that the list is in. */
  names: readonly string[] | null
  declaration: FunctionNode | null
  /** Never empty. Null if their number depends on the call of the function that the list is in. */
  items: readonly (Zbuf | Delay | Table)[] | null
  /** What was used in the place of items that are not known yet, or that an index picks while the patch plays, to tell what is done with the list. */
  standIns: (Zbuf | Delay | Table)[]
  /** As for a single one. */
  isPassedOn: boolean
  /** Where it was created, as for each of the items. */
  builder: PatchBuilder
  block: Block
  oversampling: Oversampling | null
}

/** A function that the patch contains. Every call inserts its body anew, with memory of its own. */
export interface PatchFunction {
  kind: 'function'
  /**
   * How messages name it. If it is written without a name, that is the one of the variable, member or
   * argument that holds it. Null if there is none.
   */
  name: string | null
  declaration: FunctionNode
  /** Where the names are looked up that its body does not declare. */
  parent: Scope
  checked: CheckedFunction
}

/** What a function can be called with: besides a value, also memory, which it then uses as if it stood there. */
export type PassedValue = Value | Store | StoreList | AudioFileList

/** What is known about a function from checking it once by itself, for any arguments. */
export interface CheckedFunction {
  /** The scope of its body. */
  scope: Scope
  /** How deeply its expressions are nested, those of the functions that it calls included. */
  depth: number
  hasErrors: boolean
  /**
   * Whether it returns a value. Otherwise, its calls are statements. Null if each call decides, because
   * it only consists of calling something that it is given.
   */
  givesValue: boolean | null
  /** Whether it changes memory that it is given, or gives an argument to a function that could. */
  changesArguments: boolean
  /** Whether it contains functions that can read its arguments. */
  hasFunctions: boolean
  /** Whether it is used as a value somewhere, so that what it is called with is not up to itself. */
  isPassed: boolean
}

/** The constant values in the braces of `useMachine`, by the names of the params, and what gives them. */
export interface StartValues {
  values: ReadonlyMap<string, Value>
  expression: Expression
  /** The code that the expression belongs to. */
  source: Source
}

/** What `useMachine` gives. It stands for a single instance, so all variables with it share its only call. */
export interface Machine {
  kind: 'machine'
  /** That of the variable, which the names of its params start with. */
  name: string
  /** The name of the machine itself. */
  title: string
  parsed: ParsedMachine
  /** Where `useMachine` stands. */
  span: Span
  /** What the knobs of its params start at instead of their defaults. */
  starts: StartValues | null
  isCalled: boolean
}

/** A function that is part of the language, as a value. */
export interface LanguageFunctionValue {
  kind: 'languageFunction'
  name: string
  languageFunction: LanguageFunction
  /** Gives the result for its only value. Only there for a member of something that the language passes in, such as the `read` of a bin. */
  apply?: (value: IrExpression) => Value
}

export type FunctionValue = PatchFunction | LanguageFunctionValue

/**
 * A fixed set of values with names. It only exists while compiling: what uses a member uses its value
 * directly, so nothing of the object gets into the IR.
 */
export interface ObjectValue {
  kind: 'object'
  /**
   * Never change once the object exists, so any number of variables can stand for the same object.
   * Null for one that has an error.
   */
  members: ReadonlyMap<string, Value | null>
  /** Whether no member has an error, those of the objects and lists in it included. */
  isComplete: boolean
  /** Only there for what a lib exports: the names that it keeps to itself. */
  privateNames?: ReadonlySet<string>
  /** Only there for what a machine gives, whose members are its outputs. Messages then tell how to get to one. */
  isMachineOutput?: true
}

/** A name in quotes. Like an object, it only exists while compiling, so comparing two gives a constant. */
export interface SymbolValue {
  kind: 'symbol'
  name: string
}

/** One of several symbols, which can be another one in each sample: a param with choices, or what a condition or an index picks. */
export interface ChoiceValue {
  kind: 'choice'
  /** That of the param. Null if it is none. */
  name: string | null
  /** At least two, all different. */
  choices: readonly string[]
  /** Gives the number of the current choice, counted from 0. Can be used any number of times. */
  number: IrExpression
}

/** Values in a fixed order. Like an object, it only exists while compiling. */
export interface ListValue {
  kind: 'list'
  /** Null for one that has an error. */
  items: readonly (Value | null)[]
  /** Whether no item has an error, those of the objects and lists in it included. */
  isComplete: boolean
}

/**
 * What an expression can give, and a function can take and return. Which function a value is, is
 * always known while compiling, so that its body can be inserted.
 */
export type Value = IrExpression | ObjectValue | SymbolValue | ChoiceValue | ListValue | FunctionValue | Machine

export interface CallResult {
  /** Null if there is none, or if there was an error. */
  value: Value | null
  /** Null if it is not known, because of an error or because a function is checked by itself. */
  givesValue: boolean | null
}

/**
 * The kinds of values that cannot take the place of each other. What an argument is called with
 * `read`, `write`, `restart` or `mix` for is most likely memory, but can also be an object with such functions.
 */
export type ValueKind = 'number' | 'object' | 'symbol' | 'list' | 'function' | 'machine' | 'memory'

/** What stands for an argument of a function that is checked by itself. Each call decides which kind of value it is. */
export interface UnknownValue {
  /** What the function uses it as so far. Null if it does not matter yet. */
  use: ValueKind | null
  /** What stands for the members that the function uses. */
  members: Map<string, IrExpression>
  /** What stands for the items that it uses, by their index. */
  items: Map<number, IrExpression>
  /** Which kinds of memory have all the methods that the function calls, with as many values. Never empty. */
  stores: readonly Store['kind'][]
  /** The statements that write or restart it, except for those that only a table can have. */
  writes: StoreWrite[]
}

export interface Variable {
  role: Declaration['keyword'] | 'argument' | 'function' | 'counter'
  /**
   * For a number, what reading it gives: its value if that is constant,
   * otherwise its fixed value, param or local, or for an argument also an input or state.
   * Null if the value has an error.
   */
  content: Value | Store | StoreList | AudioFileList | null
  /** Whether its value is read, its function is called or used as a value, or the store that it stands for is used. */
  isUsed: boolean
}

/** The variables of the patch, or those of one call of a function, of one pass of a loop, of a branch or of an `oversample`. */
export interface Scope {
  /** Where names are looked up that are not declared here. Null for the patch. */
  parent: Scope | null
  /**
   * Whether it belongs to a loop, a branch of an `if` or an `oversample`. These can use all that the code around them
   * can, and the next two are the same as there. Null for the patch and for functions.
   */
  block: 'loop' | 'branch' | 'oversample' | null
  /** Null for the patch. */
  declaration: FunctionNode | null
  /** How messages name the function. Null for the patch, and if there is no name for it. */
  name: string | null
  /** Those declared so far, by name. */
  variables: Map<string, Variable>
  /** Every name that a statement declares, to tell one that comes too early from an unknown one. */
  declaredNames: ReadonlySet<string>
}

/** How messages name the kinds of values. */
export const valueNames: Record<Exclude<Value, IrExpression>['kind'] | 'number' | 'memory', string> = {
  number: 'a number',
  object: 'an object',
  symbol: 'a symbol',
  choice: 'a param with choices',
  list: 'a list',
  function: 'a function',
  languageFunction: 'a function',
  machine: 'a machine',
  memory: 'a zbuf, a delay, a timer, a table, a matrix, a curve or a scope',
}

export const storeKinds: readonly Store['kind'][] = ['zbuf', 'delay', 'timer', 'table', 'matrix', 'curve', 'scope']

/** Whether a value is in the IR. That includes what stands for an unknown value, which can turn out to be something else. */
export function isNumber(value: Value): value is IrExpression {
  return !Object.hasOwn(valueNames, value.kind)
}

/** Audio files that were picked together, each of which is a list with the two sides. */
export interface AudioFileList {
  kind: 'fileList'
  name: string
  /** How many there can be. */
  count: number
  /** How many are picked, at least 1. Fixed once the patch starts. */
  length: IrExpression
  /** The table in the IR with all of them. */
  table: number
  ends: Table['ends']
  /** What each index picked, to tell whether any of it is read. */
  picked: StoreList[]
  isPassedOn: boolean
  oversampling: Oversampling | null
}

export function isFunction(content: Variable['content'] | undefined): content is FunctionValue {
  return content?.kind === 'function' || content?.kind === 'languageFunction'
}

export function isStore(content: Variable['content'] | undefined): content is Store {
  return content !== null && content !== undefined && storeKinds.includes(content.kind as Store['kind'])
}

export function isStoreList(content: Variable['content'] | undefined): content is StoreList {
  return content?.kind === 'storeList'
}

export function isFileList(content: Variable['content'] | undefined): content is AudioFileList {
  return content?.kind === 'fileList'
}

/** Whether it is memory and not a value. */
export function isMemory(content: Variable['content'] | undefined): content is Store | StoreList | AudioFileList {
  return isStore(content) || isStoreList(content) || isFileList(content)
}

/** Whether these are the sides of an audio file, which a patch can only read. */
export function isFromFile({ items }: StoreList): boolean {
  return items?.[0]?.kind === 'table' && items[0].setBy === 'file'
}

export function isParam(content: Variable['content'] | undefined): boolean {
  return content?.kind === 'param' || (content?.kind === 'choice' && content.name !== null)
}

/** Whether a value has no error anywhere in it. */
export function isComplete(value: PassedValue | null): value is PassedValue {
  return value !== null && ((value.kind !== 'object' && value.kind !== 'list') || value.isComplete)
}

/** Lets messages about a function without a name use that of what holds it. */
export function nameValue(value: Value, name: string): Value {
  return value.kind === 'function' && value.name === null ? { ...value, name } : value
}

export function findLanguageFunction(name: string): LanguageFunctionValue | null {
  const languageFunction = languageFunctions.get(name)
  return languageFunction ? { kind: 'languageFunction', name, languageFunction } : null
}

/** Whether an argument of a function that is checked by itself can be a function, going by what is known so far. */
export function canBeFunction(unknown: UnknownValue | undefined): boolean {
  return unknown?.use === null || unknown?.use === 'function'
}
