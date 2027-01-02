import { describe, expect, test } from 'bun:test'
import { placesPerRow } from '../runtime/panels'
import { compile } from './compile'
import { describeDiagnostics } from './test-utils'

const params = `const a = createParam(0, 1, 0); const b = createParam(0, 1, 0); const wave = createParam({ choices: ['x', 'y'] }); const play = createButton();
const view = createScope(); view.write(a); out[0] = (a + b) * (wave == 'x') * play;
`

const compilePanel = (panel: string) => compile(params + panel)

/** The messages, each with what it points to. */
const check = (code: string) => describeDiagnostics(code, compile(code).diagnostics).map((text) => text.replace(/^(\w+) \S+ /, '$1 '))
const checkPanel = (panel: string) => check(params + panel)

describe('a panel', () => {
  test('is given next to the params', () => {
    const { patch, diagnostics } = compilePanel("panel({ color: 'teal', background: 'glow', big: [a], rows: [[view], 'sound', [a, wave], [play]] });")
    expect(diagnostics).toEqual([])
    expect(patch!.panel).toEqual({ color: 'teal', background: 'glow', big: ['a'], rows: [{ params: ['view'] }, { title: 'sound' }, { params: ['a', 'wave'] }, { params: ['play'] }] })
  })

  test('can leave everything out, and is null without a statement', () => {
    expect(compilePanel('panel({});').patch!.panel).toEqual({ color: null, background: null, big: [], rows: [] })
    expect(compilePanel('').patch!.panel).toBeNull()
  })

  test('changes nothing in the patch itself', () => {
    const { panel, ...others } = compilePanel("panel({ color: 'red', rows: [[b, a]] });").patch!
    const { panel: none, ...expected } = compilePanel('').patch!
    expect(others).toEqual(expected)
  })

  test('can fill a row', () => {
    expect(checkPanel('panel({ big: [a], rows: [[a, wave]] });')).toEqual([])
    expect(checkPanel('panel({ big: [a], rows: [[a, wave, b]] });')).toEqual([`error [[a, wave, b]] This row needs 5 places, but it only has ${placesPerRow}. A menu and a big control take 2, and all others one`])
  })

  test('does not count as a use', () => {
    expect(check('const a = createParam(0, 1, 0); out[0] = 1; panel({ rows: [[a]] });')).toEqual(['warning [a] "a" is never read'])
  })
})

const notControl = 'A panel can only arrange the params, buttons, scopes and audio files of this code, by the names of their variables'

test.each([
  ['panel();', `[panel()] "panel" takes options in braces, as in "panel({ color: 'blue', rows: [[cutoff, resonance]] });"`],
  ['panel({ colour: 1 });', '[colour] "panel" has no option "colour". It has "color", "background", "big" and "rows"'],
  ["panel({ color: 'red', color: 'red' });", '[color] The option "color" is already there'],
  ["panel({ color: 'rd' });", "['rd'] There is no 'rd'. It has 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet' and 'pink'"],
  ['panel({ background: a });', `[a] The option "background" has to be a name in quotes. It has 'glow', 'fade' and 'slant'`],
  ['panel({ big: a });', '[a] The option "big" has to be a list of params, as in "big: [cutoff]"'],
  ['panel({ big: [a, a] });', '[a] "a" is already in the list'],
  ['panel({ big: [wave] });', '[wave] "wave" cannot be big, only a knob, a button or a toggle can'],
  ['panel({ rows: a });', '[a] The option "rows" has to be a list of rows, as in "rows: [[cutoff, resonance], [drive]]"'],
  ['panel({ rows: [a] });', '[a] A row has to be a list of params, as in "[cutoff, resonance]", or a title in quotes'],
  ['panel({ rows: [[]] });', '[[]] A row needs at least one param'],
  ["panel({ rows: [[a, 'x']] });", "['x'] A title is a row of its own, so 'x' has to stand outside of the brackets"],
  ['panel({ rows: [[a], [b, a]] });', '[a] "a" already has a place in the panel'],
  ['panel({ rows: [[a, view]] });', '[view] "view" is as wide as the panel, so it needs a row of its own'],
  ['panel({ rows: [[c]] });', '[c] Unknown name "c"'],
  ['panel({ rows: [[c]] }); const c = createButton();', '[c] "c" is used before its declaration'],
  ['panel({ rows: [[a + 1]] });', `[a + 1] ${notControl}`],
  ['panel({ rows: [[out]] });', `[out] ${notControl}`],
  ['const c = a; panel({ rows: [[c]] });', `[c] ${notControl}`],
  ['panel({}); panel({});', '[panel({})] There already is a panel, and there can only be one'],
  ['if (a) panel({});', '[panel({})] "panel" has to stand outside of functions, loops and branches, because it is about all of the code'],
  ['fn f() { panel({}); }', '[panel({})] "panel" has to stand outside of functions, loops and branches, because it is about all of the code'],
  ['out[1] = panel({});', `[panel({})] "panel" gives no value, so it has to be a statement of its own, as in "panel({ color: 'blue', rows: [[cutoff, resonance]] });"`],
  ['const panel = 1;', '[panel] "panel" is part of the language, so it cannot be declared'],
])('reports %j', (panel, expected) => {
  expect(checkPanel(panel)).toContain(`error ${expected}`)
})

describe('the panel of a machine', () => {
  const machine = (panel: string) => `const a = createParam(0, 1, 0.5); const z = createZbuf(); z.write(z.read() + a); out[0] = z.read(); ${panel}`
  const use = (panel: string, call = 'm()') => compile(`const m = useMachine('M'); out[0] = ${call};`, undefined, { machines: new Map([['M', machine(panel)]]) })
  const findKey = (panel: string) => use(panel).patch!.memory.machines[0]!.code

  test('is not that of the patch, and can name what the call sets', () => {
    const { patch, diagnostics } = use('panel({ rows: [[a]] });', 'm({ a: 1 })')
    expect(diagnostics).toEqual([])
    expect(patch!.panel).toBeNull()
  })

  test('can change while the machine plays on', () => {
    const key = findKey('')
    expect(findKey("panel({ color: 'red' });")).toBe(key)
    expect(findKey("panel({ color: 'blue', rows: ['x (', [a]] });")).toBe(key)
    // What stands behind it still counts.
    expect(findKey("panel({ color: 'red' }); const b = 1;")).not.toBe(key)
  })
})
