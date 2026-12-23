import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { standardLibs } from '../libs'
import { getDeclarations } from './checker/declarations'
import { isExported } from './checker/libs'
import { compile, diagnoseLib } from './compile'
import { languageNames } from './language-names'
import { keywords, tokenize } from './lexer'
import { parse } from './parser'
import { describeDiagnostics } from './test-utils'

const directory = join(import.meta.dir, '../docs')

interface Example {
  page: string
  line: number
  code: string
  /** The name of the lib that it is, from the first line of the block, as in "```c lib Filters". Null for a patch. */
  lib: string | null
}

/** The fenced code blocks of every page, including indented ones. */
async function findExamples(): Promise<Example[]> {
  const examples: Example[] = []
  for await (const page of new Bun.Glob('**/*.md').scan(directory)) {
    const text = await Bun.file(join(directory, page)).text()
    for (const match of text.matchAll(/^( *)```(?:c lib (.+)|.*)\n([^]*?)^\1```$/gm)) {
      const line = text.slice(0, match.index).split('\n').length
      examples.push({ page, line, code: match[3]!, lib: match[2] ?? null })
    }
  }
  return examples
}

const examples = await findExamples()

test('the docs have examples', () => {
  expect(examples.length).toBeGreaterThan(0)
})

test.each(examples)('the example in $page at line $line compiles', ({ page, code, lib }) => {
  // It can use the standard libs, and those of its page.
  const ownLibs = examples.flatMap((other): Array<[string, string]> => (other.page === page && other.lib !== null ? [[other.lib, other.code]] : []))
  const libs = new Map([...standardLibs, ...ownLibs])
  if (lib !== null) return expect(describeDiagnostics(code, diagnoseLib(code, { name: lib, libs, standardLibs }))).toEqual([])
  const { patch, diagnostics } = compile(code, libs, { standardLibs })
  expect(describeDiagnostics(code, diagnostics)).toEqual([])
  expect(WebAssembly.validate(patch!.bytes)).toBe(true)
})

test('each recipe has a single example, which the app opens as a patch with its title', async () => {
  const text = await Bun.file(join(directory, 'recipes.md')).text()
  const [start, ...recipes] = text.split(/^### /m)
  expect(recipes.length).toBeGreaterThan(0)
  expect(start).not.toContain('```')
  for (const recipe of recipes) expect(recipe.match(/^```c$/gm)).toHaveLength(1)
})

test('the reference has one entry for every name of the language, and no others', async () => {
  const text = await Bun.file(join(directory, 'reference.md')).text()
  const entries = Array.from(text.matchAll(/^### (.*)$/gm), ([, heading]) => heading!)
  const names = [...keywords, ...languageNames].map((name) => `\`${name}\``)
  expect(entries.sort()).toEqual(names.sort())
})

test('the page about the standard libs has a section for each, with an entry for everything that it exports', async () => {
  const text = await Bun.file(join(directory, 'libs.md')).text()
  const [, ...sections] = text.split(/^## /m)
  const entries = sections.map((section) => {
    const [, lib] = /^`(.*)`$/m.exec(section)!
    return [lib!, Array.from(section.matchAll(/^### `(.*)`$/gm), ([, name]) => name!)]
  })
  const exports = Array.from(standardLibs, ([lib, code]) => {
    const { statements } = parse(tokenize(code, []), [])
    return [lib, statements.filter(isExported).flatMap(getDeclarations).map(({ name }) => name)]
  })
  expect(entries).toEqual(exports)
})
