import { describe, expect, test } from 'bun:test'
import { check } from './checker'
import type { Diagnostic } from './diagnostics'
import type { IrExpression, IrPatch } from './ir'
import { tokenize } from './lexer'
import { parse } from './parser'
import { describeDiagnostics } from './test-utils'

function checkSource(source: string) {
  const found: Diagnostic[] = []
  const { ir, params } = check(parse(tokenize(source, found), found), found)
  return { ir, params, diagnostics: describeDiagnostics(source, found) }
}

/** What the first statement sets something to. */
function getFirstValue({ body }: IrPatch): IrExpression | null {
  const statement = body[0]!
  return 'value' in statement ? statement.value : null
}

test('translates an assignment to the IR', () => {
  const { ir, diagnostics } = checkSource('out[0] = in[0] * 0.5;')
  expect(diagnostics).toEqual([])
  expect(ir).toEqual({
    channels: { inputs: 1, outputs: 1 },
    params: [],
    fixedValues: [],
    blockBody: [],
    locals: [],
    states: [],
    delays: [],
    tables: [],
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

test('translates comparisons, and evaluates constant ones', () => {
  const { ir, diagnostics } = checkSource('const a = 1 < 2; out[a] = in[0] >= a; out[3 != 3] = fract(in[0] == 1);')
  const input = { kind: 'input', type: 'sample', channel: 0 } as const
  const one = { kind: 'constant', type: 'sample', value: 1 } as const
  const local = { kind: 'local', type: 'sample', local: 0 } as const
  expect(diagnostics).toEqual([])
  expect(ir.body).toEqual([
    { kind: 'setOutput', channel: 1, value: { kind: 'greaterOrEqual', type: 'sample', left: input, right: one } },
    // Computed once, although `fract` uses it twice.
    { kind: 'setLocal', local: 0, value: { kind: 'equal', type: 'sample', left: input, right: one } },
    {
      kind: 'setOutput',
      channel: 0,
      value: {
        kind: 'subtract',
        type: 'sample',
        left: local,
        right: { kind: 'floor', type: 'sample', operand: local },
      },
    },
  ])
})

test('translates a conditional, and evaluates a constant one', () => {
  const { ir, diagnostics } = checkSource('const a = 2 > 1 ? 0 : 5; out[a] = fract(in[0] ? 1 : a);')
  const local = { kind: 'local', type: 'sample', local: 0 } as const
  expect(diagnostics).toEqual([])
  expect(ir.body).toEqual([
    // Computed once, although `fract` uses it twice.
    {
      kind: 'setLocal',
      local: 0,
      value: {
        kind: 'select',
        type: 'sample',
        condition: { kind: 'input', type: 'sample', channel: 0 },
        whenTrue: { kind: 'constant', type: 'sample', value: 1 },
        whenFalse: { kind: 'constant', type: 'sample', value: 0 },
      },
    },
    {
      kind: 'setOutput',
      channel: 0,
      value: {
        kind: 'subtract',
        type: 'sample',
        left: local,
        right: { kind: 'floor', type: 'sample', operand: local },
      },
    },
  ])
})

test('reports errors in every part of a conditional, and one that is not constant as a channel', () => {
  expect(checkSource('out[0] = a ? b : c;').diagnostics).toEqual([
    'error 1:10 [a] Unknown name "a"',
    'error 1:14 [b] Unknown name "b"',
    'error 1:18 [c] Unknown name "c"',
  ])
  expect(checkSource('out[1 ? 0 : in[0]] = 1;').diagnostics).toEqual([
    'error 1:5 [1 ? 0 : in[0]] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables',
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

test.each(['let', 'const'])('turns a param declared with %s into metadata and a param in the IR', (keyword) => {
  const { ir, params, diagnostics } = checkSource(
    `const LOW = -2; ${keyword} a = createParam(LOW, 2 * pi, 1 / 2); const b = createParam(0, 1, 0); out[0] = b - a;`,
  )
  expect(diagnostics).toEqual([])
  expect(params).toEqual([
    { id: 0, name: 'a', min: -2, max: 2 * Math.PI, default: 0.5 },
    { id: 1, name: 'b', min: 0, max: 1, default: 0 },
  ])
  expect(ir.locals).toEqual([])
  expect(ir.body).toEqual([
    {
      kind: 'setOutput',
      channel: 0,
      value: {
        kind: 'subtract',
        type: 'sample',
        left: { kind: 'param', type: 'sample', param: 1 },
        right: { kind: 'param', type: 'sample', param: 0 },
      },
    },
  ])
})

test.each([
  ['0, 1, 0', 0],
  ['0, 1, 1', 1],
  ['-3, -2, -2.5', -2.5],
])('accepts a param with the values %s', (values, initial) => {
  const { ir, diagnostics } = checkSource(`const a = createParam(${values}); out[0] = a;`)
  expect(diagnostics).toEqual([])
  expect(ir.params[0]!.default).toBe(initial)
})

test.each(['let', 'const'])('sets the state of a zbuf declared with %s at the end of the sample', (keyword) => {
  const { ir, diagnostics } = checkSource(
    `${keyword} z = createZbuf(); let a = 2; z.write(a); a = 3; out[1] = z.read() * a;`,
  )
  const value = (value: number) => ({ kind: 'constant', type: 'sample', value }) as const
  const local = (local: number) => ({ kind: 'local', type: 'sample', local }) as const
  expect(diagnostics).toEqual([])
  expect(ir.states).toEqual([{ type: 'sample', initial: 0 }])
  expect(ir.locals).toEqual(['sample', 'sample'])
  expect(ir.body).toEqual([
    { kind: 'setLocal', local: 0, value: value(2) },
    { kind: 'setLocal', local: 1, value: { kind: 'flush', type: 'sample', operand: local(0) } },
    { kind: 'setLocal', local: 0, value: value(3) },
    {
      kind: 'setOutput',
      channel: 1,
      value: { kind: 'multiply', type: 'sample', left: { kind: 'state', type: 'sample', state: 0 }, right: local(0) },
    },
    { kind: 'setOutput', channel: 0, value: value(0) },
    { kind: 'setState', state: 0, value: local(1) },
  ])
})

test.each([
  ['', 0],
  ['0.5', 0.5],
  ['-START / 4', -0.5],
  ['2 * pi', 2 * Math.PI],
  ['1e-30', 1e-30],
  ['9.99e-31', 0],
  ['-5e-324', 0],
  ['-0', 0],
])('gives a zbuf the initial value %j', (value, initial) => {
  const { ir, diagnostics } = checkSource(
    `const START = 2; const z = createZbuf(${value}); z.write(START); out[0] = z.read();`,
  )
  expect(diagnostics).toEqual([])
  // Plain arrays tell 0 from -0.
  expect(ir.states.map((state) => state.initial)).toEqual([initial])
})

test('leaves the names of methods to variables', () => {
  const source = 'const read = createZbuf(); const write = 2; read.write(write); const restart = createTimer(); restart.restart(write); out[0] = read.read() + restart.read();'
  expect(checkSource(source).diagnostics).toEqual([])
})

test('computes a const that depends only on the sample rate once, also if it uses others', () => {
  const { ir, diagnostics } = checkSource(
    'const rate = samplerate; const a = rate / 2; const b = wrap(a * 3, 0, rate); let c = a; out[0] = b + c + rate; const d = a * in[0]; out[1] = d;',
  )
  const fixed = (fixed: number) => ({ kind: 'fixed', type: 'sample', fixed }) as const
  const rate = { kind: 'sampleRate', type: 'sample' } as const
  expect(diagnostics).toEqual([])
  expect(ir.fixedValues[0]).toEqual({ kind: 'divide', type: 'sample', left: rate, right: { kind: 'constant', type: 'sample', value: 2 } })
  // Also what `wrap` uses more than once, before the result.
  expect(ir.fixedValues.map(({ kind }) => kind)).toEqual(['divide', 'multiply', 'subtract', 'subtract'])
  // A `let` can be assigned again, and an input is different on every sample.
  expect(ir.body).toMatchObject([
    { kind: 'setLocal', local: 0, value: fixed(0) },
    { kind: 'setOutput', value: { left: { left: fixed(3), right: { kind: 'local', local: 0 } }, right: rate } },
    { kind: 'setLocal', local: 1, value: { kind: 'multiply', left: fixed(0) } },
    { kind: 'setOutput', value: { kind: 'local', local: 1 } },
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
  const { ir, diagnostics } = checkSource(`out[0] = in[0] ${operator} 2;`)
  expect(diagnostics).toEqual([])
  expect(getFirstValue(ir)).toMatchObject({ kind, left: { kind: 'input', channel: 0 }, right: { value: 2 } })
})

test.each([
  ['1 + 2 * 3', 7],
  ['-1', -1],
  ['1 / 0', Infinity],
  ['floor(2.5) == 2', 1],
])('computes %s right away', (source, value) => {
  expect(getFirstValue(checkSource(`out[0] = ${source};`).ir)).toEqual({ kind: 'constant', type: 'sample', value })
})

test('translates a minus sign to the IR', () => {
  expect(getFirstValue(checkSource('out[0] = -in[0];').ir)).toEqual({
    kind: 'negate',
    type: 'sample',
    operand: { kind: 'input', type: 'sample', channel: 0 },
  })
})

test.each(['+', '-', '*', '/'])('translates an assignment with %s like its long form', (operator) => {
  const translate = (assignment: string) => checkSource(`let b = 3; let a = b; ${assignment} out[0] = a;`)
  const { ir, diagnostics } = translate(`a ${operator}= fract(b) - 1;`)
  expect(diagnostics).toEqual([])
  expect(ir).toEqual(translate(`a = a ${operator} (fract(b) - 1);`).ir)
})

test.each([
  ['abs', 'absolute'],
  ['sqrt', 'squareRoot'],
  ['floor', 'floor'],
])('translates a call of %s to the IR', (name, kind) => {
  const { ir, diagnostics } = checkSource(`out[0] = ${name}(in[0]);`)
  expect(diagnostics).toEqual([])
  expect(getFirstValue(ir)).toEqual({ kind, type: 'sample', operand: { kind: 'input', type: 'sample', channel: 0 } } as IrExpression)
})

test.each(['min', 'max'])('translates a call of %s to the IR', (name) => {
  const { ir, diagnostics } = checkSource(`out[0] = ${name}(in[0], 2);`)
  expect(diagnostics).toEqual([])
  expect(getFirstValue(ir)).toMatchObject({ kind: name, type: 'sample', left: { kind: 'input', channel: 0 }, right: { value: 2 } })
})

test('translates a call of clamp to min and max', () => {
  const { ir, diagnostics } = checkSource('out[0] = clamp(in[0], in[1], 2);')
  expect(diagnostics).toEqual([])
  expect(getFirstValue(ir)).toEqual({
    kind: 'min',
    type: 'sample',
    left: {
      kind: 'max',
      type: 'sample',
      left: { kind: 'input', type: 'sample', channel: 0 },
      right: { kind: 'input', type: 'sample', channel: 1 },
    },
    right: { kind: 'constant', type: 'sample', value: 2 },
  })
})

test.each([
  ['fract(in[0] * 2)', 1],
  ['fract(in[0])', 0],
  ['wrap(in[0] * 2, 0, 1)', 1],
  ['wrap(in[0], in[1], samplerate)', 1],
  ['lerp(in[0] * 2, in[1] * 2, in[0])', 0],
  ['lerp(in[0], in[1], in[0] * 2)', 1],
  ['mapRange(in[0], -1, 1, 5, 20)', 1],
  ['mapRange(in[0], in[1] * 2, 1, 5, 20)', 2],
  ['fract(2.5)', 0],
  ['sin(in[0])', 3],
  ['sin(in[0] * 2)', 4],
  ['cos(in[0])', 5],
  ['sin(2.5)', 0],
  ['exp(2.5)', 0],
  ['tanh(2.5)', 0],
  ['log(2.5)', 0],
  ['pow(2.5, 2)', 0],
])('computes what %s uses more than once ahead of the statement', (expression, count) => {
  const { ir, diagnostics } = checkSource(`out[0] = ${expression};`)
  expect(diagnostics).toEqual([])
  expect(ir.locals.length).toBe(count)
  expect(ir.body.map(({ kind }) => kind)).toEqual([...Array<'setLocal'>(count).fill('setLocal'), 'setOutput'])
})

test('treats a call of fract, wrap, lerp or mapRange with constant values as a constant expression', () => {
  const { ir, diagnostics } = checkSource('out[wrap(5, 0, 4)] = in[fract(1.5) * 4]; out[lerp(0, 4, 0.5)] = 1; out[mapRange(0, -1, 1, 0, 6)] = 1;')
  expect(diagnostics).toEqual([])
  expect(ir.channels).toEqual({ inputs: 3, outputs: 4 })
})

test('treats a call of sin or cos with a constant value as a constant expression', () => {
  const { ir, params, diagnostics } = checkSource('out[sin(pi / 2)] = in[cos(0) * 2]; const a = createParam(cos(pi), 1, sin(0)); out[0] = a;')
  expect(diagnostics).toEqual([])
  expect(ir.channels).toEqual({ inputs: 3, outputs: 2 })
  expect(params).toEqual([{ id: 0, name: 'a', min: -1, max: 1, default: 0 }])
  expect(ir.locals).toEqual([])
})

test.each([
  ['exp(0)', 1],
  ['tanh(-100) + 1', 0],
  ['log(1)', 0],
  ['pow(2, 3)', 8],
])('treats %s as a constant expression', (expression, value) => {
  const { ir, params, diagnostics } = checkSource(`const a = createParam(-1, 10, ${expression}); out[0] = a;`)
  expect(diagnostics).toEqual([])
  expect(params).toEqual([{ id: 0, name: 'a', min: -1, max: 10, default: value }])
  expect(ir.locals).toEqual([])
})

test('treats a call with constant values as a constant expression', () => {
  const { ir, params, diagnostics } = checkSource(`
    const two = floor(abs(-2.5));
    const a = createParam(-two, max(sqrt(9), two), abs(-1));
    const z = createZbuf(sqrt(two * 2));
    z.write(a);
    out[min(floor(1.5), 7)] = in[clamp(9, 0, abs(-two))] + z.read();`)
  expect(diagnostics).toEqual([])
  expect(params).toEqual([{ id: 0, name: 'a', min: -2, max: 3, default: 1 }])
  expect(ir.states).toEqual([{ type: 'sample', initial: 2 }])
  expect(ir.channels).toEqual({ inputs: 3, outputs: 2 })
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

test('keeps an output that is changed in a local, and sets it at the end', () => {
  const { ir, diagnostics } = checkSource('out[2] = 5; out[0] = 1; out[0] *= 2; out[0] = 3; out[2] = 6; out[1] -= 4;')
  const value = (value: number) => ({ kind: 'constant', type: 'sample', value }) as const
  const local = (local: number) => ({ kind: 'local', type: 'sample', local }) as const
  expect(diagnostics).toEqual([])
  expect(ir.channels).toEqual({ inputs: 0, outputs: 3 })
  expect(ir.locals).toEqual(['sample', 'sample'])
  expect(ir.body).toEqual([
    { kind: 'setOutput', channel: 2, value: value(5) },
    { kind: 'setLocal', local: 0, value: value(1) },
    { kind: 'setLocal', local: 0, value: { kind: 'multiply', type: 'sample', left: local(0), right: value(2) } },
    { kind: 'setLocal', local: 0, value: value(3) },
    { kind: 'setOutput', channel: 2, value: value(6) },
    // Nothing is assigned to it before, so it starts from 0.
    { kind: 'setLocal', local: 1, value: value(-4) },
    { kind: 'setOutput', channel: 0, value: local(0) },
    { kind: 'setOutput', channel: 1, value: local(1) },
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
    ['let a = 1; out[0] = a[0];', 'error 1:21 [a[0]] "a" is a number, not a list, so it has no items'],
    ['let a = 1; a[1] = a; out[0] = a;', 'error 1:12 [a[1]] "a" is a number, not a list, so it has no items'],
    ['const a = 1;\na = 2; out[0] = a;', 'error 2:1 [a] "a" is declared with const, so it cannot be assigned again'],
    ['const a = in[0]; a = a; out[0] = a;', 'error 1:18 [a] "a" is declared with const, so it cannot be assigned again'],
    ['const a = 1; a[0] = 2;', 'error 1:14 [a[0]] "a" is a number, not a list, so it has no items'],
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
    ['out[0] = 2 * pi[0];', 'error 1:14 [pi[0]] "pi" is a number, not a list, so it has no items'],
    ['out[0] = samplerate[1];', 'error 1:10 [samplerate[1]] "samplerate" is a number, not a list, so it has no items'],
    ['out[0] = Pi;', 'error 1:10 [Pi] Unknown name "Pi"'],
    ['out[pi] = 1;', 'error 1:5 [pi] A channel has to be a whole number from 0 to 31, not 3.141592653589793'],
    ['const a = samplerate / samplerate;\nout[a] = 1;', 'error 2:5 [a] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[0] = 2 * gain(1);', 'error 1:14 [gain(1)] Unknown function "gain"'],
    ['out[0] = constructor();', 'error 1:10 [constructor()] Unknown function "constructor"'],
    ['out[f(0)] = 1;', 'error 1:5 [f(0)] Unknown function "f"'],
    ['out[0] = in(0);', 'error 1:10 [in(0)] "in" is not a function'],
    ['out[0] = 2 * pi(1);', 'error 1:14 [pi(1)] "pi" is not a function'],
    ['let a = 1; out[0] = a(2);', 'error 1:21 [a(2)] "a" is a number, so it cannot be called. To multiply, write "a * (...)"'],
    ['f(1);', 'error 1:1 [f(1)] Unknown function "f"'],
    ['out[0] = abs();', 'error 1:10 [abs()] "abs" takes one value, as in "abs(in[0])"'],
    ['out[0] = 1 + sqrt(1, 2);', 'error 1:14 [sqrt(1, 2)] "sqrt" takes one value, as in "sqrt(in[0])"'],
    ['const a = floor(1, 2); out[a] = a;', 'error 1:11 [floor(1, 2)] "floor" takes one value, as in "floor(in[0])"'],
    ['out[0] = min(1);', 'error 1:10 [min(1)] "min" takes two values, as in "min(in[0], 0.5)"'],
    ['out[0] = max();', 'error 1:10 [max()] "max" takes two values, as in "max(in[0], -0.5)"'],
    ['out[0] = max(1, 2, 3);', 'error 1:10 [max(1, 2, 3)] "max" takes two values, as in "max(in[0], -0.5)"'],
    ['out[0] = min;', 'error 1:10 [min] "min" is a function, so it has to be called, as in "min(in[0], 0.5)"'],
    ['out[0] = max[0];', 'error 1:10 [max[0]] "max" is a function, not a list, so it has no items'],
    ['max(1, 2);', 'error 1:1 [max(1, 2)] "max" has no effect as a statement, only as a value, as in "out[0] = max(in[0], -0.5);"'],
    ['const min = createParam(0, 1, 0);', 'error 1:7 [min] "min" is part of the language, so it cannot be declared'],
    ['max = 1;', 'error 1:1 [max] "max" is part of the language, so it cannot be assigned'],
    ['const a = createParam(0, min(1, 0 / 0), 0);', 'error 1:26 [min(1, 0 / 0)] A value for "createParam" has to be finite, not NaN'],
    ['out[max(0, in[0])] = 1;', 'error 1:5 [max(0, in[0])] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[0] = min(a, 1);', 'error 1:14 [a] Unknown name "a"'],
    ['out[0] = clamp(1, 2);', 'error 1:10 [clamp(1, 2)] "clamp" takes three values, as in "clamp(in[0], -0.5, 0.5)"'],
    ['out[0] = clamp(1, 2, 3, 4);', 'error 1:10 [clamp(1, 2, 3, 4)] "clamp" takes three values, as in "clamp(in[0], -0.5, 0.5)"'],
    ['out[0] = clamp;', 'error 1:10 [clamp] "clamp" is a function, so it has to be called, as in "clamp(in[0], -0.5, 0.5)"'],
    ['clamp(1, 2, 3);', 'error 1:1 [clamp(1, 2, 3)] "clamp" has no effect as a statement, only as a value, as in "out[0] = clamp(in[0], -0.5, 0.5);"'],
    ['let clamp = 1;', 'error 1:5 [clamp] "clamp" is part of the language, so it cannot be declared'],
    ['out[clamp(1, 0, in[0])] = 1;', 'error 1:5 [clamp(1, 0, in[0])] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[0] = fract(1, 2);', 'error 1:10 [fract(1, 2)] "fract" takes one value, as in "fract(in[0])"'],
    ['out[0] = wrap(1, 2);', 'error 1:10 [wrap(1, 2)] "wrap" takes three values, as in "wrap(in[0], -0.5, 0.5)"'],
    ['out[0] = lerp(1, 2);', 'error 1:10 [lerp(1, 2)] "lerp" takes three values, as in "lerp(in[0], in[1], 0.5)"'],
    ['out[0] = mapRange(1, 2, 3);', 'error 1:10 [mapRange(1, 2, 3)] "mapRange" takes 5 values, as in "mapRange(in[0], -1, 1, 0, 1)"'],
    ['let lerp = 1;', 'error 1:5 [lerp] "lerp" is part of the language, so it cannot be declared'],
    ['out[0] = segments();', 'error 1:10 [segments()] "segments" takes a time, the first level, and a length and a level for each segment, as in "segments(timer.read(), 0, 100, 1, 2000, 0)". Here, the time is missing'],
    ['out[0] = segments(1);', 'error 1:10 [segments(1)] "segments" takes a time, the first level, and a length and a level for each segment, as in "segments(timer.read(), 0, 100, 1, 2000, 0)". Here, the first level is missing'],
    ['out[0] = segments(1, 0);', 'error 1:10 [segments(1, 0)] "segments" takes a time, the first level, and a length and a level for each segment, as in "segments(timer.read(), 0, 100, 1, 2000, 0)". Here, the first segment is missing'],
    ['out[0] = segments(1, 0, 5);', 'error 1:10 [segments(1, 0, 5)] "segments" takes a time, the first level, and a length and a level for each segment, as in "segments(timer.read(), 0, 100, 1, 2000, 0)". Here, the level after the last length is missing'],
    ['out[0] = segments(1, 0, 5, 1, 9);', 'error 1:10 [segments(1, 0, 5, 1, 9)] "segments" takes a time, the first level, and a length and a level for each segment, as in "segments(timer.read(), 0, 100, 1, 2000, 0)". Here, the level after the last length is missing'],
    ['out[0] = segments;', 'error 1:10 [segments] "segments" is a function, so it has to be called, as in "segments(timer.read(), 0, 100, 1, 2000, 0)"'],
    ['segments(1, 0, 5, 1);', 'error 1:1 [segments(1, 0, 5, 1)] "segments" has no effect as a statement, only as a value, as in "out[0] = segments(timer.read(), 0, 100, 1, 2000, 0);"'],
    ['let segments = 1;', 'error 1:5 [segments] "segments" is part of the language, so it cannot be declared'],
    ['const t = createTimer(); out[0] = segments(t, 0, 5, 1);', 'error 1:44 [t] "t" is a timer, not a number. Its time in samples is "t.read()"'],
    ['out[segments(in[0], 0, 5, 1)] = 1;', 'error 1:5 [segments(in[0], 0, 5, 1)] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[0] = curve(0, 5);', 'error 1:10 [curve(0, 5)] "curve" bends a segment, so it can only be a level of "segments", as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"'],
    ['const c = curve(0, 5); out[0] = segments(1, 0, 5, c);', 'error 1:11 [curve(0, 5)] "curve" bends a segment, so it can only be a level of "segments", as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"'],
    ['curve(0, 5);', 'error 1:1 [curve(0, 5)] "curve" bends a segment, so it can only be a level of "segments", as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"'],
    ['out[0] = max(curve(0, 5), 1);', 'error 1:14 [curve(0, 5)] "curve" bends a segment, so it can only be a level of "segments", as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"'],
    ['out[0] = segments(1, 0, 5, -curve(1, 5));', 'error 1:29 [curve(1, 5)] "curve" bends a segment, so it can only be a level of "segments", as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"'],
    ['out[0] = segments(1, 0, 5, curve(curve(1, 5), 5));', 'error 1:34 [curve(1, 5)] "curve" bends a segment, so it can only be a level of "segments", as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"'],
    ['out[0] = segments(1, 0, 5, curve);', 'error 1:28 [curve] "curve" has to be called, as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"'],
    ['let curve = 1;', 'error 1:5 [curve] "curve" is part of the language, so it cannot be declared'],
    ['out[0] = segments(1, curve(0, 5), 5, 1);', 'error 1:22 [curve(0, 5)] The first level cannot be a "curve", because no segment leads to it'],
    ['out[0] = segments(curve(0, 5), 0, 5, 1);', 'error 1:19 [curve(0, 5)] The time cannot be a "curve", only a level can, as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"'],
    ['out[0] = segments(1, 0, curve(5, 5), 1);', 'error 1:25 [curve(5, 5)] A length cannot be a "curve", only a level can, as in "segments(timer.read(), 0, 100, 1, 2000, curve(0, 5))"'],
    ['out[0] = segments(1, 0, 5, curve());', 'error 1:28 [curve()] "curve" takes two values, a level and an amount, as in "curve(0, 5)"'],
    ['out[0] = segments(1, 0, 5, curve(1));', 'error 1:28 [curve(1)] "curve" takes two values, a level and an amount, as in "curve(0, 5)"'],
    ['out[0] = segments(1, 0, 5, curve(1, 2, 3));', 'error 1:28 [curve(1, 2, 3)] "curve" takes two values, a level and an amount, as in "curve(0, 5)"'],
    ['out[0] = segments(1, 0, curve(1, 5));', 'error 1:10 [segments(1, 0, curve(1, 5))] "segments" takes a time, the first level, and a length and a level for each segment, as in "segments(timer.read(), 0, 100, 1, 2000, 0)". Here, the level after the last length is missing'],
    ['out[0] = segments(1, 0, 5, curve(1, x));', 'error 1:37 [x] Unknown name "x"'],
    ['const t = createTimer(); t.restart(1); out[0] = segments(1, 0, 5, curve(t, 5));', 'error 1:73 [t] "t" is a timer, not a number. Its time in samples is "t.read()"'],
    ['out[segments(1, 0, 5, curve(1, in[0]))] = 1;', 'error 1:5 [segments(1, 0, 5, curve(1, in[0]))] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[0] = sin();', 'error 1:10 [sin()] "sin" takes one value, as in "sin(in[0])"'],
    ['out[0] = cos(1, 2);', 'error 1:10 [cos(1, 2)] "cos" takes one value, as in "cos(in[0])"'],
    ['out[0] = sin;', 'error 1:10 [sin] "sin" is a function, so it has to be called, as in "sin(in[0])"'],
    ['cos(1);', 'error 1:1 [cos(1)] "cos" has no effect as a statement, only as a value, as in "out[0] = cos(in[0]);"'],
    ['let sin = 1;', 'error 1:5 [sin] "sin" is part of the language, so it cannot be declared'],
    ['cos = 1;', 'error 1:1 [cos] "cos" is part of the language, so it cannot be assigned'],
    ['out[sin(in[0])] = 1;', 'error 1:5 [sin(in[0])] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const z = createZbuf(cos(1 / 0));', 'error 1:22 [cos(1 / 0)] A value for "createZbuf" has to be finite, not NaN'],
    ['out[0] = exp(1, 2);', 'error 1:10 [exp(1, 2)] "exp" takes one value, as in "exp(in[0])"'],
    ['out[0] = exp;', 'error 1:10 [exp] "exp" is a function, so it has to be called, as in "exp(in[0])"'],
    ['exp(1);', 'error 1:1 [exp(1)] "exp" has no effect as a statement, only as a value, as in "out[0] = exp(in[0]);"'],
    ['let exp = 1;', 'error 1:5 [exp] "exp" is part of the language, so it cannot be declared'],
    ['const z = createZbuf(exp(1000));', 'error 1:22 [exp(1000)] A value for "createZbuf" has to be finite, not Infinity'],
    ['out[0] = tanh(1, 2);', 'error 1:10 [tanh(1, 2)] "tanh" takes one value, as in "tanh(in[0])"'],
    ['out[0] = tanh;', 'error 1:10 [tanh] "tanh" is a function, so it has to be called, as in "tanh(in[0])"'],
    ['tanh(1);', 'error 1:1 [tanh(1)] "tanh" has no effect as a statement, only as a value, as in "out[0] = tanh(in[0]);"'],
    ['let tanh = 1;', 'error 1:5 [tanh] "tanh" is part of the language, so it cannot be declared'],
    ['const z = createZbuf(tanh(0 / 0));', 'error 1:22 [tanh(0 / 0)] A value for "createZbuf" has to be finite, not NaN'],
    ['out[0] = log(1, 2);', 'error 1:10 [log(1, 2)] "log" takes one value, as in "log(in[0])"'],
    ['out[0] = log;', 'error 1:10 [log] "log" is a function, so it has to be called, as in "log(in[0])"'],
    ['log(1);', 'error 1:1 [log(1)] "log" has no effect as a statement, only as a value, as in "out[0] = log(in[0]);"'],
    ['let log = 1;', 'error 1:5 [log] "log" is part of the language, so it cannot be declared'],
    ['const z = createZbuf(log(0));', 'error 1:22 [log(0)] A value for "createZbuf" has to be finite, not -Infinity'],
    ['out[0] = pow(2);', 'error 1:10 [pow(2)] "pow" takes two values, as in "pow(in[0], 2)"'],
    ['out[0] = pow;', 'error 1:10 [pow] "pow" is a function, so it has to be called, as in "pow(in[0], 2)"'],
    ['pow(1, 2);', 'error 1:1 [pow(1, 2)] "pow" has no effect as a statement, only as a value, as in "out[0] = pow(in[0], 2);"'],
    ['let pow = 1;', 'error 1:5 [pow] "pow" is part of the language, so it cannot be declared'],
    ['const z = createZbuf(pow(-1, 0.5));', 'error 1:22 [pow(-1, 0.5)] A value for "createZbuf" has to be finite, not NaN'],
    ['out[fract(in[0])] = 1;', 'error 1:5 [fract(in[0])] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[0] = msToSamples();', 'error 1:10 [msToSamples()] "msToSamples" takes one value, as in "msToSamples(5)"'],
    ['out[0] = secToSamples(1, 2);', 'error 1:10 [secToSamples(1, 2)] "secToSamples" takes one value, as in "secToSamples(2)"'],
    ['out[0] = samplesToMs;', 'error 1:10 [samplesToMs] "samplesToMs" is a function, so it has to be called, as in "samplesToMs(100)"'],
    ['samplesToSec(1);', 'error 1:1 [samplesToSec(1)] "samplesToSec" has no effect as a statement, only as a value, as in "out[0] = samplesToSec(100);"'],
    ['let msToSamples = 1;', 'error 1:5 [msToSamples] "msToSamples" is part of the language, so it cannot be declared'],
    ['samplesToMs = 1;', 'error 1:1 [samplesToMs] "samplesToMs" is part of the language, so it cannot be assigned'],
    ['const a = createParam(0, msToSamples(5), 0); out[0] = a;', 'error 1:26 [msToSamples(5)] A value for "createParam" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const a = secToSamples(0); out[a] = 1;', 'error 1:32 [a] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[0] = hzToSamples();', 'error 1:10 [hzToSamples()] "hzToSamples" takes one value, as in "hzToSamples(440)"'],
    ['out[0] = hzToPhase(1, 2);', 'error 1:10 [hzToPhase(1, 2)] "hzToPhase" takes one value, as in "hzToPhase(440)"'],
    ['out[0] = hzToRadians;', 'error 1:10 [hzToRadians] "hzToRadians" is a function, so it has to be called, as in "hzToRadians(440)"'],
    ['hzToPhase(1);', 'error 1:1 [hzToPhase(1)] "hzToPhase" has no effect as a statement, only as a value, as in "out[0] = hzToPhase(440);"'],
    ['const hzToRadians = 1;', 'error 1:7 [hzToRadians] "hzToRadians" is part of the language, so it cannot be declared'],
    ['const z = createZbuf(hzToPhase(440));', 'error 1:22 [hzToPhase(440)] A value for "createZbuf" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[0] = abs;', 'error 1:10 [abs] "abs" is a function, so it has to be called, as in "abs(in[0])"'],
    ['out[0] = 2 * abs[0];', 'error 1:14 [abs[0]] "abs" is a function, not a list, so it has no items'],
    ['abs(1);', 'error 1:1 [abs(1)] "abs" has no effect as a statement, only as a value, as in "out[0] = abs(in[0]);"'],
    ['floor();', 'error 1:1 [floor()] "floor" has no effect as a statement, only as a value, as in "out[0] = floor(in[0]);"'],
    ['let abs = 1;', 'error 1:5 [abs] "abs" is part of the language, so it cannot be declared'],
    ['const floor = createZbuf();', 'error 1:7 [floor] "floor" is part of the language, so it cannot be declared'],
    ['sqrt = 1;', 'error 1:1 [sqrt] "sqrt" is part of the language, so it cannot be assigned'],
    ['out[0] = abs.read();', 'error 1:10 [abs] "abs" is not a zbuf, a delay, a timer, a table, a matrix, a curve or a scope, so it has no methods'],
    ['out[0] = abs(1).read();', 'error 1:10 [abs(1)] Only a zbuf, a delay, a timer, a table, a matrix, a curve or a scope has methods'],
    ['const z = createZbuf(); out[0] = abs(z);', 'error 1:38 [z] "z" is a zbuf, not a number. Its value is "z.read()"'],
    ['const a = abs(createParam(0, 1, 0));', 'error 1:15 [createParam(0, 1, 0)] "createParam" has to be the whole value of a declaration, as in "const gain = createParam(0, 1, 0.5);"'],
    ['const z = createZbuf(sqrt(-1));', 'error 1:22 [sqrt(-1)] A value for "createZbuf" has to be finite, not NaN'],
    ['out[floor(in[0])] = 1;', 'error 1:5 [floor(in[0])] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['let a = 1; out[0] = 2 * a.read();', 'error 1:25 [a] "a" is not a zbuf, a delay, a timer, a table, a matrix, a curve or a scope, so it has no methods'],
    ['let a = 1; out[0] = a; a.read();', 'error 1:24 [a] "a" is not a zbuf, a delay, a timer, a table, a matrix, a curve or a scope, so it has no methods'],
    ['out[0] = in[0].read();', 'error 1:10 [in[0]] "in" is not a zbuf, a delay, a timer, a table, a matrix, a curve or a scope, so it has no methods'],
    ['out[0] = (1 + 2).read();', 'error 1:11 [1 + 2] Only a zbuf, a delay, a timer, a table, a matrix, a curve or a scope has methods'],
    ['a.read();', 'error 1:1 [a] Unknown name "a"'],
    ['createParam(0, 1, 0);', 'error 1:1 [createParam(0, 1, 0)] "createParam" has to be the whole value of a declaration, as in "const gain = createParam(0, 1, 0.5);"'],
    ['const z = createZbuf(); out[0] = 2 * z;', 'error 1:38 [z] "z" is a zbuf, not a number. Its value is "z.read()"'],
    ['const z = createZbuf(); const a = z; out[0] = a;', 'error 1:35 [z] "z" is a zbuf, not a number. Its value is "z.read()"'],
    ['const z = createZbuf(); out[0] = z.read() + z[0];', 'error 1:45 [z[0]] "z" is a zbuf, not a number. Its value is "z.read()"'],
    ['const z = createZbuf(); out[0] = z[0].read();', 'error 1:34 [z[0]] "z" is a zbuf, not a list, so it has no items'],
    ['const z = createZbuf(); out[0] = z(1);', 'error 1:34 [z(1)] "z" is not a function'],
    ['in[0] += 1;', 'error 1:1 [in[0]] Inputs cannot be assigned'],
    ['in.signal = 1;', 'error 1:1 [in.signal] Inputs cannot be assigned'],
    ['out[0] += out[0];', 'error 1:11 [out[0]] Outputs cannot be read'],
    ['out += 1;', 'error 1:1 [out] "out" needs a channel, as in "out[0]", or a name, as in "out.level"'],
    ['out[32] += 1;', 'error 1:5 [32] A channel has to be a whole number from 0 to 31, not 32'],
    ['out[0] += gain;', 'error 1:11 [gain] Unknown name "gain"'],
    ['gain += 1;', 'error 1:1 [gain] Unknown name "gain"'],
    ['a *= 2;\nlet a = 1;', 'error 1:1 [a] "a" is used before its declaration'],
    ['let a = 1; a[0] += 1;', 'error 1:12 [a[0]] "a" is a number, not a list, so it has no items'],
    ['let a = 1; a += b;', 'error 1:17 [b] Unknown name "b"'],
    ['const a = 1;\na += 1;', 'error 2:1 [a] "a" is declared with const, so it cannot be assigned again'],
    ['pi *= 2;', 'error 1:1 [pi] "pi" is part of the language, so it cannot be assigned'],
    ['abs -= 2;', 'error 1:1 [abs] "abs" is part of the language, so it cannot be assigned'],
    ['let a = createParam(0, 1, 0); a /= 2;', 'error 1:31 [a] "a" is a param, so it cannot be assigned'],
    ['const i = 1; i++;', 'error 1:14 [i] "i" is declared with const, so it cannot be assigned again'],
    ['i--;', 'error 1:1 [i] Unknown name "i"'],
    ['in[0]++;', 'error 1:1 [in[0]] Inputs cannot be assigned'],
    ['const z = createZbuf();\nz++;', 'error 2:1 [z] "z" is a zbuf, so it cannot be assigned, only written, as in "z.write(z.read() + 1);"'],
    ['const z = createZbuf();\nz -= 1;', 'error 2:1 [z] "z" is a zbuf, so it cannot be assigned, only written, as in "z.write(z.read() - 1);"'],
    ['const d = createDelay(9);\nd += 1;', 'error 2:1 [d] "d" is a delay, so it cannot be assigned, only written, as in "d.write(1);"'],
    ['const z = createZbuf();\nz = 1;', 'error 2:1 [z] "z" is a zbuf, so it cannot be assigned, only written, as in "z.write(1);"'],
    ['let z = createZbuf();\nz = 1;', 'error 2:1 [z] "z" is a zbuf, so it cannot be assigned, only written, as in "z.write(1);"'],
    ['const z = createZbuf(); out[0] = z.peek();', 'error 1:36 [peek] Unknown method "peek". A zbuf has "read" and "write"'],
    ['const z = createZbuf(); z.Write(1);', 'error 1:27 [Write] Unknown method "Write". A zbuf has "read" and "write"'],
    ['const z = createZbuf(); out[0] = z.constructor();', 'error 1:36 [constructor] Unknown method "constructor". A zbuf has "read" and "write"'],
    ['const z = createZbuf(); out[0] = z.read(1);', 'error 1:34 [z.read(1)] "z.read" takes no values, as in "z.read()"'],
    ['const z = createZbuf(); z.write();', 'error 1:25 [z.write()] "z.write" takes one value, as in "z.write(1);"'],
    ['const z = createZbuf(); z.write(1, 2);', 'error 1:25 [z.write(1, 2)] "z.write" takes one value, as in "z.write(1);"'],
    ['const z = createZbuf(); out[0] = 1 + z.write(2);', 'error 1:38 [z.write(2)] "z.write" gives no value, so it has to be a statement of its own'],
    ['const z = createZbuf(); z.write(z.write(1));', 'error 1:33 [z.write(1)] "z.write" gives no value, so it has to be a statement of its own'],
    ['const z = createZbuf(); z.read();', 'error 1:25 [z.read()] "z.read" has no effect as a statement, only as a value, as in "out[0] = z.read();"'],
    ['const z = createZbuf(); z.write(1);\nz.write(2);', 'error 2:1 [z.write(2)] "z" is already written, and a zbuf can only be written once'],
    ['z.write(1);\nconst z = createZbuf();', 'error 1:1 [z] "z" is used before its declaration'],
    ['out[0] = z.read();\nconst z = createZbuf();', 'error 1:10 [z] "z" is used before its declaration'],
    ['const z = createZbuf();\nconst z = createZbuf();', 'error 2:7 [z] "z" is already declared'],
    ['const z = createZbuf(1, 2);', 'error 1:11 [createZbuf(1, 2)] "createZbuf" takes at most one value, the initial one, as in "const z = createZbuf(1);"'],
    ['const z = createZbuf(in[0]);', 'error 1:22 [in[0]] A value for "createZbuf" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['let a = 1; const z = createZbuf(a * 2);', 'error 1:33 [a * 2] A value for "createZbuf" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const a = createParam(0, 1, 0); const z = createZbuf(a);', 'error 1:54 [a] A value for "createZbuf" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const y = createZbuf(); const z = createZbuf(y.read());', 'error 1:46 [y.read()] A value for "createZbuf" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const y = createZbuf(); const z = createZbuf(y);', 'error 1:46 [y] "y" is a zbuf, not a number. Its value is "y.read()"'],
    ['const z = createZbuf(-1 / 0);', 'error 1:22 [-1 / 0] A value for "createZbuf" has to be finite, not -Infinity'],
    ['const z = createZbuf(0 / 0);', 'error 1:22 [0 / 0] A value for "createZbuf" has to be finite, not NaN'],
    ['const z = createZbuf(z);', 'error 1:22 [z] "z" is used before its declaration'],
    ['out[0] = createZbuf();', 'error 1:10 [createZbuf()] "createZbuf" has to be the whole value of a declaration, as in "const z = createZbuf();"'],
    ['const z = -createZbuf();', 'error 1:12 [createZbuf()] "createZbuf" has to be the whole value of a declaration, as in "const z = createZbuf();"'],
    ['createZbuf();', 'error 1:1 [createZbuf()] "createZbuf" has to be the whole value of a declaration, as in "const z = createZbuf();"'],
    ['out[0] = createZbuf().read();', 'error 1:10 [createZbuf()] "createZbuf" has to be the whole value of a declaration, as in "const z = createZbuf();"'],
    ['const z = createZbuf;', 'error 1:11 [createZbuf] "createZbuf" has to be called, as in "const z = createZbuf();"'],
    ['let createZbuf = 1;', 'error 1:5 [createZbuf] "createZbuf" is part of the language, so it cannot be declared'],
    ['const pi = createZbuf();', 'error 1:7 [pi] "pi" is part of the language, so it cannot be declared'],
    ['const z = createZbuf(); out[0] = z.length;', 'error 1:36 [length] "z" is a zbuf, so it has no "length", which only delays, tables and lists have. Its value is "z.read()"'],
    ['const t = createTimer(); out[0] = t.length;', 'error 1:37 [length] "t" is a timer, so it has no "length", which only delays, tables and lists have. Its time in samples is "t.read()"'],
    ['const z = createZbuf(); out[0] = z.length();', 'error 1:36 [length] "z" is a zbuf, so it has no "length", which only delays, tables and lists have. Its value is "z.read()"'],
    ['const d = createDelay(9); out[0] = d.length();', 'error 1:36 [d.length()] "d.length" is a number, so it cannot be called. Without the parentheses, "d.length" is its value'],
    ['const d = createDelay(9); fn f(x) { return d.length; } out[0] = f(1);', 'error 1:44 [d] "d" is a delay outside of the function, which cannot use it. Pass it in as an argument instead'],
    ['const d = createDelay(9); out[0] = d.size;', 'error 1:36 [d] "d" is a delay, not a number. Read it at a time in samples, as in "d.read(100)"'],
    ['const d = createDelay(9); out[0] = 2 * d;', 'error 1:40 [d] "d" is a delay, not a number. Read it at a time in samples, as in "d.read(100)"'],
    ['const d = createDelay(9);\nd = 1;', 'error 2:1 [d] "d" is a delay, so it cannot be assigned, only written, as in "d.write(1);"'],
    ['const d = createDelay(9); out[0] = d.peek(1);', 'error 1:38 [peek] Unknown method "peek". A delay has "read" and "write"'],
    ['const d = createDelay(9); out[0] = d.read();', 'error 1:36 [d.read()] "d.read" takes one value, the time in samples, as in "d.read(100)"'],
    ['const d = createDelay(9); out[0] = d.read(1, 2);', 'error 1:36 [d.read(1, 2)] "d.read" takes one value, the time in samples, as in "d.read(100)"'],
    ['const d = createDelay(9); d.read(1);', 'error 1:27 [d.read(1)] "d.read" has no effect as a statement, only as a value, as in "out[0] = d.read(100);"'],
    ['const d = createDelay(9); d.write();', 'error 1:27 [d.write()] "d.write" takes one value, as in "d.write(1);"'],
    ['const d = createDelay(9); d.write(1, 2);', 'error 1:27 [d.write(1, 2)] "d.write" takes one value, as in "d.write(1);"'],
    ['const d = createDelay(9); out[0] = d.write(1);', 'error 1:36 [d.write(1)] "d.write" gives no value, so it has to be a statement of its own'],
    ['const d = createDelay(9); d.write(1);\nd.write(2);', 'error 2:1 [d.write(2)] "d" is already written, and a delay can only be written once'],
    ['const d = createDelay(9); out[d.read(1)] = 1;', 'error 1:31 [d.read(1)] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const d = createDelay(9); out[0] = d.read(1).read(1);', 'error 1:36 [d.read(1)] Only a zbuf, a delay, a timer, a table, a matrix, a curve or a scope has methods'],
    ['out[0] = d.read(1);\nconst d = createDelay(9);', 'error 1:10 [d] "d" is used before its declaration'],
    ['const d = createDelay();', 'error 1:11 [createDelay()] "createDelay" takes one value, the maximum time in samples, as in "const echo = createDelay(secToSamples(1));"'],
    ['const d = createDelay(1, 2);', 'error 1:11 [createDelay(1, 2)] "createDelay" takes one value, the maximum time in samples, as in "const echo = createDelay(secToSamples(1));"'],
    ['const d = createDelay(0.99);', 'error 1:23 [0.99] The maximum of a delay has to be from 1 to 10000000 samples, not 0.99'],
    ['const d = createDelay(-5);', 'error 1:23 [-5] The maximum of a delay has to be from 1 to 10000000 samples, not -5'],
    ['const d = createDelay(1e7 + 0.5);', 'error 1:23 [1e7 + 0.5] The maximum of a delay has to be from 1 to 10000000 samples, not 10000000.5'],
    ['const d = createDelay(1 / 0);', 'error 1:23 [1 / 0] The maximum of a delay has to be from 1 to 10000000 samples, not Infinity'],
    ['const d = createDelay(0 / 0);', 'error 1:23 [0 / 0] The maximum of a delay has to be from 1 to 10000000 samples, not NaN'],
    ['const a = createDelay(6e6);\nconst b = createDelay(4e6);\nconst c = createDelay(1);', 'error 3:23 [1] The delays of a patch can be up to 10000000 samples long together, and with this one they are longer'],
    ['const d = createDelay(in[0]);', 'error 1:23 [in[0]] The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ['let a = samplerate; const d = createDelay(a);', 'error 1:43 [a] The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ['const a = createParam(1, 9, 1); const d = createDelay(msToSamples(a));', 'error 1:55 [msToSamples(a)] The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ['const d = createDelay(beatsToSamples(2));', 'error 1:23 [beatsToSamples(2)] The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables. One beat takes at most 1.5 seconds, at the slowest tempo, so "secToSamples(1.5)" is enough for that'],
    ['const z = createZbuf(); const d = createDelay(samplerate + z.read());', 'error 1:47 [samplerate + z.read()] The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ['const a = samplerate * in[0]; const d = createDelay(a);', 'error 1:53 [a] The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ['const a = samplerate; out[a] = 1;', 'error 1:27 [a] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const a = samplerate / 2; const z = createZbuf(a);', 'error 1:48 [a] A value for "createZbuf" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const a = createDelay(9); const b = createDelay(a.read(1));', 'error 1:49 [a.read(1)] The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ['out[0] = createDelay(9);', 'error 1:10 [createDelay(9)] "createDelay" has to be the whole value of a declaration, as in "const echo = createDelay(secToSamples(1));"'],
    ['createDelay(9);', 'error 1:1 [createDelay(9)] "createDelay" has to be the whole value of a declaration, as in "const echo = createDelay(secToSamples(1));"'],
    ['const d = createDelay;', 'error 1:11 [createDelay] "createDelay" has to be called, as in "const echo = createDelay(secToSamples(1));"'],
    ['let createDelay = 1;', 'error 1:5 [createDelay] "createDelay" is part of the language, so it cannot be declared'],
    ['const t = createTimer(1);', 'error 1:11 [createTimer(1)] "createTimer" takes no values, as in "const timer = createTimer();"'],
    ['const t = createTimer(); out[0] = 2 * t;', 'error 1:39 [t] "t" is a timer, not a number. Its time in samples is "t.read()"'],
    ['const t = createTimer();\nt = 1;', 'error 2:1 [t] "t" is a timer, so it cannot be assigned, only restarted, as in "t.restart(in[0] > 0.5);"'],
    ['const t = createTimer();\nt += 1;', 'error 2:1 [t] "t" is a timer, so it cannot be assigned, only restarted, as in "t.restart(in[0] > 0.5);"'],
    ['const t = createTimer(); t.write(1);', 'error 1:28 [write] Unknown method "write". A timer has "read" and "restart"'],
    ['const z = createZbuf(); z.restart(1);', 'error 1:27 [restart] Unknown method "restart". A zbuf has "read" and "write"'],
    ['const d = createDelay(9); d.restart(1);', 'error 1:29 [restart] Unknown method "restart". A delay has "read" and "write"'],
    ['const t = createTimer(); out[0] = t.read(1);', 'error 1:35 [t.read(1)] "t.read" takes no values, as in "t.read()"'],
    ['const t = createTimer(); t.read();', 'error 1:26 [t.read()] "t.read" has no effect as a statement, only as a value, as in "out[0] = t.read();"'],
    ['const t = createTimer(); t.restart();', 'error 1:26 [t.restart()] "t.restart" takes one value, the condition, as in "t.restart(in[0] > 0.5);"'],
    ['const t = createTimer(); t.restart(1, 2);', 'error 1:26 [t.restart(1, 2)] "t.restart" takes one value, the condition, as in "t.restart(in[0] > 0.5);"'],
    ['const t = createTimer(); out[0] = t.restart(1);', 'error 1:35 [t.restart(1)] "t.restart" gives no value, so it has to be a statement of its own'],
    ['const t = createTimer(); t.restart(1);\nt.restart(0);', 'error 2:1 [t.restart(0)] "t" already has a "restart", and a timer can only have one'],
    ['const t = createTimer(); t.restart(a);', 'error 1:36 [a] Unknown name "a"'],
    ['t.restart(1);\nconst t = createTimer();', 'error 1:1 [t] "t" is used before its declaration'],
    ['const t = createTimer(); out[t.read()] = 1;', 'error 1:30 [t.read()] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const t = createTimer(); const d = createDelay(t.read());', 'error 1:48 [t.read()] The maximum of a delay has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'],
    ['out[0] = createTimer();', 'error 1:10 [createTimer()] "createTimer" has to be the whole value of a declaration, as in "const timer = createTimer();"'],
    ['const t = createTimer;', 'error 1:11 [createTimer] "createTimer" has to be called, as in "const timer = createTimer();"'],
    ['let createTimer = 1;', 'error 1:5 [createTimer] "createTimer" is part of the language, so it cannot be declared'],
    ['const a = createParam(0, 1, 0); out[0] = a.read();', 'error 1:42 [a] "a" is not a zbuf, a delay, a timer, a table, a matrix, a curve or a scope, so it has no methods'],
    ['out[0] = pi.read();', 'error 1:10 [pi] "pi" is not a zbuf, a delay, a timer, a table, a matrix, a curve or a scope, so it has no methods'],
    ['out.write(1);', 'error 1:1 [out] "out" is not a zbuf, a delay, a timer, a table, a matrix, a curve or a scope, so it has no methods'],
    ['const z = createZbuf(); out[0] = z.read().read();', 'error 1:34 [z.read()] Only a zbuf, a delay, a timer, a table, a matrix, a curve or a scope has methods'],
    ['const z = createZbuf(); out[z.read()] = 1;', 'error 1:29 [z.read()] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const z = createZbuf(); const a = createParam(0, 1, z.read()); out[0] = a;', 'error 1:53 [z.read()] A value for "createParam" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['let createParam = 1;', 'error 1:5 [createParam] "createParam" is part of the language, so it cannot be declared'],
    ['createParam = 1;', 'error 1:1 [createParam] "createParam" is part of the language, so it cannot be assigned'],
    ['out[0] = createParam;', 'error 1:10 [createParam] "createParam" has to be called, as in "const gain = createParam(0, 1, 0.5);"'],
    ['out[0] = createParam(0, 1, 0);', 'error 1:10 [createParam(0, 1, 0)] "createParam" has to be the whole value of a declaration, as in "const gain = createParam(0, 1, 0.5);"'],
    ['const a = 2 * createParam(0, 1, 0); out[0] = a;', 'error 1:15 [createParam(0, 1, 0)] "createParam" has to be the whole value of a declaration, as in "const gain = createParam(0, 1, 0.5);"'],
    ['const a = -createParam(0, 1, 0); out[0] = a;', 'error 1:12 [createParam(0, 1, 0)] "createParam" has to be the whole value of a declaration, as in "const gain = createParam(0, 1, 0.5);"'],
    ['let a = 1; a = createParam(0, 1, 0); out[0] = a;', 'error 1:16 [createParam(0, 1, 0)] "createParam" has to be the whole value of a declaration, as in "const gain = createParam(0, 1, 0.5);"'],
    ['const a = createParam(createParam(0, 1, 0), 1, 0); out[0] = a;', 'error 1:23 [createParam(0, 1, 0)] "createParam" has to be the whole value of a declaration, as in "const gain = createParam(0, 1, 0.5);"'],
    ['const a = createParam(); out[0] = a;', 'error 1:11 [createParam()] "createParam" takes the minimum, the maximum and the default, as in "const gain = createParam(0, 1, 0.5);"'],
    ['const a = createParam(0, 1); out[0] = a;', 'error 1:11 [createParam(0, 1)] "createParam" takes the minimum, the maximum and the default, as in "const gain = createParam(0, 1, 0.5);"'],
    ['const a = createParam(0, 1, 0, 1); out[0] = a;', 'error 1:32 [1] The options of "createParam" have to be in braces, as in "{ mid: 1 }"'],
    ['const a = createParam(0, 1, in[0]); out[0] = a;', 'error 1:29 [in[0]] A value for "createParam" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['let b = 1; const a = createParam(b, 2, 2); out[0] = a;', 'error 1:34 [b] A value for "createParam" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const a = createParam(0, samplerate / 2, 0); out[0] = a;', 'error 1:26 [samplerate / 2] A value for "createParam" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const a = createParam(0, 1, 0); const b = createParam(0, 1, a); out[0] = b;', 'error 1:61 [a] A value for "createParam" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const a = createParam(0, 1 / 0, 0); out[0] = a;', 'error 1:26 [1 / 0] A value for "createParam" has to be finite, not Infinity'],
    ['const a = createParam(0, 1, 0 / 0); out[0] = a;', 'error 1:29 [0 / 0] A value for "createParam" has to be finite, not NaN'],
    ['const a = createParam(1, 1, 1); out[0] = a;', 'error 1:23 [1, 1] The minimum of a param has to be less than its maximum, but 1 is not less than 1'],
    ['const a = createParam(2, -1, 5); out[0] = a;', 'error 1:23 [2, -1] The minimum of a param has to be less than its maximum, but 2 is not less than -1'],
    ['const a = createParam(0, 1, 1.5); out[0] = a;', 'error 1:29 [1.5] The default of a param has to be from 0 to 1, not 1.5'],
    ['const a = createParam(0, 1, -1); out[0] = a;', 'error 1:29 [-1] The default of a param has to be from 0 to 1, not -1'],
    ['const a = createParam(0, 1, a); out[0] = a;', 'error 1:29 [a] "a" is used before its declaration'],
    ['let a = createParam(0, 1, 0); a = 1; out[0] = a;', 'error 1:31 [a] "a" is a param, so it cannot be assigned'],
    ['const a = createParam(0, 1, 0); a = 1; out[0] = a;', 'error 1:33 [a] "a" is a param, so it cannot be assigned'],
    ['const a = createParam(0, 1, 0); out[a] = 1;', 'error 1:37 [a] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['const a = createParam(0, 1, 0); out[0] = a[0];', 'error 1:42 [a[0]] "a" is a number, not a list, so it has no items'],
    ['const a = createParam(0, 1, 0); out[0] = a(1);', 'error 1:42 [a(1)] "a" is a number, so it cannot be called. To multiply, write "a * (...)"'],
    ['const a = createParam(0, 1, 0); const a = createParam(0, 1, 0); out[0] = a;', 'error 1:39 [a] "a" is already declared'],
    ['const pi = createParam(0, 4, 3);', 'error 1:7 [pi] "pi" is part of the language, so it cannot be declared'],
    ['const a = CreateParam(0, 1, 0); out[0] = a;', 'error 1:11 [CreateParam(0, 1, 0)] Unknown function "CreateParam"'],
    ['out[0] = constructor;', 'error 1:10 [constructor] Unknown name "constructor"'],
    ['out = 1;', 'error 1:1 [out] "out" needs a channel, as in "out[0]", or a name, as in "out.level"'],
    ['out[0] = in;', 'error 1:10 [in] "in" needs a channel, as in "in[0]", or a name, as in "in.signal"'],
    ['out[32] = 1;', 'error 1:5 [32] A channel has to be a whole number from 0 to 31, not 32'],
    ['out[0] = in[99999999999999999999];', 'error 1:13 [99999999999999999999] A channel has to be a whole number from 0 to 31, not 100000000000000000000'],
    ['const a = 31; out[0] = in[a + 1];', 'error 1:27 [a + 1] A channel has to be a whole number from 0 to 31, not 32'],
    ['out[-1] = 1;', 'error 1:5 [-1] A channel has to be a whole number from 0 to 31, not -1'],
    ['const a = 0.5;\nout[a] = 1;', 'error 2:5 [a] A channel has to be a whole number from 0 to 31, not 0.5'],
    ['out[1 / 0] = 1;', 'error 1:5 [1 / 0] A channel has to be a whole number from 0 to 31, not Infinity'],
    ['out[0] = in[-1 / 0];', 'error 1:13 [-1 / 0] A channel has to be a whole number from 0 to 31, not -Infinity'],
    ['const a = 0 / 0; out[a] = 1;', 'error 1:22 [a] A channel has to be a whole number from 0 to 31, not NaN'],
    ['let a = 1;\nout[a] = 1;', 'error 2:5 [a] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['let a = 1; const b = a; out[0] = in[b * 0];', 'error 1:37 [b * 0] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[in[0]] = 1;', 'error 1:5 [in[0]] A channel has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ['out[out[0]] = 1;', 'error 1:5 [out[0]] Outputs cannot be read'],
    ['out[a] = 1; const a = 0;', 'error 1:5 [a] "a" is used before its declaration'],
    ['const a = 1; out[a[0]] = 1;', 'error 1:18 [a[0]] "a" is a number, not a list, so it has no items'],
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

  test('are reported for every value of a param, but not for what depends on it', () => {
    const source = 'let a = createParam(b, in[0], 1 / 0);\na = 1;\nout[a] = a;'
    expect(checkSource(source).diagnostics).toEqual([
      'error 1:21 [b] Unknown name "b"',
      'error 1:24 [in[0]] A value for "createParam" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables',
      'error 1:31 [1 / 0] A value for "createParam" has to be finite, not Infinity',
    ])
  })

  test('are reported for the values of methods, but not for what depends on a zbuf with an error', () => {
    expect(checkSource('let z = createZbuf(1 / 0);\nz.write(b);\nz = 2;\nout[0] = z.read() + z;\na.write(out[0]);').diagnostics).toEqual([
      'error 1:20 [1 / 0] A value for "createZbuf" has to be finite, not Infinity',
      'error 2:9 [b] Unknown name "b"',
      'error 5:1 [a] Unknown name "a"',
      'error 5:9 [out[0]] Outputs cannot be read',
    ])
  })

  test('are reported inside calls too', () => {
    expect(checkSource('out[0] = f(a, out[0]);').diagnostics).toEqual([
      'error 1:10 [f(a, out[0])] Unknown function "f"',
      'error 1:12 [a] Unknown name "a"',
      'error 1:15 [out[0]] Outputs cannot be read',
    ])
    expect(checkSource('out[0] = abs(a, out[0]);\nabs(b);\nconst c = sqrt(d);\nout[c] = 1;').diagnostics).toEqual([
      'error 1:10 [abs(a, out[0])] "abs" takes one value, as in "abs(in[0])"',
      'error 1:14 [a] Unknown name "a"',
      'error 1:17 [out[0]] Outputs cannot be read',
      'error 2:1 [abs(b)] "abs" has no effect as a statement, only as a value, as in "out[0] = abs(in[0]);"',
      'error 2:5 [b] Unknown name "b"',
      'error 3:16 [d] Unknown name "d"',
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
    // As in the long form, which reads the old value.
    ['let a = 1;\na += 2;', []],
    ['let a = 1;\na++;', []],
    ['let a = 1;\na = a + 2;', []],
    ['let a = 1;\nlet b = a;\nlet c = b;', ['warning 3:5 [c] "c" is never read']],
    ['let a = 1; let b = 2; out[0] = 0;', ['warning 1:5 [a] "a" is never read', 'warning 1:16 [b] "b" is never read']],
    ['const a = 1;', ['warning 1:7 [a] "a" is never read']],
    ['const a = in[0];\nconst b = a;', ['warning 2:7 [b] "b" is never read']],
    ['const a = createParam(0, 1, 0);', ['warning 1:7 [a] "a" is never read']],
    ['let a = 1; out[0] = -(2 * a);', []],
    ['let a = 1; a = a + 1;', []],
    ['let a = 1; out[0] = abs(a);', []],
    ['const z = createZbuf();', ['warning 1:7 [z] "z" is never read or written']],
    ['const z = createZbuf();\nlet y = createZbuf();\nz.write(1); out[0] = y.read();', [
      'warning 1:7 [z] "z" is never read',
      'warning 2:5 [y] "y" is never written, so reading it always gives 0',
    ]],
    ['const z = createZbuf(1 / 2); out[0] = z.read();', ['warning 1:7 [z] "z" is never written, so reading it always gives 0.5']],
    ['const z = createZbuf(); z.write(z.read() + 1);', []],
    ['const z = createZbuf(); const a = 1; z.write(a); out[0] = z.read();', []],
    ['const d = createDelay(9);', ['warning 1:7 [d] "d" is never read or written']],
    ['const d = createDelay(9); d.write(1);', ['warning 1:7 [d] "d" is never read']],
    ['const d = createDelay(9); out[0] = d.read(1);', ['warning 1:7 [d] "d" is never written, so reading it always gives 0']],
    ['const d = createDelay(9); d.write(d.read(1) + 1);', []],
    ['const t = createTimer();', ['warning 1:7 [t] "t" is never read or restarted']],
    ['const t = createTimer(); t.restart(1);', ['warning 1:7 [t] "t" is never read']],
    ['const t = createTimer(); out[0] = t.read();', ['warning 1:7 [t] "t" is never restarted, so reading it always gives Infinity']],
    ['const t = createTimer(); t.restart(t.read() > 9);', []],
    ['const a = 1; out[a] = 1;', []],
    ['const a = 1; out[0] = in[a];', []],
  ])('%j', (source, warnings) => {
    expect(checkSource(source).diagnostics).toEqual(warnings)
  })

  test('wait until there are no errors', () => {
    expect(checkSource('let a = 1; out[0] = b;').diagnostics).toEqual(['error 1:21 [b] Unknown name "b"'])
  })
})
