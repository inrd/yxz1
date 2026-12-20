import { describe, expect, test } from 'bun:test'
import type { ParamInfo } from '../runtime/abi'
import { compile, isSamePatch } from './compile'
import { check, start } from './test-utils'

const wave = "const wave = createParam({ choices: ['sine', 'saw', 'square'], default: 'saw' });\n"

/** The params of a patch that compiles without any warning. */
function getParams(source: string): ParamInfo[] {
  expect(check(source)).toEqual([])
  return compile(source).patch!.params
}

/** The first sample of the first output for each value of the first param. */
function computeFor(source: string, values: number[]): number[] {
  const { instance } = start(source)
  return values.map((value) => {
    instance.setParam(0, value)
    return instance.process([])[0]![0]!
  })
}

describe('a param with choices', () => {
  test.each([
    ['with a default', "const x = createParam({ choices: ['a', 'b'], default: 'b' });", 1],
    ['without one', "const x = createParam({ choices: ['a', 'b'] });", 0],
    ['in another order, with commas at the end', "const x = createParam({ default: \"b\", choices: ['a', 'b',], });", 1],
    ['from variables', "const A = 'a'; const o = { b: 'b' }; const x = createParam({ choices: [A, o.b], default: A });", 0],
    ['from an object in a variable', "const o = { choices: ['a', 'b'], default: 'b' }; const x = createParam(o);", 1],
    ['from a function', "fn pair(a, b) { return { choices: [a, b] }; } const x = createParam(pair('a', 'b'));", 0],
  ])('can be created %s', (_, source, initial) => {
    expect(getParams(`${source} out[0] = x == 'a';`)).toStrictEqual([{ id: 0, name: 'x', choices: ['a', 'b'], default: initial }])
  })

  test('is told apart from others by its number', () => {
    const params = getParams(`const gain = createParam(0, 1, 0.5); ${wave} const default = 1; out[0] = gain * (wave == 'saw') * default;`)
    expect(params).toStrictEqual([
      { id: 0, name: 'gain', min: 0, max: 1, default: 0.5 },
      { id: 1, name: 'wave', choices: ['sine', 'saw', 'square'], default: 1 },
    ])
  })

  test('is compared by the number of the choice', () => {
    const source = `${wave}out[0] = wave == 'sine' ? 10 : 'saw' == wave ? 20 : wave != 'square' ? 30 : 40;`
    const { instance } = start(source)
    expect(instance.process([])[0]![0]).toBe(20)
    expect(computeFor(source, [0, 1, 2, 1])).toEqual([10, 20, 40, 20])
    // Limited to the choices, as any other param is to its range.
    expect(computeFor(source, [-1, 7, NaN])).toEqual([10, 40, 40])
  })

  test('compiles to the same as one with numbers', () => {
    expect(compile(`${wave}out[0] = (wave == 'square') + (wave != 'sine');`).patch!.bytes).toEqual(
      compile('const wave = createParam(0, 2, 1); out[0] = (wave == 2) + (wave != 0);').patch!.bytes,
    )
  })

  test('can be passed to functions, in objects and options too', () => {
    const source = `${wave}
      fn index(type) { return type == 'sine' ? 1 : type == 'saw' ? 2 : 3; }
      fn pass(o) { const same = o.type; return index(same); }
      fn pick({ type = 'sine', gain = 1 }) { return index(type) * gain; }
      fn here() { return wave == 'saw'; }
      const { type } = { type: wave };
      out[0] = index(wave) + pass({ type }) * 10 + pick({ type: wave, gain: 100 }) + here() * 1000 + pick() * 10000;`
    expect(computeFor(source, [0, 1, 2])).toEqual([10111, 11222, 10333])
  })

  test('can be returned, and be chosen by a constant condition', () => {
    const source = `${wave} fn same(x) { return x; } const a = 1 ? same(wave) : 'x'; out[0] = a == 'saw';`
    expect(computeFor(source, [0, 1, 2])).toEqual([0, 1, 0])
  })

  test('makes another patch with other names only', () => {
    const create = (choices: string) => compile(`const a = createParam({ choices: [${choices}] }); out[0] = a == 'x';`).patch!
    expect(isSamePatch(create(`'x', 'y', 'z'`), create(`'x',  "y", 'z'`))).toBe(true)
    expect(isSamePatch(create(`'x', 'y', 'z'`), create(`'x', 'z', 'y'`))).toBe(false)
    expect(isSamePatch(create(`'x', 'y,z', 'w'`), create(`'x', 'y', 'z,w'`))).toBe(false)
  })
})

