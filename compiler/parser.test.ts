import { describe, expect, test } from 'bun:test'
import type { Diagnostic } from './diagnostics'
import { tokenize } from './lexer'
import { parse } from './parser'
import type { Expression, FunctionDeclaration, IfStatement, Loop, Statement } from './syntax'
import { describeDiagnostics } from './test-utils'

function parseSource(source: string) {
  const diagnostics: Diagnostic[] = []
  const program = parse(tokenize(source, diagnostics), diagnostics)
  return { program, errors: describeDiagnostics(source, diagnostics) }
}

/** Writes an expression with parentheses around every operation. */
function show(expression: Expression): string {
  switch (expression.kind) {
    case 'number':
      return String(expression.value)
    case 'symbol':
      return `'${expression.name}'`
    case 'reference':
      return expression.index ? `${expression.name}[${show(expression.index)}]` : expression.name
    case 'call':
      return `${expression.name}(${expression.args.map(show).join(', ')})`
    case 'methodCall':
      return `${show(expression.receiver)}.${expression.method}(${expression.args.map(show).join(', ')})`
    case 'resultCall':
      return `${show(expression.callee)}(${expression.args.map(show).join(', ')})`
    case 'functionExpression': {
      const body = expression.body.statements.map((statement) => show(valueOf(statement)))
      return `(fn(${expression.args.map((argument) => (argument.kind === 'name' ? argument.name : '{}')).join(', ')}) ${body.join('; ')})`
    }
    case 'object':
      return `{${expression.members.map(({ name, value }) => `${name}: ${show(value)}`).join(', ')}}`
    case 'list':
      return `[${expression.items.map(show).join(', ')}]`
    case 'item':
      return `${show(expression.receiver)}[${show(expression.index)}]`
    case 'member':
      return `${show(expression.receiver)}.${expression.name}`
    case 'negate':
      return `(-${show(expression.operand)})`
    case 'not':
      return `(!${show(expression.operand)})`
    case 'binary':
      return `(${show(expression.left)} ${expression.operator} ${show(expression.right)})`
    case 'conditional':
      return `(${show(expression.condition)} ? ${show(expression.whenTrue)} : ${show(expression.whenFalse)})`
  }
}

/** The value of a declaration or an assignment. */
function valueOf(statement: Statement | undefined): Expression {
  if (!statement || !('value' in statement)) throw new Error('Unexpected statement')
  return statement.value
}

test('builds a tree with the position of every node', () => {
  const { program, errors } = parseSource('out[0] = in[1] * .5;')
  expect(errors).toEqual([])
  expect(program).toEqual({
    statements: [
      {
        kind: 'assignment',
        target: {
          kind: 'reference',
          name: 'out',
          index: { kind: 'number', value: 0, span: { start: 4, end: 5 } },
          span: { start: 0, end: 6 },
        },
        operator: null,
        value: {
          kind: 'binary',
          operator: '*',
          left: {
            kind: 'reference',
            name: 'in',
            index: { kind: 'number', value: 1, span: { start: 12, end: 13 } },
            span: { start: 9, end: 14 },
          },
          right: { kind: 'number', value: 0.5, span: { start: 17, end: 19 } },
          span: { start: 9, end: 19 },
        },
        span: { start: 0, end: 20 },
      },
    ],
  })
})

test.each(['+', '-', '*', '/'] as const)('reads an assignment with %s', (operator) => {
  const source = `a ${operator}= 2;`
  const { program, errors } = parseSource(source)
  expect(errors).toEqual([])
  expect(program.statements).toEqual([
    {
      kind: 'assignment',
      target: { kind: 'reference', name: 'a', index: null, span: { start: 0, end: 1 } },
      operator,
      value: { kind: 'number', value: 2, span: { start: 5, end: 6 } },
      span: { start: 0, end: 7 },
    },
  ])
})

test.each([
  ['++', '+'],
  ['--', '-'],
] as const)('reads %s as an assignment with the value 1', (step, operator) => {
  const { program, errors } = parseSource(`a[2] ${step};`)
  expect(errors).toEqual([])
  expect(program.statements).toEqual([
    {
      kind: 'assignment',
      target: { kind: 'reference', name: 'a', index: { kind: 'number', value: 2, span: { start: 2, end: 3 } }, span: { start: 0, end: 4 } },
      operator,
      value: { kind: 'number', value: 1, span: { start: 5, end: 7 } },
      span: { start: 0, end: 8 },
    },
  ])
})

test('takes everything after the operator of an assignment as its value', () => {
  const { program, errors } = parseSource('a[1] *= b + 1; a -=-1; a =-1; a /= b < c ? 1 : 2;')
  expect(errors).toEqual([])
  expect(program.statements.map((statement) => show(valueOf(statement)))).toEqual(['(b + 1)', '(-1)', '(-1)', '((b < c) ? 1 : 2)'])
})

test.each(['let', 'const'] as const)('reads a declaration with %s', (keyword) => {
  const source = `${keyword} a = 2;`
  const start = source.indexOf('a')
  const { program, errors } = parseSource(source)
  expect(errors).toEqual([])
  expect(program.statements).toEqual([
    {
      kind: 'declaration',
      keyword,
      name: 'a',
      nameSpan: { start, end: start + 1 },
      value: { kind: 'number', value: 2, span: { start: start + 4, end: start + 5 } },
      span: { start: 0, end: source.length },
    },
  ])
})

test.each([
  ['1 * b * in[2] * 3', '(((1 * b) * in[2]) * 3)'],
  ['1 - 2 - 3', '((1 - 2) - 3)'],
  ['1 - 2 + 3', '((1 - 2) + 3)'],
  ['1 / 2 / 3', '((1 / 2) / 3)'],
  ['1 / 2 * 3', '((1 / 2) * 3)'],
  ['1 + 2 * 3', '(1 + (2 * 3))'],
  ['1 * 2 + 3', '((1 * 2) + 3)'],
  ['1 - 2 / 3 - 4 * 5 * 6 + 7', '(((1 - (2 / 3)) - ((4 * 5) * 6)) + 7)'],
  ['1 -1', '(1 - 1)'],
  ['1 - (2 - 3)', '(1 - (2 - 3))'],
  ['(1 + 2) * (3 - b)', '((1 + 2) * (3 - b))'],
  ['((1)) / (2 * 3)', '(1 / (2 * 3))'],
  ['-1 * b', '((-1) * b)'],
  ['-1 - -b', '((-1) - (-b))'],
  ['2 * -in[0] + 1', '((2 * (-in[0])) + 1)'],
  ['-(1 + 2) / 3', '((-(1 + 2)) / 3)'],
  ['- - 1', '(-(-1))'],
  ['in[b + 1 * 2] - 1', '(in[(b + (1 * 2))] - 1)'],
  ['f() + f(1)', '(f() + f(1))'],
  ['-f(1 + 2, (b), -3) * 2', '((-f((1 + 2), b, (-3))) * 2)'],
  ['f(g(1, 2), in[h(3)])', 'f(g(1, 2), in[h(3)])'],
  ['b.f() + b.g(1, c.f()) * 2', '(b.f() + (b.g(1, c.f()) * 2))'],
  ['-b.f()', '(-b.f())'],
  ['in[0].f().g() - f(1).g()', '(in[0].f().g() - f(1).g())'],
  ['(1 + b).f()', '(1 + b).f()'],
  ['b . f ()', 'b.f()'],
  ['-f(1)(2) (3) * 2', '((-f(1)(2)(3)) * 2)'],
  ['b.f()(1).c(2)(3).d', 'b.f()(1).c(2)(3).d'],
  ['-in[(1)] * b[in[-c]]', '((-in[1]) * b[in[(-c)]])'],
  ['1 + b < c * 2', '((1 + b) < (c * 2))'],
  ['b * c >= -d - 1', '((b * c) >= ((-d) - 1))'],
  ['1 <= b == c > 2', '((1 <= b) == (c > 2))'],
  ['b != c < 2', '(b != (c < 2))'],
  ['b < c != 2', '((b < c) != 2)'],
  ['1 + (b > c) * 2', '(1 + ((b > c) * 2))'],
  ['!b == c', '((!b) == c)'],
  ['!(b == c) && !d', '((!(b == c)) && (!d))'],
  ['!!b * -!c', '((!(!b)) * (-(!c)))'],
  ['!b.f() ? !in[0] : !f(1)', '((!b.f()) ? (!in[0]) : (!f(1)))'],
  ['b != !c', '(b != (!c))'],
  ['b && c && d', '((b && c) && d)'],
  ['b || c && d || 1', '((b || (c && d)) || 1)'],
  ['b < c && c < d', '((b < c) && (c < d))'],
  ['b == c || d != 1 + 2', '((b == c) || (d != (1 + 2)))'],
  ['b && c == d', '(b && (c == d))'],
  ['b || c ? d && 1 : 2 || 3', '((b || c) ? (d && 1) : (2 || 3))'],
  ['(b || c) && -d', '((b || c) && (-d))'],
  ['b ? c : d', '(b ? c : d)'],
  ['b ? c : d ? e : f', '(b ? c : (d ? e : f))'],
  ['b ? c ? d : e : f', '(b ? (c ? d : e) : f)'],
  ['(b ? c : d) ? e : f', '((b ? c : d) ? e : f)'],
  ['b == c ? d + 1 : -e < 2', '((b == c) ? (d + 1) : ((-e) < 2))'],
  ['1 + b ? c : d * 2', '((1 + b) ? c : (d * 2))'],
  ['1 + (b ? c : d) * 2', '(1 + ((b ? c : d) * 2))'],
  ['f(b ? 1 : 2, c) + in[b ? 0 : 1]', '(f((b ? 1 : 2), c) + in[(b ? 0 : 1)])'],
  ['(b < c) < d', '((b < c) < d)'],
  ['b < (c < d)', '(b < (c < d))'],
  ['(b == c) == (d != e)', '((b == c) == (d != e))'],
  ['f(b < c, d == e) > in[b > c]', '(f((b < c), (d == e)) > in[(b > c)])'],
  ['f(fn(b, c) { return b + c; }, 2) * 3', '(f((fn(b, c) (b + c)), 2) * 3)'],
  ['{ b: fn() { c = 1; return c; }, d: fn({ e = 2 }) { return e; } }', '{b: (fn() 1; c), d: (fn({}) e)}'],
  ['b ? fn() { return 1; } : c', '(b ? (fn() 1) : c)'],
  ['fn(b) => b + 1', '(fn(b) (b + 1))'],
  ['f(fn(b) => b ? 1 : 2, 3)', 'f((fn(b) (b ? 1 : 2)), 3)'],
  ['b ? fn(c) => c : fn(c) => -c', '(b ? (fn(c) c) : (fn(c) (-c)))'],
  ['fn(b) => fn(c) => b * c', '(fn(b) (fn(c) (b * c)))'],
  ['fn(b) => { low: b, b }', '(fn(b) {low: b, b: b})'],
])('groups %s as %s', (source, grouped) => {
  const { program, errors } = parseSource(`a = ${source};`)
  expect(errors).toEqual([])
  expect(show(valueOf(program.statements[0]))).toBe(grouped)
})

