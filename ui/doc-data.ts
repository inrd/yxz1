import { headings as appHeadings } from '../docs/app.md'
import { headings as languageHeadings } from '../docs/language.md'
import { headings as libHeadings } from '../docs/libs.md'
import { headings as machineHeadings } from '../docs/machines.md'
import { headings as recipeHeadings } from '../docs/recipes.md'
import { headings as referenceHeadings } from '../docs/reference.md'
import { standardMachines } from '../machines'
import { addSearchWords } from './doc-machines'
import { createDocIndex } from './doc-index'

/** The index of the docs, for its own page and for the editor. */
export const docIndex = createDocIndex(referenceHeadings, libHeadings, addSearchWords(machineHeadings, standardMachines), [languageHeadings, recipeHeadings, appHeadings])
