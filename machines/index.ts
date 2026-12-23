import arpeggio from './arpeggio.yxz1?raw'
import beat from './beat.yxz1?raw'
import pad from './pad.yxz1?raw'

/**
 * Patches that play something by themselves, as sources for the patch of the user. They have no inputs. Their
 * params are not shown: `pickParams` picks all of them at random, so the ranges in the code only have what
 * sounds good. A change to the params of a machine changes what the numbers that are already saved stand for.
 */
export const machines = { arpeggio, beat, pad }

export type MachineName = keyof typeof machines

export function pickMachine(): MachineName {
  const names = Object.keys(machines) as MachineName[]
  return names[Math.floor(Math.random() * names.length)]!
}

export function isMachine(name: string): name is MachineName {
  return Object.hasOwn(machines, name)
}
