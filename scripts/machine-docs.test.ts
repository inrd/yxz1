import { expect, test } from 'bun:test'
import { standardMachines } from '../machines'
import { readPortComments } from '../machines/groups'
import { standardSources } from '../ui/code-sources'
import { readMachine } from '../ui/machine-info'
import { listEntryItems } from '../ui/machine-usage'
import { machineDocsPath, updateMachineDocs } from './machine-docs'

const page = await Bun.file(machineDocsPath).text()

test('the page about the machines has what their code says. If not, run "bun run machine-docs"', () => {
  expect(updateMachineDocs(page)).toBe(page)
})

test.each(Array.from(standardMachines.keys(), (name) => [name]))('the comments of %s describe it, and each of its inputs, outputs and params', (name) => {
  const info = readMachine(name, standardSources)!
  expect(info.summary).toMatch(/\.$/)
  const missing = listEntryItems(info).flatMap(({ title, items }) => items.filter(({ comment }) => !/[.!?]$/.test(comment)).map(({ name }) => `${title}: ${name}`))
  expect(missing).toEqual([])
  // None that is not there.
  const { inputs, outputs } = readPortComments(standardSources.machines.get(name)!)
  expect(Array.from(inputs.keys()).sort()).toEqual(info.inputs.map(({ name }) => name).sort())
  expect(Array.from(outputs.keys()).sort()).toEqual(info.outputs.map(({ name }) => name).sort())
})

test('keeps what is written by hand, and adds the entry of a machine that has none', () => {
  const entry = /^### `Quantizer`\n[^]*?(?=^### )/m.exec(page)![0]
  const added = updateMachineDocs(page.replace(entry, ''))
  expect(added).toContain('### `Quantizer`\n\n<!-- code -->\n\n`quantizer({ value, gate, ... })`\n\nTurns a value')
  const [, note] = entry.split('<!-- /code -->')
  expect(added.length).toBe(page.length - note!.trim().length - 2)
  expect(updateMachineDocs(page.replace(note!, '\n\nBy hand.\n\n'))).toContain('<!-- /code -->\n\nBy hand.\n\n### `Shift Register`')
})

test.each([
  ['### `Quantizer`', '### `Gone`', '"Gone", which is not a standard machine'],
  ['<!-- /code -->', '', 'needs the comments'],
  ['## Movement', '## Moves', '"Moves", which is not a group'],
])('rejects a page with %j replaced by %j', (text, replacement, problem) => {
  expect(() => updateMachineDocs(page.replace(text, replacement))).toThrow(problem)
})
