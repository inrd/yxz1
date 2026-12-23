import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { initialCode } from './initial-code'
import { exportAll, exportPatch, formatPatchText, importFile, parsePatchText } from './patch-files'
import type { ParamValue } from './param-values'
import type { SavedPatch } from './patch-library'
import { version } from './version'

const create = (name: string, code: string, params: Array<[string, ParamValue]> = []): SavedPatch => ({
  id: name,
  name,
  code,
  params: new Map(params),
})

const knobs: Array<[string, ParamValue]> = [['cutoff', 1200.5], ['kick.decay', 2], ['drums.kick.mode', 'low'], ['tiny', 1e-7], ['low', -3], ['mode', 'band pass = 2'], ['steps', [57, -0.5, 1e-7]], ['one', [3]], ['amounts', { 'dry left': 0.5, '0 1': -1e-7 }]]

describe('the file of a patch', () => {
  test('is the code with the positions in comments', () => {
    expect(formatPatchText(create('a', 'out[0] = 0;\n', [['cutoff', 1200], ['mode', 'low'], ['steps', [57, 60.5]]]))).toBe(
      "out[0] = 0;\n\n// Param values:\n// cutoff = 1200\n// mode = 'low'\n// steps = [57, 60.5]\n",
    )
    expect(formatPatchText(create('a', 'out[0] = 0;'))).toBe('out[0] = 0;')
  })

  test('still compiles', () => {
    expect(compile(formatPatchText(create('a', initialCode, knobs))).patch).not.toBeNull()
  })

  const header = '// Param values:'
  test.each([
    '',
    'a',
    'a\n',
    'a\n\n\n',
    '\n',
    '// cutoff = 3\n',
    `a\n${header}\n// x = 1\n`,
    `a\n${header}`,
    `${header}\n// x = 1\n\nb\n`,
    `a\n\n${header}\n// not understood`,
  ])('gives back the code %j and the positions', (code) => {
    for (const params of [[], knobs]) {
      let patch = { code, params: new Map(params) }
      for (let round = 0; round < 3; round++) {
        const text = formatPatchText(patch)
        patch = parsePatchText(text) as typeof patch
        expect(patch).toEqual({ code, params: new Map(params) })
        expect(formatPatchText(patch)).toBe(text)
      }
    }
  })

  test('can be edited', () => {
    const text = [
      'a;',
      '//param values',
      '//cutoff=5;',
      '',
      '  //  q : .5  ',
      '// mode = "low"',
      '// What is this?',
      '// broken = ',
      '// word = low',
      '// huge = 1e999',
      '// cutoff = 6',
      '',
      '',
    ].join('\r\n')
    expect(parsePatchText(text)).toEqual({ code: 'a;', params: new Map<string, number | string>([['cutoff', 6], ['q', 0.5], ['mode', 'low']]) })
  })

  test.each([
    ['steps=[1,2 , 3,];', [1, 2, 3]],
    ['steps: [ -1 ]', [-1]],
    ['steps = { dry left: 1, dry  right : -.5 , };', { 'dry left': 1, 'dry right': -0.5 }],
    ['steps = {0 1:2}', { '0 1': 2 }],
    ['steps = {}', undefined],
    ['steps = { left: 1 }', undefined],
    ['steps = { a b: x }', undefined],
    ['steps = { a b: 1', undefined],
    ['steps = []', undefined],
    ['steps = [,]', undefined],
    ['steps = [1,,2]', undefined],
    ['steps = [1, x]', undefined],
    ['steps = [1, 1e999]', undefined],
    ['steps = [1, 2', undefined],
    ['steps = 1, 2', undefined],
  ])('has the values of sliders in %j', (line, values) => {
    expect(parsePatchText(`a;\n${header}\n// ${line}`)).toEqual({ code: 'a;', params: new Map(values && [['steps', values]]) })
  })

  test('keeps code that was added below the positions', () => {
    const text = 'a;\n// Param values:\n// x = 1\n// More:\nb;\n// y = 2\n'
    expect(parsePatchText(text)).toEqual({ code: text, params: new Map([['x', 1]]) })
  })

  test('has the name of the patch, also with characters that files cannot have', () => {
    const patch = create('drums/kick: "8*8"?', 'a')
    const file = exportPatch(patch)
    expect(file.name).not.toMatch(/[/\\:*?"<>|]/)
    expect(importFile(file).patches).toEqual([{ name: patch.name, code: 'a', params: new Map() }])
    expect(exportPatch(create('Bass v1.2', '')).name).toBe('Bass v1.2.txt')
  })
})

describe('the file of all patches, machines and libs', () => {
  const patches = [create('A', `a\n\n// Param values:\n// x = 1\n`, knobs), create('drums/kick', '"\\ü\u2028', [['__proto__', 1]]), create('C', '')]
  const machines = [create('Drum', 'out[0] = 1;', knobs), create('Pad', '')]
  const libs = [create('Filters', 'export const A = 1;\n'), create('empty', '')]

  test('gives back every patch, machine and lib', () => {
    const file = exportAll(patches, machines, libs, new Date(2026, 0, 5))
    expect(file.name).toBe('yxz1 backup 2026-01-05.json')
    expect(JSON.parse(file.text).version).toBe(version)
    expect(importFile(file)).toEqual({
      patches: patches.map(({ name, code, params }) => ({ name, code, params })),
      machines: machines.map(({ name, code, params }) => ({ name, code, params })),
      libs: libs.map(({ name, code }) => ({ name, code })),
      skippedPatches: 0,
      skippedMachines: 0,
      skippedLibs: 0,
    })
  })

  test('is read as far as it makes sense', () => {
    const text = JSON.stringify({
      format: 'yxz1 patches',
      patches: [null, { name: 'A', code: 'a' }, { name: 'B' }],
      machines: [{ name: 'M', code: 'm', params: { x: 1, y: null } }, 'M', { name: 1, code: 'm' }],
      libs: [{ name: 'L', code: 'l' }, { code: 'l' }],
    })
    expect(importFile({ name: 'backup.txt', text })).toEqual({
      patches: [{ name: 'A', code: 'a', params: new Map() }],
      machines: [{ name: 'M', code: 'm', params: new Map([['x', 1]]) }],
      libs: [{ name: 'L', code: 'l' }],
      skippedPatches: 2,
      skippedMachines: 2,
      skippedLibs: 1,
    })
  })

  test('need not have machines or libs, as before there were any', () => {
    const text = JSON.stringify({ format: 'yxz1 patches', patches: [{ name: 'A', code: 'a', params: { x: 1 } }] })
    expect(importFile({ name: 'yxz1 patches 2026-01-05.json', text })).toEqual({
      patches: [{ name: 'A', code: 'a', params: new Map([['x', 1]]) }],
      machines: [],
      libs: [],
      skippedPatches: 0,
      skippedMachines: 0,
      skippedLibs: 0,
    })
  })
})

test('refuses other files', () => {
  expect(() => importFile({ name: 'a.json', text: '{"a": 1}' })).toThrow('"a.json" is not a file with patches')
  expect(() => importFile({ name: 'a.json', text: '{"format": "yxz1 pat' })).toThrow('damaged')
  expect(() => importFile({ name: 'a.wav', text: 'RIFF\0\0' })).toThrow('"a.wav" is not a text file')
})
