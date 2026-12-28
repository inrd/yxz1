import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { linter, lintKeymap } from '@codemirror/lint'
import { Compartment, EditorState, StateEffect, Transaction, type Extension } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, tooltips } from '@codemirror/view'
import type { CodeSources } from './code-sources'
import { docIndex } from './doc-data'
import { docLinks } from './doc-links'
import { completion } from './editor-completion'
import { findDiagnostics } from './editor-diagnostics'
import { nameHover } from './editor-hover'
import { editorSearch } from './editor-search'
import { highlightStyle, language } from './language'
import { findName } from './name-lookup'
import type { CodeOwner } from './suggestions'

/** The pause in typing after which the code is checked, in milliseconds. */
const checkDelay = 300

const theme = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: 'var(--screen)', color: 'var(--text)', fontSize: 'var(--code-size)' },
    // The whole area shows the focus, inside because the container clips it.
    '&.cm-focused': { outline: '1px solid var(--focus)', outlineOffset: '-1px' },
    '.cm-scroller': { fontFamily: 'var(--code-font)', lineHeight: 'calc(var(--code-size) + 7px)' },
    '.cm-content': { padding: '8px 0', caretColor: 'var(--accent)' },
    '.cm-line': { padding: '0 12px' },
    '&.cm-focused .cm-matchingBracket': { backgroundColor: 'transparent', outline: '1px solid var(--text-dim)' },
    // Most of them are only not closed yet, and the others are errors, which are marked anyway.
    '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'transparent' },
    '.cm-gutters': { backgroundColor: 'var(--chassis-dark)', color: 'var(--text-dim)', borderRight: '1px solid var(--edge)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--chassis-dark)',
      color: 'var(--text)',
      border: '1px solid var(--edge)',
      borderRadius: '3px',
      boxShadow: '0 4px 12px var(--shadow)',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': {
      minWidth: '0',
      maxWidth: 'min(560px, 100vw - 18px)',
      maxHeight: '160px',
      fontFamily: 'var(--code-font)',
      fontSize: '12px',
      '& > li': { display: 'flex', alignItems: 'baseline', gap: '12px', padding: '0 8px', lineHeight: '20px' },
      '& > li[aria-selected]': { backgroundColor: 'var(--selection)', color: 'var(--text)' },
    },
    // As wide as the longest name of the language.
    '.cm-completionLabel': { flex: 'none', minWidth: '12ch' },
    // For fingers.
    '@media (pointer: coarse)': { '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { lineHeight: '32px' } },
    '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: 'bold' },
    '.cm-completionDetail': {
      marginLeft: '0',
      overflow: 'hidden',
      color: 'var(--text-dim)',
      fontFamily: 'var(--ui-font)',
      fontStyle: 'normal',
      textOverflow: 'ellipsis',
    },
    '[aria-selected] > .cm-completionDetail': { color: 'inherit' },
    '.keyword > .cm-completionLabel': { color: 'var(--keyword)' },
    '.language > .cm-completionLabel': { color: 'var(--name)' },
    '.cm-tooltip.cm-completionInfo': { padding: '0' },
    '.cm-tooltip-hover': { maxWidth: 'min(480px, 100vw - 18px)' },
    '.cm-tooltip-section:not(:first-child)': { borderTop: '1px solid var(--edge)' },
    '.cm-lintRange-active': { backgroundColor: 'var(--hover)' },
    '.cm-diagnostic': { fontFamily: 'var(--ui-font)', fontSize: '12px', lineHeight: '16px' },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '36px', padding: '0 8px' },
  },
  // Selects the dark variants of the editor's own colors. None of them shows, because all that is used here has a color of the theme.
  { dark: true },
)

export interface Editor {
  /** The current text, with `\n` between the lines. */
  readonly code: string
  /**
   * Shows the text with this id in place of the one before. Each has its own history, cursor and
   * scroll position, which are still there when it comes back with the same code.
   */
  open: (id: string, code: string, options: CodeOptions) => void
  /** Changes the text to what another tab made of it, without `onChange` and without a step in the history. */
  follow: (code: string) => void
  focus: () => void
  /** Checks the code again, because the libs changed. */
  checkAgain: () => void
  /** Changes how every text is shown and edited. */
  applySettings: (settings: EditorSettings) => void
}

export interface EditorSettings {
  /** Whether long lines continue in the next row, instead of scrolling sideways. */
  wrapsLines: boolean
  /** Whether typing an opening bracket or quote adds the closing one. */
  closesBrackets: boolean
  /** Whether Tab indents the line, instead of moving the focus. After Escape, it still moves the focus. */
  indentsWithTab: boolean
  /** In pixels. */
  textSize: number
}

export interface CodeOptions {
  /** Whether it can only be read and copied. */
  isReadOnly: boolean
}

