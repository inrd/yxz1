import type { ParamInfo, RangeParam } from '../runtime/abi'
import { getValueAt, limitValue } from '../runtime/params'

/** How many different results a machine has. */
const seedCount = 2 ** 32

export function createSeed(): number {
  return Math.floor(Math.random() * seedCount)
}

/** The seed in a text that was saved. Null if there is none. */
export function parseSeed(text: string | null): number | null {
  if (text === null || !/^\d+$/.test(text)) return null
  const seed = Number(text)
  return seed < seedCount ? seed : null
}

/**
 * Picks a value for each param, always the same ones for the same seed. A knob has the same chance to be at
 * any place of its travel, and each step and each choice has the same chance as the others. Buttons stay released, scopes and audio files are no values, and curves keep
 * their default, because points at random make no useful shape.
 */
export function pickParams(params: readonly ParamInfo[], seed: number): Array<[id: number, value: number]> {
  const random = createRandom(seed)
  const pick = (param: RangeParam): [number, number] => [param.id, pickValue(param, random())]
  return params.flatMap((param) => {
    if (param.isButton || param.points || param.isScope || param.isFile) return []
    if (param.items) return param.items.map(pick)
    if (param.choices) return [[param.id, Math.floor(random() * param.choices.length)]]
    return [pick(param)]
  })
}

/** Takes a random number from 0 up to 1. */
export function pickValue(param: RangeParam, random: number): number {
  const { min, max, step } = param
  if (step === undefined) return getValueAt(param, random)
  const count = Math.round((max - min) / step) + 1
  return limitValue(param, min + Math.floor(random * count) * step)
}

/** The generator "mulberry32". Gives numbers from 0 up to 1, and only computes with integers, so they are the same everywhere. */
function createRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let x = Math.imul(state ^ (state >>> 15), state | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / seedCount
  }
}
