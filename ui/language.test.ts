import { expect, test } from 'bun:test'
import { EditorState } from '@codemirror/state'
import { getIndentation } from '@codemirror/language'
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight'
import { languageNames } from '../compiler/language-names'
import { keywords } from '../compiler/lexer'
import { language } from './language'

const highlighter = tagHighlighter([
  { tag: tags.keyword, class: 'keyword' },
  { tag: tags.standard(tags.variableName), class: 'language' },
  { tag: tags.number, class: 'number' },
  { tag: tags.string, class: 'symbol' },
  { tag: tags.lineComment, class: 'comment' },
])

/** The highlighted pieces of the code, each with its style. */
function highlight(code: string): string[] {
  const pieces: string[] = []
  highlightTree(language.parser.parse(code), highlighter, (from, to, style) => {
    pieces.push(`${style} ${code.slice(from, to)}`)
  })
  return pieces
}

test.each([
  ['const a = createParam(0, .5, 1e-3);', ['keyword const', 'language createParam', 'number 0', 'number .5', 'number 1e-3']],
  ['out[0] = in[1] * pi;', ['language out', 'number 0', 'language in', 'number 1', 'language pi']],
  ['a = 1; // let b = 2;\nb = 3;', ['number 1', 'comment // let b = 2;', 'number 3']],
  ['letter = input / constant;', []],
  ['a = b?.5:1e-3 ? pi : in[1];', ['number .5', 'number 1e-3', 'language pi', 'language in', 'number 1']],
  ['a = !pi != !.5;', ['language pi', 'number .5']],
  ['a = b&&.5||pi;', ['number .5', 'language pi']],
  ['a = in[0]<=.5 != 1>=b;', ['language in', 'number 0', 'number .5', 'number 1']],
  ['a++;b--;in[0]--.5', ['language in', 'number 0', 'number .5']],
  ['a/=.5//=pi\nb *=-pi;', ['number .5', 'comment //=pi', 'language pi']],
  ['fn f(x) { return x * pi; }', ['keyword fn', 'keyword return', 'language pi']],
  ['a = { min: fn(x) { return tanh(x); }, in: f(tanh, fn(x) => min) };', ['keyword fn', 'keyword return', 'language tanh', 'language tanh', 'keyword fn', 'language min']],
  ['for (const x of pi) a = of;', ['keyword for', 'keyword const', 'keyword of', 'language pi']],
  ['if (a > of) b = of; else b = pi;', ['keyword if', 'keyword else', 'language pi']],
  ['for (const of of of) of = f(a, b of);', ['keyword for', 'keyword const', 'keyword of']],
  ['for (let i = f(a, b, of); i < of; i++)', ['keyword for', 'keyword let']],
  // Names of members are free to be those of the language.
  ['a = { min: 0, max : pi, in };', ['number 0', 'language pi', 'language in']],
  ['a = b.min + b.filter.in * c.read();', []],
  ['a = b ? pi : min(c, pi) ? in : 1;', ['language pi', 'language min', 'language pi', 'language in', 'number 1']],
  // Nothing in quotes is a name of the language.
  [`a = b == 'in' ? pi : "// 1";`, [`symbol 'in'`, 'language pi', `symbol "// 1"`]],
  [`a = f({ type: 'min', max: 2 });`, [`symbol 'min'`, 'number 2']],
  [`a = b == 'sa ? pi : 1;\npi`, [`symbol 'sa`, 'language pi', 'number 1', 'language pi']],
  // Not numbers to the compiler either.
  ['a = 1.2.3 + 4x;', []],
  ['a = ? 🎵 \ud800 1;', ['number 1']],
  ['', []],
])('highlights %j', (code, pieces) => {
  expect(highlight(code)).toEqual(pieces)
})

