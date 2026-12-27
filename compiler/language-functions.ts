import { translateBend, translateBentPosition, type Bend } from '../runtime/curve'
import { translateExp, translateExp2, translateTanh } from '../runtime/exponential'
import { translateLog } from '../runtime/logarithm'
import { translateNoise, translateSmooth, type Memory } from '../runtime/memory'
import { translatePow } from '../runtime/power'
import { translateCos, translateSin } from '../runtime/sine'
import { evaluateConstant, isFixed } from './constants'
import {
  choose,
  combine,
  createConstant,
  createUnary,
  type IrBinaryOperation,
  type IrExpression,
  type IrUnaryOperation,
  type Share,
} from './ir'

/** What computes a value from others. */
export interface LanguageFunction {
  /** How many values it takes, or what checks that if it can take different numbers of them. */
  count: 0 | 1 | 2 | 3 | 5 | CountCheck
  example: string
  /**
   * Translates a call with the right number of values. One that the result uses more than once has to
   * go through `share`. The amounts are for the values given as a `curve`, which only `segments` can have.
   * Only functions that keep values from one sample to the next use `memory`, which gives each call its own.
   * The sample rate is that of the place where the call stands, which `oversample` makes higher.
   * Null for `crossfade`, `makeList` and `spectral`, whose values are not only numbers, so that the checker translates them itself,
   * as it does with the `read` of a bin.
   */
  translate: ((values: IrExpression[], share: Share, amounts: Amounts, memory: Memory, sampleRate: IrExpression) => IrExpression) | null
  /** A value that has to be fixed once the patch starts, by its index, and how messages name it. */
  fixed?: { index: number; name: string }
}

/** The amounts of the values given as a `curve`, by the index of the value. */
type Amounts = ReadonlyMap<number, IrExpression>

interface CountCheck {
  /** How messages tell what the function takes. */
  description: string
  /** What a message can add about a wrong number of values, as in "Here, the time is missing", or an empty text. Null if the number is right. */
  findProblem: (count: number) => string | null
}

/** How messages tell the number of values. */
export function describeCount(count: number): string {
  return ['no values', 'one value', 'two values', 'three values'][count] ?? `${count} values`
}

