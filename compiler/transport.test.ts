import { expect, test } from 'bun:test'
import { defaultTempo } from '../runtime/abi'
import { compile } from './compile'
import { describeDiagnostics, start } from './test-utils'

const diagnose = (source: string) => describeDiagnostics(source, compile(source).diagnostics)

test('without a host that tells the position, a patch counts by itself, and a reset does not stop that', () => {
  const { instance, play } = start('out[0] = beats; out[1] = tempo;')
  const position = (sample: number) => (sample * defaultTempo) / 60 / 48000
  const [beats, tempo] = play(3)
  expect(new Set(tempo)).toEqual(new Set([defaultTempo]))
  for (const [i, value] of beats!.entries()) expect(value).toBeCloseTo(position(i), 12)
  instance.reset()
  expect(play(1)[0]![0]).toBeCloseTo(position(beats!.length), 12)
})

test('the position is the same everywhere in a sample, also in functions and branches', () => {
  const { play } = start(`
    fn phase(perBeat) { return fract(beats * perBeat); }
    let x = 0;
    if (tempo > 0) x = phase(4);
    out[0] = x - fract(beats * 4);`)
  expect(new Set(play()[0])).toEqual(new Set([0]))
})

test('a new step is a trigger', () => {
  // The first step lasts 6000 samples.
  const { play } = start(`
    const step = floor(beats * 4);
    const last = createZbuf(-1);
    last.write(step);
    const timer = createTimer();
    timer.restart(step != last.read());
    out[0] = timer.read() == 0;`)
  const triggers = play(100)[0]!.flatMap((value, i) => (value ? [i] : []))
  expect(triggers).toHaveLength(3)
  // A timer restarts on the sample after the trigger, and rounding can shift the step by another one.
  for (const [i, sample] of triggers.entries()) expect([1, 2]).toContain(sample - 6000 * i)
})

test('neither name can be declared, nor used where a value has to be fixed', () => {
  expect(diagnose('const tempo = 1; out[0] = tempo;')).toHaveLength(1)
  expect(diagnose('const echo = createDelay(60 / tempo); echo.write(in[0]); out[0] = echo.read(1);')).toHaveLength(1)
  expect(diagnose('const z = createZbuf(beats); z.write(1); out[0] = z.read();')).toHaveLength(1)
})
