import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check } from './test-utils'

/** The params of a patch that compiles without any warning. */
function getParams(source: string) {
  expect(check(source)).toEqual([])
  return compile(source).patch!.params
}

const cutoff = { id: 0, name: 'a', min: 20, max: 20000, default: 800 }

describe('the options of a param', () => {
  test.each([
    ['in braces', 'const a = createParam(20, 20000, 800, { mid: 640 });'],
    ['as a constant expression', 'const half = 320; const a = createParam(20, 20000, 800, { mid: half * 2 });'],
    ['under its own name', 'const mid = 640; const a = createParam(20, 20000, 800, { mid });'],
    ['in a variable', 'const options = { mid: 640 }; const a = createParam(20, 20000, 800, options);'],
    ['in a member', 'const o = { cutoff: { mid: 640 } }; const a = createParam(20, 20000, 800, o.cutoff);'],
    ['from a function', 'fn around(x) { return { mid: x }; } const a = createParam(20, 20000, 800, around(640));'],
  ])('can be given %s', (_, source) => {
    expect(getParams(`${source} out[0] = a;`)).toEqual([{ ...cutoff, mid: 640 }])
  })

  test('can be left out, and then are not in the metadata', () => {
    for (const values of ['20, 20000, 800', '20, 20000, 800, {}']) {
      expect(getParams(`const a = createParam(${values}); out[0] = a;`)).toStrictEqual([cutoff])
    }
  })

  test('do not change the patch itself', () => {
    const { patch } = compile('const a = createParam(20, 20000, 800, { mid: 640 }); out[0] = a;')
    expect(patch!.bytes).toEqual(compile('const a = createParam(20, 20000, 800); out[0] = a;').patch!.bytes)
  })

  const constantHint = 'has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, the sample rate or "let" variables'

  test.each([
    ['0, 1, 0, { mdi: 0.1 }', ['error 1:34 [mdi] "createParam" has no option "mdi". It has "mid"']],
    ['0, 1, 0, 0.1', ['error 1:32 [0.1] The options of "createParam" have to be in braces, as in "{ mid: 1 }"']],
    ['0, 1, 0, 0.1, 1', ['error 1:11 [createParam(0, 1, 0, 0.1, 1)] "createParam" takes the minimum, the maximum and the default, as in "const gain = createParam(0, 1, 0.5);". Options can follow in braces, as in "{ mid: 0.1 }"']],
    ['0, 1, { mid: 0.1 }', ['error 1:29 [{ mid: 0.1 }] This is an object, not a number']],
    ['0, 1, 0, { mid: 0 }', ['error 1:39 [0] The mid of a param has to be between its minimum and its maximum, so above 0 and below 1, not 0']],
    ['0, 1, 0, { mid: 1 }', ['error 1:39 [1] The mid of a param has to be between its minimum and its maximum, so above 0 and below 1, not 1']],
    ['0, 1, 0, { mid: -3 }', ['error 1:39 [-3] The mid of a param has to be between its minimum and its maximum, so above 0 and below 1, not -3']],
    ['0, 1, 0, { mid: in[0] }', [`error 1:39 [in[0]] A value for "createParam" ${constantHint}`]],
    ['0, 1, 0, { mid: hzToPhase(9) }', [`error 1:39 [hzToPhase(9)] A value for "createParam" ${constantHint}`]],
    ['0, 1, 0, { mid: 0 / 0 }', ['error 1:39 [0 / 0] A value for "createParam" has to be finite, not NaN']],
    ['0, 1, 0, { mid: {} }', ['error 1:39 [{}] This is an object, not a number']],
    ['0, 1, 0, { mid }', ['error 1:34 [mid] Unknown name "mid"']],
    ['0, 1, 5, { mid: foo }', [
      'error 1:39 [foo] Unknown name "foo"',
      'error 1:29 [5] The default of a param has to be from 0 to 1, not 5',
    ]],
  ])('are checked in createParam(%s)', (values, errors) => {
    expect(check(`const a = createParam(${values}); out[0] = a;`)).toEqual(errors)
  })

  test.each([
    ['{ mid: 2 }', 'The mid of a param has to be between its minimum and its maximum, so above 0 and below 1, not 2'],
    ['{ mid: samplerate }', `A value for "createParam" ${constantHint}`],
    ['{ mid: {} }', '"o.mid" is an object, not a number'],
    ['{ mid: 0.1, size: 2 }', '"createParam" has no option "size". It has "mid"'],
  ])('are checked in a variable with %s', (object, message) => {
    expect(check(`const o = ${object};\nconst a = createParam(0, 1, 0, o); out[0] = a;`)).toEqual([`error 2:32 [o] ${message}`])
  })
})
