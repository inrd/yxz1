# Libs

The standard [libs](language.md#libs), which every patch can use with [`useLib`](reference.md#uselib). Their code can be [read in the app](app.md#libs), and copied to make a lib of your own from it.

What is in them stays as it is, so that your patches keep their sound. Only new functions are added.

## `std_filters`

<!-- search: standard library, filter -->

Simple filters. In all of them, `x` is the signal. Where there is a frequency `hz`, it can be different for every sample, and is limited to the range from 0 to 0.49 times the sample rate.

### `lpf1`

<!-- search: lowpass, low-pass, LPF, one-pole, smoothing, cutoff -->

`lpf1(x, hz)`

A lowpass with 6 dB per octave.

```c
const filters = useLib('std_filters');
const cutoff = createParam(20, 20000, 1000, { mid: 640 });
out[0] = filters.lpf1(in[0], cutoff);
```

- At `hz`, the output is 3 dB quieter than the input, exactly so at any sample rate.
- If `hz` is 0, the output stays where it is.

### `hpf1`

<!-- search: highpass, high-pass, HPF, one-pole, cutoff -->

`hpf1(x, hz)`

A highpass with 6 dB per octave.

```c
// Splits the input: lows on the left, highs on the right.
const filters = useLib('std_filters');
out[0] = filters.lpf1(in[0], 500);
out[1] = filters.hpf1(in[0], 500);
```

- At `hz`, the output is 3 dB quieter than the input, exactly so at any sample rate.
- It is what [`lpf1`](#lpf1) with the same `hz` takes away, so both together give the input again.

### `allpass`

<!-- search: all-pass, phase, phaser, first-order -->

`allpass(x, hz)`

Turns the phase and keeps the level.

```c
// A phaser: the more stages, the more notches.
const filters = useLib('std_filters');
const osc = useLib('std_osc');
const hz = 800 + 600 * osc.sine(0.3);
let y = in[0];
for (let i = 0; i < 4; i++) y = filters.allpass(y, hz);
out[0] = (in[0] + y) * 0.5;
```

- The phase turns by -90 degrees at `hz`, exactly so at any sample rate. Far below, it hardly turns, and far above by nearly -180 degrees.
- The level is only the same for each frequency while `hz` stands still.

### `svf`

<!-- search: state variable, SVF, resonance, resonant, Q, lowpass, low-pass, LPF, highpass, high-pass, HPF, bandpass, band-pass, notch, band-reject, peak, all-pass, sweep, wah, two-pole, saturation -->

`svf(x, hz, { resonance, drive })`

A resonant filter with six outputs.

```c
// A menu for the output, and an LFO that sweeps the frequency.
const filters = useLib('std_filters');
const osc = useLib('std_osc');
const type = createParam({ choices: ['low', 'high', 'band', 'notch', 'peak', 'allpass'] });
const resonance = createParam(0, 1, 0.7);
const hz = 1000 * pow(4, osc.sine(0.2));
out[0] = filters.svf(in[0], hz, { resonance })[type] * 0.3;
```

- The result is an [object](language.md#objects). `low` and `high` fall by 12 dB per octave, and `band` by 6 dB on both sides. `notch` takes `hz` out, `peak` is `low - high`, and `allpass` keeps the level and turns the phase, by -180 degrees at `hz`.
- `resonance` goes from 0 to 1, and is limited to 0.995, where the filter rings for long. If it is left out, it is 0.
- For a filter given as Q, `resonance` is `1 - 1 / (2 * Q)`. 0 is a Q of 0.5, 0.95 is 10, and the limit is 100. At 0.293, a Q of 0.707, `low` and `high` are as flat as they can be, and 3 dB quieter at `hz`.
- At `hz`, `low`, `high` and `band` are all Q times as loud as the input. That is 20 dB louder at 0.95, so turn the output down. `band * (2 - 2 * resonance)` has a peak of 0 dB.
- `drive` saturates the resonance with [`tanh`](reference.md#tanh). The higher it is, the more the filter holds back what is loud around `hz`, while quiet signals pass as they are. If it is left out or 0, the filter is linear.
- It stays stable however fast `hz` moves, so it is the one to modulate.

### `biquad`

<!-- search: EQ, equalizer, equaliser, parametric, RBJ, cookbook, peaking, peak, bell, shelf, low shelf, high shelf, bass, treble, tone, Butterworth, lowpass, highpass, bandpass, notch, Q, gain, dB -->

`biquad(x, hz, { type, q, gain })`

A filter for equalizing, with eight types.

```c
// An equalizer with three bands.
const { biquad } = useLib('std_filters');
const bass = createParam(-12, 12, 3);
const mid = createParam(-12, 12, -4);
const midHz = createParam(200, 5000, 800, { mid: 1000 });
const treble = createParam(-12, 12, 2);

let y = biquad(in[0], 120, { type: 'lowShelf', gain: bass });
y = biquad(y, midHz, { type: 'bell', q: 1.4, gain: mid });
out[0] = biquad(y, 6000, { type: 'highShelf', gain: treble });
```

- `type` is a [symbol](language.md#symbols), or a param with some of the types as its [choices](language.md#choices). `'low'` and `'high'` fall by 12 dB per octave. `'band'` is 0 dB at `hz` and falls by 6 dB per octave on both sides. `'notch'` takes `hz` out, and `'allpass'` only turns the phase, by -180 degrees at `hz`.
- `'bell'` changes the level around `hz` by `gain`. `'lowShelf'` does so below `hz` and `'highShelf'` above it, with half of the gain at `hz` itself.
- `gain` is in dB, from -100 to 100, and has no effect on the other types. If it is left out, it is 0.
- `q` goes from 0.1 to 100. The higher it is, the narrower are `'band'`, `'notch'` and `'bell'`. `'low'` and `'high'` are `q` times as loud as the input at `hz`. If it is left out, it is 0.707, with which these two and the shelves have no bump.
- The response is that of the Audio EQ Cookbook by Robert Bristow-Johnson. It stays stable however fast `hz`, `q` and `gain` move, as does [`svf`](#svf). Take that one for a drive, or for several outputs at once.

### `rawBiquad`

<!-- search: coefficients, direct form, difference equation, IIR, second-order, custom -->

`rawBiquad(x, { b0, b1, b2, a1, a2 })`

A filter from its five coefficients.

```c
// The lowpass of the Audio EQ Cookbook at 1000 Hz, with a Q of 2.
const { rawBiquad } = useLib('std_filters');
const w = hzToRadians(1000);
const alpha = sin(w) / (2 * 2);
const a0 = 1 + alpha;
const b1 = (1 - cos(w)) / a0;
const a1 = -2 * cos(w) / a0;
const a2 = (1 - alpha) / a0;
out[0] = rawBiquad(in[0], { b0: b1 / 2, b1, b2: b1 / 2, a1, a2 }) * 0.5;
```

- The output is `b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2`, where `x1` and `x2` are the last two inputs and `y1` and `y2` the last two outputs. Some designs have `a1` and `a2` with the opposite sign.
- Designs with an `a0` need all five divided by it.
- Nothing is limited. The output grows without end unless `a2` is below 1 and `abs(a1)` below `1 + a2`, and it can also do so if the coefficients change fast. [`biquad`](#biquad) has neither problem.

### `dcBlocker`

<!-- search: DC offset, constant, highpass, bias -->

`dcBlocker(x)`

Removes a constant offset.

```c
// Uneven distortion, which shifts the signal away from 0.
const filters = useLib('std_filters');
out[0] = filters.dcBlocker(tanh(in[0] * 4 + 0.5)) * 0.5;
```

- It is a highpass at 10 Hz with 6 dB per octave, at any sample rate.
- An offset that appears at once passes at first, and is down to 1% after about 75 ms.

## `std_osc`

<!-- search: standard library, oscillator, wave -->

Oscillators. They start with the patch, and `hz` can be different for every sample. If it is negative, they run backwards.

### `phasor`

<!-- search: ramp, sawtooth, saw, phase, LFO -->

`phasor(hz)`

Goes from 0 to 1, `hz` times per second.

```c
// Fades in twice per second.
const osc = useLib('std_osc');
out[0] = in[0] * osc.phasor(2);
```

- It starts at 0, and starts over before it gets to 1.
- As a sawtooth wave it has aliasing, which is heard at high frequencies.

### `sine`

<!-- search: sin, oscillator, LFO, vibrato, tremolo -->

`sine(hz)`

A sine wave from -1 to 1.

```c
// A tone with vibrato.
const osc = useLib('std_osc');
out[0] = osc.sine(440 + 6 * osc.sine(5)) * 0.3;
```

- It starts at 0, and goes up first.

### `table`

<!-- search: wavetable, oscillator, waveform -->

`table(wave, hz)`

Plays a table as one cycle of a wave.

```c
// A wave to draw with 16 sliders. It is silent at first.
const osc = useLib('std_osc');
const wave = createParamTable(16, -1, 1, 0);
out[0] = osc.table(wave, 110) * 0.3;
```

- `wave` is a [table](reference.md#createtable) of any length, or one [set by sliders](reference.md#createparamtable). It starts with the first item.
- Between two items it gives a value on a straight line, also from the last to the first one, unless the `ends` of the table are `'clamp'`.
- Waves with many harmonics have aliasing, which is heard at high frequencies.

## `std_random`

<!-- search: standard library, probability, chance, generative, stochastic -->

Chance for melodies, rhythms and sounds. It comes in two parts: a random number from 0 to 1, and functions that turn it into a choice.

- [`randomAt`](#randomat) gives a number that belongs to a step, so what follows from it repeats. [`randomTrig`](#randomtrig) gives a new one on each [trigger](language.md#triggers), so it goes on without repeating.
- [`pick`](#pick), [`pickOther`](#pickother) and [`walk`](#walk) take either of them as `random`. One number can also decide several things, such as a note and its level.
- What picks gives a position, counted from 0, for a [list](language.md#lists) or a [table](language.md#tables). For an even choice, multiply the number by the length: `notes[random * notes.length]`. For a table, round that down with [`floor`](reference.md#floor), because it [blends](language.md#positions) between two items.
- A trigger has to hold for one sample only, or there is another choice on each sample. [`gateTrig`](#gatetrig) makes one from a button or another gate.

### `randomAt`

<!-- search: seed, hash, repeatable, deterministic, loop, random by position -->

`randomAt(step, { seed })`

The random number of a step.

```c
// A random melody of 16 steps. Each seed gives another one.
const { randomAt } = useLib('std_random');
const { sine } = useLib('std_osc');
const seed = createParam(0, 100, 1, { step: 1 });
const step = wrap(floor(beats * 4), 0, 16);
const notes = [48, 51, 55, 58, 60, 63];
const note = notes[randomAt(step, { seed }) * notes.length];
out[0] = sine(noteToHz(note)) * 0.2;
```

- The same step and seed always give the same number, wherever playback starts.
- [Wrap](reference.md#wrap) the step to repeat a loop. Without that, the numbers repeat after 67108859 steps.
- If `seed` is left out, it is 0. Two calls with the same step and seed give the same number, so use another seed for something that should be independent.
- Fractions of `step` and `seed` are rounded down, and both can be negative.

### `randomTrig`

<!-- search: sample and hold, S&H, noise, random voltage, dice -->

`randomTrig(trig)`

A new random number on each trigger.

```c
// Another cutoff on every eighth note.
const { randomTrig } = useLib('std_random');
const { stepTrig } = useLib('std_seq');
const { svf } = useLib('std_filters');
const hz = 200 * pow(20, randomTrig(stepTrig(beats * 2)));
out[0] = svf(in[0], hz, { resonance: 0.8 }).low * 0.3;
```

- It keeps the number until the next trigger. Before the first one, it is 0.
- The numbers come from [`noise`](reference.md#noise), so they start over when the patch does, but not with Play.

### `pick`

<!-- search: weighted choice, weights, probability, wchoose, distribution, random choice -->

`pick(weights, random)`

Picks a position by weight.

```c
// Mostly the root, sometimes the fifth, and rarely the octave.
const { pick, randomTrig } = useLib('std_random');
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const random = randomTrig(stepTrig(beats * 4));
const note = [45, 52, 57][pick([6, 3, 1], random)];
out[0] = sine(noteToHz(note)) * 0.2;
```

- `weights` is a list, whose items can change at any time. They do not have to add up to 1: with `[6, 3, 1]`, the first position comes six times as often as the last.
- A weight of 0 or below is never picked. If there is no other, the position is 0.
- It has no memory, so the choice changes whenever `random` or a weight does.

### `pickOther`

<!-- search: no repeat, never twice, xrand, random choice, different -->

`pickOther(length, random, trig)`

Picks a position that is not the last one.

```c
// A random note on every eighth, but never the same one twice in a row.
const { pickOther, randomTrig } = useLib('std_random');
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const trig = stepTrig(beats * 2);
const notes = [57, 60, 62, 64, 67];
const note = notes[pickOther(notes.length, randomTrig(trig), trig)];
out[0] = sine(noteToHz(note)) * 0.2;
```

- All positions below `length` other than the last one are equally likely.
- It keeps the position until the next trigger. Before the first one, it is 0.
- Each choice depends on the one before. With [`randomAt`](#randomat), it therefore only repeats if it also starts at the same step.

### `shuffleAt`

<!-- search: shuffle, bag, permutation, order, urn, random order, deck -->

`shuffleAt(step, length, { seed })`

Every position once per round, in random order.

```c
// All eight notes of the scale in each bar, always in another order.
const { shuffleAt } = useLib('std_random');
const { sine } = useLib('std_osc');
const notes = [60, 62, 64, 65, 67, 69, 71, 72];
const note = notes[shuffleAt(beats * 2, notes.length)];
out[0] = sine(noteToHz(note)) * 0.2;
```

- A round is `length` steps long. The order is always the same for the same round and seed, wherever playback starts.
- To repeat a number of rounds, wrap the step. `wrap(step, 0, length)` repeats a single one.
- The last position of a round can also be the first of the next one.
- `length` has to be [known while compiling](language.md#the-number-of-passes), and the time it takes when the step changes grows with it.
- If `seed` is left out, it is 0.

### `walk`

<!-- search: random walk, brownian, drunk, drift, wander, pbrown -->

`walk(random, trig, { low, high, step })`

A value that wanders between two limits.

```c
// A melody that wanders up and down the scale.
const { randomTrig, walk } = useLib('std_random');
const { stepTrig } = useLib('std_seq');
const { SCALES, stepToNote } = useLib('std_scales');
const { sine } = useLib('std_osc');
const trig = stepTrig(beats * 4);
const place = walk(randomTrig(trig), trig, { low: 0, high: 14, step: 2 });
const note = stepToNote(place, { root: 48, scale: SCALES.minorPentatonic });
out[0] = sine(noteToHz(note)) * 0.2;
```

- On each trigger, it moves up or down by any amount up to `step`. At the limits, it turns back.
- It starts in the middle, and keeps its value between the triggers.
- The value has fractions. For a position in a table, round it down with [`floor`](reference.md#floor).
- When the limits move, the value moves with them, so it is always between them.

## `std_scales`

<!-- search: standard library, music, key, mode, notes, melody, chord -->

Musical scales, for melodies from noise, an LFO or a knob, and names for the notes. All notes are numbers, for [`noteToHz`](reference.md#notetohz).

### `quantize`

<!-- search: quantizer, scale, key, tune, snap, round, conform, melody -->

`quantize(note, { root, scale })`

Moves a note to the nearest one of a scale.

```c
// A slow sweep up and down two octaves of A minor.
const scales = useLib('std_scales');
const osc = useLib('std_osc');
const note = scales.quantize(69 + 12 * osc.sine(0.1), { root: 9, scale: scales.SCALES.minor });
out[0] = osc.sine(noteToHz(note)) * 0.2;
```

- `root` is the note on which the scale starts. 0 is C, 2 is D and 9 is A, and any other note of the same name gives the same result. If it is left out, it is 0.
- `scale` is one of [`SCALES`](#scales), or a list of your own.
- Halfway between two notes of the scale, it takes the lower one. In C major, 61 becomes 60.
- Fractions are not kept, so the result is always a note of the scale. For detuning, add it to the result.

### `stepToNote`

<!-- search: degree, scale, melody, sequence, arpeggio, chord, interval -->

`stepToNote(step, { root, scale })`

Counts the notes of a scale up from the root.

```c
// Goes up two octaves of D minor pentatonic, again and again.
const scales = useLib('std_scales');
const osc = useLib('std_osc');
const step = osc.phasor(0.5) * 10;
const note = scales.stepToNote(step, { root: 50, scale: scales.SCALES.minorPentatonic });
out[0] = osc.sine(noteToHz(note)) * 0.2;
```

- Step 0 is the root itself. In a major scale, which has seven notes, step 7 is the root an octave higher, and step -1 is the note right below the root.
- `root` is a note number here, so 48 starts an octave lower than 60. If it is left out, it is 0, which is far below what can be heard.
- `scale` is one of [`SCALES`](#scales), or a list of your own.
- Fractions round down, so each step gets an equal share of a random or a sweeping `step`. With [`quantize`](#quantize), notes next to a wide gap get more.
- Steps 0, 2 and 4 of a scale with seven notes are a chord. Added to another step, they give the chord on that one.

### `SCALES`

<!-- search: major, minor, chromatic, harmonic, mode, dorian, phrygian, lydian, mixolydian, locrian, pentatonic, blues, whole tone, hexatonic, kung, hira-joshi, ritsu, raga, mela, maqam, hijaz, gnossiennes -->

`SCALES.major`

An object with the notes of each scale.

```c
// Picks the scale with a menu, and the note with a knob.
const scales = useLib('std_scales');
const osc = useLib('std_osc');
const name = createParam({ choices: ['major', 'minor', 'blues', 'hiraJoshi'] });
const step = createParam(0, 14, 0, { step: 1 });
const note = scales.stepToNote(step, { root: 60, scale: scales.SCALES[name] });
out[0] = osc.sine(noteToHz(note)) * 0.2;
```

- The usual ones: `chromatic`, `major`, `minor`, `harmonicMajor` and `harmonicMinor`.
- The other modes: `dorian`, `phrygian`, `lydian`, `mixolydian` and `locrian`.
- With fewer notes: `majorPentatonic`, `minorPentatonic`, `blues` and `wholeTone`.
- Less common ones: `pyramidHexatonic`, `kung`, `hiraJoshi`, `ritsu`, `melaCitrambari`, `ragaBilwadala`, `maqamHijaz` and `gnossiennes`.
- A scale of your own is a list with the semitones of its notes above the root, going up from 0 and below 12, as in `[0, 3, 5, 7, 10]`. `[0, 4, 7]` only leaves the notes of a major chord.
- To [pick](language.md#picking-objects-and-lists) between scales of your own while the patch plays, fill the shorter ones up with 12, so that all have the same length. Those in `SCALES` are filled up to 12 items in this way.

### `NOTES`

<!-- search: note names, note numbers, pitch, MIDI, sharp, flat, middle C, c4, a4 -->

`NOTES.a3`

An object with the numbers of the notes.

```c
// An arpeggio in C minor, one note after the other.
const { NOTES } = useLib('std_scales');
const { phasor, sine } = useLib('std_osc');
const { c4, eb4, g4, bb4 } = NOTES;
const notes = [c4, eb4, g4, bb4];
const note = notes[phasor(1.5) * notes.length];
out[0] = sine(noteToHz(note)) * 0.2;
```

- They go from `c0`, which is 12, to `g9`, which is 127. The middle C is `c4`, which is 60, and `a4` is the A at 440 Hz. A new octave starts with each C.
- An `s` makes a note sharp and a `b` makes it flat, so `cs4` and `db4` are both 61.
- They are [constant expressions](language.md#constant-expressions), so they can also be the range of a knob, as in `createParam(NOTES.c2, NOTES.c5, NOTES.a3, { step: 1 })`, or the items of a [table](reference.md#createtable).
- They can be the `root` of [`quantize`](#quantize) and [`stepToNote`](#steptonote) too.

## `std_seq`

<!-- search: standard library, sequencer, sequencing, rhythm, composing -->

Triggers for sequences. A [trigger](language.md#triggers) is 1 for a single sample, and 0 otherwise. It can restart a [timer](reference.md#createtimer), or be the condition of an [`if`](reference.md#if).

- Triggers are conditions, so they need no functions to [combine](language.md#combining-conditions) them: `a || b` merges two, and `a && !mute` leaves some out.
- For a timer, triggers on neighboring samples count as one, because the condition does not stop holding in between.
- Call these functions outside of an `if`, and use the result in it. In a branch that does not run, their [memory stands still](language.md#memory-and-branches), so they miss what happens in the meantime.

### `stepTrig`

<!-- search: new step, trigger, clock, metronome, pulse, beat, bar, sixteenth, note on -->

`stepTrig(time)`

A trigger at the start of each step.

```c
// A short tone on every beat, and a higher one at the start of each bar.
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const beat = createTimer();
beat.restart(stepTrig(beats));
const bar = createTimer();
bar.restart(stepTrig(beats / 4));
const hz = bar.read() < beatsToSamples(1) ? 1760 : 880;
out[0] = sine(hz) * (beat.read() < msToSamples(30)) * 0.2;
```

- `time` counts the steps, and a new one starts whenever it goes past a whole number. `beats * 4` gives four steps per [beat](language.md#beats), and `beats / 4` one per bar of four beats.
- While the time stands still, there are no triggers. If it starts from 0, the first one comes as soon as it moves.
- A patch that starts in the middle of a step waits for the next one.
- A time that jumps back gives no trigger, unless it lands exactly on a whole number. To repeat a pattern, pass on the time as it is, and [wrap](reference.md#wrap) only the number of the step.

### `gateTrig`

<!-- search: rise, rising edge, gate to trigger, edge detector, one-shot, button, threshold -->

`gateTrig(gate)`

A trigger whenever a gate opens.

```c
// Each press of the button takes another random note.
const { gateTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const next = createButton();
const note = createZbuf(60);
if (gateTrig(next)) note.write(60 + 12 * noise());
out[0] = sine(noteToHz(note.read())) * 0.2;
```

- `gate` is any [condition](language.md#conditions). The trigger comes on the first sample in which it holds, and the next one only after it has stopped holding.
- A gate that is open from the start gives a trigger at once.
- For when a gate closes, invert it: `gateTrig(!gate)`. This also gives a trigger at the start if the gate is closed then.
- A timer needs no `gateTrig`, because its `restart` only reacts when the condition begins to hold.