test('includes parentheses in the spans around them', () => {
  const source = 'a = (1 + 2) * -(b);'
  const value = valueOf(parseSource(source).program.statements[0])
  const text = ({ span }: Expression) => source.slice(span.start, span.end)
  if (value.kind !== 'binary' || value.right.kind !== 'negate') throw new Error('Unexpected tree')
  expect([value, value.left, value.right, value.right.operand].map(text)).toEqual([
    '(1 + 2) * -(b)',
    '1 + 2',
    '-(b)',
    'b',
  ])
})

test('gives a conditional the span of all its parts', () => {
  const source = 'a = 1 + ((b) ? 2 : (c) ) ;'
  const value = valueOf(parseSource(source).program.statements[0])
  if (value.kind !== 'binary') throw new Error('Unexpected tree')
  expect(value.right).toEqual({
    kind: 'conditional',
    condition: { kind: 'reference', name: 'b', index: null, span: { start: 10, end: 11 } },
    whenTrue: { kind: 'number', value: 2, span: { start: 15, end: 16 } },
    whenFalse: { kind: 'reference', name: 'c', index: null, span: { start: 20, end: 21 } },
    span: { start: 9, end: 22 },
  })
})

test('includes the name and the parentheses in the span of a call', () => {
  const source = 'a = 1 + f (2, b) ;'
  const value = valueOf(parseSource(source).program.statements[0])
  if (value.kind !== 'binary') throw new Error('Unexpected tree')
  expect(value.right).toEqual({
    kind: 'call',
    name: 'f',
    args: [
      { kind: 'number', value: 2, span: { start: 11, end: 12 } },
      { kind: 'reference', name: 'b', index: null, span: { start: 14, end: 15 } },
    ],
    span: { start: 8, end: 16 },
  })
})

test('gives a method call the position of its parts', () => {
  const source = 'a = 1 + (b).read (2) ;'
  const value = valueOf(parseSource(source).program.statements[0])
  if (value.kind !== 'binary') throw new Error('Unexpected tree')
  expect(value.right).toEqual({
    kind: 'methodCall',
    receiver: { kind: 'reference', name: 'b', index: null, span: { start: 9, end: 10 } },
    method: 'read',
    methodSpan: { start: 12, end: 16 },
    args: [{ kind: 'number', value: 2, span: { start: 18, end: 19 } }],
    span: { start: 8, end: 20 },
  })
})

test('reads calls as statements', () => {
  const source = 'a.f(1); g();'
  const { program, errors } = parseSource(source)
  expect(errors).toEqual([])
  expect(program.statements).toMatchObject([
    { kind: 'callStatement', call: { kind: 'methodCall', method: 'f', span: { start: 0, end: 6 } }, span: { start: 0, end: 7 } },
    { kind: 'callStatement', call: { kind: 'call', name: 'g', span: { start: 8, end: 11 } }, span: { start: 8, end: 12 } },
  ])
})

test('accepts no statements, and several on one line', () => {
  expect(parseSource('').program.statements).toEqual([])
  expect(parseSource('a = 1; b = 2;\nc = 3;').program.statements).toHaveLength(3)
})

test('reads a function with the position of its parts', () => {
  const source = 'fn f (a, b) { let c = a; return b ; } d = 1;'
  const { program, errors } = parseSource(source)
  expect(errors).toEqual([])
  expect(program.statements).toHaveLength(2)
  expect(program.statements[0]).toMatchObject({
    kind: 'function',
    name: 'f',
    nameSpan: { start: 3, end: 4 },
    args: [{ name: 'a', span: { start: 6, end: 7 } }, { name: 'b', span: { start: 9, end: 10 } }],
    body: {
      statements: [
        { kind: 'declaration', name: 'c' },
        { kind: 'return', value: { kind: 'reference', name: 'b' }, span: { start: 25, end: 35 } },
      ],
      endSpan: { start: 36, end: 37 },
    },
    span: { start: 0, end: 37 },
  })
})

test('reads a function without arguments or statements', () => {
  const { program, errors } = parseSource('fn f() {}')
  expect(errors).toEqual([])
  expect(program.statements).toMatchObject([{ kind: 'function', args: [], body: { statements: [] } }])
})

test('reads a function without a name with the position of its parts, and the name of what holds it', () => {
  const source = 'const c = fn (a) { return a; };'
  const { program, errors } = parseSource(source)
  expect(errors).toEqual([])
  expect(valueOf(program.statements[0])).toEqual({
    kind: 'functionExpression',
    name: 'c',
    args: [{ kind: 'name', name: 'a', span: { start: 14, end: 15 } }],
    body: {
      statements: [{ kind: 'return', value: { kind: 'reference', name: 'a', index: null, span: { start: 26, end: 27 } }, span: { start: 19, end: 28 } }],
      endSpan: { start: 29, end: 30 },
    },
    span: { start: 10, end: 30 },
  })
  const { program: others } = parseSource('a = { b: fn() { return 1; } }; a = f(fn() { return 1; }); fn f({ c = fn() { return 1; } }) { return c; }')
  expect(others.statements).toMatchObject([
    { value: { members: [{ value: { name: 'b' } }] } },
    { value: { args: [{ name: null }] } },
    { args: [{ options: [{ fallback: { name: 'c' } }] }] },
  ])
})

test('reads the short form as a body that returns the value', () => {
  const source = 'const c = fn(a) => -a; fn d(a) => a;'
  const { program, errors } = parseSource(source)
  expect(errors).toEqual([])
  const [c, d] = program.statements
  expect(valueOf(c)).toMatchObject({
    kind: 'functionExpression',
    name: 'c',
    body: { statements: [{ kind: 'return', value: { kind: 'negate' }, span: { start: 19, end: 21 } }], endSpan: { start: 19, end: 21 } },
    span: { start: 10, end: 21 },
  })
  expect(d).toMatchObject({ kind: 'function', name: 'd', body: { statements: [{ kind: 'return' }] }, span: { start: 23, end: 36 } })
})

test('reads objects and their members with the position of their parts', () => {
  const source = 'const o = { a, b: 1 + 2, }; c = (o) .b;'
  const { program, errors } = parseSource(source)
  expect(errors).toEqual([])
  expect(program.statements).toMatchObject([
    {
      value: {
        kind: 'object',
        members: [
          { name: 'a', nameSpan: { start: 12, end: 13 }, value: { kind: 'reference', name: 'a', index: null, span: { start: 12, end: 13 } } },
          { name: 'b', nameSpan: { start: 15, end: 16 }, value: { kind: 'binary', span: { start: 18, end: 23 } } },
        ],
        span: { start: 10, end: 26 },
      },
    },
    {
      value: {
        kind: 'member',
        receiver: { kind: 'reference', name: 'o', span: { start: 33, end: 34 } },
        name: 'b',
        nameSpan: { start: 37, end: 38 },
        span: { start: 32, end: 38 },
      },
    },
  ])
})

