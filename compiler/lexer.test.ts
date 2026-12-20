import { expect, test } from 'bun:test'
import type { Diagnostic } from './diagnostics'
import { tokenize, type Token } from './lexer'
import { describeDiagnostics } from './test-utils'

function lex(source: string) {
  const diagnostics: Diagnostic[] = []
  const tokens = tokenize(source, diagnostics)
  return { tokens, errors: describeDiagnostics(source, diagnostics) }
}

test('splits a statement into tokens with their positions', () => {
  expect(lex('out[0] = 0.5;').tokens).toEqual([
    { kind: 'name', text: 'out', span: { start: 0, end: 3 } },
    { kind: 'punctuator', text: '[', span: { start: 3, end: 4 } },
    { kind: 'number', text: '0', span: { start: 4, end: 5 } },
    { kind: 'punctuator', text: ']', span: { start: 5, end: 6 } },
    { kind: 'punctuator', text: '=', span: { start: 7, end: 8 } },
    { kind: 'number', text: '0.5', span: { start: 9, end: 12 } },
    { kind: 'punctuator', text: ';', span: { start: 12, end: 13 } },
    { kind: 'end', text: '', span: { start: 13, end: 13 } },
  ])
})

test('tells keywords from names', () => {
  const { tokens } = lex('let const letter Let')
  expect(tokens.map(({ kind }) => kind)).toEqual(['keyword', 'keyword', 'name', 'name', 'end'])
})

test('skips white space and comments', () => {
  const { tokens, errors } = lex('// é * 1\r\n\ta // b\n//\n\u00a0* // c')
  expect(tokens.map(({ text }) => text)).toEqual(['a', '*', ''])
  expect(errors).toEqual([])
})

test('keeps operators apart from numbers and comments', () => {
  const { tokens, errors } = lex('1 -1+.5/2e-3*a/b,c // d')
  expect(tokens.map(({ text }) => text)).toEqual(['1', '-', '1', '+', '.5', '/', '2e-3', '*', 'a', '/', 'b', ',', 'c', ''])
  expect(errors).toEqual([])
})

test('reads operators as one token each, without spaces around them too', () => {
  const { tokens, errors } = lex('a<b<=c>d>=e==f!=g=h?i:j&&k||l')
  expect(tokens.map(({ text }) => text)).toEqual([...'a < b <= c > d >= e == f != g = h ? i : j && k || l'.split(' '), ''])
  expect(errors).toEqual([])
  expect(lex('a<=-1').tokens[1]).toEqual({ kind: 'punctuator', text: '<=', span: { start: 1, end: 3 } })
  expect(lex('= = < = => =< ===').tokens.map(({ text }) => text)).toEqual(['=', '=', '<', '=', '=>', '=', '<', '==', '=', ''])
})

test('reads assignments with an operator as one token, and leaves comments alone', () => {
  const { tokens, errors } = lex('a+=b-=c*=d/=e //= f\n+ = /2')
  expect(tokens.map(({ text }) => text)).toEqual([...'a += b -= c *= d /= e + = / 2'.split(' '), ''])
  expect(errors).toEqual([])
  expect(lex('a*=-1').tokens[1]).toEqual({ kind: 'punctuator', text: '*=', span: { start: 1, end: 3 } })
  expect(lex('a=-1 a/==b').tokens.map(({ text }) => text)).toEqual(['a', '=', '-', '1', 'a', '/=', '=', 'b', ''])
})

test('reads two plus or minus signs as one token, unless a space is between them', () => {
  const { tokens, errors } = lex('a++;b--c - -d+ +---=')
  expect(tokens.map(({ text }) => text)).toEqual([...'a ++ ; b -- c - - d + + -- -='.split(' '), ''])
  expect(errors).toEqual([])
})

test('reads an arrow as one token', () => {
  expect(lex('fn(x)=>x>=1 = > 2 ==>').tokens.map(({ text }) => text)).toEqual(['fn', '(', 'x', ')', '=>', 'x', '>=', '1', '=', '>', '2', '==', '>', ''])
})

test('reads the parts of a function', () => {
  const { tokens, errors } = lex('fn f(x){return x;}')
  expect(tokens.map(({ kind, text }) => `${kind} ${text}`)).toEqual([
    'keyword fn', 'name f', 'punctuator (', 'name x', 'punctuator )', 'punctuator {', 'keyword return', 'name x', 'punctuator ;', 'punctuator }', 'end ',
  ])
  expect(errors).toEqual([])
})

test('suggests wrap for a percent sign', () => {
  expect(lex('a % b').errors).toEqual(['error 1:3 [%] There is no "%". Write "wrap(a, 0, b)" instead'])
  expect(lex('a %= b').errors).toEqual(['error 1:3 [%=] There is no "%=". Write "a = wrap(a, 0, b)" instead'])
})

