/** A heading of the docs with what stands below it, from the plugin in `scripts/markdown.ts`. */
export interface DocHeading {
  /** The id that it has in the app. */
  id: string
  /** 1 for the title of the page, 2 for a section and 3 for a part of one. */
  depth: number
  title: string
  /** Words that lead here in a search, although the page does not show them. */
  searchWords: string[]
  /** How the name in the heading is written in code, with one item per form. */
  usages: string[]
  /** The first sentence, without its period. */
  summary: string
}
