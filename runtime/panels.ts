/** The colors that a panel can have. Each theme makes its own shades of them. */
export const panelColors = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink'] as const
export type PanelColor = (typeof panelColors)[number]

/** What can be drawn behind the controls. */
export const panelBackgrounds = ['glow', 'fade', 'slant'] as const
export type PanelBackground = (typeof panelBackgrounds)[number]

/** How many places a row has. A knob, a button or a toggle takes one. */
export const placesPerRow = 4

/** How many of them a menu takes, and a control that is shown larger. */
export const widePlaces = 2

/** A text across the panel, or the names of the params that stand next to each other. */
export type PanelRow = { title: string } | { params: readonly string[] }

/** How a machine wants its controls to look and to be arranged. Only for the page, so it has nothing to do with the sound. */
export interface Panel {
  /** Null for that of the theme. */
  color: PanelColor | null
  background: PanelBackground | null
  /** The names of the params whose controls are shown larger. */
  big: readonly string[]
  /** From the top. Params that are in none of them follow below, in the order of the code. */
  rows: readonly PanelRow[]
}