describe('errors', () => {
  const choiceExample = `const wave = createParam({ choices: ['sine', 'saw'] });`
  const bothHint = `A param has either a range of numbers or choices. With choices, the braces are all that "createParam" takes, as in "${choiceExample}"`

  test.each([
    ["{ choices: [] }", ['error 1:34 [[]] A param needs at least two choices']],
    ["{ choices: ['a'] }", [`error 1:34 [['a']] A param needs at least two choices`]],
    ["{ choices: ['a', 'b', 'a'] }", [`error 1:45 ['a'] There already is a choice 'a'`]],
    ["{ choices: ['a', ''] }", [`error 1:40 [''] A symbol cannot be empty`]],
    ["{ choices: ['a', 1] }", ['error 1:40 [1] A choice has to be a symbol, which is a name in quotes, not a number']],
    ["{ choices: ['a', ['b']] }", [`error 1:40 [['b']] A list can only give the "choices" of a param, as in "${choiceExample}"`]],
    ["{ choices: [a, 'b'] }", ['error 1:35 [a] "a" is used before its declaration']],
    ["{ choices: [foo, 'b'] }", ['error 1:35 [foo] Unknown name "foo"']],
    ["{ choices: 'a' }", [`error 1:34 ['a'] The choices of a param have to be a list of symbols, as in "['sine', 'saw']"`]],
    ["{ choices: ['a', 'b'], default: 'c' }", [`error 1:55 ['c'] The default of a param with choices has to be one of them, not 'c'. It has 'a' and 'b'`]],
    ["{ choices: ['a', 'b'], default: 1 }", [`error 1:55 [1] The default of a param with choices has to be one of them, not a number. It has 'a' and 'b'`]],
    ["{ choices: ['a', 'b'], default: {} }", [`error 1:55 [{}] The default of a param with choices has to be one of them, not an object. It has 'a' and 'b'`]],
    ["{ choices: ['a', 'b'], initial: 'a' }", ['error 1:46 [initial] "createParam" has no option "initial". It has "choices" and "default"']],
    ["{ choices: ['a', 'b'], mid: 1 }", ['error 1:51 [1] "mid" is only for params with a range of numbers, not for choices']],
    ["{ choices: ['a', 'b'], step: 1 }", ['error 1:52 [1] "step" is only for params with a range of numbers, not for choices']],
    ["{ default: 'a' }", [`error 1:11 [createParam({ default: 'a' })] "createParam" takes either a range of numbers, as in "const gain = createParam(0, 1, 0.5);", or choices, as in "${choiceExample}"`]],
    ["{ options: ['a', 'b'] }", [
      `error 1:34 [['a', 'b']] A list can only give the "choices" of a param, as in "${choiceExample}"`,
      `error 1:11 [createParam({ options: ['a', 'b'] })] "createParam" takes either a range of numbers, as in "const gain = createParam(0, 1, 0.5);", or choices, as in "${choiceExample}"`,
    ]],
    ["0, 2, 1, { choices: ['a', 'b'] }", [`error 1:11 [createParam(0, 2, 1, { choices: ['a', 'b'] })] ${bothHint}`]],
    ["0, 1, { choices: ['a', 'b'] }", [`error 1:11 [createParam(0, 1, { choices: ['a', 'b'] })] ${bothHint}`]],
    ["{ choices: ['a', 'b'] }, 'b'", [`error 1:11 [createParam({ choices: ['a', 'b'] }, 'b')] ${bothHint}`]],
    ["['a', 'b'], 'b'", [`error 1:23 [['a', 'b']] A list can only give the "choices" of a param, as in "${choiceExample}"`]],
    ["'a', 'b'", [`error 1:11 [createParam('a', 'b')] "createParam" takes the minimum, the maximum and the default, as in "const gain = createParam(0, 1, 0.5);"`]],
  ])('in createParam(%s)', (values, errors) => {
    expect(check(`const a = createParam(${values}); out[0] = a == 'a';`)).toEqual(errors)
  })

  const compareHint = (name: string) => `It can only be compared, as in "${name} == 'sine'"`
  const has = "It has 'sine', 'saw' and 'square'"

  test.each([
    ['out[0] = wave;', [`error 2:10 [wave] "wave" is a param with choices, not a number. ${compareHint('wave')}`]],
    ['out[0] = wave * 2;', [`error 2:10 [wave] "wave" is a param with choices, not a number. ${compareHint('wave')}`]],
    ['out[0] = wave ? 1 : 2;', [`error 2:10 [wave] "wave" is a param with choices, not a number. ${compareHint('wave')}`]],
    ['out[0] = wave > 1;', [`error 2:10 [wave] "wave" is a param with choices, not a number. ${compareHint('wave')}`]],
    ['const z = createZbuf(); z.write(wave); out[0] = z.read();', [`error 2:33 [wave] "wave" is a param with choices, not a number. ${compareHint('wave')}`]],
    ["out[0] = wave == 'swa';", [`error 2:18 ['swa'] "wave" has no choice 'swa'. ${has}`]],
    ["out[0] = 'Saw' != wave;", [`error 2:10 ['Saw'] "wave" has no choice 'Saw'. ${has}`]],
    ["const s = 'swa'; out[0] = wave == s;", [`error 2:35 [s] "wave" has no choice 'swa'. ${has}`]],
    ['out[0] = wave == 1;', [`error 2:18 [1] This is a number, so it cannot be compared with "wave", only a symbol can, as in "wave == 'sine'"`]],
    ['out[0] = wave == wave;', [`error 2:10 [wave == wave] Two params with choices cannot be compared with each other, only with a symbol, as in "wave == 'sine'"`]],
    ['let w = wave;', ['error 2:9 [wave] "w" is declared with let, so it cannot be a param with choices. Use const instead']],
    ["wave = 'saw';", ['error 2:1 [wave] "wave" is a param, so it cannot be assigned']],
    ['out[0] = wave.saw;', ['error 2:15 [saw] "wave" is a param with choices, so it has no member "saw"']],
    ["const a = in[0] > 0 ? wave : 'saw';", ['error 2:11 [in[0] > 0] This condition can change while the patch plays, so it can only choose between numbers, not symbols']],
    ["const b = createParam({ choices: ['saw', wave] });", ['error 2:42 [wave] A choice has to be a symbol, which is a name in quotes, not a param with choices']],
    ["const b = createParam({ choices: ['saw', 'sine'], default: wave });", [`error 2:60 [wave] The default of a param with choices has to be one of them, not a param with choices. It has 'saw' and 'sine'`]],
    ["fn f(type) { return type == 'noise'; }\nout[0] = f(wave) + f('noise');", [`error 3:10 [f(wave)] This call does not fit "f". "type" has no choice 'noise'. ${has}`]],
    ["fn f(type) { return type * 2; }\nout[0] = f(wave);", [`error 3:10 [f(wave)] This call does not fit "f". "type" is a param with choices, not a number. ${compareHint('type')}`]],
    ["fn f(a, b) { return a == b; }\nout[0] = f(wave, 'saw') + f(wave, wave) + f(1, wave);", [
      `error 3:27 [f(wave, wave)] This call does not fit "f". Two params with choices cannot be compared with each other, only with a symbol, as in "a == 'sine'"`,
      `error 3:43 [f(1, wave)] This call does not fit "f". "a" is a number, so it cannot be compared with "b", only a symbol can, as in "b == 'sine'"`,
    ]],
  ])('%j', (source, errors) => {
    expect(check(wave + source)).toEqual(errors)
  })

  test.each([
    ["const o = ['a', 'b'];", [`error 1:11 [['a', 'b']] A list can only give the "choices" of a param, as in "${choiceExample}"`]],
    ["const o = { choices: ['a', 'b'] }; out[0] = o.choices;", ['error 1:45 [o.choices] "o.choices" is a list, not a number']],
    ["const o = { choices: ['a', 'b'] }; out[0] = o.choices == 'a';", ['error 1:45 [o.choices] "o.choices" is a list, so it cannot be compared with a symbol']],
    ['const o = { choices: [1, 2] };', [
      'error 1:23 [1] A choice has to be a symbol, which is a name in quotes, not a number',
      'error 1:26 [2] A choice has to be a symbol, which is a name in quotes, not a number',
    ]],
    ['fn f(x) { return { choices: [x, 1] }; }', ['error 1:33 [1] A choice has to be a symbol, which is a name in quotes, not a number']],
    ["fn f(x) { return { choices: [x, 'b'] }; }\nconst a = createParam(f(1)); out[0] = a == 'b';", ['error 2:23 [f(1)] This call does not fit "f". A choice has to be a symbol, which is a name in quotes, not a number']],
    // While typing.
    ["const a = createParam({ choices: ['a', 'b' });\nout[0] = 1;", ['error 1:34 [[] This "[" has no "]"']],
    ["const a = createParam({ choices: ['a', 'b\nout[0] = 1;", [`error 1:40 ['b] This symbol has no closing quote`]],
    ["const a = createParam({ choices: [\nconst b = 1;\nout[0] = c;", ['error 1:34 [[] This "[" has no "]"']],
  ])('of lists: %j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })
})
