import { overlap, translateAnalysis, translateSynthesis, wrapIndex, type FrameCode, type Spectrum } from '../../runtime/spectrum'
import { evaluateConstant } from '../constants'
import type { Span } from '../diagnostics'
import { choose, combine, createConstant, createUnary, type IrExpression, type IrStatement } from '../ir'
import type { LanguageFunction } from '../language-functions'
import type { Bins } from '../patch-builder'
import type { Expression } from '../syntax'
import type { CodeChecker, Place } from './context'
import { countRequired } from './declarations'
import type { FunctionChecker } from './functions'
import { describeItemCount, describeKind, describePath, describePlace, describeUse } from './messages'
import { findMemberExpression, type ObjectChecker } from './objects'
import type { Reporter } from './reporter'
import type { SignalTracker } from './signals'
import { undecided, type ValueTracker } from './value-tracker'
import { canBeFunction, isFunction, isNumber, type ObjectValue, type PatchFunction, type Value } from './values'

const minSize = 256
const maxSize = 4096
const defaultSize = 1024

const maxInputs = 4

/** About as many expressions as a call adds, besides those of the function and of the inputs after the first. */
const expressionsPerCall = 300
const expressionsPerInput = 130

const example = 'spectral(in[0], fn(bin) => bin.frequency < 1000 ? 1 : 0)'
const exampleOfTwo = 'spectral([in[0], in[1]], fn(carrier, voice) => voice.level)'

/** The `read` of a bin, which gives another one of the same frame. */
const readFunction: LanguageFunction = { count: 1, example: 'bin.read(bin.index + 1)', translate: null }

const sizeOption = { name: 'size', isRequired: false, example: '2048' }

export type SpectralChecker = ReturnType<typeof createSpectralChecker>

/**
 * Creates what checks calls of `spectral`. Once enough new samples are there for the next frame, all of its
 * work is done in a single sample: the transform of each input, the body of the function in a loop over the bins, and the way back.
 */