test.each([
  ['{}', '{}'],
  ['{ a }', '{a: a}'],
  ['{ a: { b: 1 }, min: 2, read }', '{a: {b: 1}, min: 2, read: read}'],
  ['-a.b.c * d.e', '((-a.b.c) * d.e)'],
  ['a.b(1).c.d()', 'a.b(1).c.d()'],
  ['{ a: 1 }.a + f({ b: c ? 1 : 2 }).b', '({a: 1}.a + f({b: (c ? 1 : 2)}).b)'],
])('reads %j', (source, expected) => {
  const { program, errors } = parseSource(`x = ${source};`)
  expect(errors).toEqual([])
  expect(show(valueOf(program.statements[0]))).toBe(expected)
})

test('reads a declaration of several members with the position of its parts', () => {
  const source = 'const { a, b, } = c; let { d } = { d: 1 };'
  const { program, errors } = parseSource(source)
  expect(errors).toEqual([])
  expect(program.statements).toMatchObject([
    {
      kind: 'memberDeclaration',
      keyword: 'const',
      names: [{ name: 'a', nameSpan: { start: 8, end: 9 } }, { name: 'b', nameSpan: { start: 11, end: 12 } }],
      value: { kind: 'reference', name: 'c' },
      span: { start: 0, end: 20 },
    },
    { kind: 'memberDeclaration', keyword: 'let', names: [{ name: 'd' }], value: { kind: 'object' } },
  ])
})

