import { noiseModulus } from '../../runtime/memory'
import type { Statement } from '../syntax'
import type { Place } from './context'

export type SeedTracker = ReturnType<typeof createSeedTracker>

/**
 * Creates what gives each call of `noise` a seed of its own. The seed follows from a key: the name of
 * the statement that the call is in, and how many calls of `noise` and of functions of the patch come
 * before it under the same name. Inside of a function, the key of the call that inserts the body comes
 * in front, and inside of a machine, the name of the instance. So code that is added further up changes no seed, unless it is under the same name.
 * Every pass of a loop goes on counting, so each has seeds of its own. With `hasEqualSeeds`, all
 * calls have the same one instead, so that names make no difference.
 */
export function createSeedTracker(current: Place, hasEqualSeeds: boolean) {
  /** How many keys were taken so far, by the name of the statement with the key of the call in front. */
  const counts = new Map<string, number>()
  let aloneCount = 0

  /** Goes on with the name of a statement. Its parts take turns with it, so this needs no undoing. */
  function nameStatement(statement: Statement): void {
    current.seedName = findStatementName(statement)
  }

  /** The next key under the current name. */
  function takeKey(): string {
    const prefix = `${current.seedPrefix}/${current.seedName}`
    const count = counts.get(prefix) ?? 0
    counts.set(prefix, count + 1)
    return `${prefix}#${count}`
  }

  function getSeed(): number {
    return hasEqualSeeds ? 1 : toSeed(takeKey())
  }

  /** Lets a body that is inserted count by itself, after the key of the call. Returns what ends that. */
  function enterCall(): () => void {
    return enter(takeKey())
  }

  /** For a function that is checked by itself, whose seeds do not matter, and must not change those of the patch. */
  function enterAlone(): () => void {
    return enter(`alone ${aloneCount++}`)
  }

  /** For the code of a machine, which can only be called once, so that its name is enough. */
  function enterMachine(name: string): () => void {
    return enter(`${current.seedPrefix}/${name}`)
  }

  function enter(prefix: string): () => void {
    const { seedPrefix, seedName } = current
    Object.assign(current, { seedPrefix: prefix, seedName: '' })
    return () => Object.assign(current, { seedPrefix, seedName })
  }

  return { nameStatement, getSeed, enterCall, enterAlone, enterMachine }
}

/** What a statement declares or changes, as far as that is simply told. */
function findStatementName(statement: Statement): string {
  switch (statement.kind) {
    case 'declaration':
    case 'function':
      return statement.name
    case 'memberDeclaration':
      return statement.names.map(({ name }) => name).join(',')
    case 'assignment':
      return statement.target.kind === 'namedOutput' ? `${statement.target.owner}.${statement.target.name}` : statement.target.name
    case 'callStatement': {
      const { call } = statement
      if (call.kind === 'call') return `${call.name}()`
      return call.kind === 'methodCall' && call.receiver.kind === 'reference' ? call.receiver.name : '()'
    }
    case 'return':
    case 'if':
    case 'oversample':
      return statement.kind
    case 'loop':
      return 'for'
  }
}

/** The seed of a bin, for a call of `noise` in the function of a `spectral`. */
export function getBinSeed(seed: number, bin: number): number {
  return toSeed(`${seed}/${bin}`)
}

/** A number from 1 to `noiseModulus - 1` for a key: FNV-1a over the UTF-16 code units, and the final mix of MurmurHash3. */
export function toSeed(key: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193)
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  hash = (hash ^ (hash >>> 16)) >>> 0
  return 1 + (hash % (noiseModulus - 1))
}
