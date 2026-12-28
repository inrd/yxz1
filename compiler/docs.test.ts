import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { standardLibs } from '../libs'
import { standardMachines } from '../machines'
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
  /** What others on the page can use it as, from the first line of the block, as in "```c lib Filters". Null for a patch that stands for itself. */
  kind: 'lib' | 'machine' | null
  name: string
}

/** The fenced code blocks of every page, including indented ones. Those that start with "```text" are no code. */
async function findExamples(): Promise<Example[]> {
  const examples: Example[] = []
  for await (const page of new Bun.Glob('**/*.md').scan(directory)) {
    const text = await Bun.file(join(directory, page)).text()
    for (const match of text.matchAll(/^( *)```(?:c (lib|machine) (.+)|(?!text$).*)\n([^]*?)^\1```$/gm)) {
      const line = text.slice(0, match.index).split('\n').length
      examples.push({ page, line, code: match[4]!, kind: (match[2] ?? null) as Example['kind'], name: match[3] ?? '' })
    }
  }
  return examples
}

const examples = await findExamples()
const standardMachineCode = new Map(Array.from(standardMachines, ([name, { code }]) => [name, code]))

test('the docs have examples', () => {
  expect(examples.length).toBeGreaterThan(0)
})

test.each(examples)('the example in $page at line $line compiles', ({ page, code, kind, name }) => {
  // It can use the standard libs and machines, and the libs and machines of its page.
  const findOthers = (kind: Example['kind']) => examples.filter((other) => other.page === page && other.kind === kind).map(({ name, code }) => [name, code] as const)
  const libs = new Map([...standardLibs, ...findOthers('lib')])
  if (kind === 'lib') return expect(describeDiagnostics(code, diagnoseLib(code, { name, libs, standardLibs }))).toEqual([])
  const { patch, diagnostics } = compile(code, libs, { standardLibs, standardMachines: standardMachineCode, machines: new Map([...standardMachineCode, ...findOthers('machine')]) })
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
