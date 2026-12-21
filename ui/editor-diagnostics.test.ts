import { expect, test } from 'bun:test'
import { findDiagnostics } from './editor-diagnostics'
import { initialCode, initialLibCode } from './initial-code'

test('finds nothing in the initial code', () => {
  expect(findDiagnostics(initialCode)).toEqual([])
  expect(findDiagnostics(initialLibCode, true)).toEqual([])
})

test('tells a lib from a patch', () => {
  expect(findDiagnostics('out[0] = 1;')).toEqual([])
  expect(findDiagnostics('out[0] = 1;', true)).toMatchObject([{ severity: 'error', message: expect.stringContaining('A lib has no outputs') }])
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
