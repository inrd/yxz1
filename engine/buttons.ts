/**
 * Passes presses and releases of buttons on to a patch, which only sees what is set between two
 * blocks. Each button changes at most once in between, and what comes sooner waits, so that the patch
 * notices every press, however short it is.
 */
export class ButtonQueue {
  /** The ids of the buttons that changed since the last block. */
  private readonly changed: number[] = []
  /** In the order in which they arrived. */
  private readonly waiting: Array<readonly [id: number, isHeld: boolean]> = []

  constructor(private readonly setParam: (id: number, value: number) => void) {}

  set(id: number, isHeld: boolean): void {
    // What waits does so because the button changed, so this keeps the order too.
    if (this.changed.includes(id)) this.waiting.push([id, isHeld])
    else this.apply(id, isHeld)
  }

  /** Call after each block. Runs on the audio thread, so it must not allocate unless a button changed. */
  finishBlock(): void {
    this.changed.length = 0
    let kept = 0
    for (let i = 0; i < this.waiting.length; i++) {
      const change = this.waiting[i]!
      if (this.changed.includes(change[0])) this.waiting[kept++] = change
      else this.apply(change[0], change[1])
    }
    this.waiting.length = kept
  }

  private apply(id: number, isHeld: boolean): void {
    this.setParam(id, isHeld ? 1 : 0)
    this.changed.push(id)
  }
}
