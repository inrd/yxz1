/**
 * The interface every compiled patch exports.
 *
 * `inPtr` and `outPtr` are byte offsets of planar f64 buffers in the patch's own
 * memory: `n` consecutive samples per channel, channels back to back, so channel
 * `c` starts at `c * n * 8` bytes from the pointer. A pointer to no channels must
 * not be accessed. The host places the buffers in pages it adds with
 * `memory.grow`, so a patch must leave its memory room to grow and must not grow
 * it itself after `init`.
 */
export interface PatchExports {
  memory: WebAssembly.Memory
  /**
   * Called once, before anything else. Sets the params to their defaults. Returns a
   * `startStatus`, or n if the nth delay or table, counted from 1 with the delays first, has a
   * maximum or a length outside of its limits. Nothing else may be called unless it is `ok`.
   */
  init(sampleRate: number): number
  process(inPtr: number, outPtr: number, n: number): void
  /**
   * Tells the tempo in beats per minute, which is finite and above 0, and the position in beats of the
   * next sample that is computed. While `isPlaying` is 0, the position stands still, and otherwise it goes
   * on with every sample. The host can call this before each `process`, also to jump. Until the
   * first time, the patch plays from 0 at `defaultTempo`.
   */
  setTransport(tempo: number, beats: number, isPlaying: number): void
  /** Unknown ids are ignored. Compiled patches also ignore NaN and limit the value to the param's range, or the numbers of its choices. */
  setParam(id: number, value: number): void
  /** Clears the signal state, puts back what the tables started with, and keeps the params, those in tables included, and the transport. */
  reset(): void
}

/**
 * How many channels a patch reads and writes. Either can be 0. Travels next to
 * the module, since the exports don't tell.
 */
export interface ChannelCounts {
  inputs: number
  /** Those that can be heard. */
  outputs: number
  /** How many further outputs `process` writes behind those, which are control signals and are never heard. Missing if there are none. */
  cv?: number
  /**
   * How many further outputs come behind those, which only the scopes of the page show. Missing if there are none.
   * A `ScopeParam` tells which are whose.
   */
  scopes?: number
  /**
   * How many further outputs come behind those, each with the item that plays of a table of sliders, or with the position
   * from 0 to 1 at which a curve is read, or -1 for none. Missing if there are none. The `playhead` of a `TableParam` or
   * a `CurveParam` tells which is whose.
   */
  playheads?: number
}

/** A value that can be set from outside while the patch runs, or a scope between them. Travels next to the module too. */
export type ParamInfo = RangeParam | ChoiceParam | ButtonParam | TableParam | MatrixParam | CurveParam | FileParam | ScopeParam

/** A table whose items are set from outside, each like a param of its own. */
export interface TableParam {
  isScope?: undefined
  isFile?: undefined
  isButton?: undefined
  choices?: undefined
  rows?: undefined
  points?: undefined
  /** Unique within the patch. */
  name: string
  /**
   * From 1 to `maxTableParamItems`, all with the same range. The name of each is that of the table
   * and its position in it, counted from 0, as in "steps 3".
   */
  items: readonly RangeParam[]
  /** The output with the item that plays, counted from the first one of all playheads. Missing if the patch does not show it. */
  playhead?: number
  /** Whether Randomize leaves it alone until somebody turns that on. Only for the page. Missing if not. */
  isRandomizeOff?: true
}

/** An amount for each pair of a row and a column, each set from outside like a param of its own. The rows are what is mixed, and the columns where it goes. */
export interface MatrixParam {
  isScope?: undefined
  isFile?: undefined
  isButton?: undefined
  choices?: undefined
  points?: undefined
  /** Unique within the patch. */
  name: string
  /**
   * The names of the rows, from 1 to `maxMatrixNames`, all different. If the patch only has their number, they
   * are "0", "1" and so on, which no other name can be. Another version of the patch may have them in another order.
   */
  rows: readonly string[]
  /** The same for the columns. */
  columns: readonly string[]
  /**
   * One row after the other, each with an item per column, and all with the same range. The name of each
   * is that of the matrix with those of its row and its column, as in "amounts dry left".
   */
  items: readonly RangeParam[]
  /** Whether Randomize leaves it alone until somebody turns that on. Only for the page. Missing if not. */
  isRandomizeOff?: true
}

/**
 * A point of a curve: its position, its height, and how much the segment that leads to it is bent, by the rules
 * of `curve` in `segments`. Without a bend, the segment is straight.
 */
export type CurvePoint = readonly [position: number, height: number, bend?: number]

/**
 * A curve of straight or bent segments between points, which are set from outside. It takes `curveIdCount` ids,
 * and `listCurveNumbers` in `param-curves.ts` tells what each of them stands for. The numbers only make sense
 * together, so the host has to set all that an edit changes between two calls of `process`. Whatever they
 * are, what the patch reads is finite and within the range.
 */
