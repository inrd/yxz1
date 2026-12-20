import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { linter, lintKeymap } from '@codemirror/lint'
import { EditorState, Transaction, type StateEffect } from '@codemirror/state'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { docLinks } from './doc-links'
import { findDocumentedName } from './doc-lookup'
import { findDiagnostics } from './editor-diagnostics'
import { highlightStyle, language } from './language'

/** The pause in typing after which the code is checked, in milliseconds. */
const checkDelay = 300

const theme = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: 'var(--screen)', color: 'var(--text)', fontSize: '13px' },
    // The whole area shows the focus, inside because the container clips it.
    '&.cm-focused': { outline: '1px solid var(--focus)', outlineOffset: '-1px' },
    '.cm-scroller': { fontFamily: 'var(--code-font)', lineHeight: '20px' },
    '.cm-content': { padding: '8px 0', caretColor: 'var(--accent)' },
    '.cm-line': { padding: '0 12px' },
    '.cm-gutters': { backgroundColor: 'var(--chassis-dark)', color: 'var(--text-dim)', borderRight: '1px solid var(--edge)' },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '36px', padding: '0 8px' },
  },
  // Selects the dark variants of the editor's own colors.
  { dark: true },
)

export interface Editor {
  /** The current text, with `\n` between the lines. */
  readonly code: string
  /**
   * Shows the text with this id in place of the one before. Each has its own history, cursor and
   * scroll position, which are still there when it comes back with the same code.
   */
  open: (id: string, code: string) => void
  /** Changes the text to what another tab made of it, without `onChange` and without a step in the history. */
  follow: (code: string) => void
}

export interface EditorOptions {
  /** The id of the element that names the editor for assistive technology. */
  labelId: string
  /** Called after every change by the user. */
  onChange: () => void
  /** Called on Ctrl+Enter and Cmd+Enter. */
  onCompile: () => void
  /** Called to look up a name of the language, or with null to show the docs in general. */
  onOpenDocs: (name: string | null) => void
}

/** An editor with a text that is not shown at the moment. */
interface Background {
  state: EditorState
  scroll: StateEffect<unknown>
}

/** Marks changes by `follow`. */
const followEvent = 'follow'

/** Adds an empty code editor to the container. Tab is left alone, so that it still moves the focus. */
export function createEditor(
  container: HTMLElement,
  { labelId, onChange, onCompile, onOpenDocs }: EditorOptions,
): Editor {
  const compileCommand = () => {
    onCompile()
    return true
  }
  const openDocsAtCursor = ({ state }: EditorView) => {
    onOpenDocs(findDocumentedName(state.doc.toString(), state.selection.main.head)?.entry ?? null)
    return true
  }

  const extensions = [
    lineNumbers(),
    history(),
    language,
    syntaxHighlighting(highlightStyle),
    indentOnInput(),
    linter((view) => findDiagnostics(view.state.doc.toString()), { delay: checkDelay }),
    theme,
    EditorView.updateListener.of(({ docChanged, transactions }) => {
      if (docChanged && !transactions.some((transaction) => transaction.isUserEvent(followEvent))) onChange()
    }),
    EditorView.contentAttributes.of({ 'aria-labelledby': labelId }),
    docLinks(onOpenDocs),
    keymap.of([
      // First, because the default keymap uses Mod-Enter too.
      { key: 'Ctrl-Enter', run: compileCommand },
      { key: 'Meta-Enter', run: compileCommand },
      { key: 'F1', run: openDocsAtCursor },
      ...lintKeymap,
      ...historyKeymap,
      ...defaultKeymap,
    ]),
  ]
  const view = new EditorView({ parent: container, extensions })
  const background = new Map<string, Background>()
  let openId: string | undefined

  return {
    get code() {
      return view.state.doc.toString()
    },
    open(id, code) {
      if (openId !== undefined) background.set(openId, { state: view.state, scroll: view.scrollSnapshot() })
      openId = id
      const previous = background.get(id)
      if (previous?.state.doc.toString() === code) {
        view.setState(previous.state)
        view.dispatch({ effects: previous.scroll })
      } else {
        view.setState(EditorState.create({ doc: code, extensions }))
      }
    },
    follow(code) {
      const changes = findChange(view.state.doc.toString(), code)
      view.dispatch({ changes, userEvent: followEvent, annotations: Transaction.addToHistory.of(false) })
    },
  }
}

/** The single change between two texts, so that the cursor stays where it is in the rest. */
function findChange(from: string, to: string): { from: number; to: number; insert: string } {
  const shorter = Math.min(from.length, to.length)
  let start = 0
  while (start < shorter && from[start] === to[start]) start++
  let end = 0
  while (end < shorter - start && from.at(-1 - end) === to.at(-1 - end)) end++
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) }
}
