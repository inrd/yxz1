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

test('converts beats to samples at the tempo of the moment', () => {
  const transport = { tempo: 120, beats: 0, isPlaying: true }
  const { play } = start('out[0] = beatsToSamples(1); out[1] = beatsToSamples(1 / 3); out[2] = beatsToSamples(0);', transport)
  for (const [tempo, samples] of [[120, 24000], [40, 72000], [90, 32000]] as const) {
    transport.tempo = tempo
    const [beat, triplet, none] = play(1)
    expect(new Set(beat)).toEqual(new Set([samples]))
    expect(triplet![0]).toBeCloseTo(samples / 3, 2)
    expect(new Set(none)).toEqual(new Set([0]))
  }
})

test('the maximum of a delay cannot follow the tempo, and the message tells what to use instead', () => {
  const hint = 'so "secToSamples(1.5)" is enough for that'
  for (const source of [
    'const d = createDelay(beatsToSamples(1)); d.write(in[0]); out[0] = d.read(1);',
    'const time = beatsToSamples(1); const d = createDelay(time * 2 + 1); d.write(in[0]); out[0] = d.read(1);',
    'const ds = createDelays([9, beatsToSamples(1)]); for (const d of ds) { d.write(in[0]); out[0] += d.read(1); }',
  ]) {
    expect(diagnose(source)[0]).toContain(hint)
  }
  expect(diagnose('const d = createDelay(in[0]); d.write(1); out[0] = d.read(1);')[0]).not.toContain(hint)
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