export interface CurveParam {
  isScope?: undefined
  isFile?: undefined
  isButton?: undefined
  choices?: undefined
  items?: undefined
  rows?: undefined
  /** The first of its ids, which follow each other. */
  id: number
  /** Unique within the patch. */
  name: string
  /** The range of the heights. */
  min: number
  max: number
  /**
   * The default, from 2 to `maxCurvePoints` points in the order of their positions. The first one is at 0 and the last
   * one at 1. Those at the same position make a jump. The first one has no bend, and the others at most `maxCurveBend`,
   * upwards or downwards.
   */
  points: readonly CurvePoint[]
  /**
   * The names of the params whose values are positions that matter in the curve, such as the ends of a loop. Each is a
   * `RangeParam` within 0 to 1. Only for what shows the curve: the patch reads it in the same way without them.
   */
  marks?: readonly string[]
  /** The output with the position at which the curve is read, counted as for a `TableParam`. Missing if the patch does not show it. */
  playhead?: number
}

/**
 * A display for one or two signals from inside the patch, with a place among the params. The patch knows nothing of its time and its
 * range, which are up to what shows it, so it has no id. What it shows are outputs of `process` behind all others.
 */
export interface ScopeParam {
  isScope: true
  isFile?: undefined
  isButton?: undefined
  choices?: undefined
  items?: undefined
  rows?: undefined
  points?: undefined
  /** Unique within the patch. */
  name: string
  /** The first of its outputs, counted from the first one of all scopes. */
  channel: number
  /** How many it has, which is 0 if nothing is written to it. */
  signals: number
  /** How it shows them at first. */
  show: ScopeView
  /** The time that it covers at first, from `minScopeSeconds` to `maxScopeSeconds`. */
  seconds: number
  /** What the height stands for at first, both finite and `min` below `max`. Null if it follows the signal. */
  range: { min: number; max: number } | null
}

/**
 * An audio file that is picked from outside, which the patch reads as two tables, one for each side, or a list of them. It has no id,
 * because `setParam` cannot set it: its samples are there when the patch starts, see `fileFields`.
 */
export interface FileParam {
  isFile: true
  isScope?: undefined
  isButton?: undefined
  choices?: undefined
  items?: undefined
  rows?: undefined
  points?: undefined
  /** Unique within the patch. */
  name: string
  /** Counts the files of the patch from 0. That of the first one for a list. */
  file: number
  /**
   * The output with the place that plays, counted from the first one of all playheads: the position in the file, from 0 to
   * below 1, plus the number of the file in its list. Missing if the patch does not show it.
   */
  playhead?: number
  /** How many files a list can have, each of which has a number of its own. Missing for a single file. */
  count?: number
}

interface ParamBase {
  isScope?: undefined
  isFile?: undefined
  items?: undefined
  rows?: undefined
  points?: undefined
  /**
   * What `setParam` takes. Counted from 0 in the order of the source, with one for each item of a table or a matrix
   * and several for a curve, so another patch may use it for another param.
   */
  id: number
  /** Unique within the patch. */
  name: string
}

/** One of a few names. The patch only knows their numbers, which count from 0 in this order. */
export interface ChoiceParam extends ParamBase {
  isButton?: undefined
  /** At least two, all different and not empty. Another version of the patch may have them in another order. */
  choices: readonly string[]
  /**
   * The number of a choice, as `setParam` takes it. That does not check whether it is a whole number,
   * and with any other, the patch acts as if none of the choices were set.
   */
  default: number
  /** Whether Randomize leaves it alone until somebody turns that on. Only for the page. Missing if not. */
  isRandomizeOff?: true
}

/**
 * A button, which `setParam` sets to 1 when it is pressed and to 0 when it is released. The patch starts with it
 * released. It only sees what is set when `process` is called, so the host has to call that between two changes.
 */
export interface ButtonParam extends ParamBase {
  isButton: true
  choices?: undefined
}

/**
 * A number. All of these are finite, `min` is below `max` and `default` within them. `params.ts`
 * computes what `mid` and `step` stand for.
 */
export interface RangeParam extends ParamBase {
  isButton?: undefined
  choices?: undefined
  min: number
  max: number
  default: number
  /**
   * The value in the middle of the travel of a knob, between `min` and `max`. Without it, the knob is linear.
   * Only for what shows the param: `setParam` always takes the value itself.
   */
  mid?: number
  /**
   * The distance between the values that it can have, counted from `min`. `max` and `default` fall on a step,
   * apart from rounding errors. `setParam` does not check this, so the host has to set such values only.
   */
  step?: number
  /** Whether Randomize leaves it alone until somebody turns that on. Only for the page. Missing if not. */
  isRandomizeOff?: true
}

