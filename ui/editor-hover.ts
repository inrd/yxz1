import type { Extension } from '@codemirror/state'
import { closeHoverTooltips, hasHoverTooltips, hoverTooltip, keymap } from '@codemirror/view'
import type { DocName } from './doc-index'
import { findDocumentedName } from './doc-lookup'
import { createNameDescription } from './name-description'

/**
 * Describes the name of the language that the mouse points at. The editor puts this into the same box
 * as errors and warnings at that place.
 */
export function nameHover(languageEntries: readonly DocName[]): Extension {
  const entries = new Map(languageEntries.map((entry) => [entry.name, entry]))
  return [
    hoverTooltip(
      ({ state }, position, side) => {
        const found = findDocumentedName(state.doc.toString(), position)
        const entry = found && entries.get(found.entry)
        if (!entry) return null
        const { start, end } = found.span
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
