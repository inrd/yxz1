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

  test('can be given together, in any order', () => {
    const [a, b] = getParams('const a = createParam(1, 8, 4, { step: 1, mid: 3 }); const b = createParam(1, 8, 4, { step: 1 }); out[0] = a + b;')
    expect(a).toStrictEqual({ id: 0, name: 'a', min: 1, max: 8, default: 4, mid: 3, step: 1 })
    expect(b).toStrictEqual({ id: 1, name: 'b', min: 1, max: 8, default: 4, step: 1 })
  })

  test.each([
    '0, 1, 0.3, { step: 0.1 }',
    '0, 1, 0.1 + 0.2, { step: 0.1 }',
    '-0.3, 0.6, 0, { step: 0.1 }',
    '0, 1, 2 / 3, { step: 1 / 3 }',
    '-1, 1, 0, { step: 1 / 12 }',
    '0, 0.1 + 0.2, 0, { step: 0.3 }',
    '0, 0.3, 0, { step: 0.1 + 0.2 }',
    '0, 1000000, 0.000001, { step: 0.000001 }',
    '1000000, 1000000.7, 1000000.3, { step: 0.1 }',
    '0, 1e-7, 3e-8, { step: 1e-8 }',
    '-12, 12, 12, { step: 24 }',
  ])('allow for rounding errors in createParam(%s)', (values) => {
    expect(getParams(`const a = createParam(${values}); out[0] = a;`)[0]).toHaveProperty('step', expect.any(Number))
  })

  test('do not change the patch itself', () => {
    const { patch } = compile('const a = createParam(20, 20000, 800, { mid: 640, step: 1 }); out[0] = a;')
    expect(patch!.bytes).toEqual(compile('const a = createParam(20, 20000, 800); out[0] = a;').patch!.bytes)
  })

  const constantHint = 'has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'

  test.each([
    ['0, 1, 0, { mdi: 0.1 }', ['error 1:34 [mdi] "createParam" has no option "mdi". It has "mid" and "step"']],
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
    ['1, 8, 4, { step: 0 }', ['error 1:40 [0] The step of a param has to be above 0 and at most 7, the distance from its minimum to its maximum, not 0']],
    ['1, 8, 4, { step: -1 }', ['error 1:40 [-1] The step of a param has to be above 0 and at most 7, the distance from its minimum to its maximum, not -1']],
    ['0.1, 0.4, 0.1, { step: 8 }', ['error 1:46 [8] The step of a param has to be above 0 and at most 0.3, the distance from its minimum to its maximum, not 8']],
    ['1, 8, 4, { step: 2 }', ['error 1:40 [2] With a step of 2, the maximum of the param has to be 7 or 9, not 8']],
    ['0, 1, 0, { step: 0.3 }', ['error 1:40 [0.3] With a step of 0.3, the maximum of the param has to be 0.9 or 1.2, not 1']],
    ['0, 1, 0, { step: 0.333333 }', ['error 1:40 [0.333333] With a step of 0.333333, the maximum of the param has to be 0.999999 or 1.333332, not 1']],
    ['1, 8, 4.5, { step: 1 }', ['error 1:42 [1] With a step of 1, the default of the param has to be 4 or 5, not 4.5']],
    ['-0.5, 0.5, 0.05, { step: 0.1 }', ['error 1:48 [0.1] With a step of 0.1, the default of the param has to be 0 or 0.1, not 0.05']],
    ['0, 1, 0, { step: 1e-20 }', ['error 1:40 [1e-20] A step of 1e-20 is too small for a range from 0 to 1']],
    ['0, 1, 0, { step: in[0] }', [`error 1:40 [in[0]] A value for "createParam" ${constantHint}`]],
    ['0, 1, 0, { step: 2, mid: 2 }', [
      'error 1:48 [2] The mid of a param has to be between its minimum and its maximum, so above 0 and below 1, not 2',
      'error 1:40 [2] The step of a param has to be above 0 and at most 1, the distance from its minimum to its maximum, not 2',
    ]],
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
    ['{ mid: 0.1, size: 2 }', '"createParam" has no option "size". It has "mid" and "step"'],
  ])('are checked in a variable with %s', (object, message) => {
    expect(check(`const o = ${object};\nconst a = createParam(0, 1, 0, o); out[0] = a;`)).toEqual([`error 2:32 [o] ${message}`])
  })
})