/** The `|` marks the start of the line whose indentation is asked for. */
test.each([
  ['|out[0] = 1;', 0],
  ['fn f(x) {\n|', 2],
  ['fn f(x) {\n|}', 0],
  ['fn f(x) {\n  const y = x;\n|', 2],
  ['fn f(x) {\n  return x;\n|}', 0],
  ['fn f(x) {\n  return x;\n}\n|', 0],
  ['fn f(x) { // {\n|', 2],
  ['fn f(x) {\n  const y = segments(x, 0,\n|1, 2);', 4],
  ['const a = segments(\n|', 2],
  ['const a = segments(\n  1\n|);', 0],
  // Once for a line, however many are opened in it.
  ['const a = min(max(\n|', 2],
  ['const a = min(max(\n  1,\n  2\n|), 3);', 0],
  ['const a = min(max(\n  1,\n  2\n), 3);\n|', 0],
  ['const a = min(\n  max(\n|', 4],
  ['const a = min(\n  max(\n    1,\n    2\n|),', 2],
  ['const a = min(\n  max(\n    1,\n    2\n  ),\n|', 2],
  ['const a = min(\n  1, max(2, 3),\n|', 2],
  ['const a = f(b, {\n|', 2],
  ['const a = f(b, {\n  c: 1,\n|d: 2 });', 2],
  ['const a = f(b, {\n  c: 1,\n|});', 0],
  ['const a = {\n  b: {\n|', 4],
  ['const a = {\n  b: {\n    c: 1,\n  },\n|', 2],
  ['const a = {\n  b: 1,\n|};', 0],
  ['const a = {\n  b: 1,\n};\n|', 0],
  [`const a = {\n  b: '({[',\n|`, 2],
  [`const a = {\n  b: ',',\n};\n|`, 0],
  [`const a = b == ','\n|`, null],
  ['fn f(x) {\n  return {\n|', 4],
  ['fn f(x) {\n  return {\n    x,\n  };\n|}', 0],
  ['const {\n  a,\n|} = b;', 0],
  ['fn f(x, {\n|', 2],
  ['fn f(x, {\n  a = 1,\n|}) {', 0],
  ['fn f(x, {\n  a = 1,\n}) {\n|', 2],
  // Functions without a name.
  ['const f = fn(x) {\n|', 2],
  ['const f = fn(x) {\n  return x;\n|}', 0],
  ['const f = fn(x) {\n  return x;\n};\n|', 0],
  ['out[0] = f(in[0], fn(x) {\n|', 2],
  ['out[0] = f(in[0], fn(x) {\n  return x;\n|}, 0.5);', 0],
  ['out[0] = f(in[0], fn(x) {\n  return x;\n}, 0.5);\n|', 0],
  ['const o = {\n  a: fn(x) {\n|', 4],
  ['const o = {\n  a: fn(x) {\n    return x;\n|}', 2],
  ['const o = {\n  a: fn(x) {\n    return x;\n  },\n|', 2],
  ['const o = {\n  a: fn(x) => x,\n|', 2],
  ['const f = fn(x) => {\n|', 2],
  ['const f = fn(x) =>\n|', null],
  // The body of a loop, with or without braces.
  ['for (const x of a) {\n|', 2],
  ['for (const x of a) {\n  b = x;\n|}', 0],
  ['for (const x of a) {\n  b = x;\n}\n|', 0],
  ['for (const x of a)\n|', 2],
  ['for (const x of a) // b\n|', 2],
  ['for (const x of a)\n|{', 0],
  ['for (const x of a)\n{\n|', 2],
  ['for (const x of a)\n  b = x;\n|', 0],
  ['for (const x of a) b = x;\n|', 0],
  ['for (const x of a)\n  for (const y of x)\n|', 4],
  ['for (const x of a)\n  for (const y of x)\n    b = y;\n|', 0],
  ['for (const x of a)\n  for (const y of x) {\n    b = y;\n|}', 2],
  ['for (const x of a)\n  b = f(\n|', 4],
  ['for (const x of a)\n  b = f(\n    x,\n|);', 2],
  ['for (const x of [\n|', 2],
  ['for (const x of [\n  1,\n  2,\n])\n|', 2],
  ['for (let i = 0;\n|', 2],
  ['for (let i = f(0); i < (2); i++)\n|', 2],
  // The branches of an `if`, with or without braces.
  ['if (a > 0) {\n|', 2],
  ['if (a) {\n  b = 1;\n|}', 0],
  ['if (a) {\n  b = 1;\n} else {\n|', 2],
  ['if (a) {\n  b = 1;\n} else if (c) {\n|', 2],
  ['if (a) {\n  b = 1;\n} else {\n  b = 2;\n}\n|', 0],
  ['if (a)\n|', 2],
  ['if (a)\n  b = 1;\n|', 0],
  ['if (a)\n  b = 1;\nelse\n|', 2],
  ['if (a)\n  b = 1;\nelse\n  b = 2;\n|', 0],
  ['if (a)\n  b = 1;\nelse if (c)\n|', 2],
  ['if (\n|', 2],
  ['oversample (4) {\n|', 2],
  ['oversample (4) {\n  b = 1;\n|}', 0],
  ['oversample (4) {\n  b = 1;\n}\n|', 0],
  ["oversample (4, { filter: 'lowLatency' }) {\n|", 2],
  ["oversample (4, { filter: 'lowLatency' })\n|", 2],
  ['oversample (4)\n  b = 1;\n|', 0],
  ['oversample (4)\n|{', 0],
  ['oversample (\n|', 2],
  ['{\n  for (const x of a)\n|', 4],
  ['{\n  for (const x of a)\n    b = x;\n|', 2],
  ['const a = f(x)\n|', null],
  // Goes on as the line before.
  ['const a = b\n|? 1 : 2;', null],
  ['const a = b\n  ? 1\n|: 2;', null],
  ['const a = b\n  ? 1\n  : 2;\n|', 0],
  ['}}\n|', 0],
])('indents %j', (marked, indentation) => {
  const state = EditorState.create({ doc: marked.replace('|', ''), extensions: language })
  expect(getIndentation(state, marked.indexOf('|'))).toBe(indentation)
})

test('knows every keyword and name of the language', () => {
  for (const keyword of keywords) expect(highlight(keyword)).toEqual([`keyword ${keyword}`])
  for (const name of languageNames) expect(highlight(name)).toEqual([`language ${name}`])
})
