import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  selectedCompletionIndex,
  setSelectedCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import type { Extension } from '@codemirror/state'
import { keymap, type EditorView } from '@codemirror/view'
import type { DocName } from './doc-index'
import { createNameDescription, createUsages } from './name-description'
import { findSuggestions, type Suggestion } from './suggestions'

/** How much of a name has to be typed before the list opens by itself, so that it does not for an "x". */
const minLength = 2

/**
 * Suggests names while typing. None is selected at first, so that Enter still starts a new line. Tab
 * takes the first one, and only moves the focus while there is no list. `isLib` tells whether the
 * code is that of a lib at the moment.
 */
export function completion(languageEntries: readonly DocName[], isLib: () => boolean): Extension {
  return [
    autocompletion({
      override: [(context) => complete(context, languageEntries, isLib())],
      selectOnOpen: false,
      filterStrict: true,
      icons: false,
      optionClass: ({ type }) => type!,
    }),
    keymap.of([{ key: 'Tab', run: acceptSelectedOrFirst }]),
  ]
}

function complete({ state, pos, explicit }: CompletionContext, languageEntries: readonly DocName[], isLib: boolean): CompletionResult | null {
  const suggestions = findSuggestions(state.doc.toString(), pos, languageEntries, isLib)
  if (!suggestions) return null
  const { start, typed, isAfterDot, items } = suggestions
  if (!explicit && !isAfterDot && typed.length < minLength) return null
  const lowerCase = (text: string) => text.toLowerCase()
  // A name that is complete needs no list, unless it is the start of others.
  const isUseful = (text: string) => items.some(({ name }) => name !== text && lowerCase(name).startsWith(lowerCase(text)))
  if (!isUseful(typed)) return null
  return {
    from: start,
    options: items.map((item) => createCompletion(item, isAfterDot)),
    validFor: (text) => /^\w*$/.test(text) && isUseful(text),
  }
}

function createCompletion({ name, detail, entry }: Suggestion, isAfterDot: boolean): Completion {
  return {
    label: name,
    detail,
    info: () => (entry ? createInfo(entry, isAfterDot) : null),
    // For its color.
    type: !entry || isAfterDot ? 'own' : entry.kind === 'keyword' ? 'keyword' : 'language',
    // Those of the patch come first, and the methods of a delay before its length.
    boost: !entry ? 1 : isAfterDot && name === 'length' ? -1 : 0,
  }
}

/** What stands next to the selected name. The list has its description already, but not that of what a method belongs to. */
function createInfo(entry: DocName, isMethod: boolean): HTMLElement | null {
  if (isMethod) return createNameDescription(entry)
  return entry.usages.length > 0 ? createUsages(entry.usages) : null
}

function acceptSelectedOrFirst(view: EditorView): boolean {
  if (completionStatus(view.state) !== 'active') return false
  if (selectedCompletionIndex(view.state) === null) view.dispatch({ effects: setSelectedCompletion(0) })
  // Right after the list opens, this does nothing yet. The focus should not move then either.
  acceptCompletion(view)
  return true
}
