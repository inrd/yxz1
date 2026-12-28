import { themeChange } from './themes'

/** What was played, as every display shows it. */
export interface Frame {
  /** The latest samples of each channel. The same arrays for every frame. */
  samples: readonly Float32Array[]
  /** How many of them were played since the last frame. */
  newSamples: number
  sampleRate: number
  /** The time since the last frame. */
  seconds: number
}

/** A canvas to draw on in CSS pixels. */
export interface Surface {
  context: CanvasRenderingContext2D
  width: number
  height: number
  /** The value of a custom property of the canvas. */
  color: (name: string) => string
}

export interface Display {
  /** Shows a frame, or the state at rest without one. Frames that cannot be seen are skipped. */
  show(frame?: Frame): void
}

/** Safari does not know the box in device pixels, and throws if it is asked for. The other misses some changes of the pixel ratio. */
const observedBox = 'devicePixelContentBoxSize' in ResizeObserverEntry.prototype ? 'device-pixel-content-box' : 'content-box'

/** Draws on a canvas at the size that CSS gives it. `draw` starts with an empty surface. */
export function createDisplay(
  canvas: HTMLCanvasElement,
  draw: (surface: Surface, frame: Frame | undefined) => void,
): Display {
  const context = canvas.getContext('2d')!
  const styles = getComputedStyle(canvas)
  const surface: Surface = { context, width: 0, height: 0, color: (name) => styles.getPropertyValue(name) }
  let lastFrame: Frame | undefined
  let isVisible = true

  function redraw(): void {
    const { width, height } = surface
    if (width === 0 || height === 0) return
    context.clearRect(0, 0, width, height)
    draw(surface, lastFrame)
  }

  /** Draws the same again, although no time has passed. */
  function repeat(): void {
    if (lastFrame) lastFrame = { ...lastFrame, newSamples: 0, seconds: 0 }
    redraw()
  }

  canvas.addEventListener(themeChange, repeat)
  new ResizeObserver(() => {
    const ratio = devicePixelRatio
    surface.width = canvas.clientWidth
    surface.height = canvas.clientHeight
    canvas.width = Math.round(surface.width * ratio)
    canvas.height = Math.round(surface.height * ratio)
    context.scale(ratio, ratio)
    // The new size cleared the canvas.
    repeat()
  }).observe(canvas, { box: observedBox })
  new IntersectionObserver((entries) => {
    isVisible = entries.at(-1)!.isIntersecting
  }).observe(canvas)

  return {
    show(frame) {
      lastFrame = frame
      // The state at rest is drawn anyway, because no other frame follows it.
      if (isVisible || !frame) redraw()
    },
  }
}
