import type { Diagnostic, Span } from '../diagnostics'
import type { IrExpression } from '../ir'
import { PatchBuilder } from '../patch-builder'
import type { AnyCall, Expression, Statement } from '../syntax'
import type { Returns } from './returns'
import type { Settings } from './settings'
import type { AudioFileList, CallResult, Scope, Store, StoreList, Value } from './values'

/** One time that the body of a loop is written out, or the function of a `makeList` is called for an item. */
export interface Pass {
  kind: 'loop' | 'list'
  /** The header of the loop, or the call. */
  span: Span
  /** Counted from 0. */
  index: number
  /** How messages tell it from the others, as in "i = 2". */
  label: string
  /** The `scope` and the `callSpan` of the code around it. */
  scope: Scope
  callSpan: Span | null
}

/** A side of an `if` whose condition is not known while compiling, so that it runs in some samples only. */
export interface Branch {
  /** The one that contains the `if`, also across calls. Null if there is none. */
  parent: Branch | null
  /** What both sides of an `if` have in common, each time that it is translated. */
  choice: symbol
  /** Whether the condition is known in each call, although it is not while a function is checked by itself. */
  isUndecided: boolean
  /** The branches with a `return` without which this one runs. Null if it has nothing to do with one. */
  returned: ReadonlySet<Branch> | null
}

/** An `oversample`, each time that it is translated. */
export interface Oversampling {
  /** How often its statements run per sample, together with those around it. */
  total: number
}

/** The patch, or a lib or a machine that it uses. Every span is an offset into the text of one of them. */
export interface Source {
  kind: 'patch' | 'lib' | 'machine'
  statements: Statement[]
  /** Those about this text. */
  diagnostics: Diagnostic[]
}

/**
 * Where the checker is at the moment. All of its parts share this one object. Whatever changes the
 * scope, the call or the builder for a part of the code sets it back afterwards.
 */
export interface Place {
  /**
   * Whose statements are being checked. A body that is inserted for a call counts as that of the
   * source with the call, so that what is wrong with the call is reported there.
   */
  source: Source
  scope: Scope
  /** What the names of params, delays and tables start with outside of the source, as in "kick.". Empty in the code of the patch. */
  namePrefix: string
  /** What the call of the machine sets whose code is being checked. Null in the code of the patch. */
  settings: Settings | null
  /** What stands for the params that the call of a machine sets. */
  readonly paramLocals: Set<object>
  /**
   * Where the function is called whose body is being inserted. For calls inside of functions, the
   * outermost one. Null in the code of the patch or of a machine, and while a function is checked by itself.
   */
  callSpan: Span | null
  /** The passes that contain the current code, from the outermost one on, those of the calls that led to it included. The items of `makeList` count as well. */
  passes: Pass[]
  /** The innermost branch that contains the current code. Null if it runs in every sample. */
  branch: Branch | null
  /** The innermost `oversample` that contains the current code, also across calls. Null if there is none. */
  oversampling: Oversampling | null
  /** How many samples apart the frames of the `spectral` are whose function is being inserted. Null outside of one. */
  hop: number | null
  /** Those of the innermost function. Null in the code of the patch. */
  returns: Returns | null
  /**
   * Whether the code never runs, because the condition of an `if`, or that of a conditional in the
   * current pass, is known while compiling. What only its values make wrong is not reported.
   */
  isLeftOut: boolean
  /** The `changesArguments` of the function that is being checked by itself, as far as it is known. */
  changesArguments: boolean
  /** Replaced while a function is checked by itself, because what that gives is not needed. */
  builder: PatchBuilder
  /** How many expressions the current one is nested in, those around the calls that led to it included. */
  depth: number
  /** The greatest `depth` in the current function. */
  deepest: number
  /** How many expressions were translated so far in the whole patch, again for each call, pass and machine. */
  translatedExpressions: number
  /** The key of the call whose body or machine is being inserted, for the seeds of `noise`. Empty in the code of the patch. */
  seedPrefix: string
  /** What the current statement declares or changes, for the seeds of `noise`. */
  seedName: string
}

/**
 * Checks any code. This is what the parts need from the checker itself, because what they check
 * contains expressions or statements, and those can contain everything again.
 */
export interface CodeChecker {
  /** Null if there was an error. */
  checkValue: (expression: Expression) => Value | null
  /** Like `checkValue`, but reports anything else than a number. */
  checkExpression: (expression: Expression) => IrExpression | null
  /** Like `checkValue`, but a call can also be one that gives no value, and then does what it does as a statement. */
  checkResult: (expression: Expression) => CallResult
  checkStatement: (statement: Statement) => void
  /** Like `checkStatement`, for one that a patch or a machine itself consists of. */
  checkSourceStatement: (statement: Statement) => void
  /** The table of a list that an index stands for, which can change while the patch plays. Null if there was an error. */
  pickTable: (list: StoreList, name: string, index: Expression, value: Value) => Store | null
  /** Whether a call shows which place of an audio file plays, which it then checks. */
  showFile: (call: AnyCall) => boolean
  /** The two sides of the file of a list that an index stands for, which can change too. Null if there was an error. */
  pickFile: (list: AudioFileList, name: string, index: Expression) => StoreList | null
}