export function createSpectralChecker(
  current: Place,
  { reportMismatch, reportValue }: Reporter,
  { createUnknown, findUnknown, useItem, isUndecided, requireNumber, shareValue }: ValueTracker,
  { getSampleRate }: SignalTracker,
  { checkOptions }: ObjectChecker,
  { insertBody }: FunctionChecker,
  { checkValue }: CodeChecker,
) {
  /** Takes two or three values. Null if there was an error. */
  function checkSpectral(args: readonly Expression[], span: Span): Value | null {
    const [signal, fill, options] = args as [Expression, Expression, Expression | undefined]
    const value = checkValue(signal)
    const change = checkChange(fill)
    const size = options ? checkSize(options) : defaultSize
    const inputs = value && change && checkInputs(value, change, signal)
    if (!inputs || size === null) return null
    if (change === undecided || inputs === undecided) return createUnknown()
    if (!checkCount(change, inputs.length, fill)) return null
    return translate(inputs.map(shareValue), change, fill, size, span)
  }

  /** The signals, of which a list can have several. Null if there was an error. */
  function checkInputs(value: Value, change: PatchFunction | typeof undecided, expression: Expression): IrExpression[] | typeof undecided | null {
    const unknown = findUnknown(value)
    // Each call decides whether it is a list, unless the function tells.
    if (unknown?.use === null && change === undecided) return undecided
    const count = change === undecided ? 1 : change.declaration.args.filter(({ kind }) => kind === 'name').length
    if (unknown && (unknown.use === 'list' || (unknown.use === null && count > 1))) {
      unknown.use = 'list'
      if (change === undecided) return undecided
      // More are reported below, because the list cannot have as many.
      return Array.from({ length: Math.min(Math.max(count, 1), maxInputs) }, (_, i) => useItem(unknown, i))
    }
    if (value.kind !== 'list') {
      const number = requireNumber(value, expression)
      return number && [number]
    }
    if (!value.isComplete || !checkInputCount(value.items.length, expression)) return null
    const path = describePath(expression)
    const inputs = value.items.map((item, i) => {
      const { span } = expression
      if (expression.kind === 'list') return requireNumber(item, expression.items[i]!)
      return requireNumber(item, path === null ? expression : { kind: 'item', receiver: expression, index: { kind: 'number', value: i, span }, span })
    })
    return inputs.every((input) => input !== null) ? inputs : null
  }

  function checkInputCount(count: number, { span }: Expression): boolean {
    if (count >= 1 && count <= maxInputs) return true
    reportMismatch(`"spectral" takes from 1 to ${maxInputs} signals, but this list has ${describeItemCount(count)}`, span)
    return false
  }

  /** Whether the function takes a bin of each input. */
  function checkCount({ declaration }: PatchFunction, count: number, { span }: Expression): boolean {
    const { args } = declaration
    // Options with defaults can follow.
    if (args.length >= count && args.every(({ kind }, i) => (kind === 'name') === i < count) && countRequired(declaration) <= count) return true
    reportMismatch(
      count === 1
        ? `The function of "spectral" takes one value, the bin, as in "${example}". For several signals, put them in a list, as in "${exampleOfTwo}"`
        : `The function of "spectral" takes one value for each signal in the list, so ${count} here, as in "${exampleOfTwo}"`,
      span,
    )
    return false
  }

  /** The function for the bins. Null if there was an error. */
  function checkChange(expression: Expression): PatchFunction | typeof undecided | null {
    const change = checkValue(expression)
    if (!change) return null
    const unknown = findUnknown(change)
    if (unknown && canBeFunction(unknown)) {
      unknown.use = 'function'
      return undecided
    }
    if (!isFunction(change)) {
      reportMismatch(`After the signal, "spectral" takes a function that changes each bin, not ${unknown ? describeUse(unknown) : describeKind(change)}, as in "${example}"`, expression.span)
      return null
    }
    if (change.kind === 'languageFunction') {
      reportMismatch(`The function of "spectral" takes a bin, but those of the language only take numbers. Write one, as in "${example}"`, expression.span)
      return null
    }
    return change.checked.hasErrors ? null : change
  }

  /** The default if it is not known. Null if there was an error. */
  function checkSize(expression: Expression): number | null {
    const options = checkValue(expression)
    if (!options || !checkOptions('spectral', [sizeOption], options, expression)) return null
    const option = options.kind === 'object' ? options.members.get('size') : undefined
    if (option === undefined) return defaultSize
    const sizeExpression = findMemberExpression(expression, 'size')
    const number = requireNumber(option, sizeExpression)
    if (!number) return null
    if (isUndecided(number)) return defaultSize
    const size = evaluateConstant(number)
    if (size === null) {
      reportMismatch(
        'The size of "spectral" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables',
        sizeExpression.span,
      )
      return null
    }
    if (size >= minSize && size <= maxSize && Number.isInteger(Math.log2(size))) return size
    if (current.isLeftOut) return defaultSize
    reportValue(`The size of "spectral" has to be a power of two from ${minSize} to ${maxSize}, not ${size}`, sizeExpression.span)
    return null
  }

  /** Null if there was an error. */
  function translate(signals: readonly IrExpression[], change: PatchFunction, expression: Expression, size: number, span: Span): IrExpression | null {
    const { builder } = current
    if (current.callSpan || current.passes.length > 0) current.insertedExpressions += expressionsPerCall + (signals.length - 1) * expressionsPerInput
    const name = describePlace(current, 'spectral')
    const createTable = (length: number) => builder.addTable(name, createConstant(length), null)
    const write = (table: number, index: IrExpression, value: IrExpression) => void builder.block.body.push({ kind: 'writeTable', table, index, value })
    const inputs = signals.map((signal) => ({ signal, table: createTable(size) }))
    const output = createTable(size)
    const hop = size / overlap
    // The state alone tells when the next frame is complete, so that it stays the same when the patch changes elsewhere.
    const state = builder.addState((size - findOffset(change, size, hop)) % size)
    const position = builder.createLocal({ kind: 'state', type: 'sample', state })
    // Read before the frame is added that starts with the next sample, so that the delay is exactly the size.
    const result = builder.createLocal({ kind: 'readTable', type: 'sample', table: output, index: position })
    write(output, position, createConstant(0))
    for (const { signal, table } of inputs) write(table, position, flush(signal))
    const next = builder.createLocal(wrapIndex(combine('add', position, createConstant(1)), size, shareValue))
    builder.block.body.push({ kind: 'setState', state, value: next })

    const binWidth = shareValue(combine('divide', getSampleRate(), createConstant(size)))
    const hops = combine('divide', next, createConstant(hop))
    const isComplete = combine('equal', hops, createUnary('floor', hops))
    const outer = builder.openBlock(isComplete)
    const code: FrameCode = {
      share: shareValue,
      createConstantTable: (items) => builder.addConstantTable(name, items),
      createTable,
      write,
      repeat: (count, add) => builder.addRepeat(count, add),
      createVariable: (initial) => {
        const value = builder.createLocal(initial)
        return { value, set: (next) => builder.setLocal(value.local, next) }
      },
    }
    const spectra = inputs.map(({ table }) => translateAnalysis(size, table, next, code))
    // Apart from what the function reads, so that this stays the same for all bins.
    const changed = { re: createTable(size / 2 + 1), im: createTable(size / 2 + 1) }
    let isValid = true
    code.repeat(size / 2 + 1, (index) => {
      const frequency = shareValue(combine('multiply', index, binWidth))
      const ownBins = spectra.map((spectrum) => createBin(index, frequency, spectrum, size / 2 + 1))
      const values = applyChange(change, ownBins, expression, hop, span, { name, count: size / 2 + 1, index, tables: new Set() })
      isValid = values !== null
      if (!values) return
      write(changed.re, index, flush(values.re))
      write(changed.im, index, flush(values.im))
    })
    if (isValid) translateSynthesis(size, changed, output, next, code)
    const whenTrue = builder.closeBlock(outer)
    builder.block.body.push({ kind: 'if', condition: isComplete, whenTrue, whenFalse: [] })
    return isValid ? result : null
  }

  /**
   * After how many samples of each hop a frame is complete. Calls that do something else get another offset, so that
   * not all of the work falls into the same block. Those with the same code and size share one, so that an
   * effect does the same to both channels, but only within the same instance of a machine. The delay does not depend on it.
   */
  function findOffset({ declaration }: PatchFunction, size: number, hop: number): number {
    const { namePrefix, builder: { spectralKinds } } = current
    // Each instance of a machine has a syntax tree of its own, so this goes by what is in it.
    const key = `${namePrefix} ${size} ${JSON.stringify(declaration, (name, value) => (/span$/i.test(name) ? undefined : value))}`
    const kind = spectralKinds.get(key) ?? spectralKinds.size
    spectralKinds.set(key, kind)
    return Math.floor(spread(kind) * hop)
  }

  /** What the function gets for an input. */
  function createBin(index: IrExpression, frequency: IrExpression, spectrum: Spectrum, count: number): ObjectValue {
    const readAt = (table: number, index: IrExpression): IrExpression => ({ kind: 'readTable', type: 'sample', table, index })
    const readOther = (position: IrExpression): Value => {
      const index = shareValue(position)
      // Does not hold for NaN either. The backend rounds the index down.
      const isInside = shareValue(combine('and', combine('greaterOrEqual', index, createConstant(0)), combine('lessThan', index, createConstant(count))))
      const read = (table: number) => shareValue(choose(isInside, readAt(table, index), createConstant(0)))
      return { kind: 'object', members: createParts(read(spectrum.re), read(spectrum.im)), isComplete: true }
    }
    const members = new Map<string, Value>([
      ['index', index],
      ['frequency', frequency],
      ...createParts(shareValue(readAt(spectrum.re, index)), shareValue(readAt(spectrum.im, index))),
      ['read', { kind: 'languageFunction', name: 'bin.read', languageFunction: readFunction, apply: readOther }],
    ])
    return { kind: 'object', members, isComplete: true }
  }

  function createParts(re: IrExpression, im: IrExpression): Map<string, Value> {
    const power = combine('add', combine('multiply', re, re), combine('multiply', im, im))
    return new Map([['re', re], ['im', im], ['level', shareValue(createUnary('squareRoot', power))]])
  }

  /** The new values of a bin, of which there is one for each input. A gain is for the first. Null if there was an error. */
  function applyChange(change: PatchFunction, ownBins: readonly ObjectValue[], expression: Expression, hop: number, span: Span, bins: Bins): { re: IrExpression; im: IrExpression } | null {
    const { builder, hop: outerHop } = current
    const { block, bins: outerBins } = builder
    current.hop = hop
    builder.bins = bins
    const { value, givesValue } = insertBody(change, [...ownBins], span)
    current.hop = outerHop
    builder.bins = outerBins
    if (givesValue === false) {
      reportMismatch(`The function of "spectral" has to return a gain for the bin, as in "return 1;", or its new "re" and "im"`, expression.span)
      return null
    }
    if (!value) return null
    if ([...block.body, ...block.stateUpdates].some((statement) => sharesMemory(statement, bins))) {
      reportMismatch(
        'The function of "spectral" cannot write to a table, or use "oversample" or another "spectral", because all bins would share what these keep. If it needs a value from one, compute that above, in a const variable',
        expression.span,
      )
      return null
    }
    if (value.kind === 'object') return getParts(value, expression)
    if (!isNumber(value)) {
      reportMismatch(`The function of "spectral" has to give a number, the gain of the bin, or an object with its new "re" and "im", not ${describeKind(value)}`, expression.span)
      return null
    }
    // Each call decides what it is.
    const gain = findUnknown(value) ? value : requireNumber(value, expression)
    const multiply = (name: string) => combine('multiply', ownBins[0]!.members.get(name) as IrExpression, gain!)
    return gain && { re: multiply('re'), im: multiply('im') }
  }

  /** Null if there was an error. A level is ignored, so that the function can give what it reads of another bin. */
  function getParts({ members }: ObjectValue, expression: Expression): { re: IrExpression; im: IrExpression } | null {
    if (!members.has('re') || !members.has('im') || members.size !== (members.has('level') ? 3 : 2)) {
      reportMismatch('An object that the function of "spectral" gives has to have the members "re" and "im", and besides them at most "level", as in "{ re: bin.re * 0.5, im: bin.im * 0.5 }"', expression.span)
      return null
    }
    const [re, im] = ['re', 'im'].map((name) => requireNumber(members.get(name)!, findMemberExpression(expression, name)))
    return re && im ? { re, im } : null
  }

  return { checkSpectral }
}

/** Gives 0, 1/2, 1/4, 3/4, 1/8 and so on, so that however many there are, they are far apart. */
function spread(index: number): number {
  let result = 0
  for (let rest = index, step = 0.5; rest > 0; rest = Math.floor(rest / 2), step /= 2) result += (rest % 2) * step
  return result
}

/** Whether a statement keeps something for later that does not belong to the current bin alone. */
function sharesMemory(statement: IrStatement, bins: Bins): boolean {
  const shares = (statement: IrStatement) => sharesMemory(statement, bins)
  switch (statement.kind) {
    case 'setLocal':
    case 'setOutput':
      return false
    case 'if':
      return statement.whenTrue.some(shares) || statement.whenFalse.some(shares)
    case 'repeat':
      return statement.body.some(shares)
    case 'writeTable':
      return !bins.tables.has(statement.table)
    default:
      return true
  }
}

function flush(operand: IrExpression): IrExpression {
  return { kind: 'flush', type: 'sample', operand }
}
