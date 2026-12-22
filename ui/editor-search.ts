import { closeSearchPanel, findNext, findPrevious, openSearchPanel, search } from '@codemirror/search'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'

const theme = EditorView.theme({
  '.cm-panels': { backgroundColor: 'var(--chassis)', color: 'var(--text)', fontSize: '12px' },
  '.cm-panels-top': { borderBottom: '1px solid var(--edge)' },
  '.cm-panel.cm-search': {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px',
    // Leaves room for the button that closes it.
    padding: '4px 32px 4px 4px',
    '& input, & button, & label': { margin: '0' },
    // Puts the replacement into a row of its own.
    '&:has([name=replace])::after': { content: '""', order: '1', flexBasis: '100%' },
    '& [name=replace], & [name=replaceAll]': { order: '2' },
    '& label': { display: 'flex', alignItems: 'center', gap: '6px', padding: '0 4px', fontSize: 'inherit' },
    // It needs several cursors, which the editor does not have.
    '& [name=select]': { display: 'none' },
    '& [name=close]': { top: '4px', width: '24px', fontSize: '16px', lineHeight: '16px', background: 'none', boxShadow: 'none' },
  },
  '.cm-search .cm-textfield': {
    flex: '0 1 200px',
    minWidth: '0',
    padding: '0 6px',
    backgroundColor: 'var(--screen)',
    border: '1px solid var(--edge)',
    borderRadius: '3px',
    height: 'var(--control-height)',
    fontFamily: 'var(--code-font)',
    fontSize: 'inherit',
  },
  '.cm-search .cm-button': {
    padding: '0 8px',
    backgroundImage: 'linear-gradient(#77716a, #524d48)',
    border: '1px solid var(--edge)',
    borderRadius: '3px',
    color: '#fff',
    fontSize: 'inherit',
    '&:hover': { backgroundImage: 'linear-gradient(#878079, #5f5953)' },
    '&:active': { backgroundImage: 'none', backgroundColor: '#35312d' },
  },
  '.cm-searchMatch': { backgroundColor: '#50648f80' },
  // It is also selected, which has a color of its own.
  '.cm-searchMatch-selected': { outline: '1px solid var(--accent)' },
})

const phrases = EditorState.phrases.of({
  next: 'Next',
  previous: 'Previous',
  'match case': 'Match case',
  regexp: 'Regexp',
  'by word': 'Whole word',
  replace: 'Replace',
  'replace all': 'Replace all',
  close: 'Close',
})

const scope = 'editor search-panel'

/** Finds and replaces text, in a bar above the code. Without the keys that need several cursors. */
export const editorSearch: Extension = [
  search({ top: true }),
  phrases,
  theme,
  keymap.of([
    { key: 'Mod-f', run: openSearchPanel, scope },
    { key: 'F3', run: findNext, shift: findPrevious, scope, preventDefault: true },
    { key: 'Mod-g', run: findNext, shift: findPrevious, scope, preventDefault: true },
    { key: 'Escape', run: closeSearchPanel, scope },
  ]),
]
