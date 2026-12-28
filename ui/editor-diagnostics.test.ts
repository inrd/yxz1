import { expect, test } from 'bun:test'
import { findDiagnostics } from './editor-diagnostics'
import { initialCode, initialLibCode, initialMachineCode, newPatchCode } from './initial-code'

const machines = new Map([['Machine', initialMachineCode]])

test('finds nothing in the initial code', () => {
  expect(findDiagnostics(initialCode)).toEqual([])
  expect(findDiagnostics(newPatchCode)).toEqual([])
  expect(findDiagnostics(initialMachineCode)).toEqual([])
  expect(findDiagnostics(initialLibCode, undefined, 'Lib')).toEqual([])
})

test('tells a lib from a patch', () => {
  expect(findDiagnostics('out[0] = 1;')).toEqual([])
  expect(findDiagnostics('out[0] = 1;', undefined, 'Lib')).toMatchObject([{ severity: 'error', message: expect.stringContaining('A lib has no outputs') }])
})

test('points errors to their place in the code', () => {
  expect(findDiagnostics('out[0] = 1;\nout[1] = gain;')).toEqual([
    { from: 21, to: 25, severity: 'error', message: 'Unknown name "gain"' },
  ])
})

test('keeps the place of something missing, which is empty', () => {
  expect(findDiagnostics('out[0] = 1\n')).toEqual([
    { from: 10, to: 10, severity: 'error', message: 'Expected ";" at the end of the statement' },
  ])
})

test('tells warnings from errors', () => {
  expect(findDiagnostics('let a = 1;')).toEqual([
    { from: 4, to: 5, severity: 'warning', message: '"a" is never read' },
  ])
})

test('checks how a patch uses the libs', () => {
  const code = "const lib = useLib('Lib'); out[0] = lib.lowpass(in[0], 800);"
  expect(findDiagnostics(code, { libs: new Map([['Lib', initialLibCode]]), machines })).toEqual([])
  expect(findDiagnostics(code)).toMatchObject([{ from: 12, severity: 'error', message: 'There is no lib "Lib" in the Libs tab' }])
})

test('checks a lib together with those that it uses', () => {
  const code = "const { lowpass } = useLib('Lib'); export fn dark(x) => lowpass(x, 300);"
  const sources = { libs: new Map([['Lib', initialLibCode], ['Dark', code]]), machines }
  expect(findDiagnostics(code, sources, 'Dark')).toEqual([])
  expect(findDiagnostics(code, { libs: new Map([['Lib', 'export const a = 1;']]), machines }, 'Dark')).toMatchObject([{ from: 8, severity: 'error' }])
  // Itself, by the name that it has now.
  expect(findDiagnostics(code, sources, 'Lib')).toMatchObject([{ from: 20, message: 'The lib "Lib" cannot be used, because it uses itself' }])
})

test('checks how a patch uses the machines', () => {
  const libs = new Map()
  expect(findDiagnostics("const pulse = useMachine('Machine'); out = pulse({ pitch: 40 }).signal;", { libs, machines })).toEqual([])
  expect(findDiagnostics("const pulse = useMachine('Pulse'); out = pulse().signal;", { libs, machines })).toMatchObject([
    { from: 14, severity: 'error', message: 'There is no machine "Pulse" in the Machines tab' },
  ])
})