export const languageFunctions = new Map<string, LanguageFunction>([
  ['abs', createUnaryFunction('absolute', 'abs(in[0])')],
  ['sqrt', createUnaryFunction('squareRoot', 'sqrt(in[0])')],
  ['floor', createUnaryFunction('floor', 'floor(in[0])')],
  ['min', createBinaryFunction('min', 'min(in[0], 0.5)')],
  ['max', createBinaryFunction('max', 'max(in[0], -0.5)')],
  ['clamp', { count: 3, example: 'clamp(in[0], -0.5, 0.5)', translate: translateClamp }],
  ['fract', { count: 1, example: 'fract(in[0])', translate: translateFract }],
  ['wrap', { count: 3, example: 'wrap(in[0], -0.5, 0.5)', translate: translateWrap }],
  ['lerp', { count: 3, example: 'lerp(in[0], in[1], 0.5)', translate: translateLerp }],
  ['mapRange', { count: 5, example: 'mapRange(in[0], -1, 1, 0, 1)', translate: translateMapRange }],
  ['segments', {
    count: {
      description: 'a time, the first level, and a length and a level for each segment',
      findProblem: findProblemOfSegments,
    },
    example: 'segments(timer.read(), 0, 100, 1, 2000, 0)',
    translate: translateSegments,
  }],
  ['sin', { count: 1, example: 'sin(in[0])', translate: ([x], share) => translateSin(x!, share) }],
  ['cos', { count: 1, example: 'cos(in[0])', translate: ([x], share) => translateCos(x!, share) }],
  ['exp', { count: 1, example: 'exp(in[0])', translate: ([x], share) => translateExp(x!, share) }],
  ['log', { count: 1, example: 'log(in[0])', translate: ([x], share) => translateLog(x!, share) }],
  ['pow', { count: 2, example: 'pow(in[0], 2)', translate: ([x, y], share) => translatePow(x!, y!, share) }],
  ['tanh', { count: 1, example: 'tanh(in[0])', translate: ([x], share) => translateTanh(x!, share) }],
  ['msToSamples', createConversion('msToSamples(5)', (ms, rate) => combine('divide', combine('multiply', ms, rate), createConstant(1000)))],
  ['secToSamples', createConversion('secToSamples(2)', (sec, rate) => combine('multiply', sec, rate))],
  ['samplesToMs', createConversion('samplesToMs(100)', (samples, rate) => combine('divide', combine('multiply', samples, createConstant(1000)), rate))],
  ['samplesToSec', createConversion('samplesToSec(100)', (samples, rate) => combine('divide', samples, rate))],
  ['beatsToSamples', {
    count: 1,
    example: 'beatsToSamples(0.5)',
    translate: ([count], _, __, ___, sampleRate) => combine('divide', combine('multiply', combine('multiply', count!, createConstant(60)), sampleRate), { kind: 'tempo', type: 'sample' }),
  }],
  ['hzToSamples', createConversion('hzToSamples(440)', (hz, rate) => combine('divide', rate, hz))],
  ['hzToPhase', createConversion('hzToPhase(440)', (hz, rate) => combine('divide', hz, rate))],
  ['hzToRadians', createConversion('hzToRadians(440)', (hz, rate) => combine('divide', combine('multiply', createConstant(2 * Math.PI), hz), rate))],
  ['dbToGain', { count: 1, example: 'dbToGain(-6)', translate: ([db], share) => fold(translateExp(combine('multiply', db!, createConstant(Math.LN10 / 20)), share)) }],
  ['gainToDb', { count: 1, example: 'gainToDb(0.5)', translate: ([gain], share) => fold(combine('multiply', translateLog(createUnary('absolute', gain!), share), createConstant(20 / Math.LN10))) }],
  ['noteToHz', { count: 1, example: 'noteToHz(69)', translate: ([note], share) => fold(combine('multiply', translateExp2(combine('divide', combine('subtract', note!, createConstant(69)), createConstant(12)), share), createConstant(440))) }],
  ['noise', { count: 0, example: 'noise()', translate: (_, share, __, memory) => translateNoise(share, memory) }],
  ['smooth', {
    count: 2,
    example: 'smooth(gain, msToSamples(20))',
    // A value that does not change is followed at once.
    translate: ([value, time], share, _, memory) => (isFixed(value!) ? value! : translateSmooth(value!, time!, share, memory)),
    fixed: { index: 1, name: 'The time of "smooth"' },
  }],
  ['crossfade', {
    count: 3,
    example: 'crossfade(signals, source, msToSamples(20))',
    translate: null,
    fixed: { index: 2, name: 'The time of "crossfade"' },
  }],
  ['makeList', {
    count: {
      description: 'the number of items and a function that gives each, or a table or a matrix',
      findProblem: (count) => (count === 1 || count === 2 ? null : ''),
    },
    example: 'makeList(8, fn(i) => i * 100)',
    translate: null,
  }],
  ['spectral', {
    count: {
      description: 'a signal and a function that changes each bin, and after that only options',
      findProblem: (count) => (count === 2 || count === 3 ? null : ''),
    },
    example: 'spectral(in[0], fn(bin) => bin.frequency < 1000 ? 1 : 0)',
    translate: null,
  }],
])

/** A constant for what is constant, so that it is not computed on every sample. */
function fold(value: IrExpression): IrExpression {
  const constant = evaluateConstant(value)
  return constant === null ? value : createConstant(constant)
}

/** A level with the amount that the segment before it bends by. It is no function, because it has no value of its own. */
export const curveName = 'curve'
export const curveExample = 'segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))'

function createUnaryFunction(kind: IrUnaryOperation, example: string): LanguageFunction {
  return { count: 1, example, translate: ([operand]) => createUnary(kind, operand!) }
}

function createBinaryFunction(kind: IrBinaryOperation, example: string): LanguageFunction {
  return { count: 2, example, translate: ([left, right]) => combine(kind, left!, right!) }
}

/** The order of the operations is that of the formula in the docs, so that writing it by hand gives the same bits. */
function createConversion(example: string, convert: (value: IrExpression, sampleRate: IrExpression) => IrExpression): LanguageFunction {
  return { count: 1, example, translate: ([value], _, __, ___, sampleRate) => convert(value!, sampleRate) }
}

/** What a message has to tell if a function is called with the wrong number of values, otherwise null. */
export function findCountProblem(count: LanguageFunction['count'], actual: number): { expected: string; hint: string } | null {
  if (typeof count === 'number') return actual === count ? null : { expected: describeCount(count), hint: '' }
  const problem = count.findProblem(actual)
  return problem === null ? null : { expected: count.description, hint: problem && `. ${problem}` }
}

/** With limits in the wrong order, the maximum wins. */
function translateClamp([value, minimum, maximum]: IrExpression[]): IrExpression {
  return combine('min', combine('max', value!, minimum!), maximum!)
}

/** What is left above the next lower whole number, also for negative values. */
function translateFract([value]: IrExpression[], share: Share): IrExpression {
  const shared = share(value!)
  return combine('subtract', shared, createUnary('floor', shared))
}

/** Subtracts as many whole ranges as needed, so that a value within the range stays exactly as it is. */
function translateWrap([value, minimum, maximum]: IrExpression[], share: Share): IrExpression {
  const shared = share(value!)
  const start = share(minimum!)
  const range = share(combine('subtract', maximum!, start))
  const position = combine('divide', combine('subtract', shared, start), range)
  return combine('subtract', shared, combine('multiply', range, createUnary('floor', position)))
}

