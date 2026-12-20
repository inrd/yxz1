// The part of AudioPlaybackStats in use, which the DOM types do not have yet. Not all browsers support it.

interface AudioContext {
  readonly playbackStats?: {
    /** How many times the audio was not ready when it had to be played. Updated about once per second. */
    readonly underrunEvents: number
  }
}
