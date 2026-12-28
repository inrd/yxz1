import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { languageNames } from '../compiler/language-names'
import { keywords } from '../compiler/lexer'
import { renderMarkdown } from '../scripts/markdown'
import { standardMachines } from '../machines'
import { toVariableName } from '../graph/graph'
import { addSearchWords } from './doc-machines'
import { createDocIndex, searchDocs } from './doc-index'

async function readPage(page: string) {
  return renderMarkdown(await Bun.file(join(import.meta.dir, `../docs/${page}.md`)).text(), page)
}

const readHeadings = async (page: string) => (await readPage(page)).headings

const index = createDocIndex(
  await readHeadings('reference'),
  await readHeadings('libs'),
  addSearchWords(await readHeadings('machines'), standardMachines),
  await Promise.all(['language', 'recipes', 'app'].map(readHeadings)),
)

function search(text: string) {
  const { names, topics } = searchDocs(index, text)
  return { names: names.map(({ name }) => name), topics: topics.map(({ title }) => title) }
}

test('every name of the language has one entry', () => {
  const names = index.names.filter(({ kind }) => kind !== 'export' && kind !== 'machine')
  expect(names.map(({ name }) => name).sort()).toEqual([...keywords, ...languageNames].sort())
})

test('what the standard libs export is in groups of its own', () => {
  const exports = index.names.filter(({ kind }) => kind === 'export')
  expect(new Set(exports.map(({ group }) => group))).toEqual(new Set(['std_delays', 'std_drums', 'std_dynamics', 'std_env', 'std_filters', 'std_granular', 'std_lists', 'std_modulation', 'std_noise', 'std_osc', 'std_physical', 'std_random', 'std_reverbs', 'std_scales', 'std_seq', 'std_shapers', 'std_tables', 'std_utils', 'std_windows']))
  expect(exports.find(({ name }) => name === 'phasor')).toMatchObject({ id: 'doc-libs-phasor', group: 'std_osc', usages: ['phasor(hz, { phase, reset })'] })
  expect(search('phasor').names[0]).toBe('phasor')
  expect(search('std_osc').topics).toEqual(['std_osc'])
})

test('the standard machines are in their groups, and found by the search words in their code', () => {
  const machines = index.names.filter(({ kind }) => kind === 'machine')
  expect(machines.map(({ name }) => name).sort()).toEqual(Array.from(standardMachines.keys()).sort())
  expect(machines.find(({ name }) => name === 'Quantizer')).toMatchObject({ id: 'doc-machines-quantizer', group: 'Sequencing', usages: ['quantizer({ value, gate, ... })'] })
  expect(search('dub').names).toContain('Tape Delay')
  expect(search('quantizer').names[0]).toBe('Quantizer')
})

test('each name has an entry, a group and a few words', () => {
  for (const { group, description, kind } of index.names) {
    expect(group).not.toBe('')
    expect(description).not.toBe('')
    // For one line of the side pane. Longer ones are better split into two sentences in the reference.
    // A machine has the first sentence of its code, for which there are two lines.
    expect(description.length).toBeLessThanOrEqual(kind === 'machine' ? 120 : 50)
  }
})

test('the id of a name leads to its entry', async () => {
  const { html: reference } = await readPage('reference')
  const { html: libs } = await readPage('libs')
  const { html: machines } = await readPage('machines')
  for (const { id, kind, name } of index.names) {
    expect(kind === 'export' ? libs : kind === 'machine' ? machines : reference).toContain(`<h3 id="${id}"><code>${name}</code></h3>`)
  }
})

test('the usages of a name contain it', () => {
  for (const { name, usages, kind } of index.names) for (const usage of usages) expect(usage).toStartWith(kind === 'machine' ? toVariableName(name) : name)
  expect(index.names.filter(({ usages }) => usages.length === 0).map(({ name }) => name)).toEqual(['samplerate', 'tempo', 'beats', 'pi'])
})

test('describes a name', () => {
  expect(index.names.find(({ name }) => name === 'createZbuf')).toMatchObject({
    id: 'doc-reference-createzbuf',
    kind: 'creator',
    group: 'Creators',
    usages: ['createZbuf()', 'createZbuf(initial)'],
    description: 'Creates a zbuf, one sample of memory',
  })
})

test.each([
  ['for', 'keyword'],
  ['in', 'channel'],
  ['pi', 'value'],
  ['curve', 'function'],
  ['createTimer', 'creator'],
] as const)('knows that "%s" is a %s', (name, kind) => {
  expect(index.names.find((other) => other.name === name)?.kind).toBe(kind)
})

test('a topic tells which page and section it is in', () => {
  expect(index.topics.find(({ title }) => title === 'Feedback')).toMatchObject({ page: 'Language', section: 'Zbufs' })
  expect(index.topics.find(({ title }) => title === 'Lowpass')).toMatchObject({ page: 'Recipes', section: 'Filters' })
  expect(index.topics.find(({ title }) => title === 'Dropouts')).toMatchObject({ page: 'App', section: null })
  expect(index.topics.some(({ title }) => title === 'Recipes')).toBe(false)
})

test('without a text, everything is found in its order', () => {
  expect(searchDocs(index, ' ')).toEqual(index)
})

test('what starts with the text comes before what contains it, and before other matches', () => {
  const { names } = search('min')
  expect(names[0]).toBe('min')
  const { names: samples } = search('sample')
  expect(samples.slice(0, 4)).toEqual(['samplerate', 'samplesToMs', 'samplesToSec', 'Sample and Smooth'])
  expect(samples.indexOf('hzToSamples')).toBeLessThan(samples.indexOf('in'))
})

test('a name that is the text comes first', () => {
  expect(search('in').names[0]).toBe('in')
  expect(search('EXP').names[0]).toBe('exp')
})

test('every title and every search word finds what it belongs to', () => {
  for (const { name, searchWords } of index.names) {
    for (const text of [name, ...searchWords]) expect(search(text).names).toContain(name)
  }
  for (const { title, searchWords } of index.topics) {
    for (const text of [title, ...searchWords]) expect(search(text).topics).toContain(title)
  }
})

test.each([
  ['modulo', 'wrap'],
  ['%', 'wrap'],
  ['mix', 'mixStereo'],
  ['interpolate', 'lerp'],
  ['remap', 'mapRange'],
  ['zbuf', 'createZbuf'],
  ['echo', 'createDelay'],
  ['while', 'for'],
  ['square root', 'sqrt'],
])('"%s" finds %s first', (text, name) => {
  expect(search(text).names[0]).toBe(name)
})

test('an exact search word comes right after the names that start with it', () => {
  expect(search('mod').names.slice(0, 3)).toEqual(['modes', 'modulate', 'wrap'])
})

test.each([
  ['filter', 'Filters'],
  ['low-pass', 'Lowpass'],
  ['low-', 'Lowpass'],
  ['high-pass', 'Highpass'],
  ['dB', 'Decibels and notes'],
  ['if', 'Running only one side'],
  ['oscillator sine', 'Sine'],
  ['chorus', 'Chorus'],
  ['echo', 'Echo'],
  ['mute', 'Loud output'],
  ['-', 'Values'],
])('"%s" finds the topic "%s" first', (text, title) => {
  expect(search(text).topics[0]).toBe(title)
})

test('finds nothing if one of the words does not match', () => {
  expect(search('sine xyz')).toEqual({ names: [], topics: [] })
})
