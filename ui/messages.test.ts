import { expect, test } from 'bun:test'
import { compile, diagnoseLib } from '../compiler/compile'
import { describeGraph, describeGraphMachine, describeLib, describePatch, type CheckedCode, type CheckedPatch } from './messages'

const checkLib = (source: string): CheckedCode => ({ source, diagnostics: diagnoseLib(source) })
const checkPatch = (source: string, lib = ''): CheckedPatch => ({
  name: 'Bass',
  source,
  diagnostics: compile(source, new Map([['Gain', lib]])).diagnostics,
  startError: null,
})

const goodLib = 'export const gain = 0.5;'
const user = "const { gain } = useLib('Gain');\nout[0] = in[0] * gain;"

test('a patch has a summary, or its errors', () => {
  expect(describePatch(checkPatch('out[0] = 0;'))).toEqual({ text: 'Compiled', severity: null })
  expect(describePatch(checkPatch('out[0] = 0;\nconst a = 1;')).text).toMatch(/^Compiled\nWarning in line 2, column 7: /)
  expect(describePatch(checkPatch('out[0] = a;')).text).toMatch(/^Error in line 1, column 10: /)
  expect(describePatch({ ...checkPatch('out[0] = 0;'), startError: 'Too long' })).toEqual({ text: 'Error: Too long', severity: 'error' })
})

test('a read-only machine says so', () => {
  expect(describePatch(checkPatch('out[0] = 0;'), true)).toEqual({ text: 'Read-only: duplicate the machine to change it', severity: null })
})

test('a lib that works does not mention the patch', () => {
  expect(describeLib(checkLib(goodLib), checkPatch(user, goodLib))).toEqual({ text: 'No errors', severity: null })
  expect(describeLib(checkLib(goodLib), { name: undefined, source: '', diagnostics: [], startError: null }).text).toBe('No errors')
})

test('a read-only lib says so, unless the patch does not work with it', () => {
  const describe = (patch: CheckedPatch) => describeLib(checkLib(goodLib), patch, true)
  expect(describe(checkPatch(user, goodLib))).toEqual({ text: 'Read-only: duplicate the lib to change it', severity: null })
  expect(describe(checkPatch('out[0] = a;')).severity).toBe('error')
})

test('the errors of a lib hide those that they cause in the patch', () => {
  const broken = 'export const gain = ;'
  const { text, severity } = describeLib(checkLib(broken), checkPatch(user, broken))
  expect(text).toMatch(/^Error in line 1, column 21: .*$/)
  expect(severity).toBe('error')
})

test('the errors of the patch name it', () => {
  const lib = 'export const other = 1;'
  const [summary, ...errors] = describeLib(checkLib(lib), checkPatch(user, lib)).text.split('\n')
  expect(summary).toBe('No errors in the lib, but "Bass" does not work with it:')
  expect(errors).toHaveLength(1)
  expect(errors[0]).toStartWith('Error in "Bass", line 1, column 9: ')
  const patch = { ...checkPatch(user, goodLib), startError: 'Too long' }
  expect(describeLib(checkLib(goodLib), patch)).toEqual({ text: `${summary}\nError in "Bass": Too long`, severity: 'error' })
})

test('a graph lists each problem once, below what is wrong with the code', () => {
  const problems = [{ message: 'Gone', instance: 'a' }, { message: 'Gone', instance: 'b' }]
  expect(describeGraph({ diagnostics: [], problems, startError: null })).toEqual({ text: 'Gone', severity: 'warning' })
  const diagnostics = [{ severity: 'error' as const, message: 'Too large', span: { start: 0, end: 0 } }]
  expect(describeGraph({ diagnostics, problems, startError: null })).toEqual({ text: 'Error: Too large\nGone', severity: 'error' })
  expect(describeGraph({ diagnostics, problems, startError: 'Too long' })).toEqual({ text: 'Error: Too long', severity: 'error' })
  expect(describeGraph({ diagnostics: [], problems: [], startError: null }).severity).toBeNull()
})

test('a machine that is edited in a graph has its own messages first, and then those of the graph', () => {
  const graph = { diagnostics: [], problems: [{ message: 'Gone', instance: 'a' }], startError: null }
  const good = checkLib(goodLib)
  expect(describeGraphMachine(good, { ...graph, problems: [] })).toEqual({ text: 'Compiled', severity: null })
  expect(describeGraphMachine(good, graph)).toEqual({ text: 'Compiled, but the graph has problems:\nGone', severity: 'warning' })
  expect(describeGraphMachine(checkLib('export const gain = ;'), graph).text).toMatch(/^Error in line 1, column 21: .*$/)
})
