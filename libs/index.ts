import type { Libs } from '../compiler/compile'
import delays from './std_delays.yxz1?raw'
import drums from './std_drums.yxz1?raw'
import dynamics from './std_dynamics.yxz1?raw'
import env from './std_env.yxz1?raw'
import filters from './std_filters.yxz1?raw'
import granular from './std_granular.yxz1?raw'
import lists from './std_lists.yxz1?raw'
import modulation from './std_modulation.yxz1?raw'
import noise from './std_noise.yxz1?raw'
import osc from './std_osc.yxz1?raw'
import physical from './std_physical.yxz1?raw'
import random from './std_random.yxz1?raw'
import reverbs from './std_reverbs.yxz1?raw'
import scales from './std_scales.yxz1?raw'
import seq from './std_seq.yxz1?raw'
import shapers from './std_shapers.yxz1?raw'
import tables from './std_tables.yxz1?raw'
import utils from './std_utils.yxz1?raw'
import windows from './std_windows.yxz1?raw'

/**
 * The standard libs, by name. Every patch can use them, and always gets their current version, so
 * they only grow: a function that is there keeps its name and arguments, and sounds the same.
 */
export const standardLibs: Libs = new Map([
  ['std_delays', delays],
  ['std_drums', drums],
  ['std_dynamics', dynamics],
  ['std_env', env],
  ['std_filters', filters],
  ['std_granular', granular],
  ['std_lists', lists],
  ['std_modulation', modulation],
  ['std_noise', noise],
  ['std_osc', osc],
  ['std_physical', physical],
  ['std_random', random],
  ['std_reverbs', reverbs],
  ['std_scales', scales],
  ['std_seq', seq],
  ['std_shapers', shapers],
  ['std_tables', tables],
  ['std_utils', utils],
  ['std_windows', windows],
])
