export interface BinMember {
  /** How it is written after the dot. */
  usage: string
  description: string
}

/** What `bin.read` gives, by the names of the members. */
export const otherBinMembers: ReadonlyMap<string, BinMember> = new Map([
  ['level', { usage: 'level', description: 'How loud the bin is' }],
  ['re', { usage: 're', description: 'The real part of the bin' }],
  ['im', { usage: 'im', description: 'The imaginary part of the bin' }],
])

/** The same for a bin that the function of `spectral` gets. A test compares both with the compiler. */
export const binMembers: ReadonlyMap<string, BinMember> = new Map([
  ['index', { usage: 'index', description: 'The number of the bin, from 0 up' }],
  ['frequency', { usage: 'frequency', description: 'The middle of its range, in Hz' }],
  ...otherBinMembers,
  ['read', { usage: 'read(index)', description: 'Another bin of the same frame' }],
])
