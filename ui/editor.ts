import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { linter, lintKeymap } from '@codemirror/lint'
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
}

export interface EditorOptions {
  /** The text to start with. */
  code: string
  /** The id of the element that names the editor for assistive technology. */
  labelId: string
  /** Called after every change to the text. */
  onChange: () => void
  /** Called on Ctrl+Enter and Cmd+Enter. */
  onCompile: () => void
  /** Called to look up a name of the language, or with null to show the docs in general. */
  onOpenDocs: (name: string | null) => void
}

/** Adds a code editor to the container. Tab is left alone, so that it still moves the focus. */
export function createEditor(
  container: HTMLElement,
  { code, labelId, onChange, onCompile, onOpenDocs }: EditorOptions,
): Editor {
  const compileCommand = () => {
    onCompile()
    return true
  }
  const openDocsAtCursor = ({ state }: EditorView) => {
    onOpenDocs(findDocumentedName(state.doc.toString(), state.selection.main.head)?.entry ?? null)
    return true
  }

  const view = new EditorView({
    parent: container,
    doc: code,
    extensions: [
      lineNumbers(),
      history(),
      language,
      syntaxHighlighting(highlightStyle),
      indentOnInput(),
      linter((view) => findDiagnostics(view.state.doc.toString()), { delay: checkDelay }),
      theme,
      EditorView.updateListener.of(({ docChanged }) => {
        if (docChanged) onChange()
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
    ],
  })

  return {
    get code() {
      return view.state.doc.toString()
    },
  }
}
