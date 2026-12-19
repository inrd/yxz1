import { describe, expect, test } from 'bun:test'
import { check } from './checker'
import type { Diagnostic } from './diagnostics'
import { tokenize } from './lexer'
import { parse } from './parser'
import { describeDiagnostics } from './test-utils'

function checkSource(source: string) {
  const found: Diagnostic[] = []
  const ir = check(parse(tokenize(source, found), found), found)
  return { ir, diagnostics: describeDiagnostics(source, found) }
}

test('translates an assignment to the IR', () => {
  const { ir, diagnostics } = checkSource('out[0] = in[0] * 0.5;')
  expect(diagnostics).toEqual([])
  expect(ir).toEqual({
    channels: { inputs: 1, outputs: 1 },
    locals: [],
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

test('turns variables into locals', () => {
  const { ir, diagnostics } = checkSource('let a = 1; let b = a; a = b; out[0] = a;')
  const local = (local: number) => ({ kind: 'local', type: 'sample', local }) as const
  expect(diagnostics).toEqual([])
  expect(ir.locals).toEqual(['sample', 'sample'])
  expect(ir.body).toEqual([
    { kind: 'setLocal', local: 0, value: { kind: 'constant', type: 'sample', value: 1 } },
    { kind: 'setLocal', local: 1, value: local(0) },
    { kind: 'setLocal', local: 0, value: local(1) },
    { kind: 'setOutput', channel: 0, value: local(0) },
  ])
})

test('replaces constants by their value', () => {
  const { ir, diagnostics } = checkSource('const a = 2; const b = -a / (a - 2); out[0] = in[0] * b;')
  expect(diagnostics).toEqual([])
  expect(ir.locals).toEqual([])
  expect(ir.body).toEqual([
    {
      kind: 'setOutput',
      channel: 0,
      value: {
        kind: 'multiply',
        type: 'sample',
        left: { kind: 'input', type: 'sample', channel: 0 },
        right: { kind: 'constant', type: 'sample', value: -Infinity },
      },
    },
  ])
})

test('translates pi to a constant and samplerate to the sample rate', () => {
  const { ir, diagnostics } = checkSource('const a = 2 * pi; out[0] = a / samplerate;')
  expect(diagnostics).toEqual([])
  expect(ir.locals).toEqual([])
  expect(ir.body).toEqual([
    {
      kind: 'setOutput',
      channel: 0,
      value: {
        kind: 'divide',
        type: 'sample',
        left: { kind: 'constant', type: 'sample', value: 2 * Math.PI },
        right: { kind: 'sampleRate', type: 'sample' },
      },
    },
  ])
})

test('keeps a const in a local if its value is not constant', () => {
  const { ir, diagnostics } = checkSource('let a = 1; const b = a; const c = in[0]; out[0] = b * c;')
  expect(diagnostics).toEqual([])
  expect(ir.locals).toEqual(['sample', 'sample', 'sample'])
  expect(ir.body.map(({ kind }) => kind)).toEqual(['setLocal', 'setLocal', 'setLocal', 'setOutput'])
})

test.each([
  ['+', 'add'],
  ['-', 'subtract'],
  ['*', 'multiply'],
  ['/', 'divide'],
])('translates %s to the IR', (operator, kind) => {
  const { ir, diagnostics } = checkSource(`out[0] = 1 ${operator} 2;`)
  expect(diagnostics).toEqual([])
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
  ['const a = 2; out[a * 3] = in[a + 1];', 4, 7],
  ['out[-0] = in[-0];', 1, 1],
  ['out[1.0] = in[1e1];', 11, 2],
  ['out[0.1 * 10] = 1;', 0, 2],
  ['out[pi / pi] = 1;', 0, 2],
])('infers the channel counts of %j', (source, inputs, outputs) => {
  const { ir, diagnostics } = checkSource(source)
  expect(diagnostics).toEqual([])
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
    ['let a = a;\nout[0] = a;', 'error 1:9 [a] "a" is used before its declaration'],
    ['out[0] = a;\nlet a = 1;', 'error 1:10 [a] "a" is used before its declaration'],
    ['a = 1;\nlet a = 1; out[0] = a;', 'error 1:1 [a] "a" is used before its declaration'],
    ['let a = 1;\nlet a = 2; out[0] = a;', 'error 2:5 [a] "a" is already declared'],
    ['let in = 1;', 'error 1:5 [in] "in" is part of the language, so it cannot be declared'],
    ['let out = 1;', 'error 1:5 [out] "out" is part of the language, so it cannot be declared'],
    ['let a = 1; out[0] = a[0];', 'error 1:21 [a[0]] "a" is a variable, so it has no channels'],
    ['let a = 1; a[1] = a; out[0] = a;', 'error 1:12 [a[1]] "a" is a variable, so it has no channels'],
    ['const a = 1;\na = 2; out[0] = a;', 'error 2:1 [a] "a" is declared with const, so it cannot be assigned again'],
    ['const a = in[0]; a = a; out[0] = a;', 'error 1:18 [a] "a" is declared with const, so it cannot be assigned again'],
    ['const a = 1; a[0] = 2;', 'error 1:14 [a[0]] "a" is a variable, so it has no channels'],
    ['a = 1; const a = 2; out[0] = a;', 'error 1:1 [a] "a" is used before its declaration'],
    ['const a = a; out[0] = a;', 'error 1:11 [a] "a" is used before its declaration'],
    ['const a = 1;\nconst a = 2; out[0] = a;', 'error 2:7 [a] "a" is already declared'],
    ['let a = 1;\nconst a = 2; out[0] = a;', 'error 2:7 [a] "a" is already declared'],
    ['const a = 1;\nlet a = 2; out[0] = a;', 'error 2:5 [a] "a" is already declared'],
    ['const in = 1;', 'error 1:7 [in] "in" is part of the language, so it cannot be declared'],
    ['let pi = 3;', 'error 1:5 [pi] "pi" is part of the language, so it cannot be declared'],
    ['const samplerate = 1;', 'error 1:7 [samplerate] "samplerate" is part of the language, so it cannot be declared'],
    ['pi = 3;', 'error 1:1 [pi] "pi" is part of the language, so it cannot be assigned'],
    ['out[0] = 1;\nsamplerate = 1;', 'error 2:1 [samplerate] "samplerate" is part of the language, so it cannot be assigned'],
    ['out[0] = 2 * pi[0];', 'error 1:14 [pi[0]] "pi" is a number, so it has no channels'],
    ['out[0] = samplerate[1];', 'error 1:10 [samplerate[1]] "samplerate" is a number, so it has no channels'],
    ['out[0] = Pi;', 'error 1:10 [Pi] Unknown name "Pi"'],
    ['out[pi] = 1;', 'error 1:5 [pi] A channel has to be a whole number from 0 to 31, not 3.141592653589793'],
    ['const a = samplerate / samplerate;\nout[a] = 1;', 'error 2:5 [a] A channel has to be constant, so it cannot depend on inputs, "samplerate" or "let" variables'],
    ['out[0] = 2 * gain(1);', 'error 1:14 [gain(1)] Unknown function "gain"'],
    ['out[0] = constructor();', 'error 1:10 [constructor()] Unknown function "constructor"'],
    ['out[f(0)] = 1;', 'error 1:5 [f(0)] Unknown function "f"'],
    ['out[0] = in(0);', 'error 1:10 [in(0)] "in" is not a function'],
    ['out[0] = 2 * pi(1);', 'error 1:14 [pi(1)] "pi" is not a function'],
    ['let a = 1; out[0] = a(2);', 'error 1:21 [a(2)] "a" is not a function'],
    ['out[0] = constructor;', 'error 1:10 [constructor] Unknown name "constructor"'],
    ['out = 1;', 'error 1:1 [out] "out" needs a channel, as in "out[0]"'],
    ['out[0] = in;', 'error 1:10 [in] "in" needs a channel, as in "in[0]"'],
    ['out[32] = 1;', 'error 1:5 [32] A channel has to be a whole number from 0 to 31, not 32'],
    ['out[0] = in[99999999999999999999];', 'error 1:13 [99999999999999999999] A channel has to be a whole number from 0 to 31, not 100000000000000000000'],
    ['const a = 31; out[0] = in[a + 1];', 'error 1:27 [a + 1] A channel has to be a whole number from 0 to 31, not 32'],
    ['out[-1] = 1;', 'error 1:5 [-1] A channel has to be a whole number from 0 to 31, not -1'],
    ['const a = 0.5;\nout[a] = 1;', 'error 2:5 [a] A channel has to be a whole number from 0 to 31, not 0.5'],
    ['out[1 / 0] = 1;', 'error 1:5 [1 / 0] A channel has to be a whole number from 0 to 31, not Infinity'],
    ['out[0] = in[-1 / 0];', 'error 1:13 [-1 / 0] A channel has to be a whole number from 0 to 31, not -Infinity'],
    ['const a = 0 / 0; out[a] = 1;', 'error 1:22 [a] A channel has to be a whole number from 0 to 31, not NaN'],
    ['let a = 1;\nout[a] = 1;', 'error 2:5 [a] A channel has to be constant, so it cannot depend on inputs, "samplerate" or "let" variables'],
    ['let a = 1; const b = a; out[0] = in[b * 0];', 'error 1:37 [b * 0] A channel has to be constant, so it cannot depend on inputs, "samplerate" or "let" variables'],
    ['out[in[0]] = 1;', 'error 1:5 [in[0]] A channel has to be constant, so it cannot depend on inputs, "samplerate" or "let" variables'],
    ['out[out[0]] = 1;', 'error 1:5 [out[0]] Outputs cannot be read'],
    ['out[a] = 1; const a = 0;', 'error 1:5 [a] "a" is used before its declaration'],
    ['const a = 1; out[a[0]] = 1;', 'error 1:18 [a[0]] "a" is a variable, so it has no channels'],
  ])('%j', (source, error) => {
    expect(checkSource(source).diagnostics).toEqual([error])
  })

  test.each(['let', 'const'])('limit the number of variables declared with %s', (keyword) => {
    const declare = (count: number) =>
      Array.from({ length: count }, (_, i) => `${keyword} a${i} = 1; out[0] = a${i};\n`).join('')
    expect(checkSource(declare(10000)).diagnostics).toEqual([])
    expect(checkSource(declare(10002)).diagnostics).toEqual([
      `error 10001:${keyword.length + 2} [a10000] A patch can have up to 10000 variables`,
    ])
  })

  test('are not repeated for what depends on them', () => {
    expect(checkSource('const a = b;\nconst c = -a * 2;\nout[c] = in[c - 1];\nc = 1;\nout[a] = d;').diagnostics).toEqual([
      'error 1:11 [b] Unknown name "b"',
      'error 4:1 [c] "c" is declared with const, so it cannot be assigned again',
      'error 5:10 [d] Unknown name "d"',
    ])
    expect(checkSource('out[0] = in[a - 1];\nout[0.5] = in[-1];').diagnostics).toEqual([
      'error 1:13 [a] Unknown name "a"',
      'error 2:5 [0.5] A channel has to be a whole number from 0 to 31, not 0.5',
      'error 2:15 [-1] A channel has to be a whole number from 0 to 31, not -1',
    ])
  })

  test('are reported inside calls too', () => {
    expect(checkSource('out[0] = f(a, out[0]);').diagnostics).toEqual([
      'error 1:10 [f(a, out[0])] Unknown function "f"',
      'error 1:12 [a] Unknown name "a"',
      'error 1:15 [out[0]] Outputs cannot be read',
    ])
  })

  test('are all reported, in the order of the source', () => {
    expect(checkSource('in[0] = out[0];\nout[0] = a * b;\nlet in = c;').diagnostics).toEqual([
      'error 1:1 [in[0]] Inputs cannot be assigned',
      'error 1:9 [out[0]] Outputs cannot be read',
      'error 2:10 [a] Unknown name "a"',
      'error 2:14 [b] Unknown name "b"',
      'error 3:5 [in] "in" is part of the language, so it cannot be declared',
      'error 3:10 [c] Unknown name "c"',
    ])
  })
})

describe('warnings', () => {
  test.each([
    ['let a = 1;', ['warning 1:5 [a] "a" is never read']],
    ['let a = 1;\na = 2;', ['warning 1:5 [a] "a" is never read']],
    ['let a = 1;\nlet b = a;\nlet c = b;', ['warning 3:5 [c] "c" is never read']],
    ['let a = 1; let b = 2; out[0] = 0;', ['warning 1:5 [a] "a" is never read', 'warning 1:16 [b] "b" is never read']],
    ['const a = 1;', ['warning 1:7 [a] "a" is never read']],
    ['const a = in[0];\nconst b = a;', ['warning 2:7 [b] "b" is never read']],
    ['let a = 1; out[0] = -(2 * a);', []],
    ['let a = 1; a = a + 1;', []],
    ['const a = 1; out[a] = 1;', []],
    ['const a = 1; out[0] = in[a];', []],
  ])('%j', (source, warnings) => {
    expect(checkSource(source).diagnostics).toEqual(warnings)
  })

  test('wait until there are no errors', () => {
    expect(checkSource('let a = 1; out[0] = b;').diagnostics).toEqual(['error 1:21 [b] Unknown name "b"'])
  })
})
