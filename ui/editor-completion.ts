import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  insertCompletionText,
  pickedCompletion,
  selectedCompletionIndex,
  setSelectedCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import type { Extension } from '@codemirror/state'
import { keymap, type EditorView } from '@codemirror/view'
import type { Libs } from '../compiler/compile'
import type { DocName } from './doc-index'
import { createNameDescription, createUsages } from './name-description'
import { findSuggestions, type Suggestion } from './suggestions'

/** How much of a name has to be typed before the list opens by itself, so that it does not for an "x". */
const minLength = 2

/**
 * Suggests names while typing. None is selected at first, so that Enter still starts a new line. Tab
 * takes the first one, and only moves the focus while there is no list. The entries are all names in
 * the docs. `getLibs` gives the libs that the code can use at the moment, and `getLibName` the name of
 * the lib that it belongs to, or null for a patch.
 */
export function completion(entries: readonly DocName[], getLibs: () => Libs, getLibName: () => string | null): Extension {
  return [
    autocompletion({
      override: [(context) => complete(context, entries, getLibs(), getLibName())],
      selectOnOpen: false,
      filterStrict: true,
      icons: false,
      optionClass: ({ type }) => type!,
    }),
    keymap.of([{ key: 'Tab', run: acceptSelectedOrFirst }]),
  ]
}

function complete({ state, pos, explicit }: CompletionContext, entries: readonly DocName[], libs: Libs, libName: string | null): CompletionResult | null {
  const suggestions = findSuggestions(state.doc.toString(), pos, entries, libs, libName)
  if (!suggestions) return null
  const { start, end, typed, suffix, isShort, items } = suggestions
  if (!explicit && !isShort && typed.length < minLength) return null
  const lowerCase = (text: string) => text.toLowerCase()
  // A name that is complete needs no list, unless it is the start of others.
  const isUseful = (text: string) => items.some(({ name }) => name !== text && lowerCase(name).startsWith(lowerCase(text)))
  if (!isUseful(typed)) return null
  return {
    from: start,
    options: items.map((item) => createCompletion(item, suffix, end - pos)),
    // The name of a lib can have other characters too.
    validFor: (text) => (suffix !== '' || /^\w*$/.test(text)) && isUseful(text),
  }
}

/** `rest` is how much behind the cursor it replaces, which does not change while the typed part does. */
function createCompletion({ name, detail, entry }: Suggestion, suffix: string, rest: number): Completion {
  // A method has the entry of what it belongs to, and what a lib exports is not described in the list.
  const isDescribed = detail === entry?.description
  return {
    label: name,
    apply(view, completion, from, to) {
      view.dispatch({
        ...insertCompletionText(view.state, name + suffix, from, to + rest),
        annotations: pickedCompletion.of(completion),
      })
    },
    detail,
    info: () => (entry ? createInfo(entry, isDescribed) : null),
    // For its color.
    type: !isDescribed ? 'own' : entry!.kind === 'keyword' ? 'keyword' : 'language',
    // Those of the patch come first, and the methods of a delay before its length.
    boost: !isDescribed && !(entry && name === 'length') ? 1 : 0,
  }
}

/** What stands next to the selected name, without the description if the list has it already. */
function createInfo(entry: DocName, isDescribed: boolean): HTMLElement | null {
  if (!isDescribed) return createNameDescription(entry)
  return entry.usages.length > 0 ? createUsages(entry.usages) : null
}

function acceptSelectedOrFirst(view: EditorView): boolean {
  if (completionStatus(view.state) !== 'active') return false
  if (selectedCompletionIndex(view.state) === null) view.dispatch({ effects: setSelectedCompletion(0) })
  // Right after the list opens, this does nothing yet. The focus should not move then either.
  acceptCompletion(view)
  return true
}
