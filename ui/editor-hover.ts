import type { Extension } from '@codemirror/state'
import { closeHoverTooltips, hasHoverTooltips, hoverTooltip, keymap } from '@codemirror/view'
import { createNameDescription } from './name-description'
import type { FoundName } from './name-lookup'

/**
 * Describes the name that the mouse points at, if `findName` finds one there. The editor puts this
 * into the same box as errors and warnings at that place.
 */
export function nameHover(findName: (code: string, offset: number) => FoundName | null): Extension {
  return [
    hoverTooltip(
      ({ state }, position, side) => {
        const found = findName(state.doc.toString(), position)
        if (!found) return null
        const { entry, span } = found
        const { start, end } = span
        // Right before or after the name, the mouse points at something else.
        if ((position === start && side < 0) || (position === end && side > 0)) return null
        return { pos: start, end, above: true, create: () => ({ dom: createNameDescription(entry) }) }
      },
      { hideOnChange: true },
    ),
    keymap.of([
      {
        key: 'Escape',
        run(view) {
          if (!hasHoverTooltips(view.state)) return false
          view.dispatch({ effects: closeHoverTooltips })
          return true
        },
      },
    ]),
  ]
}
