import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet } from '@codemirror/view'
import type { Span } from '../compiler/diagnostics'
import type { FoundName } from './name-lookup'

// On a Mac, Ctrl+click opens the context menu.
const modifier = navigator.platform.startsWith('Mac') ? 'metaKey' : 'ctrlKey'

interface Point {
  x: number
  y: number
}

type FindName = (code: string, offset: number) => FoundName | null

/** Makes the names that `findName` finds work as links while Ctrl is held, or Cmd on a Mac. `onOpen` gets the id of the entry. */
export function docLinks(findName: FindName, onOpen: (entryId: string) => void): Extension {
  return [
    shownLink,
    createLinkTracker(findName),
    EditorView.baseTheme({ '.cm-docLink': { textDecoration: 'underline', cursor: 'pointer' } }),
    EditorView.domEventHandlers({ mousedown: handleMouseDown }),
  ]

  function handleMouseDown(event: MouseEvent, view: EditorView): boolean {
    if (event.button !== 0 || !event[modifier]) return false
    const name = findNameAt(view, event, findName)
    if (!name) return false
    onOpen(name.id)
    return true
  }
}

const showLink = StateEffect.define<Span | null>()
const linkMark = Decoration.mark({ class: 'cm-docLink' })

/** Holds the name that looks like a link, if there is one. */
const shownLink = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(link, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(showLink)) continue
      const span = effect.value
      return span ? Decoration.set(linkMark.range(span.start, span.end)) : Decoration.none
    }
    // After an edit it may be another name, until the mouse moves again.
    return transaction.docChanged ? Decoration.none : link
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** Shows the name under the mouse as a link as long as a click would open it. */
const createLinkTracker = (findName: FindName) => ViewPlugin.define((view) => {
  /** Where the mouse is. Null outside the editor. */
  let mouse: Point | null = null

  function update(isModifierHeld: boolean): void {
    const span = (isModifierHeld && mouse && findNameAt(view, mouse, findName)?.span) || null
    const shown = view.state.field(shownLink).iter()
    const isUnchanged = span ? shown.value && shown.from === span.start && shown.to === span.end : !shown.value
    if (!isUnchanged) view.dispatch({ effects: showLink.of(span) })
  }

  const listeners = new AbortController()
  const { signal } = listeners
  view.scrollDOM.addEventListener(
    'mousemove',
    (event) => {
      mouse = event
      update(event[modifier])
    },
    { signal },
  )
  view.scrollDOM.addEventListener(
    'mouseleave',
    () => {
      mouse = null
      update(false)
    },
    { signal },
  )
  // On the window, because the editor need not have the focus.
  window.addEventListener('keydown', (event) => update(event[modifier]), { signal })
  window.addEventListener('keyup', (event) => update(event[modifier]), { signal })
  // The key may be released while another window has the focus.
  window.addEventListener('blur', () => update(false), { signal })
  return { destroy: () => listeners.abort() }
})

/** The name with an entry in the docs that is drawn at a point, and the id of the entry. */
function findNameAt(view: EditorView, { x, y }: Point, findName: FindName): { id: string; span: Span } | null {
  const offset = view.posAtCoords({ x, y })
  const place = offset === null ? null : view.coordsAtPos(offset)
  // The nearest offset can be far away, as in the space after a line.
  if (offset === null || !place || Math.abs(x - place.left) > view.defaultCharacterWidth) return null
  if (y < place.top || y > place.bottom) return null
  const found = findName(view.state.doc.toString(), offset)
  // What a lib of the user exports has none.
  const id = found?.entry.id ?? null
  return found && id !== null ? { id, span: found.span } : null
}
