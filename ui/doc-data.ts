import { headings as appHeadings } from '../docs/app.md'
import { headings as languageHeadings } from '../docs/language.md'
import { headings as libHeadings } from '../docs/libs.md'
import { headings as recipeHeadings } from '../docs/recipes.md'
import { headings as referenceHeadings } from '../docs/reference.md'
import { createDocIndex, listLanguageNames } from './doc-index'

/** The index of the docs, for its own page. */
export const docIndex = createDocIndex(referenceHeadings, libHeadings, [languageHeadings, recipeHeadings, appHeadings])

/** What the editor describes. It suggests what the libs export too. */
export const languageEntries = listLanguageNames(docIndex)