/** Unlike `a + (b - a) * t`, this gives exactly `b` at the end. */
export function translateLerp([a, b, t]: IrExpression[], share: Share): IrExpression {
  const position = share(t!)
  const rest = combine('subtract', createConstant(1), position)
  return combine('add', combine('multiply', a!, rest), combine('multiply', b!, position))
}

/** Exactly at both ends of the second range for those of the first, because `translateLerp` is. */
function translateMapRange([value, fromStart, fromEnd, toStart, toEnd]: IrExpression[], share: Share): IrExpression {
  const start = share(fromStart!)
  const position = combine('divide', combine('subtract', value!, start), combine('subtract', fromEnd!, start))
  return translateLerp([toStart!, toEnd!, position], share)
}

function findProblemOfSegments(count: number): string | null {
  if (count > 2 && count % 2 === 0) return null
  const missing = ['the time', 'the first level', 'the first segment'][count] ?? 'the level after the last length'
  return `Here, ${missing} is missing`
}

/** What a message has to tell if a value of `segments` cannot be a `curve`, otherwise null. */
export function findCurveProblem(index: number): string | null {
  if (index === 1) return `The first level cannot be a "${curveName}", because no segment leads to it`
  if (index % 2 === 1) return null
  return `${index === 0 ? 'The time' : 'A length'} cannot be a "${curveName}", only a level can, as in "${curveExample}"`
}

/**
 * Computes every segment, and chooses the last one that has started. One without a length is never
 * chosen, because the next one starts at the same time, so its division by zero does not matter.
 * No comparison holds for NaN, so that a time of NaN reaches the first segment and gives NaN.
 */
function translateSegments(values: IrExpression[], share: Share, amounts: Amounts): IrExpression {
  // The curves use the lengths too.
  const [t, first, ...rest] = amounts.size > 0 ? values.map(share) : values
  const time = share(t!)
  const bentPosition = amounts.size > 0 ? translateCurvePosition(time, rest, amounts, share) : null
  let level = share(first!)
  let start = createConstant(0)
  let result: IrExpression | null = null
  for (let i = 0; i < rest.length; i += 2) {
    const end = share(combine('add', start, combine('max', rest[i]!, createConstant(0))))
    const nextLevel = share(rest[i + 1]!)
    const position = bentPosition && amounts.has(i + 3) ? bentPosition : translatePosition(time, start, end)
    // Exact at the start, and everywhere if both levels are the same. The end belongs to what comes next.
    const value = combine('add', level, combine('multiply', combine('subtract', nextLevel, level), position))
    // Shared, so that many segments do not become a deeply nested expression.
    result = share(
      result
        ? choose(combine('greaterOrEqual', time, start), value, result)
        : choose(combine('lessThan', time, start), level, value),
    )
    start = end
    level = nextLevel
  }
  return choose(combine('greaterOrEqual', time, start), level, result!)
}

/** How far a segment has got at a time, from 0 to 1. Relative to the rounded end, so that it stays below 1 until then. */
function translatePosition(time: IrExpression, start: IrExpression, end: IrExpression): IrExpression {
  return combine('divide', combine('subtract', time, start), combine('subtract', end, start))
}

interface CurvedSegment extends Bend {
  start: IrExpression
  end: IrExpression
}

function chooseSegment(condition: IrExpression, whenTrue: CurvedSegment, whenFalse: CurvedSegment, share: Share): CurvedSegment {
  const pick = (key: keyof CurvedSegment) => share(choose(condition, whenTrue[key], whenFalse[key]))
  return { start: pick('start'), end: pick('end'), exponent: pick('exponent'), divisor: pick('divisor') }
}

/**
 * The bent position within the last curved segment that has started. Bending is most of the work, so
 * the segment is chosen first, and only one position is bent, however many curves there are.
 * Takes the lengths and levels after the first level.
 */
function translateCurvePosition(time: IrExpression, rest: IrExpression[], amounts: Amounts, share: Share): IrExpression {
  let start = createConstant(0)
  let chosen: CurvedSegment | null = null
  for (let i = 0; i < rest.length; i += 2) {
    const end = share(combine('add', start, combine('max', rest[i]!, createConstant(0))))
    const amount = amounts.get(i + 3)
    if (amount) {
      const segment = { start, end, ...translateBend(amount, share) }
      chosen = chosen ? chooseSegment(combine('greaterOrEqual', time, start), segment, chosen, share) : segment
    }
    start = end
  }
  return share(translateBentPosition(translatePosition(time, chosen!.start, chosen!.end), chosen!, share))
}