describe('errors in objects', () => {
  const rest = '\n\nfn g(x) {\n  const a = x;\n  return a;\n}\nout[0] = g(in[0]);\n'
  const unclosed = 'error 1:11 [{] This "{" has no "}"'

  // Every object starts at the same place, and is typed in front of other statements.
  test.each([
    ['const o = {', unclosed],
    ['const o = {;', 'error 1:12 [;] Expected a name or "}", found ";"'],
    ['const o = { a', unclosed],
    ['const o = { a:', 'error 3:1 [fn] Expected a value, found "fn"'],
    ['const o = { a: 1', unclosed],
    ['const o = { a: 1;', 'error 1:17 [;] Expected "," or "}", found ";"'],
    ['const o = { a: 1,', unclosed],
    ['const o = { a: { b: 1 }', unclosed],
    ['const o = { a: { b: 1 };', 'error 1:24 [;] Expected "," or "}", found ";"'],
    ['const o = { a: 1\nout[1] = o.a;\nlet c = 2;', unclosed],
    ['const o = {\nout[1] = 1;\nlet c = 2;', unclosed],
    ['const o = { a:\nout[1] = 1;\nlet c = 2;', unclosed],
    ['const o = { a: 1\nconst p = { b: 1 };', unclosed],
    ['const o = { a: 1 }', 'error 1:19 [] Expected ";" at the end of the statement'],
    ['const o = { a: 1 b: 2 };', 'error 1:18 [b] Expected "," or "}", found "b"'],
    ['const o = { a: 1; b: 2; };', 'error 1:17 [;] Expected "," or "}", found ";"'],
    ['const o = { a = 1 };', 'error 1:15 [=] "=" cannot give a member its value. Write ":" instead'],
    ['const o = { a: b = 1 };', 'error 1:18 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['const o = { , };', 'error 1:13 [,] Expected a name or "}", found ","'],
    ['const o = { a, , };', 'error 1:16 [,] Expected a name, found ","'],
    ['const o = { 1: 2 };', 'error 1:13 [1] Expected a name or "}", found "1"'],
    ['const o = { return: 2 };', 'error 1:13 [return] Expected a name or "}", found "return"'],
    ['const o = { a: };', 'error 1:16 [}] Expected a value, found "}"'],
    ['const o = { a: { b: 1 c: 2 }, d: 3 };', 'error 1:23 [c] Expected "," or "}", found "c"'],
    ['const {', 'error 1:7 [{] This "{" has no "}"'],
    ['const { a, b', 'error 1:7 [{] This "{" has no "}"'],
    ['let { a, b\nout[1] = a;', 'error 1:5 [{] This "{" has no "}"'],
    ['const { a }', 'error 3:1 [fn] Expected "=", found "fn"'],
    ['const { a } = ;', 'error 1:15 [;] Expected a value, found ";"'],
    ['const { a b } = o;', 'error 1:11 [b] Expected "," or "}", found "b"'],
    ['const { a: c } = o;', 'error 1:10 [:] A member keeps its name here. For another one, write "const name = object.member;"'],
    ['const { a = 1 } = o;', 'error 1:11 [=] A member that is read here has to exist, so it cannot have a default'],
    ['const {} = o;', 'error 1:7 [{}] The braces have to name the members to read, as in "const { low, high } = bands;"'],
    ['a = o.;', 'error 1:7 [;] Expected a name, found ";"'],
    ['a = o.return;', 'error 1:7 [return] Expected a name, found "return"'],
    ['o.a;', 'error 1:4 [;] Expected "(", found ";"'],
    ['o.a = 1;', 'error 1:1 [o.a] A member cannot be assigned, because an object never changes'],
    ['f().a += 1;', 'error 1:1 [f().a] A member cannot be assigned, because an object never changes'],
    ['o.a++;', 'error 1:1 [o.a] A member cannot be assigned, because an object never changes'],
    ['{ a: 1 };', 'error 1:1 [{] Expected a statement, found "{"'],
  ])('%j', (source, error) => {
    const { program, errors } = parseSource(source + rest)
    expect(errors).toEqual([error])
    expect(program.statements.slice(-2)).toMatchObject([{ kind: 'function', name: 'g' }, { kind: 'assignment' }])
    // The same within a function, whose end must not be taken for that of the object.
    const inFunction = parseSource(`fn f(x) { ${source}\nreturn 1;\n}${rest}`)
    expect(inFunction.errors).toHaveLength(1)
    const [f, ...others] = inFunction.program.statements
    expect((f as FunctionDeclaration).body.statements.at(-1)?.kind).toBe('return')
    expect(others).toMatchObject([{ name: 'g' }, { kind: 'assignment' }])
  })

  test.each([
    ['return { a', 'error 2:8 [{] This "{" has no "}"'],
    ['return { a: 1,', 'error 2:8 [{] This "{" has no "}"'],
    ['return { a: 1;', 'error 2:14 [;] Expected "," or "}", found ";"'],
    ['return { a: { b: 1 }', 'error 2:8 [{] This "{" has no "}"'],
    ['return { a }', 'error 2:13 [] Expected ";" at the end of the statement'],
  ])('at the end of a function: %j', (source, error) => {
    const { program, errors } = parseSource(`fn f(x) {\n${source}\n}${rest}`)
    expect(errors).toEqual([error])
    expect(program.statements).toMatchObject([{ name: 'f' }, { name: 'g' }, {}])
  })
})

test('reads the options of a function with the position of their parts', () => {
  const source = 'fn f(x, { a, b = { c: 1 }, }) { return x; }'
  const { program, errors } = parseSource(source)
  expect(errors).toEqual([])
  expect(program.statements).toMatchObject([
    {
      args: [
        { kind: 'name', name: 'x' },
        {
          kind: 'options',
          options: [
            { name: 'a', nameSpan: { start: 10, end: 11 }, fallback: null },
            { name: 'b', nameSpan: { start: 13, end: 14 }, fallback: { kind: 'object', span: { start: 17, end: 25 } } },
          ],
          span: { start: 8, end: 28 },
        },
      ],
      body: { statements: [{ kind: 'return' }] },
    },
  ])
})

describe('errors in functions', () => {
  // What is being typed stands above code that is fine, and its error must not spill over there.
  const rest = '\n\nfn g(x) {\n  const a = x;\n  return a;\n}\nout[0] = g(in[0]);\n'

  test.each([
    ['fn', ['error 3:1 [fn] Expected a name, found "fn"']],
    ['fn f', ['error 3:1 [fn] Expected "(", found "fn"']],
    ['fn f(', ['error 3:1 [fn] Expected a name, found "fn"']],
    ['fn f(x', ['error 3:1 [fn] Expected ")", found "fn"']],
    ['fn f(x)', ['error 3:1 [fn] Expected "{" or "=>", found "fn"']],
    ['fn f(x) {', ['error 1:9 [{] The body of "f" has no "}" at its end']],
    ['fn f(x) {\n  const y = x;', ['error 1:9 [{] The body of "f" has no "}" at its end']],
    ['fn f(x) {\n  return x;', ['error 2:12 [] The body of "f" has no "}" at its end']],
    ['fn f(x) {\n  return x;\n\nout[1] = f(1);\nlet b = 1;', ['error 2:12 [] The body of "f" has no "}" at its end']],
    ['fn f(x) {\n  const y', ['error 4:1 [fn] Expected "=", found "fn"', 'error 1:9 [{] The body of "f" has no "}" at its end']],
    ['fn f(x) {\n  return x\n}', ['error 2:11 [] Expected ";" at the end of the statement']],
    ['fn f(x)\n  const y = x;\n  return y;\n}', ['error 2:3 [const] Expected "{" or "=>", found "const"']],
    ['fn f(x) }', ['error 1:9 [}] Expected "{" or "=>", found "}"']],
    ['fn f(x {\n  return x;\n}', ['error 1:8 [{] Expected ")", found "{"']],
    ['fn f(x, ) { return x; }', ['error 1:9 [)] Expected a name, found ")"']],
    ['fn f(x = 1) { return x; }', ['error 1:8 [=] Expected ")", found "="']],
    ['fn f({', ['error 1:6 [{] This "{" has no "}"']],
    ['fn f(x, { a', ['error 1:9 [{] This "{" has no "}"']],
    ['fn f(x, { a, ) {\n  return a;\n}', ['error 1:9 [{] This "{" has no "}"']],
    ['fn f(x, { a = }) {\n  return a;\n}', ['error 1:15 [}] Expected a value, found "}"']],
    ['fn f(x, { a b }) {\n  const c = a;\n  return c;\n}', ['error 1:13 [b] Expected "," or "}", found "b"']],
    ['fn f(x, { a: 1 }) {\n  return a;\n}', ['error 1:12 [:] ":" cannot give an option its default. Write "=" instead']],
    ['fn f(x, {}) {\n  return x;\n}', ['error 1:9 [{}] The braces have to name the options, as in "{ gain = 1 }"']],
    ['fn f(x, { a }', ['error 3:1 [fn] Expected ")", found "fn"']],
    ['fn f(2) { return 2; }', ['error 1:6 [2] Expected a name, found "2"']],
    ['fn f x { return x; }', ['error 1:6 [x] Expected "(", found "x"']],
    ['fn (x) { return x; }', ['error 1:4 [(] Expected a name, found "("']],
    ['fn f(x) { return; }', ['error 1:17 [;] Expected a value, found ";"']],
    ['fn f(x) { return x; }}', ['error 1:22 [}] This "}" closes nothing']],
    ['}', ['error 1:1 [}] This "}" closes nothing']],
    ['{', ['error 1:1 [{] Expected a statement, found "{"']],
    ['fn f(x) =>', ['error 3:1 [fn] Expected a value, found "fn"']],
    ['fn f(x) => x', ['error 1:13 [] Expected ";" at the end of the statement']],
    ['fn f(x) => { return x; }', ['error 1:9 [=>] "=>" is only for a single value. In front of statements in braces, leave it out, as in "fn(x) { return x * 2; }"']],
    ['fn f(x) = x;', ['error 1:9 [=] Expected "{" or "=>", found "="']],
    ['when (a) { b = 1; }', ['error 1:9 [] Expected ";" at the end of the statement']],
    ['out[0] = 1', ['error 1:11 [] Expected ";" at the end of the statement']],
    ['fn f(x) { fn h(y) { return y; } return h(x); }', ['error 1:11 [fn] A function inside another one has to be a value, as in "const h = fn(x) { return x * 2; };"']],
    ['fn f(x) { const a = *; return -; }', ['error 1:21 [*] Expected a value, found "*"', 'error 1:32 [;] Expected a value, found ";"']],
  ])('%j', (source, expected) => {
    const { program, errors } = parseSource(source + rest)
    expect(errors).toEqual(expected)
    // The function after it is still found, and so is what follows.
    expect(program.statements.slice(-2)).toMatchObject([{ kind: 'function', name: 'g' }, { kind: 'assignment' }])
  })

  test('are found however deeply the braces are nested', () => {
    for (const end of ['', '}']) {
      const errors = parseSource('fn f() {'.repeat(100000) + end.repeat(100000)).errors
      expect(errors[0]).toEndWith(end ? 'A function inside another one has to be a value, as in "const f = fn(x) { return x * 2; };"' : 'The body of "f" has no "}" at its end')
    }
  })
})

describe('errors in functions without a name', () => {
  const rest = '\n\nfn g(x) {\n  const a = x;\n  return a;\n}\nout[0] = g(in[0]);\n'
  const unclosed = 'This function has no "}" at its end'

  // Each is typed in front of other statements, also in a function.
  test.each([
    ['const f = fn', '3:1 [fn] Expected "(", found "fn"'],
    ['const f = fn(', '3:1 [fn] Expected a name, found "fn"'],
    ['const f = fn(x', '3:1 [fn] Expected ")", found "fn"'],
    ['const f = fn(x)', '3:1 [fn] Expected "{" or "=>", found "fn"'],
    ['const f = fn(x) { return x;', `1:28 [] ${unclosed}`],
    ['const f = fn(x) { return x; }', '1:30 [] Expected ";" at the end of the statement'],
    ['const f = fn(x) { const p = { a: 1; return p; };', '1:35 [;] Expected "," or "}", found ";"'],
    ['const f = fn(x) { const p = { a: 1\nreturn p; };', '1:29 [{] This "{" has no "}"'],
    ['const f = fn(x) { b = * 2; return x; };', '1:23 [*] Expected a value, found "*"'],
    ['const f = fn(x) { fn h(y) { return y; } return h(x); };', '1:19 [fn] A function inside another one has to be a value, as in "const h = fn(x) { return x * 2; };"'],
    ['const f = fn(x, { a = 1 ) { return x; };', '1:17 [{] This "{" has no "}"'],
    ['const f = fn(x, { a = fn(y) { return y; ) { return x; };', `1:40 [] ${unclosed}`],
    ['out[1] = h(in[0], fn', '3:1 [fn] Expected "(", found "fn"'],
    ['out[1] = h(in[0], fn(x) { return x;', `1:36 [] ${unclosed}`],
    ['out[1] = h(in[0], fn(x) { return x; }', '3:1 [fn] Expected ")", found "fn"'],
    ['out[1] = h(in[0], fn(x) { return x; }, ', '3:1 [fn] Expected a value, found "fn"'],
    ['out[1] = h(in[0], fn(x) { return x; , 3);', `1:36 [] ${unclosed}`],
    ['out[1] = h(*, fn(x) { return x; }, 3);', '1:12 [*] Expected a value, found "*"'],
    ['const o = { a: fn', '3:1 [fn] Expected "(", found "fn"'],
    ['const o = { a: fn(x) { return x;', `1:33 [] ${unclosed}`],
    ['const o = { a: fn(x) { return x; }', '1:11 [{] This "{" has no "}"'],
    ['const o = { a: fn(x) { return x; },', '1:11 [{] This "{" has no "}"'],
    ['const o = { a: fn(x) { return x; , b: 2 };', `1:33 [] ${unclosed}`],
    ['const o = { a: fn(x) { return { b: x; }, c: 1 };', '1:37 [;] Expected "," or "}", found ";"'],
    ['const l = [fn(x) { return x; }', '1:11 [[] This "[" has no "]"'],
    ['const f = fn(x) =>', '3:1 [fn] Expected a value, found "fn"'],
    ['const f = fn(x) => x', '1:21 [] Expected ";" at the end of the statement'],
    ['const f = fn(x) => { return x;', '1:17 [=>] "=>" is only for a single value. In front of statements in braces, leave it out, as in "fn(x) { return x * 2; }"'],
    ['const f = fn(x) => { return x; };', '1:17 [=>] "=>" is only for a single value. In front of statements in braces, leave it out, as in "fn(x) { return x * 2; }"'],
    ['const f = fn(x) => { a: x', '1:20 [{] This "{" has no "}"'],
    ['const f = fn(x) => x = 2;', '1:22 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['out[1] = h(in[0], fn(x) => x', '3:1 [fn] Expected ")", found "fn"'],
    ['out[1] = h(in[0], fn(x) => , 3);', '1:28 [,] Expected a value, found ","'],
    ['const o = { a: fn(x) => x', '1:11 [{] This "{" has no "}"'],
    ['const o = { a: fn(x) =>\nout[1] = 1;', '1:11 [{] This "{" has no "}"'],
  ])('%j', (source, error) => {
    const { program, errors } = parseSource(source + rest)
    expect(errors).toEqual([`error ${error}`])
    expect(program.statements.slice(-2)).toMatchObject([{ kind: 'function', name: 'g' }, { kind: 'assignment' }])
    // The end of the function around it must not be taken for its own.
    const inFunction = parseSource(`fn f(x) { ${source}\nreturn 1;\n}${rest}`)
    expect(inFunction.errors).toHaveLength(1)
    const [f, ...others] = inFunction.program.statements
    expect((f as FunctionDeclaration).body.statements.at(-1)?.kind).toBe('return')
    expect(others).toMatchObject([{ name: 'g' }, { kind: 'assignment' }])
  })

  // Without a "return", nothing tells where the function should end.
  test.each([
    ['const f = fn(x) {', [`1:17 [{] ${unclosed}`]],
    ['const f = fn(x) {\n  const y = x;', [`1:17 [{] ${unclosed}`]],
    ['const f = fn(x) { return x', ['1:27 [] Expected ";" at the end of the statement', `1:17 [{] ${unclosed}`]],
    ['out[1] = h(in[0], fn(x) {', [`1:25 [{] ${unclosed}`]],
    ['const o = { a: fn(x) {', [`1:22 [{] ${unclosed}`]],
    ['const f = fn(x) {\n  return x;\nout[1] = 1;\nlet b = 2;', [`2:12 [] ${unclosed}`]],
  ])('do not spill over into the next function: %j', (source, errors) => {
    const { program, errors: actual } = parseSource(source + rest)
    expect(actual).toEqual(errors.map((error) => `error ${error}`))
    expect(program.statements.slice(-2)).toMatchObject([{ kind: 'function', name: 'g' }, { kind: 'assignment' }])
  })

  test('limit how deeply functions are nested', () => {
    const nest = (depth: number) => `a = ${'fn() { a = '.repeat(depth)}1${'; return 1; }'.repeat(depth)};`
    expect(parseSource(nest(167)).errors).toEqual([])
    expect(parseSource(nest(168)).errors).toEqual(['error 1:1842 [fn] Statement has more than 1000 operators, parentheses and brackets'])
    expect(parseSource(nest(20000)).errors).toHaveLength(1)
    // Those next to each other do not add up.
    expect(parseSource(`a = [${'fn() { a = 1 + 1 + 1 + 1; return 1; }, '.repeat(900)}];`).errors).toEqual([])
  })
})

describe('loops', () => {
  test('what they do not have is free to be a name', () => {
    expect(parseSource('const while = 1;\ny = while;\nbreak = while(2);').errors).toEqual([])
  })

  test('are read with their header and their body', () => {
    const source = 'for (let i = 8; i >= a + 1; i -= 2) { b = i; c(i); } for (const x of [1, { d: 2 }]) b = x;'
    const { program, errors } = parseSource(source)
    expect(errors).toEqual([])
    const [count, list] = program.statements as Loop[]
    expect(count).toMatchObject({
      kind: 'loop',
      header: { kind: 'count', name: 'i', start: { value: 8 }, comparison: '>=', end: { kind: 'binary' }, direction: '-', step: { value: 2 } },
      body: [{ kind: 'assignment' }, { kind: 'callStatement' }],
    })
    expect(source.slice(count!.headerSpan.start, count!.headerSpan.end)).toBe('for (let i = 8; i >= a + 1; i -= 2)')
    expect(source.slice(count!.span.start, count!.span.end)).toEndWith('c(i); }')
    expect(list).toMatchObject({ header: { kind: 'list', name: 'x', list: { kind: 'list' } }, body: [{ kind: 'assignment' }] })
  })

  test('leave "of" free as a name', () => {
    expect(parseSource('const of = [1]; for (const of of of) a = of;').errors).toEqual([])
  })

  const rest = '\nfn g(y) { return y; }\nout[0] = 1;'
  const nothing = 'This loop has nothing to repeat. A statement or a block in braces has to follow'
  const condition = 'The condition has to compare "i" with its end, using "<", "<=", ">" or ">=", as in "i < 4"'
  const step = 'After the condition, "i" has to change by a fixed step, as in "i++", "i--", "i += 2" or "i -= 2"'
  const either = 'Expected "let" or "const", as in "for (let i = 0; i < 4; i++)" or "for (const x of list)"'
  const noWhile = 'There is no "while". How often a loop repeats has to be known while compiling, as in "for (let i = 0; i < 4; i++)"'

  // Each is typed in front of other statements, also in a function.
  test.each([
    ['for', '2:1 [fn] Expected "(" after "for", as in "for (let i = 0; i < 4; i++)", found "fn"'],
    ['for (', `2:1 [fn] ${either}, found "fn"`],
    ['for (let', '2:1 [fn] Expected a name, found "fn"'],
    ['for (let i', '2:1 [fn] Expected "=", found "fn"'],
    ['for (let i =', '2:1 [fn] Expected a value, found "fn"'],
    ['for (let i = 0', '2:1 [fn] Expected ";", found "fn"'],
    ['for (let i = 0;', `2:1 [fn] ${condition}`],
    ['for (let i = 0; i <', '2:1 [fn] Expected a value, found "fn"'],
    ['for (let i = 0; i < 4;', `2:1 [fn] ${step}`],
    ['for (let i = 0; i < 4; i', `2:1 [fn] ${step}`],
    ['for (let i = 0; i < 4; i++', '2:1 [fn] Expected ")", found "fn"'],
    ['for (let i = 0; i < 4; i++)', `1:28 [] ${nothing}`],
    ['for (let i = 0; i < 4; i++);', `1:28 [;] ${nothing}`],
    ['for (let i = 0; i < 4; i++) y +=', '2:1 [fn] Expected a value, found "fn"'],
    ['for (let i = 0; i < 4; i++) y += 1', '1:35 [] Expected ";" at the end of the statement'],
    ['for (const x', '2:1 [fn] Expected "of", found "fn"'],
    ['for (const x of', '2:1 [fn] Expected a value, found "fn"'],
    ['for (const x of [1, 2', '1:17 [[] This "[" has no "]"'],
    ['for (const x of l)', `1:19 [] ${nothing}`],
    // Other ways to write it. The body is read all the same.
    ['for (const x of [1, 2) { y = x; }', '1:17 [[] This "[" has no "]"'],
    ['for (const x in l) { y = x; }', '1:14 [in] To go through a list, write "of", as in "for (const x of list)"'],
    ['for (let x of l) { y = x; }', '1:6 [let] The items of a list cannot be changed, so "const" has to declare them, as in "for (const x of list)"'],
    ['for (const i = 0; i < 4; i++) { y = i; }', '1:6 [const] A loop that counts needs "let", as in "for (let i = 0; i < 4; i++)"'],
    ['for (i = 0; i < 4; i++) { y = i; }', `1:6 [i] ${either}, found "i"`],
    ['for (let 5 = 0; i < 4; i++) { y = i; }', '1:10 [5] Expected a name, found "5"'],
    ['for (let 5 = 0; i < 4; i++', '1:10 [5] Expected a name, found "5"'],
    ['for (let i = 0; i != 4; i++) { y = i; }', `1:19 [!=] ${condition}`],
    ['for (let i = 0; 4 > i; i++) { y = i; }', `1:17 [4] ${condition}`],
    ['for (let i = 0; i < 4 && a; i++) { y = i; }', `1:23 [&&] ${condition}. Nothing else can follow`],
    ['for (let i = 0; i < 4; i *= 2) { y = i; }', `1:26 [*=] ${step}`],
    ['for (let i = 0; i < 4; ++i) { y = i; }', `1:24 [++] ${step}`],
    ['for (let i = 0; i < 4; i = i + 1) { y = i; }', `1:26 [=] ${step}`],
    ['for (;;) { y = 1; }', `1:6 [;] ${either}, found ";"`],
    ['for let i = 0; i < 4; i++ { y = i; }', '1:5 [let] Expected "(" after "for", as in "for (let i = 0; i < 4; i++)", found "let"'],
    // In the body.
    ['for (let i = 0; i < 4; i++) { y = * i; y = i; }', '1:35 [*] Expected a value, found "*"'],
    ['for (let i = 0; i < 4; i++) { const f = fn(x) { return x; y = f(1); }', '1:58 [] This function has no "}" at its end'],
    ['for (let i = 0; i < 4; i++) { const o = { a: 1; y = f(1); }', '1:47 [;] Expected "," or "}", found ";"'],
    ['for (let i = 0; i < 4; i++) { fn h(x) { return x; } }', '1:31 [fn] A function inside a loop has to be a value, as in "const h = fn(x) { return x * 2; };"'],
    ['for (let i = 0; i < 4; i++) { break; }', '1:31 [break] There is no "break". A loop always goes through all of its passes, but an "if" can leave out the rest, as in "if (i < count) { ... }"'],
    ['for (let i = 0; i < 4; i++) { continue; }', '1:31 [continue] There is no "continue". To leave something out in a pass, put it into an "if", as in "if (i != 2) { ... }"'],
    ['while (y < 4) { y += 1; }', `1:1 [while] ${noWhile}`],
    ['while (y < 4) y += 1;', `1:1 [while] ${noWhile}`],
    ['for (let i = 0; i < 4; i++) { while (y < 4) { y += 1; } }', `1:31 [while] ${noWhile}`],
    ['for (let i = 0; i < 4; i++) { y = 1; return y;', '1:38 [return] A loop cannot contain "return". If the loop is meant to end before, its "}" is missing'],
  ])('%j', (source, error) => {
    const { program, errors } = parseSource(source + rest)
    expect(errors).toEqual([`error ${error}`])
    expect(program.statements.slice(-2)).toMatchObject([{ kind: 'function', name: 'g' }, { kind: 'assignment' }])
    // The end of the function around it must not be taken for that of the loop.
    const inFunction = parseSource(`fn f(x) { ${source}\nreturn 1;\n}${rest}`)
    expect(inFunction.errors).toHaveLength(1)
    expect(inFunction.program.statements.slice(-2)).toMatchObject([{ name: 'g' }, { kind: 'assignment' }])
  })

  test.each([
    ['for (let i = 0; i < 4; i++) {', ['error 1:29 [{] This loop has no "}" at its end']],
    ['for (let i = 0; i < 4; i++) {\n  y += 1;', ['error 1:29 [{] This loop has no "}" at its end']],
    ['for (let i = 0; i < 4; i++) { for (const x of l) { y = x; }', ['error 1:29 [{] This loop has no "}" at its end']],
  ])('do not spill over into the next function: %j', (source, errors) => {
    const { program, errors: actual } = parseSource(source + rest)
    expect(actual).toEqual(errors)
    expect(program.statements.slice(-2)).toMatchObject([{ kind: 'function', name: 'g' }, { kind: 'assignment' }])
    const inFunction = parseSource(`fn f(x) { ${source}\nreturn 1;\n}${rest}`)
    expect(inFunction.errors).toEqual(['error ' + `${source.split('\n').length + 1}:1 [return] A loop cannot contain "return". If the loop is meant to end before, its "}" is missing`])
    expect(inFunction.program.statements).toMatchObject([{ name: 'f' }, { name: 'g' }, { kind: 'assignment' }])
  })

  test('end before the "return" of a function without a name too', () => {
    const header = 'for (let i = 0; i < 4; i++) {'
    expect(parseSource(`const h = fn(x) { ${header} y = 1; } return x; };${rest}`).errors).toEqual([])
    const { program, errors } = parseSource(`const h = fn(x) { ${header} y = 1; return x; };${rest}`)
    expect(errors).toHaveLength(1)
    expect(program.statements).toMatchObject([{ name: 'h' }, { name: 'g' }, { kind: 'assignment' }])
  })

  test('limit how deeply they are nested', () => {
    const nest = (depth: number) => `${'for (const x of a) '.repeat(depth)}b = x;`
    expect(parseSource(nest(199)).errors).toEqual([])
    for (const depth of [201, 20000]) {
      const { errors } = parseSource(nest(depth))
      expect(errors).toEqual(['error 1:3801 [for] Statement has more than 1000 operators, parentheses and brackets'])
    }
    // The statements of a body do not add up.
    expect(parseSource(`for (const x of a) { ${`b = 1${' * 1'.repeat(990)};`.repeat(3)} }`).errors).toEqual([])
  })
})

describe('if', () => {
  test('is read with its condition and its branches', () => {
    const source = 'if (a > 0 && b) { c = 1; d(2); } else e = 3;'
    const { program, errors } = parseSource(source)
    expect(errors).toEqual([])
    const [statement] = program.statements as IfStatement[]
    expect(statement).toMatchObject({
      kind: 'if',
      condition: { kind: 'binary', operator: '&&' },
      whenTrue: { statements: [{ kind: 'assignment' }, { kind: 'callStatement' }] },
      whenFalse: { statements: [{ kind: 'assignment' }] },
    })
    const { span, whenTrue, whenFalse } = statement!
    expect([span, whenTrue.span, whenFalse!.span].map(({ start, end }) => source.slice(start, end))).toEqual([source, '{ c = 1; d(2); }', 'e = 3;'])
  })

  test('goes on with "else if"', () => {
    const { program, errors } = parseSource('if (a) { b = 1; } else if (c) { b = 2; } else { b = 3; } d = 4;')
    expect(errors).toEqual([])
    expect(program.statements).toMatchObject([
      { kind: 'if', whenFalse: { statements: [{ kind: 'if', condition: { name: 'c' }, whenFalse: { statements: [{ kind: 'assignment' }] } }] } },
      { kind: 'assignment' },
    ])
  })

  test('gives "else" to the closest one', () => {
    const { program, errors } = parseSource('if (a) if (b) c = 1; else c = 2;')
    expect(errors).toEqual([])
    expect(program.statements).toMatchObject([{ whenTrue: { statements: [{ kind: 'if', whenFalse: { statements: [{}] } }] }, whenFalse: null }])
  })

  test('can be in a function without a name', () => {
    const source = 'out[0] = f(fn(x) { let y = 1; if (x) { y = { a: 2 }; } else { y = 3; } return y; }, 4); if (a) { b = fn(x) { return x; }; } else { c = 1; }'
    const { program, errors } = parseSource(source)
    expect(errors).toEqual([])
    expect(program.statements).toHaveLength(2)
  })

  const nothing = (keyword: string) => `This "${keyword}" has nothing to do. A statement or a block in braces has to follow`
  const noParenthesis = 'Expected "(" after "if", as in "if (x > 0) { ... }", found'

  // Each is followed by another mistake, which shows that the parser goes on at the right place.
  test.each([
    ['if a > 0 { b = 1; } else { b = 2; }', [`1:4 [a] ${noParenthesis} "a"`]],
    ['if a > 0 b = 1; else b = 2;', [`1:4 [a] ${noParenthesis} "a"`]],
    ['if (a > 0 { b = 1; } else { b = 2; }', ['1:11 [{] Expected ")", found "{"']],
    ['if (a > 0 b = 1; else b = 2;', ['1:11 [b] Expected ")", found "b"']],
    ['if () { b = 1; }', ['1:5 [)] Expected a value, found ")"']],
    ['if (a = 1) { b = 1; } else { b = ; }', [
      '1:7 [=] "=" can only assign at the start of a statement. To compare, write "=="',
      '1:34 [;] Expected a value, found ";"',
    ]],
    ['if (a) { b = 1; } elif (c) { b = 2; } else { b = 3; }', ['1:19 [elif] There is no "elif". Write "else if" instead']],
    ['if (a) b = 1; elseif (c) b = 2; else b = 3;', ['1:15 [elseif] There is no "elseif". Write "else if" instead']],
    ['if (a) { b = 1; }; else { b = 2; }', ['1:18 [;] There cannot be a ";" in front of "else"']],
    ['else { b = 1; }', ['1:1 [else] This "else" has no "if" right before it']],
    ['else if (a) b = 1; else b = 2;', ['1:1 [else] This "else" has no "if" right before it']],
    ['if (a) { b = 1; c = 2; else { b = 3; }', ['1:8 [{] This "if" has no "}" at its end']],
    ['fn f(x) { let y = 1; if (x) { y = 2; else { y = 3; } } return y; }', [
      '1:38 [else] This "else" has no "if" right before it. If it belongs to the one around it, the "}" of that is missing',
    ]],
    ['if (a);', [`1:7 [;] ${nothing('if')}`]],
    ['if (a) b = 1; else;', [`1:19 [;] ${nothing('else')}`]],
    ['if (a) b = ; else b = 2;', ['1:12 [;] Expected a value, found ";"']],
    ['if (a) { b = ; c = ; } else { b = ; }', [
      '1:14 [;] Expected a value, found ";"',
      '1:20 [;] Expected a value, found ";"',
      '1:35 [;] Expected a value, found ";"',
    ]],
    ['if (a) { fn f(x) { return x; } }', ['1:10 [fn] A function inside an "if" has to be a value, as in "const f = fn(x) { return x * 2; };"']],
    ['b = if (a) 1;', ['1:5 [if] An "if" gives no value. To choose between two, write "a ? b : c"']],
    ['switch (a) { case 1: b = 1; }', [`1:1 [switch] There is no "switch". Write "if (mode == 'a') { ... } else if (mode == 'b') { ... }" instead`]],
  ])('explains %j', (source, errors) => {
    expect(parseSource(`${source}\nz = ;`).errors).toEqual([...errors, '2:5 [;] Expected a value, found ";"'].map((error) => `error ${error}`))
  })

  // While it is being typed.
  test.each([
    ['if', `1:3 [] ${noParenthesis} the end of the code`],
    ['if (a', '1:6 [] Expected ")", found the end of the code'],
    ['if (a)', `1:7 [] ${nothing('if')}`],
    ['if (a) {', '1:8 [{] This "if" has no "}" at its end'],
    ['if (a) b = 1; else', `1:19 [] ${nothing('else')}`],
    ['if (a) b = 1; else {', '1:20 [{] This "else" has no "}" at its end'],
    ['if (a) b = 1; else if', `1:22 [] ${noParenthesis} the end of the code`],
  ])('has one error in %j', (source, error) => {
    expect(parseSource(source).errors).toEqual([`error ${error}`])
    const { errors } = parseSource(`${source}\nfn g(y) { return y; }\nout[0] = 1;`)
    expect(errors).toHaveLength(1)
  })

  test('can have many branches, but not any number', () => {
    const chain = (count: number) => `if (a) b = 1;${' else if (a) b = 1;'.repeat(count)}`
    expect(parseSource(chain(150)).errors).toEqual([])
    expect(parseSource(chain(300)).errors[0]).toContain('Statement has more than 1000 operators')
    expect(parseSource(`${'if (a) '.repeat(100000)}b = 1;`).errors).toEqual([expect.stringContaining('Statement has more than 1000 operators')])
  })
})

describe('errors', () => {
  test.each([
    ['out[0] = 1', 'error 1:11 [] Expected ";" at the end of the statement'],
    ['out[0] = 1 // no end\n\n', 'error 1:11 [] Expected ";" at the end of the statement'],
    ['out[0] = 1 2;', 'error 1:11 [] Expected ";" at the end of the statement'],
    ['out[0] =', 'error 1:9 [] Expected a value, found the end of the code'],
    ['out[0] = ;', 'error 1:10 [;] Expected a value, found ";"'],
    ['out[0] = 2 * * 3;', 'error 1:14 [*] Expected a value, found "*"'],
    ['out[0] = 1 + / 3;', 'error 1:14 [/] Expected a value, found "/"'],
    ['out[0] = 1 -;', 'error 1:13 [;] Expected a value, found ";"'],
    ['out[0] = (1 + 2', 'error 1:16 [] Expected ")", found the end of the code'],
    ['out[0] = (1 + 2;', 'error 1:16 [;] Expected ")", found ";"'],
    ['out[0] = (1 2);', 'error 1:13 [2] Expected ")", found "2"'],
    ['out[0] = ();', 'error 1:11 [)] Expected a value, found ")"'],
    ['out[0] = 1);', 'error 1:11 [] Expected ";" at the end of the statement'],
    ['out[0] = (1)\n', 'error 1:13 [] Expected ";" at the end of the statement'],
    ['out[0] = -;', 'error 1:11 [;] Expected a value, found ";"'],
    ['out[0] = +1;', 'error 1:10 [+] Expected a value, found "+"'],
    ['(a) = 1;', 'error 1:1 [(] Expected a statement, found "("'],
    ['out[0] 1;', 'error 1:8 [1] Expected "=", found "1"'],
    ['out[0 = 1;', 'error 1:7 [=] Expected "]", found "="'],
    ['out[] = 1;', 'error 1:5 []] Expected a value, found "]"'],
    ['out[0 1] = 1;', 'error 1:7 [1] Expected "]", found "1"'],
    ['out[(0] = 1;', 'error 1:7 []] Expected ")", found "]"'],
    ['out[0)] = 1;', 'error 1:6 [)] Expected "]", found ")"'],
    ['out[1 +] = 1;', 'error 1:8 []] Expected a value, found "]"'],
    ['out[0][1] = 1;', 'error 1:7 [[] Expected "=", found "["'],
    ['let a;', 'error 1:6 [;] Expected "=", found ";"'],
    ['let a = 1', 'error 1:10 [] Expected ";" at the end of the statement'],
    ['let a[0] = 1;', 'error 1:6 [[] Expected "=", found "["'],
    ['let = 1;', 'error 1:5 [=] Expected a name, found "="'],
    ['let let = 1;', 'error 1:5 [let] Expected a name, found "let"'],
    ['let const = 1;', 'error 1:5 [const] Expected a name, found "const"'],
    ['const a;', 'error 1:8 [;] Expected "=", found ";"'],
    ['const a = ;', 'error 1:11 [;] Expected a value, found ";"'],
    ['const = 1;', 'error 1:7 [=] Expected a name, found "="'],
    ['const let = 1;', 'error 1:7 [let] Expected a name, found "let"'],
    ['a = const;', 'error 1:5 [const] Expected a value, found "const"'],
    ['a = let;', 'error 1:5 [let] Expected a value, found "let"'],
    ['a = f(;', 'error 1:7 [;] Expected a value, found ";"'],
    ['a = f(1;', 'error 1:8 [;] Expected ")", found ";"'],
    ['a = f(1 2);', 'error 1:9 [2] Expected ")", found "2"'],
    ['a = f(1,);', 'error 1:9 [)] Expected a value, found ")"'],
    ['a = f(,1);', 'error 1:7 [,] Expected a value, found ","'],
    ['a = 1, 2;', 'error 1:6 [] Expected ";" at the end of the statement'],
    ['a = (1, 2);', 'error 1:7 [,] Expected ")", found ","'],
    ['f(1) = 2;', 'error 1:1 [f(1)] A call cannot be assigned'],
    ['a.f() = 2;', 'error 1:1 [a.f()] A call cannot be assigned'],
    ['a.f()', 'error 1:6 [] Expected ";" at the end of the statement'],
    ['a.f() + 1;', 'error 1:6 [] Expected ";" at the end of the statement'],
    ['a.f;', 'error 1:4 [;] Expected "(", found ";"'],
    ['a.f = 1;', 'error 1:1 [a.f] A member cannot be assigned, because an object never changes'],
    ['a.;', 'error 1:3 [;] Expected a name, found ";"'],
    ['a.let();', 'error 1:3 [let] Expected a name, found "let"'],
    ['a = b.1;', 'error 1:6 [] Expected ";" at the end of the statement'],
    ['a = b.f(1;', 'error 1:10 [;] Expected ")", found ";"'],
    ['a = .f();', 'error 1:5 [.] Expected a value, found "."'],
    ['.f();', 'error 1:1 [.] Expected a statement, found "."'],
    ['let f(1) = 2;', 'error 1:6 [(] Expected "=", found "("'],
    ['1 = 2;', 'error 1:1 [1] Expected a statement, found "1"'],
    [';', 'error 1:1 [;] Expected a statement, found ";"'],
    ['a = b ? 1;', 'error 1:10 [;] Expected ":" and a second value after "?", found ";"'],
    ['a = b ? 1 2;', 'error 1:11 [2] Expected ":" and a second value after "?", found "2"'],
    ['a = (b ? 1) + 2;', 'error 1:11 [)] Expected ":" and a second value after "?", found ")"'],
    ['a = b ? c ? 1 : 2;', 'error 1:18 [;] Expected ":" and a second value after "?", found ";"'],
    ['a = b ? : 1;', 'error 1:9 [:] Expected a value, found ":"'],
    ['a = b ? 1 :;', 'error 1:12 [;] Expected a value, found ";"'],
    ['a = ? 1 : 2;', 'error 1:5 [?] Expected a value, found "?"'],
    ['a = b : 1;', 'error 1:6 [] Expected ";" at the end of the statement'],
    ['b ? 1 : 2;', 'error 1:3 [?] Expected "=", found "?"'],
    ['a = b = c ? 1 : 2;', 'error 1:7 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['a = b ? c = 1 : 2;', 'error 1:11 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['a = b ? 1 : c = 2;', 'error 1:15 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['a = b => c ? 1 : 2;', 'error 1:7 [=>] "=>" can only follow the arguments of a function, as in "fn(x) => x * 2". To compare, write ">="'],
    ['a = (b) => b * 2;', 'error 1:9 [=>] "=>" can only follow the arguments of a function, as in "fn(x) => x * 2". To compare, write ">="'],
    ['out[b ? 0 : 1 = 1;', 'error 1:15 [=] Expected "]", found "="'],
    ['a = b && = c;', 'error 1:10 [=] Expected a value, found "="'],
    ['a = || b;', 'error 1:5 [||] Expected a value, found "||"'],
    ['a = b && c = d;', 'error 1:12 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['a = !;', 'error 1:6 [;] Expected a value, found ";"'],
    ['a = b !c;', 'error 1:6 [] Expected ";" at the end of the statement'],
    ['a = b ! = c;', 'error 1:6 [] Expected ";" at the end of the statement'],
    ['a = b <;', 'error 1:8 [;] Expected a value, found ";"'],
    ['a = < b;', 'error 1:5 [<] Expected a value, found "<"'],
    ['a = b < = c;', 'error 1:9 [=] Expected a value, found "="'],
    ['a = b === c;', 'error 1:9 [=] Expected a value, found "="'],
    ['a == b;', 'error 1:3 [==] Expected "=", found "=="'],
    ['a < b;', 'error 1:3 [<] Expected "=", found "<"'],
    ['a = b = c;', 'error 1:7 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['let a = b * 2 = c;', 'error 1:15 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['a = (b = c) * 2;', 'error 1:8 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['a = f(1, b = c);', 'error 1:12 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['a.f(b = c);', 'error 1:7 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['a = b = > c;', 'error 1:7 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['a = b => c;', 'error 1:7 [=>] "=>" can only follow the arguments of a function, as in "fn(x) => x * 2". To compare, write ">="'],
    ['a = (b =<c);', 'error 1:8 [=<] Unknown operator "=<". Write "<=" instead'],
    ['a += ;', 'error 1:6 [;] Expected a value, found ";"'],
    ['a += 1', 'error 1:7 [] Expected ";" at the end of the statement'],
    ['a + = 1;', 'error 1:3 [+] Expected "=", found "+"'],
    ['a + 1;', 'error 1:3 [+] Expected "=", found "+"'],
    ['a *== 1;', 'error 1:5 [=] Expected a value, found "="'],
    ['*= 1;', 'error 1:1 [*=] Expected a statement, found "*="'],
    ['let a += 1;', 'error 1:7 [+=] Expected "=", found "+="'],
    ['f(1) += 2;', 'error 1:1 [f(1)] A call cannot be assigned'],
    ['a.f() /= 2;', 'error 1:1 [a.f()] A call cannot be assigned'],
    ['a = b += c;', 'error 1:7 [+=] "+=" can only assign at the start of a statement'],
    ['a += b -= c;', 'error 1:8 [-=] "-=" can only assign at the start of a statement'],
    ['a = (b *= c) + 1;', 'error 1:8 [*=] "*=" can only assign at the start of a statement'],
    ['a.f(b /= c);', 'error 1:7 [/=] "/=" can only assign at the start of a statement'],
    ['a = b ? c : d += 1;', 'error 1:15 [+=] "+=" can only assign at the start of a statement'],
    ['a =+ 1;', 'error 1:3 [=+] Unknown operator "=+". Write "+=" instead'],
    ['a =*b;', 'error 1:3 [=*] Unknown operator "=*". Write "*=" instead'],
    ['out[0] =/ 2;', 'error 1:8 [=/] Unknown operator "=/". Write "/=" instead'],
    ['x = i++ * 2;', 'error 1:6 [++] "++" gives no value, so it has to be a statement of its own, as in "i++;"'],
    ['x = i--;', 'error 1:6 [--] "--" gives no value, so it has to be a statement of its own, as in "i--;"'],
    ['x = i-- - 1;', 'error 1:6 [--] "--" gives no value, so it has to be a statement of its own, as in "i--;"'],
    ['x = 2 * ++i;', 'error 1:9 [++] "++" gives no value, so it has to be a statement of its own, as in "i++;"'],
    ['x += (i++);', 'error 1:8 [++] "++" gives no value, so it has to be a statement of its own, as in "i++;"'],
    ['x = in[i++];', 'error 1:9 [++] "++" gives no value, so it has to be a statement of its own, as in "i++;"'],
    ['z.write(i++);', 'error 1:10 [++] "++" gives no value, so it has to be a statement of its own, as in "i++;"'],
    ['x = a++b;', 'error 1:6 [++] "++" gives no value, so it has to be a statement of its own, as in "i++;"'],
    ['x = a--b;', 'error 1:6 [--] "--" gives no value, so it has to be a statement of its own, as in "i--;". For two minus signs, write "- -"'],
    ['x = 2--(a);', 'error 1:6 [--] "--" gives no value, so it has to be a statement of its own, as in "i--;". For two minus signs, write "- -"'],
    ['x = --a;', 'error 1:5 [--] "--" gives no value, so it has to be a statement of its own, as in "i--;". For two minus signs, write "- -"'],
    ['x = b - --1;', 'error 1:9 [--] "--" gives no value, so it has to be a statement of its own, as in "i--;". For two minus signs, write "- -"'],
    ['x = ---a;', 'error 1:5 [--] "--" gives no value, so it has to be a statement of its own, as in "i--;". For two minus signs, write "- -"'],
    ['++i;', 'error 1:1 [++] "++" has to come after what it changes, as in "i++;"'],
    ['--out[0];', 'error 1:1 [--] "--" has to come after what it changes, as in "i--;"'],
    ['i++', 'error 1:4 [] Expected ";" at the end of the statement'],
    ['i++ * 2;', 'error 1:4 [] Expected ";" at the end of the statement'],
    ['i++ = 2;', 'error 1:4 [] Expected ";" at the end of the statement'],
    ['f(1)++;', 'error 1:1 [f(1)] A call cannot be assigned'],
    ['a.f()--;', 'error 1:1 [a.f()] A call cannot be assigned'],
    ['let i++;', 'error 1:6 [++] Expected "=", found "++"'],
    ['5++;', 'error 1:1 [5] Expected a statement, found "5"'],
    ['a = [1, 2;', 'error 1:5 [[] This "[" has no "]"'],
    ['a = [1, 2);', 'error 1:5 [[] This "[" has no "]"'],
    ['a = [', 'error 1:5 [[] This "[" has no "]"'],
    ['a = [1 2];', 'error 1:8 [2] Expected "," or "]", found "2"'],
    ['a = [, 1];', 'error 1:6 [,] Expected a value, found ","'],
    ['a = [1,, 2];', 'error 1:8 [,] Expected a value, found ","'],
    ['a = [b = 1];', 'error 1:8 [=] "=" can only assign at the start of a statement. To compare, write "=="'],
    ['[1] = a;', 'error 1:1 [[] Expected a statement, found "["'],
    ["'a';", "error 1:1 ['a'] Expected a statement, found 'a'"],
    ["a 'b';", "error 1:3 ['b'] Expected \"=\", found 'b'"],
    ["a = b 'c';", 'error 1:6 [] Expected ";" at the end of the statement'],
    ["a = { 'b': 1 };", "error 1:7 ['b'] Expected a name or \"}\", found 'b'"],
    ["fn f('a') { return 1; }", "error 1:6 ['a'] Expected a name, found 'a'"],
    ['a = + 1;', 'error 1:5 [+] Expected a value, found "+"'],
    ['let a =+ 1;', 'error 1:8 [+] Expected a value, found "+"'],
    ['a = b < c < d;', 'error 1:11 [<] Comparisons cannot be chained, because each gives 1 or 0. To check both, write "a < b && b < c"'],
    ['a = 0 <= b + 1 < c;', 'error 1:16 [<] Comparisons cannot be chained, because each gives 1 or 0. To check both, write "a <= b && b < c"'],
    ['a = b == c == d;', 'error 1:12 [==] Comparisons cannot be chained, because each gives 1 or 0. To check both, write "a == b && b == c"'],
    ['a = b != c < d == e;', 'error 1:16 [==] Comparisons cannot be chained, because each gives 1 or 0. To check both, write "a != b && b == c"'],
    ['a = 1 + (b > c > d);', 'error 1:16 [>] Comparisons cannot be chained, because each gives 1 or 0. To check both, write "a > b && b > c"'],
  ])('%j', (source, error) => {
    expect(parseSource(source).errors).toEqual([error])
  })

  test('are reported once per statement, without losing the others', () => {
    const source = 'a = * *;\nb = 1;\n= =;\nc = 2;'
    const { program, errors } = parseSource(source)
    expect(errors).toEqual([
      'error 1:5 [*] Expected a value, found "*"',
      'error 3:1 [=] Expected a statement, found "="',
    ])
    expect(program.statements.map(({ span }) => source.slice(span.start, span.end))).toEqual(['b = 1;', 'c = 2;'])
  })

  test('limit the length of a statement', () => {
    const longest = `a = 1${'*1+1'.repeat(500)};`
    expect(parseSource(longest + longest).errors).toEqual([])
    expect(parseSource(`a = 1${'*1'.repeat(100000)};`).errors).toEqual([
      'error 1:2006 [*] Statement has more than 1000 operators, parentheses and brackets',
    ])
    // An operator in front of the equals sign counts too, as it would in the long form.
    expect(parseSource(`a += 1${'*1'.repeat(999)};`).errors).toEqual([])
    expect(parseSource(`a += 1${'*1'.repeat(1000)};`).errors).toEqual([
      'error 1:2005 [*] Statement has more than 1000 operators, parentheses and brackets',
    ])
    // The brackets of the target count, and so does what they contain.
    expect(parseSource(`a[1${'+1'.repeat(499)}] = 1${'*1'.repeat(501)};`).errors).toEqual([
      'error 1:2007 [*] Statement has more than 1000 operators, parentheses and brackets',
    ])
  })

  test('limit how deeply objects and members are nested', () => {
    expect(parseSource(`a = ${'{ a: '.repeat(500)}1${' }'.repeat(500)};`).errors).toEqual([])
    expect(parseSource(`a = ${'{ a: '.repeat(501)}1${' }'.repeat(501)};`).errors[0]).toContain('has more than 1000 operators')
    expect(parseSource(`a = b${'.a'.repeat(1000)};`).errors).toEqual([])
    expect(parseSource(`a = b${'.a'.repeat(100000)};`).errors[0]).toContain('has more than 1000 operators')
  })

  test('count calls and objects next to each other only once', () => {
    expect(parseSource(`a = [${'f(1), '.repeat(499)}${'{ b: 1 }, '.repeat(499)}];`).errors).toEqual([])
  })

  test('limit the number of methods called in a row', () => {
    expect(parseSource(`a${'.f()'.repeat(1000)};`).errors).toEqual([])
    expect(parseSource(`a${'.f()'.repeat(100000)};`).errors).toEqual([
      'error 1:4004 [(] Statement has more than 1000 operators, parentheses and brackets',
    ])
  })

  test.each([
    ['parentheses', '(', 1005, '('],
    ['minus signs', '- ', 2005, '-'],
    ['exclamation marks', '!', 1005, '!'],
    ['both, after operators', '1+1*-(', 1506, '+'],
    ['brackets', 'in[', 1507, '['],
    ['lists', '[', 1005, '['],
    ['calls', 'f(', 1006, '('],
    ['calls of results', 'f()(', 1340, '('],
    ['functions', 'fn() => ', 4005, 'fn'],
    ['method calls', 'a.f(', 2008, '('],
    ['conditionals before the colon', '1?', 2006, '?'],
    ['conditionals after the colon', '1?1:', 4006, '?'],
  ])('limit the nesting of %s', (_, opening, column, found) => {
    expect(parseSource(`a = ${opening.repeat(100000)}`).errors).toEqual([
      `error 1:${column} [${found}] Statement has more than 1000 operators, parentheses and brackets`,
    ])
  })
})
