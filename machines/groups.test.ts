import { expect, test } from 'bun:test'
import { standardMachines } from '.'
import { compileWith } from '../graph/test-utils'
import { machineGroups, readLabels } from './groups'

test.each(Array.from(standardMachines, ([name, { code }]) => [name, code] as const))('the machine %s has one of the groups, and search words', (_, code) => {
  const { group, searchWords } = readLabels(code)
  expect(machineGroups).toContain(group)
  expect(searchWords).not.toBe('')
  expect(code.match(/^\/\/ (Group|Search):/gm)).toEqual(['// Group:', '// Search:'])
})

test('no group is empty', () => {
  expect(new Set(Array.from(standardMachines.values(), ({ code }) => readLabels(code).group))).toEqual(new Set(machineGroups))
})

test('labels stand in the comments at the top, in any order and case', () => {
  expect(readLabels('')).toEqual({ group: '', searchWords: '' })
  expect(readLabels('// An echo.\n\n//SEARCH: echo,  dub\r\n// group:  delays \n// Search: tape\nout = 0;')).toEqual({ group: 'Delays', searchWords: 'echo, dub, tape' })
  expect(readLabels('// Group: My lasers')).toEqual({ group: 'My lasers', searchWords: '' })
  expect(readLabels('// Group:\n// The group: Delays')).toEqual({ group: '', searchWords: '' })
  expect(readLabels('out = 0;\n// Group: Delays')).toEqual({ group: '', searchWords: '' })
})

test('each machine has a panel with all of its params, in the look of its group', () => {
  const looks = new Map<string, string>()
  for (const [name, { code }] of standardMachines) {
    const { params, panel } = compileWith(code).patch!
    const placed = (panel?.rows ?? []).flatMap((row) => ('params' in row ? row.params : []))
    expect(placed.toSorted(), name).toEqual(params.map((param) => param.name).filter((param) => !param.includes('.')).toSorted())
    const { group } = readLabels(code)
    const look = `${panel!.color} ${panel!.background}`
    if (!looks.has(group)) looks.set(group, look)
    expect(look, name).toBe(looks.get(group)!)
  }
  // Two groups can share a color, but not the background too.
  expect(new Set(looks.values()).size).toBe(looks.size)
})