test('suggests pow for the operators of other languages', () => {
  expect(lex('a ^ b').errors).toEqual(['error 1:3 [^] There is no "^". Write "pow(a, b)" instead'])
  expect(lex('a ^= b').errors).toEqual(['error 1:3 [^=] There is no "^=". Write "a = pow(a, b)" instead'])
  expect(lex('a**b').errors).toEqual(['error 1:2 [**] There is no "**". Write "pow(a, b)" instead'])
  expect(lex('a **= b').errors).toEqual(['error 1:3 [**=] There is no "**=". Write "a = pow(a, b)" instead'])
  expect(lex('a * b *= 2').errors).toEqual([])
})

test('does not know a single ampersand or bar', () => {
  expect(lex('a & b | c').errors).toEqual([
    'error 1:3 [&] Unexpected character "&"',
    'error 1:7 [|] Unexpected character "|"',
  ])
})

test('tells an exclamation mark from one before an equals sign', () => {
  const { tokens, errors } = lex('!a!=!!b ! = c')
  expect(tokens.map(({ text }) => text)).toEqual(['!', 'a', '!=', '!', '!', 'b', '!', '=', 'c', ''])
  expect(errors).toEqual([])
})

test('tells a dot before a name from one in a number', () => {
  const { tokens, errors } = lex('a.b . c 1. .5')
  expect(tokens.map(({ text }) => text)).toEqual(['a', '.', 'b', '.', 'c', '1.', '.5', ''])
  expect(errors).toEqual([])
})

test('has only an end in an empty source', () => {
  const end: Token[] = [{ kind: 'end', text: '', span: { start: 0, end: 0 } }]
  expect(lex('').tokens).toEqual(end)
  expect(lex(' // nothing\n').tokens).toEqual(end)
})

test.each(['0', '12', '0.5', '.5', '1.', '1e3', '1E+3', '2.5e-3', '.5e1'])('reads the number %s', (text) => {
  const { tokens, errors } = lex(text)
  expect(tokens[0]).toEqual({ kind: 'number', text, span: { start: 0, end: text.length } })
  expect(tokens).toHaveLength(2)
  expect(errors).toEqual([])
})

test.each(['1.2.3', '4x', '0x10', '1_000', '1e', '1..2', '.5.'])('rejects the number %s', (text) => {
  expect(lex(`a ${text};`).errors).toEqual([`error 1:3 [${text}] Invalid number "${text}"`])
})

test.each([`'saw'`, `"saw"`, `'band pass'`, `'+12 dB (1/4)'`, `'é♯🎵'`, `'// {['`, `'let'`])('reads the symbol %s', (text) => {
  const { tokens, errors } = lex(`a ${text};`)
  expect(tokens[1]).toEqual({ kind: 'symbol', text, span: { start: 2, end: 2 + text.length } })
  expect(tokens).toHaveLength(4)
  expect(errors).toEqual([])
})

test.each([
  [`''`, 'A symbol cannot be empty'],
  [`' '`, 'A symbol cannot start or end with a space'],
  [`"saw "`, 'A symbol cannot start or end with a space'],
  [`'a"b'`, 'A symbol cannot contain quotes, backslashes or tabs'],
  [`"don't"`, 'A symbol cannot contain quotes, backslashes or tabs'],
  [`'a\\n'`, 'A symbol cannot contain quotes, backslashes or tabs'],
  [`'a\tb'`, 'A symbol cannot contain quotes, backslashes or tabs'],
])('rejects the symbol %j', (text, error) => {
  expect(lex(`a ${text};`).errors).toEqual([`error 1:3 [${text}] ${error}`])
})

test('takes only the next word with a quote that is not closed, and nothing of the next line', () => {
  for (const quote of [`'`, `"`]) {
    const { tokens, errors } = lex(`a == ${quote}saw ? 1 : 0;\nb = ${quote}x${quote}; // don't\n${quote}`)
    expect(errors).toEqual([
      `error 1:6 [${quote}saw] This symbol has no closing quote`,
      `error 3:1 [${quote}] This symbol has no closing quote`,
    ])
    expect(tokens.map(({ text }) => text)).toEqual(['a', '==', '?', '1', ':', '0', ';', 'b', '=', `${quote}x${quote}`, ';', ''])
  }
})

test('explains other quotes', () => {
  expect(lex('a ‘saw’').errors).toEqual([
    `error 1:3 [‘] Symbols have straight quotes, as in 'name', not ‘`,
    `error 1:7 [’] Symbols have straight quotes, as in 'name', not ’`,
  ])
})

test('rejects numbers that f64 cannot hold', () => {
  expect(lex('1e308').errors).toEqual([])
  expect(lex('1e309').errors).toEqual(['error 1:1 [1e309] Number is too large'])
})

test('reports every unexpected character and goes on', () => {
  const { tokens, errors } = lex('a #\n 🎵 @ b')
  expect(errors).toEqual([
    'error 1:3 [#] Unexpected character "#"',
    'error 2:2 [🎵] Unexpected character "🎵"',
    'error 2:5 [@] Unexpected character "@"',
  ])
  expect(tokens.map(({ text }) => text)).toEqual(['a', 'b', ''])
})
