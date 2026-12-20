/** Dropouts right after the audio starts are not the fault of the patch. */
const startSeconds = 2
/** Longer than the time between two updates of the browser's count, so that the state stays on while the dropouts last. */
const holdSeconds = 3
/** A longer pause between two updates means that the page was not running, for example because the computer slept. */
const maxPauseSeconds = 2

/** Tells from a running count of dropouts whether there are some at present. Times are in seconds. */
export class DropoutDetector {
  private lastTime: number
  private ignoredUntil: number
  private activeUntil = -Infinity

  /** Create one whenever the audio starts. */
  constructor(
    private lastCount: number,
    time: number,
  ) {
    this.lastTime = time
    this.ignoredUntil = time + startSeconds
  }

  /** Call at least once per second. True from a dropout until a few seconds after the last one. */
  update(count: number, time: number): boolean {
    const wasPaused = time - this.lastTime > maxPauseSeconds
    const isIgnored = wasPaused || time < this.ignoredUntil
    if (count > this.lastCount && !isIgnored) this.activeUntil = time + holdSeconds
    this.lastCount = count
    this.lastTime = time
    return time < this.activeUntil
  }
}
