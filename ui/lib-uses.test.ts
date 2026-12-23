import { expect, test } from 'bun:test'
import { findLibUses, findMachineUses, renameLibUses, sortByUse } from './lib-uses'

const newNames = new Map([
  ['A', 'A 2'],
  ['A 2', 'A 3'],
  ['Long name', 'B'],
])

test('finds the names of the machines', () => {
  expect(findMachineUses("const a = useMachine('A'); const b = useLib('B'); const c = x.useMachine('C');").map(({ name }) => name)).toEqual(['A'])
})

test('finds the names of the libs and where they stand', () => {
  const code = `const a = useLib('A');\nconst b = useLib("Long name");`
  const uses = findLibUses(code)
  expect(uses.map(({ name }) => name)).toEqual(['A', 'Long name'])
  expect(uses.map(({ span }) => code.slice(span.start, span.end))).toEqual(['A', 'Long name'])
})

test.each([
  ["const a = useLib('A');", "const a = useLib('A 2');"],
  ['const a = useLib("A");', 'const a = useLib("A 2");'],
  ["const { x, y } = useLib('A');", "const { x, y } = useLib('A 2');"],
  ["const libs = { a: useLib('A'), b: useLib('Long name') };", "const libs = { a: useLib('A 2'), b: useLib('B') };"],
  ["const a = useLib // 'A'\n  ( 'A' // A\n  );", "const a = useLib // 'A'\n  ( 'A 2' // A\n  );"],
  // The new name of one can be the old name of another.
  ["const a = useLib('A'); const b = useLib('A 2');", "const a = useLib('A 2'); const b = useLib('A 3');"],
  // The rest has errors.
  ["let = % 'x;\nconst a = useLib('A'", "let = % 'x;\nconst a = useLib('A 2'"],
])('renames the lib in %j', (code, expected) => {
  expect(renameLibUses(code, newNames)).toBe(expected)
})

test.each([
  "// const a = useLib('A');",
  "const a = b; // useLib('A')\r\n",
  "const a = createParam({ choices: ['A', 'Long name'] });",
  'const a = "useLib(\'A\')";',
  "const a = use('A') + useLibs('A') + myuseLib('A') + b.useLib('A');",
  "const a = useLib(b, 'A');",
  "const a = useLib('a');",
  "const a = useLib('A ');",
  "const a = useLib('Other');",
  '',
])('leaves %j as it is', (code) => {
  expect(renameLibUses(code, newNames)).toBe(code)
})

test('sorts libs behind those that they use, and leaves out what is not needed', () => {
  const libs = Object.entries({ A: "useLib('C')", B: '', C: "useLib('B'); useLib('std_osc')", D: "useLib('A')" }).map(([name, code]) => ({ name, code }))
  const getNames = (sorted: typeof libs) => sorted.map(({ name }) => name).join('')
  expect(getNames(sortByUse(libs))).toBe('BCAD')
  expect(getNames(sortByUse(libs, [libs[2]!]))).toBe('BC')
  expect(getNames(sortByUse(libs, []))).toBe('')
})
