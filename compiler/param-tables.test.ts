import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, start } from './test-utils'

/** The params of a patch that compiles without any warning. */
function getParams(source: string) {
  expect(check(source)).toEqual([])
  return compile(source).patch!.params
}

/** What `read` gives for each position, after the sliders with these ids were set. */
function readAll(creation: string, positions: number[], settings: Array<[number, number]> = []) {
  const { instance, play } = start(`const t = ${creation}; ${positions.map((p, i) => `let p${i} = ${p}; out[${i}] = t.read(p${i});`).join(' ')}`)
  for (const [id, value] of settings) instance.setParam(id, value)
  return play(1).map((output) => output[0]!)
}

describe('creation', () => {
  test.each([
    ['createParamTable(3, 0, 1, 0.5)', [0.5, 0.5, 0.5]],
    ['createParamTable(3, 0, 9, [5, 6, 7])', [5, 6, 7]],
    ['createParamTable(1, 0, 9, [5])', [5]],
    ['createParamTable(2, -1, 1, 0, {})', [0, 0]],
    ["createParamTable(2, 0, 8, [2, 4], { step: 2, mid: 3, ends: 'clamp' })", [2, 4]],
  ])('%s', (creation, items) => {
    expect(readAll(creation, items.map((_, i) => i))).toEqual(items)
    expect(start(`const t = ${creation}; out[0] = t.read(0) * 0 + t.length;`).play(1)[0]![0]).toBe(items.length)
  })

  test('takes constants from variables and functions', () => {
    const source = `
      const COUNT = 2; const list = [1, 2]; const options = { step: 1 };
      fn twice(x) { return x * 2; }
      const t = createParamTable(COUNT * 1, twice(0), twice(4), [list[1], twice(3)], options);
      const u = createParamTable(COUNT, 0, 8, list);
      out[0] = t.read(0); out[1] = t.read(1); out[2] = u.read(1);`
    expect(start(source).play(1).map((output) => output[0])).toEqual([2, 6, 2])
  })

  test('can be as large as the limit, several times', () => {
    const params = getParams('const a = createParamTable(64, 0, 1, 0); const b = createParamTable(64, 0, 1, 0); out[0] = a.read(0) + b.read(0);')
    expect(params.map(({ items }) => items!.length)).toEqual([64, 64])
    expect(params[1]!.items!.at(-1)!.id).toBe(127)
  })
})

test('is a param for each slider from outside, in one row with the others', () => {
  const params = getParams(`
    const a = createParam(0, 1, 0.5);
    const t = createParamTable(2, 0, 8, [2, 4], { mid: 3, step: 1 });
    const wave = createParam({ choices: ['x', 'y'] });
    const u = createParamTable(1, 0, 1, 0);
    out[0] = a + t.read(0) + (wave == 'x' ? 1 : 2) + u.read(0);`)
  expect(params).toStrictEqual([
    { id: 0, name: 'a', min: 0, max: 1, default: 0.5 },
    {
      name: 't',
      items: [
        { id: 1, name: 't 0', min: 0, max: 8, default: 2, mid: 3, step: 1 },
        { id: 2, name: 't 1', min: 0, max: 8, default: 4, mid: 3, step: 1 },
      ],
    },
    { id: 3, name: 'wave', choices: ['x', 'y'], default: 0 },
    { name: 'u', items: [{ id: 4, name: 'u 0', min: 0, max: 1, default: 0 }] },
  ])
})

