/** Time constant that is short, but long enough to keep changes from clicking. */
export const rampSeconds = 0.005

/** Moves a parameter smoothly from its current value, even during another ramp. By default, it starts now. */
export function rampTo(param: AudioParam, value: number, context: BaseAudioContext, time = context.currentTime): void {
  param.setTargetAtTime(value, time, rampSeconds)
}
