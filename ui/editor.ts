import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'

export interface Editor {
  /** The current text, with `\n` between the lines. */
  readonly code: string
}

export interface EditorOptions {
  /** The text to start with. */
  code: string
  /** The id of the element that names the editor for assistive technology. */
  labelId: string
  /** Called on Ctrl+Enter and Cmd+Enter. */
  onCompile: () => void
}

/** Adds a code editor to the container. Tab is left alone, so that it still moves the focus. */
export function createEditor(container: HTMLElement, { code, labelId, onCompile }: EditorOptions): Editor {
  const compileCommand = () => {
    onCompile()
    return true
  }

  const view = new EditorView({
    parent: container,
    doc: code,
    extensions: [
      lineNumbers(),
      history(),
      EditorView.theme({ '&': { border: '1px solid light-dark(#8c959f, #656c76)' } }),
      EditorView.contentAttributes.of({ 'aria-labelledby': labelId }),
      keymap.of([
        // First, because the default keymap uses Mod-Enter too.
        { key: 'Ctrl-Enter', run: compileCommand },
        { key: 'Meta-Enter', run: compileCommand },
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
