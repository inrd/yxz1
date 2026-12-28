/** An input or an output with a name. */
export interface Port {
  name: string
  /** Whether it is a stereo sound, whose two sides are channels that follow each other. */
  isPair: boolean
}

export function countChannels(ports: readonly Port[]): number {
  return ports.reduce((count, port) => count + getSize(port), 0)
}

/** How many channels a port has. */
export function getSize({ isPair }: Port): 1 | 2 {
  return isPair ? 2 : 1
}

/** What each of the ports has of the values of all channels: one, or two for a pair. */
export function splitByPort<Value>(ports: readonly Port[], values: readonly Value[]): Value[][] {
  let start = 0
  return ports.map((port) => values.slice(start, (start += getSize(port))))
}
