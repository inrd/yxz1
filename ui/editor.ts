import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { syntaxHighlighting } from '@codemirror/language'
import { linter, lintKeymap } from '@codemirror/lint'
import { Compartment } from '@codemirror/state'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { findDiagnostics } from './editor-diagnostics'
import { highlightStyle, language } from './language'

/** The pause in typing after which the code is checked, in milliseconds. */
const checkDelay = 300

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
}

/** Adds a code editor to the container. Tab is left alone, so that it still moves the focus. */
export function createEditor(container: HTMLElement, { code, labelId, onChange, onCompile }: EditorOptions): Editor {
  const compileCommand = () => {
    onCompile()
    return true
  }
  const darkMode = matchMedia('(prefers-color-scheme: dark)')
  const theme = new Compartment()
  // Selects between the light and dark variants of the editor's own colors.
  const createTheme = () => EditorView.darkTheme.of(darkMode.matches)

  const view = new EditorView({
    parent: container,
    doc: code,
    extensions: [
      lineNumbers(),
      history(),
      language,
      syntaxHighlighting(highlightStyle),
      linter((view) => findDiagnostics(view.state.doc.toString()), { delay: checkDelay }),
      theme.of(createTheme()),
      EditorView.theme({ '&': { border: '1px solid light-dark(#8c959f, #656c76)' } }),
      EditorView.updateListener.of(({ docChanged }) => {
        if (docChanged) onChange()
      }),
      EditorView.contentAttributes.of({ 'aria-labelledby': labelId }),
      keymap.of([
        // First, because the default keymap uses Mod-Enter too.
        { key: 'Ctrl-Enter', run: compileCommand },
        { key: 'Meta-Enter', run: compileCommand },
        ...lintKeymap,
        ...historyKeymap,
        ...defaultKeymap,
      ]),
    ],
  })
  darkMode.addEventListener('change', () => view.dispatch({ effects: theme.reconfigure(createTheme()) }))

  return {
    get code() {
      return view.state.doc.toString()
    },
  }
}
