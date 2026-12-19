import { describe, expect, test } from 'bun:test'
import type { Diagnostic } from './diagnostics'
import { tokenize } from './lexer'
import { parse } from './parser'
import type { Expression } from './syntax'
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
    case 'reference':
      return expression.index ? `${expression.name}[${expression.index.value}]` : expression.name
    case 'binary':
      return `(${show(expression.left)} ${expression.operator} ${show(expression.right)})`
  }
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
])('groups %s as %s', (source, grouped) => {
  const { program, errors } = parseSource(`a = ${source};`)
  expect(errors).toEqual([])
  expect(show(program.statements[0]!.value)).toBe(grouped)
})

test('accepts no statements, and several on one line', () => {
  expect(parseSource('').program.statements).toEqual([])
  expect(parseSource('a = 1; b = 2;\nc = 3;').program.statements).toHaveLength(3)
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
    ['out[0] 1;', 'error 1:8 [1] Expected "=", found "1"'],
    ['out[0 = 1;', 'error 1:7 [=] Expected "]", found "="'],
    ['out[] = 1;', 'error 1:5 []] Expected a whole number, found "]"'],
    ['out[1.0] = 1;', 'error 1:5 [1.0] Expected a whole number, found "1.0"'],
    ['out[a] = 1;', 'error 1:5 [a] Expected a whole number, found "a"'],
    ['1 = 2;', 'error 1:1 [1] Expected a statement, found "1"'],
    [';', 'error 1:1 [;] Expected a statement, found ";"'],
  ])('%j', (source, error) => {
    expect(parseSource(source).errors).toEqual([error])
  })

  test('are reported once per statement, without losing the others', () => {
    const { program, errors } = parseSource('a = * *;\nb = 1;\n= =;\nc = 2;')
    expect(errors).toEqual([
      'error 1:5 [*] Expected a value, found "*"',
      'error 3:1 [=] Expected a statement, found "="',
    ])
    expect(program.statements.map(({ target }) => target.name)).toEqual(['b', 'c'])
  })

  test('limit the length of a statement', () => {
    const longest = `a = 1${'*1+1'.repeat(500)};`
    expect(parseSource(longest + longest).errors).toEqual([])
    expect(parseSource(`a = 1${'*1'.repeat(100000)};`).errors).toEqual([
      'error 1:2006 [*] Statement has more than 1000 operators',
    ])
  })
})
