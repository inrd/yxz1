/** Time constant that is short, but long enough to keep changes from clicking. */
export const rampSeconds = 0.005

/** Moves a parameter smoothly from its current value, even during another ramp. */
export function rampTo(param: AudioParam, value: number, context: BaseAudioContext): void {
  param.setTargetAtTime(value, context.currentTime, rampSeconds)
}