describe('reading', () => {
  test('blends and wraps as a table', () => {
    const positions = [0, 0.25, 1.5, 2.5, 3, -1, -0.5, 7]
    const list = '[1, 2, 4]'
    expect(readAll(`createParamTable(3, 0, 9, ${list})`, positions)).toEqual(readAll(`createTable(${list})`, positions))
    const clamp = "{ ends: 'clamp' }"
    expect(readAll(`createParamTable(3, 0, 9, ${list}, ${clamp})`, positions)).toEqual(readAll(`createTable(${list}, ${clamp})`, positions))
  })

  test('gives what the sliders are set to, within the range', () => {
    expect(readAll('createParamTable(3, 0, 9, 5)', [0, 1, 2, 0.5], [[0, 1], [2, 3]])).toEqual([1, 5, 3, 3])
    expect(readAll('createParamTable(3, 0, 9, 5)', [0, 1, 2], [[0, -1], [1, 10], [2, Infinity]])).toEqual([0, 9, 9])
  })

  test('is not constant', () => {
    expect(check('const t = createParamTable(2, 0, 9, 5); const d = createDelay(t.read(0)); d.write(in[0]); out[0] = d.read(1);')[0]).toContain('cannot depend on')
  })

  test('works in a function, a loop and a branch', () => {
    const source = `
      const t = createParamTable(4, 0, 9, [1, 2, 3, 4]);
      fn sum(table) { let s = 0; for (let i = 0; i < table.length; i++) s += table.read(i); return s; }
      out[0] = sum(t);
      let x = 0;
      if (in[0] > -9) x = t.read(3);
      out[1] = x;`
    const { instance, play } = start(source)
    expect(play(1).map((output) => output[0])).toEqual([10, 4])
    instance.setParam(3, 5)
    expect(play(1).map((output) => output[0])).toEqual([11, 5])
  })
})

describe('setting', () => {
  const source = `
    const a = createParam(0, 9, 1);
    const t = createParamTable(3, 0, 9, [2, 3, 4]);
    const b = createParam(0, 9, 5);
    const u = createParamTable(2, 0, 9, 6);
    const own = createTable([7, 8]);
    own.write(0, own.read(0));
    out[0] = a; out[1] = t.read(0); out[2] = t.read(1); out[3] = t.read(2); out[4] = b; out[5] = u.read(0); out[6] = u.read(1);
    out[7] = own.read(0); out[8] = own.read(1);`
  const initial = [1, 2, 3, 4, 5, 6, 6, 7, 8]
  const now = ({ play }: ReturnType<typeof start>) => play(1).map((output) => output[0])

  test('changes one slider and nothing else', () => {
    for (let id = 0; id < 7; id++) {
      const patch = start(source)
      patch.instance.setParam(id, 0.5)
      expect(now(patch)).toEqual(initial.with(id, 0.5))
    }
  })

  test('ignores ids that do not exist', () => {
    const patch = start(source)
    for (const id of [-1, 7, 8, 1000, 2 ** 31 - 1, -(2 ** 31)]) patch.instance.setParam(id, 0.5)
    expect(now(patch)).toEqual(initial)
  })

  test('stays through a reset if all sliders were at 0', () => {
    const { instance, play } = start('const t = createParamTable(2, 0, 9, 0); out[0] = t.read(0); out[1] = t.read(1);')
    instance.setParam(1, 0.5)
    instance.reset()
    expect(play(1).map((output) => output[0])).toEqual([0, 0.5])
  })

  test('stays through a reset, unlike what a patch wrote', () => {
    const patch = start(source)
    for (const id of [0, 2, 6]) patch.instance.setParam(id, 0.5)
    patch.instance.reset()
    expect(now(patch)).toEqual([0.5, 2, 0.5, 4, 5, 6, 0.5, 7, 8])
  })
})

const example = 'const levels = createParamTable(8, 0, 1, 0.5);'

