import type { ChannelCounts } from '../../runtime/abi'

/** Channel counts of the hand-written patches, by file name. */
export const patchChannels = {
  passthrough: { inputs: 1, outputs: 1 },
  saw: { inputs: 0, outputs: 1 },
  sine: { inputs: 0, outputs: 1 },
} satisfies Record<string, ChannelCounts>