/**
 * What the machines of a patch keep from one sample to the next, by which the host can hand it on to the next version
 * of the patch. Travels next to the module as well.
 *
 * The memory of the patch starts with its states, one f64 for each. Behind them, `init` writes i32: the `totalFields`, and
 * where the rest is, with `delayFields` for each delay, then `tableFields` for each table. Copying what belongs together from one instance to
 * another one that has not run yet, before both compute the next sample, lets that one go on from there.
 */
export interface PatchMemory {
  /** How many states and delays the patch has, those that belong to no machine included. */
  states: number
  delays: number
  /** In the order of the calls, each before those that it uses itself. */
  machines: readonly MachineMemory[]
}

/** What a machine keeps, without what those keep that it uses itself. */
export interface MachineMemory {
  /** That of its instance, as in "drums.kick". */
  path: string
  /** The same as that of another machine if both have the same code, with the same libs. */
  code: string
  states: MemoryItems
  delays: MemoryItems
  /** Those that the patch writes. The others are constant, or their items are params. */
  tables: MemoryItems
}

export interface MemoryItems {
  /** Unique within the machine. In another version of the patch, what has the same name keeps the same, as long as the code is the same. */
  names: readonly string[]
  /** For each name, which of the states, delays or tables of the patch it is. */
  indices: readonly number[]
}

/** How many samples the delays have together, and how many items the tables, as far as they count towards `maxDelaySamples` and `maxTableItems`. */
export const totalFields = 2

/** The address of a delay, the number of its samples, and the address of an i32 that counts the values that it was given. Several can share that one. */
export const delayFields = 3

/** The address of a table, and the number of its items. For one with an audio file, the address is in the memory of the files. */
export const tableFields = 2

/**
 * A patch with audio files imports the memory `memory` from `files`, which is shared, so that all of its instances and
 * versions can read the same samples. The host fills it before it creates the instance, and never changes it again.
 * It starts with these fields for each file, as i32: the address of its first sample, and the number of samples that
 * each side has, at least 1, and how many files are picked from this one on, if it is the first one of a list, at least 1.
 * The samples of a file can be anywhere behind the fields, and several files can have the same ones. They are f32, first all of the left side, then all of the right side. Where there
 * is no file, each side is a single 0.
 */
export const fileFields = 3

/** How many audio files one list can have. */
export const maxListedFiles = 64

/** How many audio files a patch with these params reads, with all that its lists have room for. */
export function countFiles(params: readonly ParamInfo[]): number {
  return params.reduce((sum, param) => sum + (param.isFile ? (param.count ?? 1) : 0), 0)
}

/** How many samples the audio files of a patch can have together, both sides counted. Takes 240 MB. At 48000 Hz it is about 10 minutes. */
export const maxFileSamples = 60_000_000

/** In beats per minute, for a patch whose host does not tell any. */
export const defaultTempo = 120

export const startStatus = {
  ok: 0,
  /** The delays are longer than `maxDelaySamples` together. */
  delaysTooLong: -1,
  outOfMemory: -2,
  /** The tables have more than `maxTableItems` together. */
  tablesTooLong: -3,
} as const

/**
 * How long the delays of a patch can be together, in samples. Takes 80 MB, or up to twice that
 * if the lengths of the buffers are rounded up to powers of two. At 48000 Hz it is about 3.5 minutes.
 * One in the function of a `spectral` counts once for each bin.
 */
export const maxDelaySamples = 10_000_000

/** How many items the tables of a patch can have together. Takes 80 MB. */
export const maxTableItems = 10_000_000

/** How many items a `TableParam` can have, so that all of them can be shown next to each other. */
export const maxTableParamItems = 64

/** How many rows and how many columns a `MatrixParam` can have, so that there is room for all of them. */
export const maxMatrixNames = 16

/** How many points a `CurveParam` can have. */
export const maxCurvePoints = 16

/** The greatest amount that a segment can be bent by, upwards or downwards. Beyond that, `curve` changes nothing either. */
export const maxCurveBend = 700

/** How many scopes a patch can have, those of its machines included. */
export const maxScopes = 32

export const minScopeSeconds = 0.02
export const maxScopeSeconds = 10
export const defaultScopeSeconds = 0.05

/** How a scope can show its signals, by the names that the language and all that is saved have for these. The first one is the default. */
export const scopeViews = ['wave', 'spectrum', 'spectrogram'] as const
export type ScopeView = (typeof scopeViews)[number]

const functionNames = ['init', 'process', 'setParam', 'setTransport', 'reset'] as const

export function checkPatchExports(exports: WebAssembly.Exports): PatchExports {
  for (const name of functionNames) {
    if (typeof exports[name] !== 'function') {
      throw new Error(`Patch does not export the function "${name}"`)
    }
  }
  if (!(exports.memory instanceof WebAssembly.Memory)) {
    throw new Error('Patch does not export its memory')
  }
  return exports as unknown as PatchExports
}
