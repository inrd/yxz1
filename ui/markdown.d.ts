/** A markdown file as the plugin in `scripts/markdown.ts` gives it. */
declare module '*.md' {
  /** The HTML of the page. */
  const html: string
  export default html
  export const headings: import('./doc-heading').DocHeading[]
}
