import { evaluateConstant } from '../compiler/constants'
import { choose, combine, createConstant, createUnary, type IrExpression, type Share } from '../compiler/ir'
import { translateCos, translateSin } from './sine'

// The transforms of `spectral`. A frame of real samples is packed into half as many complex values, and each
// stage is a loop over all of them, so the code has the same size for every length. The bins of a stage end up in
// bit-reversed order, which the way back takes as it is. Like `sine.ts`, all of this only consists of IR operations
// that are exact or correctly rounded, so every backend gives the same bits.

/** How many frames each sample is part of. */
export const overlap = 4

/** The squares of the four windows over a sample add up to 1.5, and a sine gets twice its level from the way there and back. */
const outputGain = 1 / 3

/** What the transforms are written with. */
export interface FrameCode {
  share: Share
  /** Returns a table that always has these items, in the order of their positions. */
  createConstantTable: (items: readonly number[]) => number
  /** Returns a table that only the frame uses. */
  createTable: (length: number) => number
  write: (table: number, index: IrExpression, value: IrExpression) => void
  /** Runs what is added in the meantime several times. */
  repeat: (count: number, add: (index: IrExpression) => void) => void
  /** What keeps its value from one time to the next. */
  createVariable: (initial: IrExpression) => { value: IrExpression; set: (value: IrExpression) => void }
}

/** Two tables with an item for each bin, from 0 Hz up to half the sample rate, both included. */
export interface Spectrum {
  re: number
  im: number
}

interface Tables {
  window: number
  /** For the angles of the bins, as parts of a full turn. */
  cos: number
  sin: number
  /** Where the value for each bin is after the last stage. The one after the last bin is that of the first again. */
  reversed: number
}

const add = (left: IrExpression, right: IrExpression) => combine('add', left, right)
const subtract = (left: IrExpression, right: IrExpression) => combine('subtract', left, right)
const multiply = (left: IrExpression, right: IrExpression) => combine('multiply', left, right)
const scale = (value: IrExpression, factor: number) => multiply(value, createConstant(factor))
const read = (table: number, index: IrExpression): IrExpression => ({ kind: 'readTable', type: 'sample', table, index })

/** The items of the tables, by the size of the frame, because computing them takes a while. */
const contents = new Map<number, Record<keyof Tables, readonly number[]>>()

function computeContents(size: number): Record<keyof Tables, readonly number[]> {
  const known = contents.get(size)
  if (known) return known
  const half = size / 2
  const evaluate = (translate: typeof translateCos, i: number) => evaluateConstant(translate(createConstant((2 * Math.PI * i) / size), (value) => value))!
  const cos = Array.from({ length: half + 1 }, (_, i) => evaluate(translateCos, i))
  const computed = {
    window: Array.from({ length: size }, (_, i) => 0.5 - 0.5 * cos[Math.min(i, size - i)]!),
    cos,
    sin: Array.from({ length: half + 1 }, (_, i) => evaluate(translateSin, i)),
    reversed: Array.from({ length: half + 1 }, (_, i) => reverseBits(i % half, Math.log2(half))),
  }
  contents.set(size, computed)
  return computed
}

function reverseBits(value: number, count: number): number {
  let result = 0
  for (let i = 0; i < count; i++) result = result * 2 + ((value >> i) & 1)
  return result
}

function createTables(size: number, { createConstantTable }: FrameCode): Tables {
  const { window, cos, sin, reversed } = computeContents(size)
  return { window: createConstantTable(window), cos: createConstantTable(cos), sin: createConstantTable(sin), reversed: createConstantTable(reversed) }
}

/**
 * Computes the spectrum of the frame that starts at an index of a ring buffer with as many samples. A sine
 * at full scale whose frequency is that of a bin gives a magnitude of 1 there.
 */
export function translateAnalysis(size: number, input: number, start: IrExpression, code: FrameCode): Spectrum {
  const { share, createTable, write, repeat } = code
  const tables = createTables(size, code)
  const half = size / 2
  const [re, im] = [createTable(half), createTable(half)]
  repeat(half, (index) => {
    const even = share(scale(index, 2))
    const odd = share(add(even, createConstant(1)))
    write(re, index, multiply(read(input, wrapIndex(add(start, even), size, share)), read(tables.window, even)))
    write(im, index, multiply(read(input, wrapIndex(add(start, odd), size, share)), read(tables.window, odd)))
  })
  // How far apart the angles are, which doubles with each stage.
  const stride = code.createVariable(createConstant(2))
  repeat(Math.log2(half), () => {
    repeatButterflies(size, stride.value, tables, code, (first, second, cos, sin) => {
      const [aRe, aIm, bRe, bIm] = [read(re, first), read(im, first), read(re, second), read(im, second)].map(share) as FourValues
      const differenceRe = share(subtract(aRe, bRe))
      const differenceIm = share(subtract(aIm, bIm))
      write(re, first, add(aRe, bRe))
      write(im, first, add(aIm, bIm))
      write(re, second, add(multiply(differenceRe, cos), multiply(differenceIm, sin)))
      write(im, second, subtract(multiply(differenceIm, cos), multiply(differenceRe, sin)))
    })
    stride.set(scale(stride.value, 2))
  })
  // Takes the spectra of the even and the odd samples apart, and puts them together to that of all.
  const spectrum = { re: createTable(half + 1), im: createTable(half + 1) }
  const gain = 2 / size
  repeat(half + 1, (bin) => {
    const own = share(read(tables.reversed, bin))
    const mirrored = share(read(tables.reversed, subtract(createConstant(half), bin)))
    const [aRe, aIm, bRe, bIm] = [read(re, own), read(im, own), read(re, mirrored), read(im, mirrored)].map(share) as FourValues
    const oddRe = share(add(aIm, bIm))
    const oddIm = share(subtract(bRe, aRe))
    const [cos, sin] = [share(read(tables.cos, bin)), share(read(tables.sin, bin))]
    write(spectrum.re, bin, scale(add(add(aRe, bRe), add(multiply(oddRe, cos), multiply(oddIm, sin))), gain))
    write(spectrum.im, bin, scale(add(subtract(aIm, bIm), subtract(multiply(oddIm, cos), multiply(oddRe, sin))), gain))
  })
  return spectrum
}