export interface EditorOptions {
  /** The id of the element that names the editor for assistive technology. */
  labelId: string
  /** What the open text can use at the moment. */
  getSources: () => CodeSources
  /** Whether a lib or a machine is open, and its name. */
  getOwner: () => CodeOwner
  /** Called after every change by the user. */
  onChange: () => void
  /** Called on Ctrl+Enter and Cmd+Enter. */
  onCompile: () => void
  /** Called with the id of an entry to look it up, or with null to show the docs in general. */
  onOpenDocs: (entryId: string | null) => void
}

/** An editor with a text that is not shown at the moment. */
interface Background {
  state: EditorState
  scroll: StateEffect<unknown>
}

/** How far tooltips stay away from the edges of the window, in pixels. */
const tooltipMargin = 8

/** Marks changes by `follow`. */
const followEvent = 'follow'

const checkEffect = StateEffect.define()

/** Adds an empty code editor to the container. Tab is left alone without a setting for it, so that it still moves the focus. */
export function createEditor(
  container: HTMLElement,
  { labelId, getSources, getOwner, onChange, onCompile, onOpenDocs }: EditorOptions,
): Editor {
  const compileCommand = () => {
    onCompile()
    return true
  }
  const openDocsAtCursor = ({ state }: EditorView) => {
    onOpenDocs(findNameIn(state.doc.toString(), state.selection.main.head)?.entry.id ?? null)
    return true
  }

  const settingsPart = new Compartment()
  let settingsExtension: Extension = []
  const show = (state: EditorState) => {
    const focused = document.activeElement
    view.setState(state)
    // An open search bar is created again, and takes the focus.
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus()
    // The settings may have changed since this state was shown the last time.
    view.dispatch({ effects: settingsPart.reconfigure(settingsExtension) })
  }

  const findNameIn = (code: string, offset: number) => findName(code, offset, docIndex.names, getSources())

  // Outside of everything that clips what reaches beyond the editor.
  const tooltipParent = document.createElement('div')
  tooltipParent.className = 'editor-tooltips'
  document.body.append(tooltipParent)

  const extensions = [
    lineNumbers(),
    history(),
    language,
    syntaxHighlighting(highlightStyle),
    indentOnInput(),
    bracketMatching(),
    linter((view) => findDiagnostics(view.state.doc.toString(), getSources(), getOwner().libName), {
      delay: checkDelay,
      needsRefresh: ({ transactions }) => transactions.some(({ effects }) => effects.some((effect) => effect.is(checkEffect))),
    }),
    theme,
    tooltips({ parent: tooltipParent, tooltipSpace: getTooltipSpace }),
    EditorView.updateListener.of(({ docChanged, transactions }) => {
      if (docChanged && !transactions.some((transaction) => transaction.isUserEvent(followEvent))) onChange()
    }),
    EditorView.contentAttributes.of({ 'aria-labelledby': labelId }),
    docLinks(findNameIn, onOpenDocs),
    completion(docIndex.names, getSources, getOwner),
    nameHover(findNameIn),
    editorSearch,
    // After the suggestions, which use Tab first, and before the default keymap, which uses Backspace too.
    settingsPart.of([]),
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

  function follow(code: string): void {
    const changes = findChange(view.state.doc.toString(), code)
    view.dispatch({ changes, userEvent: followEvent, annotations: Transaction.addToHistory.of(false) })
  }

  return {
    get code() {
      return view.state.doc.toString()
    },
    open(id, code, options) {
      if (openId !== undefined) background.set(openId, { state: view.state, scroll: view.scrollSnapshot() })
      openId = id
      const previous = background.get(id)
      if (previous && (previous.state.doc.toString() === code || !options.isReadOnly)) {
        show(previous.state)
        // It may have changed meanwhile, as when what it uses got another name.
        follow(code)
        view.dispatch({ effects: previous.scroll })
      } else {
        show(EditorState.create({ doc: code, extensions: [extensions, EditorState.readOnly.of(options.isReadOnly)] }))
        // The new state leaves the element scrolled as it was for the text before.
        view.scrollDOM.scrollTo(0, 0)
      }
    },
    follow,
    focus() {
      view.focus()
    },
    checkAgain() {
      view.dispatch({ effects: checkEffect.of(null) })
    },
    applySettings(settings) {
      const scroll = view.scrollSnapshot()
      container.style.setProperty('--code-size', `${settings.textSize}px`)
      settingsExtension = createSettingsExtension(settings)
      // Also for a new text size alone, after which the line numbers would otherwise stay where they were.
      show(view.state)
      view.dispatch({ effects: scroll })
    },
  }
}

function createSettingsExtension({ wrapsLines, closesBrackets, indentsWithTab }: EditorSettings): Extension {
  return [
    wrapsLines ? EditorView.lineWrapping : [],
    closesBrackets ? [closeBrackets(), keymap.of(closeBracketsKeymap)] : [],
    indentsWithTab ? keymap.of([indentWithTab]) : [],
  ]
}

function getTooltipSpace(): { top: number; left: number; bottom: number; right: number } {
  const { clientWidth, clientHeight } = document.documentElement
  return { top: 0, left: tooltipMargin, bottom: clientHeight, right: clientWidth - tooltipMargin }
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
