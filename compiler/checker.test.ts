import { describe, expect, test } from 'bun:test'
import { check } from './checker'
import type { Diagnostic } from './diagnostics'
import { tokenize } from './lexer'
import { parse } from './parser'
import { describeDiagnostics } from './test-utils'

function checkSource(source: string) {
  const diagnostics: Diagnostic[] = []
  const ir = check(parse(tokenize(source, diagnostics), diagnostics), diagnostics)
  return { ir, errors: describeDiagnostics(source, diagnostics) }
}

test('translates an assignment to the IR', () => {
  const { ir, errors } = checkSource('out[0] = in[0] * 0.5;')
  expect(errors).toEqual([])
  expect(ir).toEqual({
    channels: { inputs: 1, outputs: 1 },
    body: [
      {
        kind: 'setOutput',
        channel: 0,
        value: {
          kind: 'multiply',
          type: 'sample',
          left: { kind: 'input', type: 'sample', channel: 0 },
          right: { kind: 'constant', type: 'sample', value: 0.5 },
        },
      },
    ],
  })
})

test.each([
  ['+', 'add'],
  ['-', 'subtract'],
  ['*', 'multiply'],
  ['/', 'divide'],
])('translates %s to the IR', (operator, kind) => {
  const { ir, errors } = checkSource(`out[0] = 1 ${operator} 2;`)
  expect(errors).toEqual([])
  expect(ir.body[0]!.value).toMatchObject({ kind, left: { value: 1 }, right: { value: 2 } })
})

test('translates a minus sign to the IR', () => {
  expect(checkSource('out[0] = -1;').ir.body[0]!.value).toEqual({
    kind: 'negate',
    type: 'sample',
    operand: { kind: 'constant', type: 'sample', value: 1 },
  })
})

test.each([
  ['', 0, 0],
  ['out[0] = 1;', 0, 1],
  ['out[0] = in[1];', 2, 1],
  ['out[2] = in[0] * in[4]; out[1] = in[3];', 5, 3],
  ['out[31] = in[31];', 32, 32],
])('infers the channel counts of %j', (source, inputs, outputs) => {
  const { ir, errors } = checkSource(source)
  expect(errors).toEqual([])
  expect(ir.channels).toEqual({ inputs, outputs })
})

test('silences the outputs that are never assigned', () => {
  const value = (value: number) => ({ kind: 'constant', type: 'sample', value }) as const
  expect(checkSource('out[2] = 1; out[0] = 2;').ir.body).toEqual([
    { kind: 'setOutput', channel: 2, value: value(1) },
    { kind: 'setOutput', channel: 0, value: value(2) },
    { kind: 'setOutput', channel: 1, value: value(0) },
  ])
})

describe('errors', () => {
  test.each([
    ['in[0] = 1;', 'error 1:1 [in[0]] Inputs cannot be assigned'],
    ['out[0] = 2 * out[0];', 'error 1:14 [out[0]] Outputs cannot be read'],
    ['gain = 1;', 'error 1:1 [gain] Unknown name "gain"'],
    ['out[0] = in[0] * gain;', 'error 1:18 [gain] Unknown name "gain"'],
    ['out[0] = In[0];', 'error 1:10 [In[0]] Unknown name "In"'],
    ['out = 1;', 'error 1:1 [out] "out" needs a channel, as in "out[0]"'],
    ['out[0] = in;', 'error 1:10 [in] "in" needs a channel, as in "in[0]"'],
    ['out[32] = 1;', 'error 1:5 [32] The highest channel is 31'],
    ['out[0] = in[99999999999999999999];', 'error 1:13 [99999999999999999999] The highest channel is 31'],
  ])('%j', (source, error) => {
    expect(checkSource(source).errors).toEqual([error])
  })

  test('are all reported, in the order of the source', () => {
    expect(checkSource('in[0] = out[0];\nout[0] = a * b;').errors).toEqual([
      'error 1:1 [in[0]] Inputs cannot be assigned',
      'error 1:9 [out[0]] Outputs cannot be read',
      'error 2:10 [a] Unknown name "a"',
      'error 2:14 [b] Unknown name "b"',
    ])
  })
})