type FourValues = [IrExpression, IrExpression, IrExpression, IrExpression]

/**
 * Adds the frame with a spectrum to a ring buffer, from an index on. With the spectrum of `translateAnalysis`, the
 * frames add up to the signal. The first and the last bin of a real signal have no imaginary part, so that is ignored.
 */
export function translateSynthesis(size: number, spectrum: Spectrum, output: number, start: IrExpression, code: FrameCode): void {
  const { share, createTable, write, repeat } = code
  const tables = createTables(size, code)
  const half = size / 2
  const [re, im] = [createTable(half), createTable(half)]
  write(spectrum.im, createConstant(0), createConstant(0))
  write(spectrum.im, createConstant(half), createConstant(0))
  repeat(half, (bin) => {
    const own = share(read(tables.reversed, bin))
    const mirrored = share(subtract(createConstant(half), bin))
    const [aRe, aIm, bRe, bIm] = [read(spectrum.re, bin), read(spectrum.im, bin), read(spectrum.re, mirrored), read(spectrum.im, mirrored)].map(share) as FourValues
    const differenceRe = share(subtract(aRe, bRe))
    const differenceIm = share(add(aIm, bIm))
    const [cos, sin] = [share(read(tables.cos, bin)), share(read(tables.sin, bin))]
    const oddRe = subtract(multiply(differenceRe, cos), multiply(differenceIm, sin))
    const oddIm = add(multiply(differenceRe, sin), multiply(differenceIm, cos))
    write(re, own, scale(subtract(add(aRe, bRe), oddIm), 0.5))
    write(im, own, scale(add(subtract(aIm, bIm), oddRe), 0.5))
  })
  const stride = code.createVariable(createConstant(half))
  repeat(Math.log2(half), () => {
    repeatButterflies(size, stride.value, tables, code, (first, second, cos, sin) => {
      const [aRe, aIm, bRe, bIm] = [read(re, first), read(im, first), read(re, second), read(im, second)].map(share) as FourValues
      const turnedRe = share(subtract(multiply(bRe, cos), multiply(bIm, sin)))
      const turnedIm = share(add(multiply(bRe, sin), multiply(bIm, cos)))
      write(re, first, add(aRe, turnedRe))
      write(im, first, add(aIm, turnedIm))
      write(re, second, subtract(aRe, turnedRe))
      write(im, second, subtract(aIm, turnedIm))
    })
    stride.set(scale(stride.value, 0.5))
  })
  repeat(half, (index) => {
    const even = share(scale(index, 2))
    const odd = share(add(even, createConstant(1)))
    for (const [table, position] of [[re, even], [im, odd]] as const) {
      const target = share(wrapIndex(add(start, position), size, share))
      write(output, target, add(read(output, target), scale(multiply(read(table, index), read(tables.window, position)), outputGain)))
    }
  })
}

/** Goes through the pairs of values that a stage combines, with the angle of each. */
function repeatButterflies(
  size: number,
  stride: IrExpression,
  tables: Tables,
  { share, repeat }: FrameCode,
  addPair: (first: IrExpression, second: IrExpression, cos: IrExpression, sin: IrExpression) => void,
): void {
  const distance = share(combine('divide', createConstant(size / 2), stride))
  // All of them are powers of two, so this is exact.
  const groupsPerPair = share(scale(stride, 2 / size))
  repeat(size / 4, (index) => {
    const start = share(multiply(createUnary('floor', multiply(index, groupsPerPair)), distance))
    const first = share(add(index, start))
    const angle = share(multiply(subtract(index, start), stride))
    addPair(first, share(add(first, distance)), share(read(tables.cos, angle)), share(read(tables.sin, angle)))
  })
}

/** For an index of less than twice the length. */
export function wrapIndex(index: IrExpression, length: number, share: Share): IrExpression {
  const shared = share(index)
  return choose(combine('greaterOrEqual', shared, createConstant(length)), subtract(shared, createConstant(length)), shared)
}
