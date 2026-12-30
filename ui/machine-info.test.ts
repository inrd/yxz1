import { expect, test } from 'bun:test'
import { standardSources } from './code-sources'
import { readMachine } from './machine-info'
import { describeUsage, listEntryItems } from './machine-usage'

const read = (code: string) => readMachine('My Echo', { ...standardSources, machines: new Map([...standardSources.machines, ['My Echo', code]]) })!

test('reads what the comments say about a machine, its ports and its params', () => {
  const info = read(`// Repeats what comes in. Gets darker.
// Sounds best with drums.
//
// Made on a train.
// Group: Delays
// in.signal: The sound.
// cv.level: How loud it is.

// How much
// is left.
const feedback = createParam(0, 0.9, 0.5);
const mode = createParam({ choices: ['tape', 'chip'], default: 'chip' });
const steps = createParamTable(4, 0, 1, 0.5);
// Holds it.
const hold = createParam(0, 1, 1, { step: 1 });
out.signal = [in.signal[0] * feedback, in.signal[1] * steps.read(0)];
cv.level = mode == 'tape' ? hold : in.gate;
`)
  expect(info.summary).toBe('Repeats what comes in.')
  expect(info.about).toEqual(['Repeats what comes in. Gets darker. Sounds best with drums.', 'Made on a train.'])
  expect(info.params.map(({ name }) => name)).toEqual(['feedback', 'mode', 'hold'])
  expect(describeUsage('My Echo', info)).toBe('myEcho({ signal, gate, ... })')
  expect(listEntryItems(info)).toEqual([
    { title: 'Inputs', items: [{ name: 'signal', comment: 'The sound.', details: 'stereo' }, { name: 'gate', comment: '', details: '' }] },
    { title: 'Outputs', items: [{ name: 'signal', comment: '', details: 'stereo' }, { name: 'level', comment: 'How loud it is.', details: '' }] },
    {
      title: 'Params',
      items: [
        { name: 'feedback', comment: 'How much is left.', details: '0 to 0.9, default 0.5' },
        { name: 'mode', comment: '', details: '`tape`, `chip`, default `chip`' },
        { name: 'steps', comment: '', details: '4 values, 0 to 1' },
        { name: 'hold', comment: 'Holds it.', details: 'off or on, default on' },
      ],
    },
  ])
})

test('describes ports without names by their channels', () => {
  const info = read('// in[1]: The right side.\nout[0] = in[0] + in[1];')
  expect(info.about).toEqual([])
  expect(describeUsage('My Echo', info)).toBe('myEcho([in[0], in[1]])')
  expect(listEntryItems(info)).toEqual([
    { title: 'Inputs', items: [{ name: 'in[0]', comment: '', details: '' }, { name: 'in[1]', comment: 'The right side.', details: '' }] },
    { title: 'Outputs', items: [{ name: 'out[0]', comment: '', details: '' }] },
  ])
})

test('says what it can about a machine with errors', () => {
  const info = read('// Broken.\nout[0] = ;')
  expect(info.about).toEqual(['Broken.'])
  expect(describeUsage('My Echo', info)).toBe('myEcho')
  // A variable cannot be called like this function of the language.
  expect(describeUsage('Noise', info)).toBe('noise1')
  expect(listEntryItems(info)).toEqual([])
})
