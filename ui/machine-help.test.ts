import { expect, test } from 'bun:test'
import { standardSources } from './code-sources'
import { findMachineEntry, findParamItem, getOwnMachine } from './machine-help'
import { readMachine } from './machine-info'

const sources = { ...standardSources, machines: new Map([...standardSources.machines, ['Echo', '// How long.\nconst time = createParam(0, 1, 0.5);\nout[0] = in[0] * time;']]) }
const entries = [{ id: 'doc-machines-clock', kind: 'machine', name: 'Clock', group: 'Sequencing', usages: [], description: '', searchWords: [] }] as const

test('a standard machine has its entry in the docs, and one of the user an id of its own', () => {
  expect(findMachineEntry('Clock', sources, entries)).toBe('doc-machines-clock')
  const id = findMachineEntry('Echo', sources, entries)!
  expect(getOwnMachine(id)).toBe('Echo')
  expect(getOwnMachine('doc-machines-clock')).toBeNull()
  expect(findMachineEntry('Gone', sources, entries)).toBeNull()
})

test('describes a param of a patch by its path', () => {
  const instances = [
    { path: 'a', machine: 'Echo', isStandard: false },
    { path: 'a.b', machine: 'Clock', isStandard: true },
  ]
  const readOwn = () => readMachine('Echo', sources)
  const find = (name: string) => findParamItem(name, instances, readOwn, sources)
  expect(find('time')).toEqual({ name: 'time', comment: 'How long.', details: '0 to 1, default 0.5' })
  expect(find('a.time')).toEqual({ name: 'a.time', comment: 'How long.', details: '0 to 1, default 0.5' })
  expect(find('a.b.swing').comment).not.toBe('')
  expect(find('c.time')).toEqual({ name: 'c.time', comment: '', details: '' })
})
