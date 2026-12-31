import { describe, expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { initialCode } from './initial-code'
import { emptyGraph } from '../graph/graph'
import { createGraph } from '../graph/test-utils'
import { exportAll, exportGraph, exportPatch, formatPatchFile, formatPatchText, importFile, parsePatchFile, parsePatchText } from './patch-files'
import type { ParamValue } from './param-values'
import type { SavedPatch } from './patch-library'
import { version } from './version'

const create = (name: string, code: string, params: Array<[string, ParamValue]> = []): SavedPatch => ({
  id: name,
  name,
  code,
  params: new Map(params),
})

const knobs: Array<[string, ParamValue]> = [['cutoff', 1200.5], ['kick.decay', 2], ['drums.kick.mode', 'low'], ['tiny', 1e-7], ['low', -3], ['mode', 'band pass = 2'], ['steps', [57, -0.5, 1e-7]], ['one', [3]], ['shape', [[0, -0.5], [0.02, 1e-7], [1, 0, -4.5]]], ['amounts', { 'dry left': 0.5, '0 1': -1e-7 }], ['view', { seconds: 0.02, range: 'auto' }], ['osc.view', { range: 'bipolar' }], ['freeze.view', { show: 'spectrogram', seconds: 2 }]]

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

  test('names an audio file, also with characters that end a value elsewhere', () => {
    for (const name of ['Kick', 'a } "b" // c\\', '', '日本']) {
      const params = new Map<string, ParamValue>([['kick', { audio: '0a'.repeat(16), name }], ['none', { audio: '', name: '' }]])
      expect(parsePatchText(formatPatchText({ code: 'out[0] = 0;', params }))).toEqual({ code: 'out[0] = 0;', params })
    }
  })

  test('names the files of a list in their order', () => {
    const files = ['Kick', 'a, ] } "b" // c\\', '', '日本'].map((name, i) => ({ audio: `${i}a`.repeat(16), name }))
    for (const value of [{ files }, { files: files.slice(0, 1) }, { files: [] }]) {
      const params = new Map<string, ParamValue>([['kit', value]])
      expect(parsePatchText(formatPatchText({ code: 'out[0] = 0;', params }))).toEqual({ code: 'out[0] = 0;', params })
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

describe('the file of a patch with machines and libs', () => {
  const sources = {
    machines: [
      { name: 'Drum = 1', code: 'out[0] = 1;\n', params: new Map(knobs) },
      { name: 'Pad', code: 'out[0] = 2;', params: new Map() },
    ],
    // One has something that looks like positions, which it does not have.
    libs: [{ name: 'Shapes', code: '\nexport const A = 1;\n// Param values:\n// x = 1' }, { name: 'empty', code: '' }],
  }

  test('has a section for each', () => {
    const text = formatPatchFile(create('a', 'out[0] = 0;\n', [['kick.decay', 2]]), {
      machines: [{ name: 'Drum', code: 'out[0] = 1;\n', params: new Map([['decay', 1]]) }],
      libs: [{ name: 'Shapes', code: 'export const A = 1;\n' }],
    })
    expect(text).toBe(
      'out[0] = 0;\n\n// Param values:\n// kick.decay = 2\n\n' +
        '// ===== Machine: Drum =====\nout[0] = 1;\n\n// Param values:\n// decay = 1\n\n' +
        '// ===== Lib: Shapes =====\nexport const A = 1;\n',
    )
  })

  test.each(['', 'out[0] = 0;', 'out[0] = 0;\n\n'])('gives back all of them after %j', (code) => {
    for (const params of [[], knobs]) {
      const patch = create('a', code, params)
      const file = exportPatch(patch, sources)
      const imported = { patches: [{ name: 'a', code, params: patch.params }], ...sources, skippedPatches: 0, skippedMachines: 0, skippedLibs: 0, graphs: [], skippedGraphs: 0, incompleteGraphs: 0 }
      expect(importFile(file)).toEqual(imported)
      expect(importFile({ ...file, text: file.text.replaceAll('\n', '\r\n') })).toEqual(imported)
    }
  })

  test('is not taken apart at the comments of its own code', () => {
    const code = 'out[0] = 0;\n// ===== Lib: A =====\n// ==== Lib: A ====\n// Lib: A'
    const { content, sources: found } = parsePatchFile(formatPatchFile(create('a', code), { machines: [], libs: [{ name: 'L', code }] }))
    const kept = code.replace('// =====', '//  =====')
    expect(content.code).toBe(kept)
    expect(found).toEqual({ machines: [], libs: [{ name: 'L', code: kept }] })
  })
})

describe('the file of all patches, machines, libs and graphs', () => {
  const patches = [create('A', `a\n\n// Param values:\n// x = 1\n`, knobs), create('drums/kick', '"\\ü\u2028', [['__proto__', 1]]), create('C', '')]
  const machines = [create('Drum', 'out[0] = 1;', knobs), create('Pad', '')]
  const libs = [create('Filters', 'export const A = 1;\n'), create('empty', '')]
  const graphs = [{ id: 'g', name: 'Song', graph: createGraph({ clock: 'Clock', tone: 'Complex' }, ['clock.gate > tone.fold', 'tone > out']) }]

  test('gives back every patch, machine, lib and graph', () => {
    const file = exportAll({ patches, machines, libs, graphs }, new Date(2026, 0, 5))
    expect(file.name).toBe('yxz1 backup 2026-01-05.json')
    expect(JSON.parse(file.text).version).toBe(version)
    expect(importFile(file)).toEqual({
      patches: patches.map(({ name, code, params }) => ({ name, code, params })),
      machines: machines.map(({ name, code, params }) => ({ name, code, params })),
      libs: libs.map(({ name, code }) => ({ name, code })),
      graphs: graphs.map(({ name, graph }) => ({ name, graph })),
      skippedPatches: 0,
      skippedMachines: 0,
      skippedLibs: 0,
      skippedGraphs: 0,
      incompleteGraphs: 0,
    })
  })

  test('is read as far as it makes sense', () => {
    const text = JSON.stringify({
      format: 'yxz1 patches',
      patches: [null, { name: 'A', code: 'a' }, { name: 'B' }],
      machines: [{ name: 'M', code: 'm', params: { x: 1, y: null } }, 'M', { name: 1, code: 'm' }],
      libs: [{ name: 'L', code: 'l' }, { code: 'l' }],
      graphs: [{ name: 'G', graph: { instances: [] } }, { name: 'G' }, { graph: { instances: [] } }],
    })
    expect(importFile({ name: 'backup.txt', text })).toEqual({
      patches: [{ name: 'A', code: 'a', params: new Map() }],
      machines: [{ name: 'M', code: 'm', params: new Map([['x', 1]]) }],
      libs: [{ name: 'L', code: 'l' }],
      skippedPatches: 2,
      skippedMachines: 2,
      skippedLibs: 1,
      graphs: [{ name: 'G', graph: emptyGraph }],
      skippedGraphs: 2,
      incompleteGraphs: 0,
    })
  })

  test('need not have machines, libs or graphs, as before there were any', () => {
    const text = JSON.stringify({ format: 'yxz1 patches', patches: [{ name: 'A', code: 'a', params: { x: 1 } }] })
    expect(importFile({ name: 'yxz1 patches 2026-01-05.json', text })).toEqual({
      patches: [{ name: 'A', code: 'a', params: new Map([['x', 1]]) }],
      machines: [],
      libs: [],
      graphs: [],
      skippedPatches: 0,
      skippedMachines: 0,
      skippedLibs: 0,
      skippedGraphs: 0,
      incompleteGraphs: 0,
    })
  })
})

test('refuses other files', () => {
  expect(() => importFile({ name: 'a.json', text: '{"a": 1}' })).toThrow('"a.json" is not a file with patches')
  expect(() => importFile({ name: 'a.json', text: '{"format": "yxz1 pat' })).toThrow('damaged')
  expect(() => importFile({ name: 'a.wav', text: 'RIFF\0\0' })).toThrow('"a.wav" is not a text file')
})

test('the file tells which graphs are only read in part', () => {
  const instances = [{ name: 'a', machine: 'Clock', x: 0, y: 0, values: {} }]
  const graphs = [
    { instances },
    { instances, cables: [{ from: { instance: 'a', port: 'gate' }, to: { instance: 'gone', port: 'x' } }] },
    { instances: [{ ...instances[0], color: 'red' }] },
    { instances: [{ ...instances[0], values: { x: null } }] },
  ]
  const text = JSON.stringify({ format: 'yxz1 patches', patches: [], graphs: graphs.map((graph) => ({ name: 'G', graph })) })
  expect(importFile({ name: 'a.json', text })).toMatchObject({ skippedGraphs: 0, incompleteGraphs: 3 })
})

test('the file of a single graph has it with its machines and libs, and nothing else', () => {
  const graph = createGraph({ clock: 'Clock', own: 'Own' }, ['clock.gate > own.x', 'own > out'])
  const sources = { machines: [{ name: 'Own', code: 'out.signal = in.x;\n', params: new Map([['y', 0.5]]) }], libs: [{ name: 'L', code: '' }] }
  const file = exportGraph({ name: 'A/B: "x"', graph }, sources)
  expect(file.name).toBe('A／B： ＂x＂.json')
  const imported = importFile(file)
  expect(imported).toMatchObject({ patches: [], ...sources, incompleteGraphs: 0 })
  expect(imported.graphs).toEqual([{ name: 'A/B: "x"', graph }])
})