describe('messages', () => {
  const takes = `"createParamTable" takes the number of sliders, the minimum, the maximum and the default, as in "${example}"`
  test.each([
    ['createParamTable()', [`[createParamTable()] ${takes}`]],
    ['createParamTable(8, 0, 1)', [`[createParamTable(8, 0, 1)] ${takes}`]],
    ['createParamTable(2, 0, 1, 0, {}, 1)', [`[createParamTable(2, 0, 1, 0, {}, 1)] ${takes}. Options can follow in braces, as in "{ step: 1 }"`]],
    ['createParamTable(65, 0, 1, 0)', ['[65] The number of sliders has to be a whole number from 1 to 64, not 65']],
    ['createParamTable(0, 0, 1, 0)', ['[0] The number of sliders has to be a whole number from 1 to 64, not 0']],
    ['createParamTable(2.5, 0, 1, 0)', ['[2.5] The number of sliders has to be a whole number from 1 to 64, not 2.5']],
    ['createParamTable(3, 0, 1, [0, 1])', ['[[0, 1]] The list has to have one default for each slider, but it has 2 items for 3 sliders']],
    ['createParamTable(1, 0, 1, [0, 1])', ['[[0, 1]] The list has to have one default for each slider, but it has 2 items for 1 slider']],
    ['createParamTable(2, 1, 1, 1)', ['[1, 1] The minimum of a param table has to be less than its maximum, but 1 is not less than 1']],
    ['createParamTable(2, 0, 1, 2)', ['[2] The default of a param table has to be from 0 to 1, not 2']],
    ['createParamTable(2, 0, 1, [0, 2])', ['[2] The default of a param table has to be from 0 to 1, not 2']],
    ["createParamTable(2, 0, 1, 'x')", ["['x'] The default of a param table has to be a number for all sliders, or a list with one for each, not a symbol"]],
    ['createParamTable(2, 0, 8, [0, 3], { step: 2 })', ['[2] With a step of 2, the default of the param table has to be 2 or 4, not 3']],
    ['createParamTable(2, 0, 8, 0, { mid: 8 })', ['[8] The mid of a param table has to be between its minimum and its maximum, so above 0 and below 8, not 8']],
  ])('%s', (creation, messages) => {
    const errors = check(`const t = ${creation}; out[0] = t.read(0);`)
    expect(errors.map((error) => error.replace(/^error \d+:\d+ /, ''))).toEqual(messages)
  })

  test('tell which item of a list in a variable is wrong', () => {
    const [error] = check('const list = [0, 5]; const t = createParamTable(2, 0, 1, list); out[0] = t.read(0);')
    expect(error).toContain('has to be from 0 to 1, not 5. This happens at "list[1]"')
  })

  const before = 'const t = createParamTable(2, 0, 1, 0);'
  const problem = 'is a param table, which only its sliders can change, so a patch cannot write to it'

  test.each([
    ['t.write(0, 1);', `[t.write(0, 1)] "t" ${problem}`],
    ['t = 1;', `[t] "t" ${problem}`],
    ['fn put(x, v) { x.write(0, v); } put(t, 1);', `[put(t, 1)] This call does not fit "put". "x" ${problem}`],
    ['fn put(x, v) => x.write(0, v); put(t, 1);', `[put(t, 1)] This call does not fit "put". "x" ${problem}`],
    ['fn put(x, v) { x.write(0, v); } fn both(x) { put(x, 1); } both(t);', `[both(t)] This call does not fit "put". "x" ${problem}`],
    ['out[1] = t;', '[t] "t" is a table, not a number. Read it at a position, as in "t.read(0)"'],
    ['out[1] = t[0];', '[t[0]] "t" is a table, not a list. Its items are read with "t.read(0)"'],
    ['out[1] = t.peek(0);', '[peek] Unknown method "peek". A param table has "read" and "show"'],
    ['fn f(x) => t.read(x); out[1] = f(0);', '[t] "t" is a table outside of the function, which cannot use it. Pass it in as an argument instead'],
  ])('%s', (code, message) => {
    const errors = check(`${before} out[0] = t.read(0); ${code}`)
    expect(errors.map((error) => error.replace(/^error \d+:\d+ /, ''))).toEqual([message])
  })

  test.each([
    ['fn f(x) { const t = CREATION; return x; } out[0] = f(1);', 'A function cannot create a param table. Create it above "f", and pass it in as an argument'],
    ['if (in[0]) { const t = CREATION; out[0] = t.read(0); }', 'A branch of an "if" cannot create a param table. Create it above the "if", which can then read it'],
    ['for (let i = 0; i < 2; i++) { const t = CREATION; out[0] = t.read(0); }', 'A loop cannot create a param table. Create it above the loop, which can then read it'],
    ['out[0] = CREATION.read(0);', `"createParamTable" has to be the whole value of a declaration, as in "${example}"`],
  ])('refuse it anywhere but at the top: %s', (code, message) => {
    const creation = 'createParamTable(2, 0, 1, 0)'
    const errors = check(code.replace('CREATION', creation)).filter((text) => text.startsWith('error'))
    expect(errors.map((error) => error.replace(/^error \d+:\d+ /, ''))).toEqual([`[${creation}] ${message}`])
  })

  test('warn if it is never read', () => {
    expect(check(before)).toEqual(['warning 1:7 [t] "t" is never read'])
  })
})
