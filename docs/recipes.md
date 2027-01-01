# Recipes

Complete patches to start from, which can be used as they are. The text below each one says how it works and what to change, and the page about the [language](language.md) explains the rest.

## Filters

### Lowpass

<!-- search: low-pass, one-pole, filter, LPF, cutoff, smoothing, RC -->

This filter lets low frequencies pass and turns down those above the cutoff:

```c
const cutoff = createParam(20, 20000, 1000, { mid: 640 });
const z = createZbuf();

const w = hzToRadians(cutoff);
const g = w / (1 + w);

const y = z.read() + g * (in[0] - z.read());
z.write(y);
out[0] = y;
```

- `z` holds the previous output, so this is a filter with [feedback](language.md#feedback). Each sample, the output moves from there towards the input, by the fraction `g` of the distance. Slow changes of the input are followed, while fast ones are over before the output gets far.
- `w` is the cutoff in [radians per sample](language.md#frequencies). From it, `g` becomes a fraction between 0 and 1: close to 0 for a low cutoff, where the output moves slowly, and larger for a higher one.
- Because `g` is always below 1, the output never moves past the input, so this feedback cannot grow.

At the cutoff, the output is about 3 dB quieter than the input, and above it the level falls by about 6 dB per octave. This is called a one-pole filter. Close to half the sample rate the curve deviates from this: with the cutoff at 20000 and a sample rate of 48000, the output is 4.7 dB quieter there, and higher frequencies fall off less.

`w / (1 + w)` is a simple stand-in for `1 - exp(-w)`. With that, the distance shrinks exactly as fast as in the electronic circuit that this filter imitates, for which [`exp`](reference.md#exp) is the natural curve. For low cutoffs, the two are almost the same. The higher the cutoff, the more `1 - exp(-w)` lets through: in the case above, the output is only 1.2 dB quieter at the cutoff.

To filter both channels, make the filter a [function](language.md#your-own-functions).

### Highpass

<!-- search: high-pass, low cut, filter, HPF, cutoff, DC, DC blocker, rumble -->

This filter turns down the frequencies below the cutoff:

```c
const cutoff = createParam(20, 20000, 200, { mid: 640 });
const z = createZbuf();

const low = lerp(z.read(), in[0], 1 - exp(-hzToRadians(cutoff)));
z.write(low);
out[0] = in[0] - low;
```

`low` is a [lowpass](#lowpass), with the more exact formula. Without it, only the high frequencies are left of the input. With a low cutoff, such as 20, this removes a constant offset and hardly changes the sound.

### Steep lowpass

<!-- search: low-pass, series, cascade, slope, four-pole, filter -->

Four filters in a row, which turn down what is above the cutoff four times as steeply:

```c
fn lowpass(x, cutoff) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(y);
  return y;
}

const cutoff = createParam(50, 5000, 800, { mid: 500 });
let y = in[0];
for (let i = 0; i < 4; i++) y = lowpass(y, cutoff);
out[0] = y;
```

Each pass of the [loop](language.md#loops) goes on with the result of the one before it, so the [lowpasses](#lowpass) are in series. Change the 4 to have more or fewer of them. Each one also takes its own 3 dB at the cutoff, which adds up to about 12 dB here. [`lpf4`](libs.md#lpf4) of the standard libs is as steep, but takes only 3 dB at the cutoff and hardly anything below.

### Resonant filter

<!-- search: resonance, Q, state variable, SVF, lowpass, highpass, bandpass, band-pass, sweep, wah, two-pole -->

A lowpass that can stress the frequencies around its cutoff, with a highpass and a bandpass from the same few lines:

```c
const cutoff = createParam(20, 10000, 1000, { mid: 450 });
const resonance = createParam(0.5, 10, 4, { mid: 2.2 });
const a = createZbuf();
const b = createZbuf();

const w = hzToRadians(cutoff) / 2;
const g = sin(w) / cos(w);
const high = (in[0] - (1 / resonance + g) * a.read() - b.read()) / (1 + g * (g + 1 / resonance));
const band = a.read() + g * high;
const low = b.read() + g * band;
a.write(band + g * high);
b.write(low + g * band);
out[0] = low * 0.3;
```

- `low` falls twice as steeply as the simple [lowpass](#lowpass). Use `high` or `band` in its place for the other two.
- `resonance` is the factor by which the filter changes the level at the cutoff. At 0.7 it does not stand out, and the higher it is, the longer the filter rings. The output can get that much louder than the input, which is why there is a factor of 0.3 at the end.
- The cutoff has to stay below half the [sample rate](reference.md#samplerate).
- To use such a filter without writing it out, take [`svf`](libs.md#svf) from the standard libs. It also has a notch and a drive, and takes the resonance from 0 to 1.

### Bank of resonators

<!-- search: filter bank, parallel, modal, ring, bandpass, band-pass -->

Four filters side by side, which ring at frequencies of their own:

```c
fn resonator(x, hz) {
  const last = createZbuf();
  const before = createZbuf();
  const ring = 0.999;
  const w = hzToRadians(hz);
  const y = x * (1 - ring) * sin(w) + 2 * ring * cos(w) * last.read() - ring * ring * before.read();
  before.write(last.read());
  last.write(y);
  return y;
}

const freqs = [220, 410, 660, 930];
let sum = 0;
for (const hz of freqs) {
  sum += resonator(in[0], hz);
}
out[0] = sum / freqs.length;
```

- Every filter gets the input, and their results are added up. Each pass of the loop has [a filter of its own](language.md#memory-of-a-pass).
- `freqs` can have any number of items.
- `ring` is the part of the sound that is left after each sample. The closer it is to 1, the longer the filters ring. It has to stay below 1.
- For the resonances of wood, metal, glass, a bell or a drumhead, there is [`modes`](libs.md#modes), and [`strike`](libs.md#strike) plays them from a trigger.
- With a level and a width for each filter, such a bank can sing vowels, as in the [formant filter](#formant-filter).

### Formant filter

<!-- search: vowel, voice, vocal, talk box, talking, speech, choir, sing, morph, filter bank, parallel, bandpass, band-pass -->

A saw that sings vowels. A knob moves from a over e, i and o to u:

```c
const { hpf1, svf } = useLib('std_filters');
const { saw } = useLib('std_osc');
const note = createParam(33, 69, 45, { step: 1 });
const vowel = createParam(0, 4, 0);

const vowels = [
  { hz: [650, 1080, 2650], db: [0, -6, -7], width: [80, 90, 120] }, // a
  { hz: [400, 1700, 2600], db: [0, -14, -12], width: [70, 80, 100] }, // e
  { hz: [290, 1870, 2800], db: [0, -15, -18], width: [40, 90, 100] }, // i
  { hz: [400, 800, 2600], db: [0, -10, -12], width: [70, 80, 100] }, // o
  { hz: [350, 600, 2700], db: [0, -20, -17], width: [40, 60, 100] }, // u
];
const position = smooth(vowel, msToSamples(100));
const from = vowels[floor(position)];
const to = vowels[floor(position) + 1];
const t = fract(position);

const source = hpf1(saw(noteToHz(note)), 3000) * 10;
let sum = 0;
for (let i = 0; i < 3; i++) {
  const hz = lerp(from.hz[i], to.hz[i], t);
  const width = lerp(from.width[i], to.width[i], t);
  const level = dbToGain(lerp(from.db[i], to.db[i], t));
  const resonance = 1 - width / (2 * hz);
  sum += svf(source, hz, { resonance }).band * (2 - 2 * resonance) * level;
}
out[0] = sum * 0.5;
```

- A vowel is recognized by its formants, the frequencies that the mouth and the throat stress whatever the note is. Each row of `vowels` has three of them, typical of a tenor, with their levels in decibels and their widths in Hz.
- Each formant is the bandpass of an [`svf`](libs.md#svf), and like in the [bank of resonators](#bank-of-resonators), all of them get the same source and are added up. The narrower a formant is for its frequency, the higher the `resonance`. The factor `2 - 2 * resonance` makes up for the level that this adds, so that `db` alone sets how loud a formant is.
- `vowel` can stop anywhere between two vowels, where [`lerp`](reference.md#lerp) blends their numbers. The formants then move, as in a mouth that changes its shape, instead of one sound fading into another. For a voice that moves by itself, let an LFO take the place of the knob, as in `const position = 2 + 2 * sine(0.2)`, with `sine` from the same lib as `saw`.
- To put the input through the filter, write `const source = in[0];`, and remove `note` and the names from the libs that are not used any more. Sounds with many overtones, such as chords of a synth, noise or drums, show the vowels best.
- The overtones of a saw get quieter the higher they are. [`hpf1`](libs.md#hpf1) evens this out up to about 3000 Hz, or the upper formants would be too quiet.
- The vowels are a matter of taste, so try other numbers. All frequencies times 1.2 sound like a smaller person. For another vowel, add a row and raise the maximum of `vowel`.

### Chain of springs

<!-- search: physical model, modal, waves, string, vibration, resonators, bell, neighbor -->

Eight weights in a row, held together by springs. The input moves one end of the chain, and the waves run back and forth through it:

```c
const hz = createParam(50, 5000, 800, { mid: 800 });
const decay = createParam(0.1, 10, 2, { mid: 2 });
const heights = createZbufs(8);
const speeds = createZbufs(8);

const stiffness = pow(hzToRadians(hz), 2);
const friction = pow(0.001, 2 / secToSamples(decay));
for (let i = 0; i < heights.length; i++) {
  const height = heights[i].read();
  const left = i > 0 ? heights[i - 1].read() : in[0] * 0.3;
  const right = i < heights.length - 1 ? heights[i + 1].read() : 0;
  const speed = speeds[i].read() * friction + (left + right - 2 * height) * stiffness;
  speeds[i].write(speed);
  heights[i].write(height + speed);
}
out[0] = tanh(heights[0].read());
out[1] = tanh(heights[7].read());
```

- Each weight is pulled toward its neighbors. So each pass of the loop reads the [zbufs](language.md#lists-of-zbufs-and-delays) of the passes before and after it.
- `hz` sets how fast the waves are, and `decay` is the time in seconds in which they fade by 60 dB. Short clicks show both best.
- The left output is the first weight, and the right one the last.
- The chain rings at eight frequencies, and gets very loud if the input stays on one of them. [`tanh`](reference.md#tanh) limits this.
- `hz` has to stay below about a sixth of the [sample rate](reference.md#samplerate), or the chain blows up.

## Oscillators

### Sine

<!-- search: sine wave, synth, tone, waveform, oscillator -->

The purest tone, which has no overtones. The patch makes it on its own, without using the input:

```c
const frequency = createParam(20, 2000, 220, { mid: 200 });
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(frequency)));
out[0] = sin(2 * pi * phase.read()) * 0.3;
```

- `phase` tells how much of the current period is over, from 0 to 1. Each sample, it moves on by [`hzToPhase(frequency)`](reference.md#hztophase), the part of a period that a sample takes.
- [`fract`](reference.md#fract) gives what is after the decimal point. It takes `phase` back to the start when a period is complete.
- [`sin`](reference.md#sin) takes an angle in radians, so `2 * pi` turns one period of the phase into a full turn.

### Triangle

<!-- search: triangle wave, synth, phasor, waveform, oscillator -->

A triangle wave with clipped peaks:

```c
const frequency = createParam(20, 2000, 220, { mid: 200 });
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(frequency)));

const triangle = 1 - 4 * abs(phase.read() - 0.5);
out[0] = clamp(triangle, -0.5, 0.5) * 0.3;
```

- `phase` is the same as for the [sine](#sine).
- `abs(phase.read() - 0.5)` is the distance to the middle of the period, which falls from 0.5 to 0 and rises again. The rest of the line turns it into a wave from -1 to 1.
- `clamp(triangle, -0.5, 0.5)` cuts off what is above 0.5 or below -0.5. Use `triangle` itself to keep the peaks.
- It has a little aliasing at high frequencies. [`triangle`](libs.md#triangle) of the standard libs has much less.

### Square and saw

<!-- search: square wave, pulse width, PWM, sawtooth, synth, waveform, oscillator -->

A square wave with adjustable width:

```c
const frequency = createParam(20, 2000, 220, { mid: 200 });
const width = createParam(0.05, 0.95, 0.5);
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(frequency)));
out[0] = (phase.read() < width ? 1 : -1) * 0.2;
```

`phase` is the same as for the [sine](#sine). The wave is at 1 until `phase` reaches `width`, and at -1 for the rest of the period. `phase.read() * 2 - 1` in the place of the parentheses makes a saw, which rises from -1 to 1. Both have aliasing at high frequencies. [`pulse`](libs.md#pulse) and [`saw`](libs.md#saw) of the standard libs have much less.

### Wavetable

<!-- search: wave table, harmonics, additive, morph, waveform, synth, oscillator, lookup -->

Two waves with different numbers of harmonics, computed in advance, and a knob that goes from one to the other:

```c
const frequency = createParam(20, 1000, 110, { mid: 140 });
const bright = createParam(0, 1, 0.5);

fn harmonics(i, count) {
  let sum = 0;
  for (let k = 1; k <= count; k++) sum += sin(2 * pi * i * k / 512) / k;
  return sum;
}
const dark = createTable(512, fn(i) => harmonics(i, 2));
const full = createTable(512, fn(i) => harmonics(i, 16));

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(frequency)));
const position = phase.read() * 512;
out[0] = lerp(dark.read(position), full.read(position), bright) * 0.15;
```

- Each [table](language.md#computed-tables) holds one period of a wave. `phase` is that of the [sine](#sine), and leads through it once per period.
- However many harmonics a wave has, it only takes one `read` to play, while computing 16 sines for each sample would take many times longer.
- The highest harmonic has to stay below half the [sample rate](reference.md#samplerate), or it comes back as a wrong tone. With 16 of them, the frequency can go up to about 1300 Hz.
- Any other shape works too. For its first item to follow smoothly after the last one, the wave has to repeat after 512 items.
- To go through more than two waves, compute them as a [list of tables](language.md#lists-of-tables).

### Folded FM

<!-- search: complex oscillator, wavefolder, wavefold, fold, frequency modulation, West Coast, timbre, drone, bias, synth -->

A tone with a rich timbre from only two sine waves. One modulates the other, and the result is folded:

```c
const { fm } = useLib('std_osc');
const { wavefold } = useLib('std_shapers');
const note = createParam(24, 84, 45, { step: 1 });
const ratio = createParam(0.5, 8, 2, { step: 0.5 });
const depth = createParam(0, 4, 0.6);
const drive = createParam(0, 24, 10);
const bias = createParam(0, 1, 0.2);

let y = 0;
oversample (4) {
  y = wavefold(fm(noteToHz(note), { ratio, depth }), { drive, bias });
}
out[0] = y * 0.3;
```

- [`fm`](libs.md#fm) makes the first overtones, which `ratio` places and `depth` makes louder. [`wavefold`](libs.md#wavefold) then adds more of them the higher `drive` is, so even with a `depth` of 0, the sound can be bright.
- `bias` adds even harmonics, which make the sound fuller.
- For a sound that moves, let something slow change the drive, such as `drive + 4 * sine(0.2)`, with `sine` from the same lib as `fm`.
- It sounds all the time. For notes, multiply it with an envelope, as in the [plucked sound](#plucked-sound), and `drive` too, so that each note starts bright.
- Folding makes many overtones, so it needs [`oversample`](reference.md#oversample) around it.
- The machine [`Complex`](machines.md#complex) goes further: its second oscillator has several waves, can stay at a fixed frequency, and moves the level and the folding as well.

### Plucked folded FM

<!-- search: lowpass gate, LPG, vactrol, pluck, woody, percussion, complex oscillator, wavefolder, West Coast, euclidean, generative, melody -->

The sound of [folded FM](#folded-fm), plucked by a [lowpass gate](libs.md#lowpassgate). An even rhythm triggers it, and each hit has its own note and strength:

```c
const { lowpassGate } = useLib('std_filters');
const { fm } = useLib('std_osc');
const { randomAt } = useLib('std_random');
const { euclid, hold, stepTrig } = useLib('std_seq');
const { wavefold } = useLib('std_shapers');
const hits = createParam(1, 16, 7, { step: 1 });
const ratio = createParam(0.5, 8, 1.5, { step: 0.5 });
const depth = createParam(0, 4, 0.8);
const drive = createParam(0, 24, 12);
const decayMs = createParam(50, 4000, 1200, { mid: 600 });

const time = beats * 4;
const step = floor(time);
const trig = stepTrig(time) && euclid(step, hits, 16);
const notes = [45, 48, 52, 55, 57, 60, 64, 67];
const note = hold(notes[randomAt(wrap(step, 0, 32)) * 8], trig);
const strength = 0.3 + 0.7 * randomAt(wrap(step, 0, 16) + 100);

let y = 0;
oversample (4) {
  y = wavefold(fm(noteToHz(note), { ratio, depth }), { drive, bias: 0.2 });
}
out[0] = lowpassGate(y, trig * strength, { decay: msToSamples(decayMs) }) * 0.4;
```

- The tone sounds all the time. The gate opens on each trigger and closes by itself, so it needs no envelope. The overtones fade before the rest, which makes it sound like wood or a string.
- `trig * strength` is a trigger with a level. Weak ones are not only quieter, but also darker.
- [`hold`](libs.md#hold) keeps the note until the next hit, so that it does not change while the last one still rings.
- [`euclid`](libs.md#euclid) spreads the `hits` over a bar. The notes repeat after two bars, because [`randomAt`](libs.md#randomat) gives the same numbers again.
- With a `ratio` between two whole numbers, such as 1.5, the overtones are those of a note an octave lower, which makes it hollow, like a drum. With a whole number, it is closer to a string.
- For a shorter, drier sound, turn `decayMs` down. For a brighter one, take `mode: 'level'`, which leaves the filter out.

## Noise

### Pink noise

<!-- search: coloured noise, colored noise, 1/f, white noise, hiss, rain, surf, filter bank -->

[`noise`](reference.md#noise) is white noise: each octave has twice the frequencies of the one below, and is twice as loud, so it sounds bright. Pink noise is equally loud in every octave, which sounds even, like rain or surf. [`pink`](libs.md#pink) gives it in a single call, and this is how it can be made:

```c
const level = createParam(-60, 0, -24);

let pink = 0;
for (let i = 0; i < 10; i++) {
  const hz = 20000 / pow(2, i);
  const z = createZbuf();
  const band = lerp(z.read(), noise(), 1 - exp(-hzToRadians(hz)));
  z.write(band);
  pink += band * sqrt(samplerate / hz);
}
out[0] = pink * 0.3 * dbToGain(level);
```

- Each pass filters a noise of its own with a [lowpass](#lowpass), one octave lower each time, from 20000 Hz down to 39 Hz. Lower ones let through less, and the factor makes up for that, so each adds as much as the others to the octaves below its cutoff.
- Together, the octaves from 63 Hz to 16 kHz are equally loud within 1 dB. Below 39 Hz the noise stays white, which is too low to matter.
- `samplerate` in the factor keeps the level the same at any sample rate, where white noise spreads the same power over more frequencies. The RMS level is that of `level`, in dB, and the peaks are about 13 dB louder.
- Fewer passes, or a factor that grows faster with the octave, make a darker noise.

### Hi-hat

<!-- search: drum, cymbal, percussion, noise burst, snare, shaker -->

Noise between about 6 and 12 kHz, in short bursts:

```c
const { stepTrig } = useLib('std_seq');

fn lowpass(x, hz) {
  const z = createZbuf();
  const y = lerp(z.read(), x, 1 - exp(-hzToRadians(hz)));
  z.write(y);
  return y;
}

const decayMs = createParam(10, 300, 40, { mid: 60 });

const timer = createTimer();
timer.restart(stepTrig(beats * 4));

const hiss = noise();
const metal = lowpass(hiss - lowpass(hiss, 6000), 12000);
out[0] = metal * exp(-timer.read() / msToSamples(decayMs)) * 0.5;
```

- What is left after taking away a [lowpass](#lowpass) at 6000 Hz is a [highpass](#highpass). The second lowpass takes away some of the very high frequencies. Each call of `lowpass` is a filter of [its own](language.md#memory-of-a-function).
- The [clock](#clock) triggers four times per beat, and the level then [decays](#exponential-decay) quickly. A `decayMs` of 200 or more sounds like an open hi-hat.
- With lower cutoffs, such as 1000 and 4000 Hz, and a longer decay, it gets closer to a snare without its body.

## Level and pitch

### Decibels and notes

<!-- search: dB, gain, volume, level, loudness, MIDI, pitch, semitones, octaves, log10 -->

Loudness and pitch are heard in ratios: twice the level is always the same step up, whether it starts from a quiet sound or a loud one. Decibels and note numbers count such steps, and [`dbToGain`](reference.md#dbtogain) and [`noteToHz`](reference.md#notetohz) turn them into the factors and frequencies that a patch computes with:

```c
// A sine wave with its pitch in semitones and its level in decibels.
const note = createParam(24, 96, 57, { step: 1 });
const db = createParam(-60, 0, -12);

const gain = smooth(dbToGain(db), msToSamples(20));
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(note))));
out[0] = sin(2 * pi * phase.read()) * gain;
```

- About 6 dB double the level, and -6 dB halve it. A knob in dB turns the level up and down evenly over its whole travel, which a factor from 0 to 1 does not.
- The note numbers are those of MIDI, so 57 is the A below the middle C. Steps of 1 are semitones. Without `{ step: 1 }`, the knob glides between them.
- [`smooth`](reference.md#smooth) lets the level follow the knob within 20 ms, so that it does not crackle. The pitch can jump, because the phase goes on without a jump.
- [`gainToDb`](reference.md#gaintodb) gives the decibels of a factor, for example to compare a level with a threshold in dB.

### Tremolo

<!-- search: LFO, modulation, amplitude modulation, AM, volume, sync, tempo, free, rate, auto-pan, sweep -->

Lets the level of the input swing up and down, at a rate of its own or in time with the [tempo](app.md#tempo):

```c
const mode = createParam({ choices: ['free', 'sync'] });
const rate = createParam(0.1, 20, 5, { mid: 1.5 });
const note = createParam({ choices: ['bar', 'half', 'quarter', 'eighth', 'triplet', 'sixteenth'], default: 'eighth' });
const depth = createParam(0, 1, 0.5);

const LENGTHS = { bar: 4, half: 2, quarter: 1, eighth: 0.5, triplet: 1 / 3, sixteenth: 0.25 };
const own = createZbuf();
own.write(fract(own.read() + hzToPhase(rate)));
const phase = mode == 'sync' ? fract(beats / LENGTHS[note]) : own.read();

const swing = 0.5 - 0.5 * cos(2 * pi * phase);
out[0] = in[0] * smooth(1 - depth * swing, msToSamples(5));
```

- `swing` goes from 0 to 1 and back, once per period of `phase`. With a `depth` of 1, the sound gets all the way to silence.
- With `'free'`, there are `rate` swings per second. The phase is that of a [sine](#sine), only much slower. It goes on whether Play is on or off.
- With `'sync'`, each swing takes the length of `note`, in [beats](language.md#beats). The phase comes from the position, so the sound is loudest right on the beat. While Play is off, the swing stands still with the beats, and the level stays where it is.
- [`smooth`](reference.md#smooth) takes the edge off the jumps when the mode or the note changes, or the beats start over.

Anything else can swing in the same way, such as the cutoff of a filter or the balance between left and right. Take `phase` as it is, and use `swing` for that.

[`tremolo`](libs.md#tremolo) in `std_modulation` does this in one line, also in stereo.

### Saturation

<!-- search: distortion, overdrive, drive, soft clip, waveshaper, tube, tape, oversampling, aliasing -->

A signal that gets too loud for an amplifier or a tape is not cut off at once. Its peaks are pressed together, more so the louder they are. This adds overtones, which make the sound warmer or, with more of them, distorted. [`tanh`](reference.md#tanh) has the right shape for this:

```c
const driveDb = createParam(0, 40, 12);

let y = 0;
oversample (4) {
  y = tanh(in[0] * dbToGain(driveDb));
}
out[0] = y * 0.5;
```

With little drive, the signal stays on the middle part of the curve, which is almost straight, so it hardly changes. With more, its peaks reach the flat ends, and a sine wave gets closer and closer to a square wave. The level stays at about that of the factor at the end, here 0.5.

The overtones of high notes can be too high for the sample rate, and would come back as wrong notes. [`oversample`](reference.md#oversample) prevents this, by computing the curve 4 times per sample. It delays the sound by 32 samples, so to [mix](language.md#the-delay-of-oversampling) it with the input, do that inside too. Without `oversample`, the sound is rougher, takes less time to compute and has no delay.

[`clamp`](reference.md#clamp) limits a signal too, but with a sharp corner where it starts to. This sounds harsher.

[`std_shapers`](libs.md#std_shapers) has this curve as [`saturate`](libs.md#saturate), with a bias that adds even harmonics, next to other shapes. To distort the lows and the highs by different amounts, use [several bands](#multiband-saturation).

### Multiband saturation

<!-- search: multiband, crossover, bands, split, distortion, overdrive, drive, bass, exciter, low, mid, high -->

Saturates the lows, the mids and the highs by themselves:

```c
const { splitBands } = useLib('std_filters');
const { saturate } = useLib('std_shapers');

const lowDrive = createParam(0, 30, 6);
const midDrive = createParam(0, 30, 12);
const highDrive = createParam(0, 30, 3);
const lowSplit = createParam(50, 500, 200, { mid: 160 });
const highSplit = createParam(1000, 10000, 2500, { mid: 3000 });

const drives = [lowDrive, midDrive, highDrive];
const bands = splitBands(in[0], [lowSplit, highSplit]);

let y = 0;
oversample (4) {
  for (let i = 0; i < bands.length; i++) y += saturate(bands[i], { drive: drives[i] });
}
out[0] = y * 0.4;
```

- With a [single curve](#saturation) for everything, a loud bass presses all other sounds together with it. Here, each band only does this to itself, so the mids can be distorted while the bass stays clean.
- [`splitBands`](libs.md#splitbands) gives the bands as a [list](language.md#lists). Without the curves, they would add up to the level of the input again. The split is outside of [`oversample`](reference.md#oversample), because filters add no overtones.
- For more bands, add a frequency to the list in the call, and a drive to `drives`. The [loop](language.md#loops) goes through as many as there are.
- For stereo, [`splitStereo`](libs.md#splitstereo) gives each band with both sides.
- Each band stays from -1 to 1, so three of them can get up to 3 times as loud as a single one. The 0.4 at the end leaves some room for that. With much drive in all bands, a loud input can still clip.

Any other effect can take the place of `saturate`, such as a level or a [tremolo](#tremolo) for each band.

## Echo and chorus

### Echo

<!-- search: delay, feedback, repeats, sync, tempo, bpm, division, note length, quarter, eighth, sixteenth, dotted, triplet -->

Repeats the input in time with the [tempo](app.md#tempo), more quietly each time:

```c
const note = createParam({ choices: ['quarter', 'dotted', 'eighth', 'triplet', 'sixteenth'], default: 'dotted' });
const feedback = createParam(0, 0.95, 0.5);

// In beats. The longest one takes 1.5 seconds at the slowest tempo.
const LENGTHS = { quarter: 1, dotted: 0.75, eighth: 0.5, triplet: 1 / 3, sixteenth: 0.25 };
const echo = createDelay(secToSamples(1.5));

const time = smooth(beatsToSamples(LENGTHS[note]), msToSamples(200));
const delayed = echo.read(time);
echo.write(in[0] + delayed * feedback);
out[0] = (in[0] + delayed) * 0.5;
```

- What is written to the [delay](language.md#delays) is the input plus a part of what came out of it, so it goes round as in a [zbuf with feedback](language.md#feedback). Each echo is followed by a quieter one. The same care is needed: with `feedback` at 1 or above, the echoes would never fade.
- `note` [picks a length](language.md#picking-by-name) from the object, in [beats](language.md#lengths-in-beats). The dotted note and the triplet are eighth notes. For another length, add a member and a choice with the same name. Above one beat, it needs a longer delay, with 1.5 seconds for each beat.
- [`smooth`](reference.md#smooth) lets the time glide when the note or the tempo changes, which bends the pitch like a tape that changes its speed. Without it, the time jumps, which can click.
- The echo stays in time while Play is off too, because it needs only the tempo and not the beats.
- For a time that does not follow the tempo, use a param in milliseconds, with `msToSamples(ms)` in the place of `beatsToSamples(LENGTHS[note])`.
- For stereo, filters, or a time that changes without bending the pitch, there are the ready-made echoes of [`std_delays`](libs.md#std_delays).

### Ping-pong echo

<!-- search: delay, stereo, tap, left, right, sync, tempo -->

Four repeats, which alternate between left and right:

```c
// In beats. Four times the longest one takes 6 seconds at the slowest tempo.
const length = createParam(0.25, 1, 0.5, { step: 0.25 });
const tap = createDelay(secToSamples(6));
tap.write(in[0]);

const step = smooth(beatsToSamples(length), msToSamples(200));
out[0] = in[0] * 0.5 + tap.read(step) * 0.4 + tap.read(step * 3) * 0.2;
out[1] = in[0] * 0.5 + tap.read(step * 2) * 0.3 + tap.read(step * 4) * 0.1;
```

A single delay is read at four times. The factors behind them are the levels of the repeats. `length` is the time from one to the next, which follows the tempo as in the [echo](#echo).

For repeats that go on for longer, with a feedback and filters, there is [`pingPong`](libs.md#pingpong) in a standard lib.

### Spiral echo

<!-- search: frequency shifter, shift, delay, feedback, spiral, rising, falling, barber pole, metallic, dub, single sideband, tempo, sync -->

Each repeat is shifted a bit further up or down, so the echoes climb or fall as they fade:

```c
const { freqShift, hpf1, lpf1 } = useLib('std_filters');

const shift = createParam(-200, 200, 30);
const feedback = createParam(0, 0.95, 0.7);
// In beats. The longest one takes 1.5 seconds at the slowest tempo.
const length = createParam(0.25, 1, 0.5, { step: 0.25 });

const echo = createDelay(secToSamples(1.5));
const delayed = echo.read(smooth(beatsToSamples(length), msToSamples(200)));
const soft = lpf1(hpf1(in[0] + delayed * feedback, 40), 6000);
echo.write(tanh(freqShift(soft, smooth(shift, msToSamples(50)))));
out[0] = (in[0] + delayed) * 0.5;
```

- It is the [echo](#echo) with [`freqShift`](libs.md#freqshift) in the loop. The sound goes through it once per round, so with a `shift` of 30, the first repeat is 30 Hz higher, the second one 60 Hz and so on.
- A few Hz make the echoes drift slowly out of tune. With more, they soon sound like metal, because the harmonics no longer fit together. With a short `length` and a high `feedback`, the repeats merge into a sound that rises or falls without end.
- The two filters belong to the loop. The highpass takes away what is too low to be shifted cleanly, which could otherwise build up. The [lowpass](#lowpass) makes each repeat darker, and keeps the highs from coming back [mirrored](libs.md#freqshift).
- With a `shift` of 0, the repeats fall on the same frequencies and add up. [`tanh`](reference.md#tanh) holds that back, so the echo never gets louder than 1. It also rounds off a loud input a little, and hardly changes a quiet one.

For stereo, do the same for `in[1]` with a delay of its own and `-shift`, so that one side climbs while the other falls.

### Climbing echo

<!-- search: pitch shifter, pitch shift, transpose, octave, fifth, semitones, delay, feedback, shimmer, rising, falling, spiral, tempo, sync, stereo -->

Each repeat is a fifth higher than the one before, so the echoes climb in steps as they fade:

```c
const { pitchShift } = useLib('std_delays');
const { hpf1, lpf1 } = useLib('std_filters');

const semitones = createParam(-24, 24, 7, { step: 1 });
const feedback = createParam(0, 0.95, 0.6);
// In beats. The longest one takes 1.5 seconds at the slowest tempo.
const length = createParam(0.25, 1, 0.5, { step: 0.25 });

// The shifter is late by half of its window, so the delays are shorter by that.
const window = msToSamples(50);
const time = smooth(beatsToSamples(length), msToSamples(200)) - window / 2;
const lines = createDelays([secToSamples(1.5), secToSamples(1.5)]);
const wet = pitchShift([lines[0].read(time), lines[1].read(time)], semitones, { window });

for (let i = 0; i < 2; i++) {
  lines[i].write(lpf1(hpf1(in[i] + wet[i] * feedback, 100), 6000));
  out[i] = (in[i] + wet[i]) * 0.5;
}
```

- It is the [echo](#echo) in stereo, with [`pitchShift`](libs.md#pitchshift) in the loop. The sound goes through it once per round, so the second repeat is shifted twice, the third one three times and so on.
- With 12 semitones, the echoes climb in octaves, and with -12 they fall. A few hundredths of a semitone, without the `step` of the param, make them drift out of tune.
- The two filters belong to the loop, and keep what climbs or falls from ending as a hiss or a rumble.
- The [spiral echo](#spiral-echo) adds the same number of Hz in each round instead, so its repeats lose their harmony and soon sound like metal.

### Chorus

<!-- search: flanger, vibrato, LFO, modulation, detune -->

Mixes the input with a copy whose delay swings back and forth, so that the two are always slightly out of tune:

```c
const rate = createParam(0.1, 5, 0.8);
const depth = createParam(0, 10, 2);
const voice = createDelay(msToSamples(25));
voice.write(in[0]);

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(rate)));
const ms = 15 + depth * sin(2 * pi * phase.read());
out[0] = (in[0] + voice.read(msToSamples(ms))) * 0.5;
```

A slow [sine](#sine) changes the time of the delay, which also [changes the pitch](language.md#changing-times). `rate` is how often it swings per second, and `depth` how far, in milliseconds to either side of 15.

For stereo, there is [`chorus`](libs.md#chorus) in `std_modulation`, next to a [`flanger`](libs.md#flanger) and a [`phaser`](libs.md#phaser).

### Reverb

<!-- search: room, hall, space, feedback delay network, FDN, diffusion, tail -->

Eight delays that feed each other, so that the echoes soon get too dense to hear them one by one:

```c
const decay = createParam(0.2, 10, 2, { mid: 1.5 });
const mix = createParam(0, 1, 0.3);
const lines = createDelays([1031, 1327, 1523, 1801, 2039, 2203, 2411, 2713]);

let sum = 0;
for (const line of lines) sum += line.read(line.length);

out[0] = in[0] * (1 - mix);
out[1] = in[1] * (1 - mix);
for (let i = 0; i < lines.length; i++) {
  const side = wrap(i, 0, 2);
  const own = lines[i].read(lines[i].length);
  out[side] += own * mix;

  const gain = dbToGain(-60 * lines[i].length / secToSamples(decay));
  const last = createZbuf();
  const soft = lerp(own - sum * 2 / lines.length, last.read(), 0.3);
  last.write(soft);
  lines[i].write(in[side] * 0.5 * sqrt(1 - gain * gain) + soft * gain);
}
```

- The first loop adds up what comes out of all [delays](language.md#lists-of-zbufs-and-delays). In the second one, each delay gets its own sound back, minus a quarter of this sum. This mixes the delays without making them louder or quieter together.
- `decay` is the time in seconds in which the reverb fades by 60 dB. `gain` is what is left after one round through a delay, so it is smaller for longer ones.
- `soft` is a [lowpass](#lowpass), which makes the high frequencies fade faster. Raise the 0.3 for a darker room.
- The input gets quieter for longer times, because more of it adds up. That is what the square root is for.
- Half of the delays play on the left, and the others on the right. For a larger room, use longer delays. Their lengths should have no common factor, so that their echoes do not coincide.
- For a finished reverb in one line, with a size, a predelay and a freeze, there is [`room`](libs.md#room).

## Spectrum

### Spectral gate

<!-- search: spectral, FFT, denoise, noise reduction, noise removal, hiss, gate, expander, threshold -->

Turns down every frequency that is quieter than a threshold. This removes a steady hiss, also below a sound that goes on:

```c
const thresholdDb = createParam(-100, -20, -60);
const restDb = createParam(-60, 0, -40);

const threshold = dbToGain(thresholdDb);
const rest = dbToGain(restDb);

out[0] = spectral(in[0], fn(bin) {
  const gain = bin.level > threshold ? 1 : rest;
  return smooth(gain, msToSamples(80));
}, { size: 2048 });
```

- [`spectral`](language.md#spectrum) calls the function for each narrow range of frequencies, a bin. A usual gate opens and closes for the whole sound, while here each bin has its own.
- To set it, play only the hiss, and raise `thresholdDb` until it is gone. It has to be well below the level of the hiss, because that is spread over all bins.
- `restDb` is how loud the rest stays. With a little of it left, the result sounds less artificial.
- Without [`smooth`](reference.md#smooth), single bins would open for a moment again and again, which sounds like chirping. A longer time makes this rarer, but softens the start of each sound.
- The result comes 2048 samples later, which is 43 ms at 48 kHz.
- To keep the clear tones or only the noise, whatever the level is and in stereo, there is the machine [`Spectral Shaper`](machines.md#spectral-shaper).

### Freeze

<!-- search: spectral, FFT, hold, sustain, infinite, drone, pad, phase vocoder, time stretch -->

Hold the button, and the sound of that moment goes on, for as long as you like:

```c
const hold = createButton();

// The product of two complex numbers, which adds their angles.
fn multiply(a, b) => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });

fn freeze(bin) {
  const lastRe = createZbuf();
  const lastIm = createZbuf();
  const turnRe = createZbuf(1);
  const turnIm = createZbuf();
  const last = { re: lastRe.read(), im: lastIm.read() };

  // How far the bin has turned since the last frame, as a number of length 1.
  const turn = multiply(bin, { re: last.re, im: -last.im });
  const length = sqrt(turn.re * turn.re + turn.im * turn.im);
  if (!hold && length > 0) {
    turnRe.write(turn.re / length);
    turnIm.write(turn.im / length);
  }

  // While the button is held, the last frame goes on turning like that.
  const next = multiply(last, { re: turnRe.read(), im: turnIm.read() });
  const re = hold ? next.re : bin.re;
  const im = hold ? next.im : bin.im;
  lastRe.write(re);
  lastIm.write(im);
  return { re, im };
}

out[0] = spectral(in[0], freeze, { size: 4096 });
```

- [`spectral`](language.md#spectrum) calls `freeze` for each narrow range of frequencies, a bin, and the [zbufs](language.md#memory-of-a-bin) keep what the same bin was in the frame before.
- A bin is a complex number, whose angle is the phase. From one frame to the next, a steady tone turns it by the same angle each time, which tells its exact pitch.
- Only repeating the last frame would not do: its phases would start again with every frame, so all pitches would move to multiples of 47 Hz (at 48 kHz), and the sound would buzz.
- It works best with chords and other steady sounds. Voices and noise can get a metallic ring, and the start of a drum becomes a drone.
- A `size` of 4096 tells low notes apart. The result comes that many samples later, so press the button a little after the moment that you want.
- With a gate, and a fade from one frozen sound to the next, there is the machine [`Freeze`](machines.md#freeze).

### Spectral delay

<!-- search: spectral, FFT, echo, feedback, smear, blur, dispersion, chirp, frequency dependent -->

An echo with another time for the lows than for the highs, so that each sound comes back as a sweep:

```c
const lowMs = createParam(10, 1000, 80);
const highMs = createParam(10, 1000, 500);
const feedback = createParam(0, 0.8, 0.5);
const mix = createParam(0, 1, 0.6);

fn echo(bin) {
  // From 0 at 100 Hz to 1 at 10 kHz, with equal steps for each octave.
  const position = clamp(log(max(bin.frequency, 1) / 100) / log(100), 0, 1);
  const time = floor(msToSamples(lerp(lowMs, highMs, position)));

  const re = createDelay(secToSamples(1));
  const im = createDelay(secToSamples(1));
  const late = { re: re.read(time), im: im.read(time) };
  re.write(bin.re + late.re * feedback);
  im.write(bin.im + late.im * feedback);
  return late;
}

out[0] = in[0] + spectral(in[0], echo) * mix;
```

- [`spectral`](language.md#spectrum) calls `echo` for each narrow range of frequencies, a bin, and each bin has [delays of its own](language.md#memory-of-a-bin). It takes two, because a bin consists of two numbers, `re` and `im`.
- `position` can be anything that differs between bins. With `fract(bin.index / 4)`, four bins next to each other get different times, which tears the sound apart into a cloud.
- The times count frames, which [`msToSamples`](reference.md#mstosamples) takes into account in the function. [`floor`](reference.md#floor) makes them whole, since a blend of two frames can cancel the sound.
- With `lowMs` and `highMs` alike, it is a usual echo. If the highs come first, the sweep goes down.
- Each echo comes 1024 samples later than its time says, which is 21 ms at 48 kHz, because the frame has to be complete first.
- In stereo, in time with the beats and with a knob for the cloud, there is the machine [`Spectral Delay`](machines.md#spectral-delay).

### Spectral shift

<!-- search: spectral, FFT, frequency shifter, shift, inharmonic, metallic, bell, detune, ring modulation -->

Moves all frequencies up or down by the same number of Hz, which makes harmonic sounds metallic, like bells:

```c
const shift = createParam(-100, 100, 5, { step: 1 });

out[0] = spectral(in[0], fn(bin) {
  // How far the frame has to be turned, in quarters of a full turn.
  const quarters = createZbuf();
  quarters.write(wrap(quarters.read() + shift, 0, 4));
  const angle = quarters.read() * pi / 2;

  const from = bin.read(bin.index - shift);
  return {
    re: from.re * cos(angle) - from.im * sin(angle),
    im: from.re * sin(angle) + from.im * cos(angle),
  };
}, { size: 4096 });
```

- Each bin [reads another one](language.md#other-bins), which is `shift` bins below it. With a `size` of 4096, a bin is 11.7 Hz wide at 48 kHz, so 5 bins are about 59 Hz.
- This is not a change of pitch, which would multiply all frequencies. Here, the same number of Hz is added to each, so the overtones are no longer multiples of the lowest one.
- A new frame starts every quarter of its length. Within that time, a tone that is moved by one bin gains a quarter of a turn, which the frame itself does not know about. Without `angle`, the overlapping frames would therefore partly cancel each other.
- What is moved below 0 Hz or above half the sample rate is gone.
- With a smaller `size`, the result comes earlier, but each step of `shift` is larger.
- In stereo, and with shifts between the bins as well, it is one of the kinds of the machine [`Spectral Shaper`](machines.md#spectral-shaper).

### Vocoder

<!-- search: spectral, FFT, voice, speech, robot, talk, talkbox, sing, carrier, modulator, formant, cross synthesis -->

Makes a chord speak. Play a voice into the input:

```c
const breath = createParam(0, 1, 0.3);
const { saw } = useLib('std_osc');

const chord = saw(110) + saw(164.8) + saw(220.5) + saw(277.2);
const carrier = (chord + noise() * breath) * 0.1;

// The level around a bin, without the single overtones.
fn envelope(bin) {
  let sum = 0;
  for (let i = -4; i <= 4; i++) sum += bin.read(bin.index + i).level;
  return sum / 9;
}

out[0] = spectral([carrier, in[0]], fn(own, voice) {
  const gain = envelope(voice) / max(envelope(own), 0.0001);
  return smooth(min(gain, 30), msToSamples(15));
});
```

- [`spectral`](language.md#several-signals) gets two signals, and calls the function with a bin of each. The gain is for the first one, the `carrier`, which is what you hear.
- What makes a vowel is which ranges of frequencies are loud, not the pitch. `envelope` finds that out: it averages the levels of [nine bins](language.md#other-bins), about 420 Hz at 48 kHz, so that the overtones of the voice do not show. With fewer, its own pitch starts to get through, and with more, the words get less clear.
- Divided by its own envelope, the carrier has the same level everywhere, so what is left is that of the voice. The [`max`](reference.md#max) and the [`min`](reference.md#min) keep the gain from getting huge where the carrier is almost silent.
- `breath` adds [`noise`](reference.md#noise) to the chord. An "s" is noise too, and without it, consonants are hard to understand.
- [`smooth`](reference.md#smooth) makes the changes softer. A longer time blurs the words into a pad.
- Any sound can be the carrier, as long as it has many overtones. To use a recording, put it on one channel of a stereo file and the voice on the other, and take `in[0]` and `in[1]`.
- With an input for each sound, in stereo, and with knobs for the width, the release and a shift, there is the machine [`Vocoder`](machines.md#vocoder).

## Routing

### Router

<!-- search: route, send, switch, destination, target, selector, demultiplexer, bus, effects, fade, crossfade -->

Sends the input to one of three places, which a menu chooses by name:

```c
const target = createParam({ choices: ['clean', 'drive', 'echo'] });
const fade = msToSamples(20);

const clean = in[0] * smooth(target == 'clean', fade);

const drive = tanh(in[0] * smooth(target == 'drive', fade) * 8) * 0.3;

// Three quarters of a beat, for which 1.5 seconds are enough at any tempo.
const line = createDelay(secToSamples(1.5));
const echo = line.read(smooth(beatsToSamples(0.75), msToSamples(200)));
line.write(in[0] * smooth(target == 'echo', fade) + echo * 0.5);

out[0] = (clean + drive + echo) * 0.5;
```

- Each place compares `target` with its own [name](language.md#choices), which gives 1 for the one that is chosen, and 0 for the others. Multiplied by that, the input only gets there.
- [`smooth`](reference.md#smooth) fades from one place to the next within 20 ms. Without it, as in `in[0] * (target == 'clean')`, the input switches at once, which can click.
- The echo follows the tempo, as in the [echo](#echo) recipe.
- The router stands in front of the effects, so the echoes fade away on their own after the input has gone elsewhere.

To do the opposite, and listen to one of several signals, use the [selector](#selector).

### Router by number

<!-- search: route, send, switch, destination, target, demultiplexer, bus, index, loop, fade, crossfade -->

Sends the input to one of four tremolos, which a knob chooses by number:

```c
fn tremolo(x, hz) {
  const phase = createZbuf();
  phase.write(fract(phase.read() + hzToPhase(hz)));
  return x * (0.5 + 0.5 * cos(2 * pi * phase.read()));
}

const target = createParam(0, 3, 0, { step: 1 });
const rates = [1, 3, 6, 12];

let sum = 0;
for (let i = 0; i < rates.length; i++) {
  const level = smooth(target == i, msToSamples(20));
  sum += tremolo(in[0] * level, rates[i]);
}
out[0] = sum;
```

- This works as the [router](#router) by name. Each pass of the [loop](language.md#loops) compares `target` with its own number, so the places need no names, and there can be any number of them. The maximum of `target` has to fit.
- With [`{ step: 1 }`](language.md#steps), the param only has whole numbers. Between two of them, none of the comparisons would hold, and the input would go nowhere.
- `rates` has the speed of each tremolo, in swings per second. They are free, but can also be [in time](#tremolo). Any other effect can take their place, also one with an echo or a tail, which then fades away on its own.

To do the opposite, and listen to one of several signals, use the [selector](#selector) with a list.

### Selector

<!-- search: route, routing, switch, source, select, multiplexer, bus, effects, fade, crossfade, compare, listen, stereo -->

Listens to one of three signals, which a menu chooses by name:

```c
const source = createParam({ choices: ['input', 'drive', 'echo'] });

const line = createDelay(secToSamples(1.5));
const late = line.read(smooth(beatsToSamples(0.75), msToSamples(200)));
line.write((in[0] + in[1]) * 0.5 + late * 0.5);

const signals = {
  input: { left: in[0], right: in[1] },
  drive: { left: tanh(in[0] * 8) * 0.3, right: tanh(in[1] * 8) * 0.3 },
  echo: { left: in[0] + late * 0.5, right: in[1] - late * 0.5 },
};

const { left, right } = crossfade(signals, source, msToSamples(20));
out[0] = left * 0.5;
out[1] = right * 0.5;
```

- [`crossfade`](reference.md#crossfade) fades from one signal to the next within 20 ms. With `signals[source]` instead, it switches at once, which can click. A longer time makes a slow transition.
- Each signal is an [object](language.md#picking-objects-and-lists) with both sides, which fade together. For a mono signal, each can be a number, as in `{ input: in[0], drive: tanh(in[0] * 8) * 0.3 }`.
- The echo is [in time](#echo) with the tempo.
- All signals are computed all the time, so the echo goes on while it is not heard. When you come back to it, the last repeats are still there. With the [router](#router), only the chosen effect gets the input.
- To choose with a number, such as a step of a sequence, put the signals into a list, and [pick by number](language.md#picking-by-number).

### Matrix mixer

<!-- search: matrix, mixer, route, routing, sends, send, bus, amounts, patchbay, echo, drive, stereo, grid -->

Mixes three versions of the input into three places, with an amount for each pair:

```c
const amounts = createParamMatrix(['dry', 'drive', 'low'], ['left', 'right', 'echo'], 0, 1, [
  [0.6, 0.6, 0],
  [0.4, 0, 0.5],
  [0, 0.8, 0],
]);

const { lpf1 } = useLib('std_filters');
const signals = {
  dry: in[0],
  drive: tanh(in[0] * 8) * 0.3,
  low: lpf1(in[0], 300),
};
const { left, right, echo } = amounts.mix(signals, msToSamples(20));

const line = createDelay(secToSamples(1.5));
const late = line.read(smooth(beatsToSamples(0.75), msToSamples(200)));
line.write(echo + late * 0.5);

out[0] = (left + late) * 0.5;
out[1] = (right + late) * 0.5;
```

- The page shows the amounts of the [matrix](language.md#matrices) as a [grid](app.md#matrices): a row for each signal, and a column for each place. At first, the distorted signal is on the left and goes to the echo, and the low one is on the right.
- With 20 ms as its last argument, `mix` makes the amounts glide while you drag them. Without it, they jump, which can crackle.
- `left`, `right` and `echo` are sums, so what goes to the same place adds up. Halving the outputs leaves some room for that. With all amounts at 1, a loud input can still clip.
- To add a signal, add its name to the rows, a list of its amounts to the default, and a member to `signals`. The other amounts stay as you have set them.

The echo is [in time](#echo) with the tempo, and repeats itself by a fixed amount. To set that in the grid too, and let several echoes feed each other, use the [feedback matrix](#feedback-matrix).

### Feedback matrix

<!-- search: matrix, feedback, network, echo, delay, FDN, cross feedback, self-oscillation, tanh, saturation, limit, stable, zbuf, grid -->

Three echoes that feed themselves and each other, with an amount for each pair:

```c
const { hpf1 } = useLib('std_filters');
const names = ['short', 'middle', 'long'];
const amounts = createParamMatrix(names, names, -1, 1, [
  [0.3, 0.7, 0],
  [0, 0, 0.8],
  [-0.6, 0, 0.3],
]);

// Each is long enough for one beat at the slowest tempo.
const short = createDelay(secToSamples(1.5));
const middle = createDelay(secToSamples(1.5));
const long = createDelay(secToSamples(1.5));
fn getTime(count) => smooth(beatsToSamples(count), msToSamples(200));
const echoes = {
  short: short.read(getTime(1 / 3)),
  middle: middle.read(getTime(0.5)),
  long: long.read(getTime(0.75)),
};

const feedback = amounts.mix(echoes, msToSamples(20));
short.write(tanh(hpf1(in[0] * 0.5 + feedback.short, 80)));
middle.write(tanh(hpf1(feedback.middle, 80)));
long.write(tanh(hpf1(feedback.long, 80)));

out[0] = in[0] * 0.4 + echoes.short * 0.4 + echoes.long * 0.2;
out[1] = in[0] * 0.4 + echoes.middle * 0.4 + echoes.long * 0.2;
```

- The rows and the columns are the same echoes. The amount in the row `short` and the column `middle` is how much of the short echo goes into the middle one. Those on the diagonal feed an echo back to itself.
- Feedback needs a [delay](language.md#delays) or a [zbuf](language.md#zbufs) for each signal. All of them are read first, then mixed, and written at the end. So the matrix mixes what they gave out, and there is no circle within a sample.
- The times are in beats, so the echoes follow the tempo, as in the [echo](#echo) recipe. A triplet, an eighth note and a dotted one rarely fall together, which makes the rhythm dense.
- Only the short echo gets the input. The others play what the amounts send to them.
- [`tanh`](reference.md#tanh) keeps the loop in bounds. As soon as an echo comes back louder than it was, it grows with each round, and without a limit it would do so until the output is [muted](app.md#loud-output). Three amounts can add up to 3 in a column, so this happens easily. `tanh` hardly changes quiet echoes, but never gives more than 1. Feedback that is too high therefore ends in a distorted drone instead, which stops when you turn the amounts down.
- [`hpf1`](libs.md#hpf1) takes away what is below 80 Hz. Otherwise a constant offset could grow in the loop too, until `tanh` holds it at its limit and the echoes are gone.
- An amount below 0 turns the echo upside down, which changes how it adds up with the others.

## Loops and sequences

### Looper

<!-- search: loop, record, overdub, sampler, tape, table, phrase -->

Records the input into a loop of four beats while the [toggle](app.md#toggles) `rec` is on, on top of what is there already:

```c
const rec = createParam(0, 1, 0, { step: 1 });
const keep = createParam(0, 1, 0.8);
// Four beats take 6 seconds at the slowest tempo.
const loop = createTable(secToSamples(6));

const time = createZbuf();
time.write(wrap(time.read() + 1, 0, beatsToSamples(4)));
const pos = floor(time.read());

const played = loop.read(pos);
const level = smooth(rec, msToSamples(10));
loop.write(pos, played * lerp(1, keep, level) + in[0] * level);
out[0] = (in[0] + played) * 0.5;
```

- `pos` goes through the [table](language.md#tables) and starts again after four beats, or as many as [`beatsToSamples`](language.md#lengths-in-beats) is given. It counts samples, so the loop also goes on while Play is off. Each item is read first and then written, so the sound of the last round is still there.
- `keep` is how much of that sound stays in each round in which `rec` is on. At 0, a recording replaces what was there. At 1, everything stays, and gets louder with each layer.
- [`smooth`](reference.md#smooth) fades the recording in and out. Without it, each end could click in every round. While `level` is 0, the loop is written back as it is.
- For another length, change the 4, and give the table 1.5 seconds for each beat.
- After a change of the tempo, the loop is longer or shorter, but the recording in it is as fast as before, and can click where the loop starts again. So choose the tempo first.
- The loop is empty again after a change of the code, and is not saved with the patch. As a [machine](language.md#machines), it [plays on](app.md#memory-after-a-change) while you change the patch that uses it.

### Sample player

<!-- search: sample, sampler, one-shot, audio file, drum, break, slice, pitch, reverse, player, trigger, wav, createAudioFile -->

Plays a part of an [audio file](language.md#audio-files) on every beat, or when you press the button. Drop a file on `sample` first:

```c
const sample = createAudioFile();
const hit = createButton();
const everyBeat = createParam(0, 1, 1, { step: 1 });
const semitones = createParam(-24, 24, 0, { step: 1 });
const start = createParam(0, 1, 0);
const length = createParam(0.01, 1, 1);

const timer = createTimer();
timer.restart(hit || (everyBeat && fract(beats) < 0.5));

const total = sample[0].length;
const speed = pow(2, semitones / 12);
const played = timer.read() * speed;
const first = start * total;
const left = min(length * total, total - first) - played;

// Rises within 1 ms and falls within 5 ms, so that neither end clicks.
const level = clamp(timer.read() / msToSamples(1), 0, 1) * clamp(left / speed / msToSamples(5), 0, 1);
for (const side of [0, 1]) out[side] = level > 0 ? sample[side].read(first + played) * level : 0;
```

- The [timer](language.md#timers) counts the samples since the last start, which is also the position in the file at its normal speed. `semitones` makes that faster or slower, and so higher or lower.
- `start` and `length` are parts of the whole file, so they pick the same places whatever the sample rate is. With a drum loop, they cut out a single hit.
- To play it backwards, read `first + left` in place of `first + played`.
- A new start cuts off what still plays, which can click with a long sound. The [envelope that starts again](#retriggering-without-a-click) shows how to avoid that.
- For a rhythm, take a step of a [sequencer](#sequencer-with-sliders) as the trigger. As a [machine](language.md#machines) with an input `gate`, the player can be connected to one in the [patcher](app.md#patcher).

### Slices in a new order

<!-- search: slice, slicer, chop, cut up, break, breakbeat, beat repeat, stutter, reverse, glitch, rearrange, sample, sampler, audio file, createAudioFile -->

Cuts an [audio file](language.md#audio-files) into 16 slices, and plays one on each step. The first row of [sliders](language.md#sliders) picks the slice, the second one plays it backwards, and the third one repeats it. Drop a file on `sample` first, such as a drum loop:

```c
const sample = createAudioFile();
const order = createParamTable(16, 0, 15, [0, 1, 2, 3, 4, 5, 2, 7, 8, 1, 10, 10, 4, 13, 6, 15], { step: 1 });
const reverse = createParamTable(16, 0, 1, [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0], { step: 1 });
const repeats = createParamTable(16, 1, 8, [1, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 4, 1, 1, 1, 3], { step: 1 });
const stepsPerBeat = createParam(1, 8, 4, { step: 1 });
const semitones = createParam(-24, 24, 0, { step: 1 });
const level = createParam(0, 1, 0.7);

const time = beats * stepsPerBeat;
const step = floor(time);
order.show(step);

// How long one repeat takes, and how much of it has passed, in samples.
const count = repeats.read(step);
const length = beatsToSamples(1 / stepsPerBeat) / count;
const played = fract(fract(time) * count) * length;

const size = sample[0].length / 16;
const offset = played * pow(2, semitones / 12);
const start = order.read(step) * size;
const position = reverse.read(step) > 0.5 ? start + size - offset : start + offset;

// Short fades, so that the cuts do not click.
const fade = msToSamples(3);
const gain = clamp(played / fade, 0, 1) * clamp((length - played) / fade, 0, 1) * level;
for (const side of [0, 1]) out[side] = sample[side].read(position) * gain;
```

- A loop of one bar fits as it is, if the [tempo](app.md#tempo) is that of the loop: each slice is then a sixteenth note, as long as a step. For a loop of two bars, set `stepsPerBeat` to 2. Of a long recording, the slices are 16 places all over it.
- Everything follows from `beats`, so the steps stand still while Play is off.
- `semitones` changes the pitch and leaves the rhythm as it is. A higher slice reads on into the next one, and a lower one is cut off earlier.
- Each repeat starts the slice from the beginning. `fade` takes away the click at each cut, and a longer one also softens the start of a drum.

### Broken beat from your own loops

<!-- search: sampler, breakbeat, jungle, timestretch, time stretch, chop, slice, kit, drum loop, glitch, random, generative, retrigger, stutter, createAudioFiles, Sampler -->

Two [`Sampler`](machines.md#sampler) machines: one cuts up drum loops, now and then stretches a slice until it buzzes, and the other one plays single hits over them. Drop some loops on `breaks.samples` and some short sounds on `hits.samples` first:

```c
const { randomTrig } = useLib('std_random');
const { stepTrig, trigProbability } = useLib('std_seq');
const breaks = useMachine('Sampler');
const hits = useMachine('Sampler');

const stretched = createParam(0, 1, 0.2);
const reversed = createParam(0, 1, 0.15);
const density = createParam(0, 1, 0.3);

// A slice on every other sixteenth note, and in the last beat of the bar on each one.
const isFill = wrap(beats, 0, 4) >= 3;
const cut = stepTrig(beats * 2, { count: isFill ? 2 : 1 });
const isStretched = randomTrig(cut) < stretched;
const chopped = breaks({
  gate: cut,
  pick: randomTrig(stepTrig(beats / 8)),
  slices: 16,
  slice: randomTrig(cut),
  reverse: randomTrig(cut) < reversed,
  stretch: isStretched ? 8 : 1,
  cycleMs: isStretched ? 12 + 50 * fract(beats) : 40,
  crude: 1,
}).signal;

const sixteenth = stepTrig(beats * 4);
const hit = trigProbability(sixteenth, density, randomTrig(sixteenth));
const single = hits({
  gate: hit,
  pick: randomTrig(hit),
  note: 60 + floor(randomTrig(hit) * 3) * 5,
  level: 0.4,
}).signal;

for (const side of [0, 1]) out[side] = tanh(chopped[side] + single[side]);
```

- [`randomTrig`](libs.md#randomtrig) keeps each random number from one trigger to the next, so a slice stays the same until another one starts.
- A stretched slice stays at its pitch, but its short cycles repeat and buzz. `cycleMs` rises within each beat, so the buzz falls.
- `breaks` picks another loop every eight beats. For slices of any of them, use `cut` there too.
- For a steady loop in time, connect `gate: stepTrig(beats / 4)` with `sync: 1`, and leave out the slices. It then lasts four beats at any [tempo](app.md#tempo).
- Everything follows from `beats`, so no new sound starts while Play is off.

### Slow journey through a recording

<!-- search: granular, grain, grains, cloud, texture, drone, ambient, time stretch, slow motion, audio file, sample, generative, pad, createAudioFiles, Grain Cloud -->

A [`Grain Cloud`](machines.md#grain-cloud) moves through a recording at a twentieth of its speed, while a second one picks single grains out of the same moment, as notes over it. Drop a file on `bed.samples` and the same one on `drops.samples`, such as a voice, a piano or a street:

```c
const { randomTrig } = useLib('std_random');
const { stepTrig, trigProbability } = useLib('std_seq');
const { quantize, SCALES } = useLib('std_scales');
const bed = useMachine('Grain Cloud');
const drops = useMachine('Grain Cloud');
const plate = useMachine('Plate Reverb');

const speed = createParam(-0.5, 0.5, 0.05);
const density = createParam(0, 1, 0.5);

const low = bed({ speed, rateHz: 30, lengthMs: 300, scatterMs: 60, tune: -12, detune: 0.1, level: 0.5 }).signal;

// A single grain on some of the sixteenth notes, each with a note of its own.
const sixteenth = stepTrig(beats * 4);
const step = trigProbability(sixteenth, density, randomTrig(sixteenth));
const note = quantize(48 + randomTrig(step) * 24, { scale: SCALES.minorPentatonic });
const high = drops({ speed, rateHz: 0, clock: step, note, lengthMs: 250, reverse: 0.3, width: 1, level: 0.6 }).signal;

out = plate({ signal: [low[0] + high[0], low[1] + high[1]] }).signal;
```

- With the same `speed`, both stay at the same place of the file. Turn it to 0 to stand still there.
- The `drops` have a `rateHz` of 0, so only their `clock` starts grains. In the [patcher](app.md#patcher), any sequencer can do that.
- A grain keeps the note that it starts with, so the notes overlap without gliding.
- Turn up `pickSpread` with several files on `bed.samples`, and they melt into one cloud.
- The `bed` sounds while Play is off too. The notes follow the [tempo](app.md#tempo).

### Grains

<!-- search: granular, granulator, grain, cloud, freeze, hold, texture, pitch, window, overlap, buffer, record, sampler, microsound -->

Eight short pieces of what was just played, which overlap, each from another moment. Hold the button to stop recording, and the cloud stands still.

```c
const { window } = useLib('std_windows');
const semitones = createParam(-12, 12, 0, { step: 1 });
const scatterMs = createParam(0, 1500, 200, { mid: 300 });
const hold = createButton();

const COUNT = 8;
const length = msToSamples(160);
const ratio = pow(2, semitones / 12);

// The last two seconds. While the button is held, neither the tape nor the place on it moves.
const tape = createTable(secToSamples(2));
const head = createZbuf();
if (!hold) {
  head.write(head.read() + 1);
  tape.write(head.read(), in[0]);
}

let sum = 0;
for (let i = 0; i < COUNT; i++) {
  // How far this grain is, from 0 to 1. Each starts a bit later than the one before.
  const progress = createZbuf(i / COUNT);
  const place = createZbuf();
  const x = progress.read();
  sum += tape.read(place.read()) * window(x);

  const isOver = x + 1 / length >= 1;
  progress.write(isOver ? 0 : x + 1 / length);
  // The next one starts far enough back not to get to where the tape is recorded.
  const start = head.read() - 2.1 * length - msToSamples(scatterMs) * (noise() * 0.5 + 0.5);
  place.write(isOver ? start : place.read() + ratio);
}
out[0] = sum * 0.5;
```

- Each grain fades in and out with a [`window`](libs.md#window), so it can start and end anywhere without a click. When one is over, it starts again at another place.
- All grains are read from the same [table](language.md#tables), which is written round and round. A grain that reads faster gets higher, but not shorter, because `length` alone decides when it ends.
- With a `scatterMs` of 0, all grains play the same moment, and the sound stays almost as it was. The more there is, the more it blurs.
- `2.1 * length` is for a shift of up to an octave, with which a grain reads twice its length. For more, it has to be further back.
- Eight sounds that have nothing in common add up to about twice the level under this window, so the sum is halved.
- For grains with more settings, in stereo and with less noise from the shift, there is [`grains`](libs.md#grains).

### Step sequencer

<!-- search: melody, notes, pattern, arpeggio, record, automation, 303, rhythm -->

A melody of eight steps, which can be changed while it plays:

```c
const { ad } = useLib('std_env');
const { stepTrig } = useLib('std_seq');
const rec = createButton();
const note = createParam(36, 84, 60, { step: 1 });
const notes = createTable([57, 60, 64, 67, 69, 67, 64, 60]);

const time = beats * 2;
const step = floor(time);
if (rec) notes.write(step, note);

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(notes.read(step)))));
const env = ad(stepTrig(time), { attack: msToSamples(5), decay: beatsToSamples(0.4) });
out[0] = sin(2 * pi * phase.read()) * env * 0.3;
```

- `time` counts the steps, two per [beat](language.md#beats), and each one [starts a note](language.md#steps-in-time). For sixteenth notes, change the 2 to 4, and the 0.4 to 0.2.
- The envelope, [`ad`](libs.md#ad), falls for 0.4 beats, so at any tempo it ends shortly before the next note. While Play is off, the last note fades out.
- While the [button](language.md#buttons) `rec` is held, every step that comes by takes the note of the knob. Press it briefly to change a single step, or hold it and turn the knob slowly to record a line.
- The [table](language.md#tables) can have any number of items, and starts again after the last one, however far `step` counts. The same works for everything else that a knob can set, such as a cutoff.
- The melody in the code comes back when the code is changed, because what was recorded is not saved with the patch. To draw a melody instead, use [sliders](#sequencer-with-sliders).

### Switching patterns

<!-- search: pattern, sequence, chain, bank, song, live, queue, next bar, quantize, step sequencer, melody, bass, rests, createTables -->

A bass with four patterns of eight steps. The knob picks one of them, which starts with the next bar:

```c
const { ad } = useLib('std_env');
const { stepTrig } = useLib('std_seq');
const which = createParam(0, 3, 0, { step: 1 });
const patterns = createTables([
  [33, 0, 45, 33, 0, 43, 45, 0],
  [33, 33, 45, 33, 36, 33, 48, 45],
  [29, 0, 41, 29, 0, 40, 41, 0],
  [31, 0, 43, 31, 31, 43, 47, 50],
]);

// Takes the knob at once when the patch starts, and then at each bar.
const current = createZbuf(-1);
if (stepTrig(beats / 4) || current.read() < 0) current.write(which);

const time = beats * 2;
const note = patterns[current.read()].read(floor(time));

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(note))));
const env = ad(stepTrig(time) * (note > 0), { attack: msToSamples(5), decay: beatsToSamples(0.4) });
out[0] = tanh(3 * sin(2 * pi * phase.read())) * env * 0.3;
```

- Each line of the [list of tables](language.md#lists-of-tables) is a pattern, with a [note](reference.md#notetohz) for each step and 0 for a rest. Another line is another pattern, for which the maximum of the knob has to go up by 1.
- `current` keeps the number of the pattern that plays. It only takes that of the knob at the start of a bar, when [`stepTrig(beats / 4)`](libs.md#steptrig) gives a trigger. For a change every two bars, write `beats / 8`. To switch at once, use `patterns[which]` instead.
- The steps are eighth notes, and work as in the [step sequencer](#step-sequencer). All patterns need the same number of them. With 16, a pattern takes two bars, so the change should wait for `beats / 8`.
- The patterns can also follow each other by themselves: `patterns[beats / 4]` plays the next one in each bar, and goes back to the first one after the last.

### Sequencer with sliders

<!-- search: step sequencer, melody, pattern, accents, draw, arpeggio, rhythm, param table -->

A melody of sixteen steps, with a slider for the pitch and one for the level of each:

```c
const { ad } = useLib('std_env');
const { stepTrig } = useLib('std_seq');
const pitches = createParamTable(16, 36, 72, [45, 45, 57, 45, 48, 45, 55, 57, 45, 45, 57, 60, 48, 55, 52, 43], { step: 1 });
const levels = createParamTable(16, 0, 1, [1, 0.4, 0.7, 0, 1, 0.4, 0.7, 0.5, 1, 0, 0.7, 0.5, 1, 0.4, 0.7, 0.5]);

const time = beats * 4;
const step = floor(time);

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(pitches.read(step)))));
const env = ad(stepTrig(time), { attack: msToSamples(5), decay: beatsToSamples(0.2) });
out[0] = tanh(3 * sin(2 * pi * phase.read())) * env * levels.read(step) * 0.3;
```

- Drag across a [row of sliders](app.md#sliders) to draw a line. A step with its level at 0 is silent.
- The steps are sixteenth notes, and work as in the [step sequencer](#step-sequencer).
- The sliders are saved with the patch, and stay as they are when the code is changed.
- For another number of steps, change both 16 and the lists, or give one default for all sliders, as in `createParamTable(32, 0, 1, 0.5)`.
- Another row can set anything else for each step, such as a cutoff.

### Drum pattern

<!-- search: drum machine, beat, rhythm, kick, snare, hi-hat, clap, step sequencer, grid, toggles, accent, 808, 909 -->

Four drums that play a pattern of sixteen steps, with a [toggle](app.md#toggles) for each step of each drum:

```c
const { kick, snare, hat, clap } = useLib('std_drums');
const { stepTrig, swing } = useLib('std_seq');
const pattern = createParamMatrix(['kick', 'snare', 'clap', 'hat', 'open', 'accent'], 16, 0, 1, [
  [1, 0, 0, 0,  0, 0, 0, 1,  0, 0, 1, 0,  0, 0, 0, 0],
  [0, 0, 0, 0,  1, 0, 0, 0,  0, 0, 0, 0,  1, 0, 0, 1],
  [0, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0, 0,  1, 0, 0, 0],
  [1, 0, 1, 0,  1, 0, 1, 1,  1, 0, 1, 0,  1, 0, 0, 0],
  [0, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0, 0,  0, 0, 1, 0],
  [1, 0, 0, 0,  1, 0, 0, 0,  0, 0, 1, 0,  1, 0, 0, 0],
], { step: 1 });
const amount = createParam(0, 0.5, 0.15);

const time = swing(beats * 4, amount);
const step = wrap(floor(time), 0, 16);
const trig = stepTrig(time) * (pattern.read('accent', step) ? 1 : 0.6);

const isOpen = pattern.read('open', step);
const isHat = isOpen || pattern.read('hat', step);
const hats = hat(trig * isHat, { decay: msToSamples(isOpen ? 350 : 50) });

out[0] = kick(trig * pattern.read('kick', step)) * 0.4
  + snare(trig * pattern.read('snare', step)) * 0.25
  + clap(trig * pattern.read('clap', step)) * 0.2
  + hats * 0.12;
```

- The pattern is a [matrix](language.md#numbers-instead-of-names) with a row for each drum and a column for each step. `read` gives 1 where a toggle is on, and times the trigger, that is a hit or none.
- The drums come from [`std_drums`](libs.md#std_drums). The height of a trigger is the level of the hit, so the row `accent` makes all drums of its steps louder.
- The rows `hat` and `open` share one call of [`hat`](libs.md#hat), so the next hit cuts off an open one, as on a real hi-hat.
- [`swing`](libs.md#swing) delays every other step. At 0, all of them are even.
- The levels at the end add up to less than 1, so all drums together stay below full scale. For the sound of each drum, use its options, as in `kick(..., { hz: 42, decay: msToSamples(900) })`.
- Another row needs a name and a line of defaults. For another number of steps, change both 16 and the lines.

### Bassline

<!-- search: acid, 303, synth, bass, step sequencer, melody, accents, filter envelope, resonance, saw, diode ladder, param table -->

A saw through a resonant filter, with eight steps that open the filter more or less:

```c
const { ad } = useLib('std_env');
const { diodeLadder } = useLib('std_filters');
const { saw } = useLib('std_osc');
const { stepTrig } = useLib('std_seq');
const cutoff = createParam(100, 2000, 500, { mid: 500 });
const resonance = createParam(0, 1, 0.8);
const drive = createParam(0.5, 8, 2, { mid: 2 });
const pitches = createParamTable(8, 24, 60, [33, 33, 45, 36, 33, 48, 43, 40], { step: 1 });
const accents = createParamTable(8, 0, 1, [1, 0.3, 0.6, 0.2, 0.8, 0.4, 1, 0.5]);

const time = beats * 4;
const step = floor(time);
const env = ad(stepTrig(time), { attack: msToSamples(5), decay: beatsToSamples(0.2) });

const note = saw(noteToHz(pitches.read(step)));
const hz = cutoff * (1 + 6 * env * accents.read(step));
out[0] = diodeLadder(note, hz, { resonance, drive, keepBass: 1 }) * env * 0.3;
```

- The steps work as in the [sequencer with sliders](#sequencer-with-sliders). `accents` sets how far the filter opens at the start of each step, up to seven times the cutoff. The envelope then closes it again.
- [`diodeLadder`](libs.md#diodeladder) is the lowpass of acid basses. Near a `resonance` of 1 it whistles along with each step. `keepBass` keeps the notes full there. With a lower value, they get thinner the higher the resonance is.
- `drive` saturates the filter. Higher values make it rougher, and also flatten the resonance.
- For a rounder sound, take the [`ladder`](libs.md#ladder), as in `ladder(note, hz, { resonance, drive, keepBass: 0.5 }).low24`.

### Concurrent sequences

<!-- search: polymeter, polyrhythm, phasing, pattern, generative, layers, lists, lengths, evolving, bass -->

Three short sequences of different lengths, which together take long to repeat:

```c
const { ad } = useLib('std_env');
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const { svf } = useLib('std_filters');

const time = beats * 4;
const trig = stepTrig(time) && [1, 1, 0, 1][time];
const cutoff = [300, 1200, 700, 2500, 500][time];
const note = [33, 36, 40, 33, 43, 38, 45][time / 2];

const env = ad(trig, { attack: msToSamples(3), decay: beatsToSamples(0.4) });
const tone = tanh(6 * sine(noteToHz(note)));
out[0] = svf(tone, cutoff, { resonance: 0.6 }).low * env * 0.25;
```

- Each list has a length of its own, and [goes round](language.md#picking-by-number) when `time` counts past its end. The rhythm has 4 steps, the cutoff 5, and the notes 7 that take two steps each. All of them start together again after 140 steps, which is almost nine bars. Nothing in it is random, though it can sound like it.
- A list whose length shares no divisor with the others makes it the longest. With 4 cutoffs instead of 5, it repeats after 28 steps.
- For another speed, change the time: `time / 2` is half as fast, and `time + 1` starts one step further.
- The pitch can change while a note rings out. [`hold(note, trig)`](libs.md#hold) keeps the one that the note starts with.
- A note that falls on a rest is skipped. With [`advance`](libs.md#advance), the notes move on with each trigger instead.
- [`euclid`](libs.md#euclid) is another source for the rhythm, [`swing`](libs.md#swing) moves every other step, and [`stretch`](libs.md#stretch) gives each step a length of its own.

### Melody with a variation

<!-- search: backwards, reverse, retrograde, every, nth, fourth, fill, round, bar, change, pattern, conditional -->

A melody of eight notes that runs backwards every fourth time:

```c
const { ad } = useLib('std_env');
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');

const notes = [57, 60, 64, 67, 69, 72, 76, 74];
const time = beats * 4;
const isLastRound = wrap(time / notes.length, 0, 4) >= 3;
const note = notes[isLastRound ? -time : time];

const env = ad(stepTrig(time), { attack: msToSamples(3), decay: beatsToSamples(0.4) });
out[0] = sine(noteToHz(note)) * env * 0.3;
```

- `time / notes.length` counts the rounds, and [`wrap`](reference.md#wrap) lets that go from 0 to 4 again and again. From 3 on, it is the last of four. For the last of eight rounds, compare `wrap(time / notes.length, 0, 8)` with 7.
- A time that counts down reads a list backwards, because the list [goes round](language.md#picking-by-number) at its start too: `notes[-time]` begins with the last note.
- [`stepTrig`](libs.md#steptrig) gives no triggers for a time that goes backwards, so it takes the one that goes on.
- `isLastRound` can choose anything else as well: another list, as in `isLastRound ? fill[time] : notes[time]`, a higher octave, or a roll with `stepTrig(time, { count: isLastRound ? 2 : 1 })`.
- For a melody that goes back and forth all the time, there is [`bounce`](libs.md#bounce).

### Random melody

<!-- search: scale, key, notes, noise, generative, quantize, sample and hold, arpeggio -->

Random notes that stay in a scale:

```c
const { ad } = useLib('std_env');
const { SCALES, stepToNote } = useLib('std_scales');
const { sine } = useLib('std_osc');
const { stepTrig } = useLib('std_seq');
const root = createParam(36, 72, 57, { step: 1 });
const range = createParam(1, 21, 10, { step: 1 });
const name = createParam({ choices: ['minorPentatonic', 'major', 'minor', 'dorian', 'hiraJoshi', 'wholeTone'] });

const trig = stepTrig(beats * 2);

const random = createZbuf();
if (trig) random.write(noise() * 0.5 + 0.5);

const note = stepToNote(random.read() * range, { root, scale: SCALES[name] });
const env = ad(trig, { attack: msToSamples(5), decay: beatsToSamples(0.4) });
out[0] = sine(noteToHz(note)) * env * 0.3;
```

- The [clock](#clock), with two steps per beat, takes a new number from [`noise`](reference.md#noise) at the start of each note and holds it, as in [sample and hold](#sample-and-hold). [`stepToNote`](libs.md#steptonote) turns it into a note.
- `range` is how many different notes there are, counted along the scale from `root` upwards.
- The number is held instead of the note, so the knobs also change the note that is playing.
- [`SCALES`](libs.md#scales) has more scales to add to the menu. For one of your own, write a list such as `[0, 3, 7, 10]` instead of `SCALES[name]`.
- To keep the notes of a melody that you already have in a scale, use [`quantize`](libs.md#quantize), for example around `pitches.read(step)` in the [sequencer with sliders](#sequencer-with-sliders).

### Evolving melody

<!-- search: shift register, loop, lock, chance, probability, generative, rhythm, random, mutate, scale, seed -->

Notes and a rhythm that repeat, and change as much as you let them:

```c
const { ad } = useLib('std_env');
const { randomTrig, shiftReg } = useLib('std_random');
const { hold, stepTrig } = useLib('std_seq');
const { SCALES, stepToNote } = useLib('std_scales');
const { sine } = useLib('std_osc');
const chance = createParam(0, 1, 0.05);
const length = createParam(1, 32, 16, { step: 1 });
const seed = createParam(0, 100, 0, { step: 1 });
const range = createParam(1, 21, 12, { step: 1 });

const trig = stepTrig(beats * 4);
const melody = shiftReg(randomTrig(trig), trig, { length, chance, seed });
const rhythm = shiftReg(randomTrig(trig), trig, { length, chance, seed: seed + 1000 });

const hit = trig && rhythm >= 0.5;
const note = hold(stepToNote(melody * range, { root: 48, scale: SCALES.minorPentatonic }), hit);

const env = ad(hit, { attack: msToSamples(3), decay: beatsToSamples(0.6) });
out[0] = sine(noteToHz(note)) * env * 0.3;
```

- Each [`shiftReg`](libs.md#shiftreg) is a loop of `length` steps. At a `chance` of 0, it stays as it is. Turn the knob up until you like what you hear, and back down to keep it.
- `seed` picks what the loops start with. Notes that came by chance are lost when you change the code, but those of a seed at a chance of 0 always come back.
- The rhythm has a seed of its own, because it would follow the melody otherwise. About half of the steps have a note.
- [`hold`](libs.md#hold) keeps the pitch while a note rings out over a rest.
- With two lengths, such as 16 for the melody and 12 for the rhythm, the loops shift against each other. A chance for each lets you keep the rhythm while the notes change.
- The standard machine [`Shift Register`](machines.md#shift-register) gives a melody and its rhythm from a single loop, for a clock of your choice, and [`Quantizer`](machines.md#quantizer) turns it into notes of a scale. The recipe [below](#two-evolving-melodies) has two such loops.

### Two evolving melodies

<!-- search: generative, ambient, modular, machines, patch, polyrhythm, polymeter, shift register, quantizer, clock, envelope, lowpass gate, pluck, drone, drift, self-playing, endless -->

A high and a low voice that never play quite the same again, made of [machines](language.md#machines) and what connects them:

```c
const clock = useMachine('Clock');
const lowClock = useMachine('Clock');
const highLoop = useMachine('Shift Register');
const lowLoop = useMachine('Shift Register');
const highNotes = useMachine('Quantizer');
const lowNotes = useMachine('Quantizer');
const highTone = useMachine('Complex');
const lowTone = useMachine('Complex');
const highGate = useMachine('Lowpass Gate');
const lowGate = useMachine('Lowpass Gate');
const wander = useMachine('Envelope');
const swell = useMachine('Envelope');
const echo = useMachine('Tape Delay');
const mixer = useMachine('Mixer');
const plate = useMachine('Plate Reverb');

const scale = createParam({ choices: ['minorPentatonic', 'hiraJoshi', 'dorian', 'wholeTone'] });
// How much the loops change while the first envelope is up.
const restless = createParam(0, 0.5, 0.25);
// How far the second one opens the timbre.
const bright = createParam(0, 1, 0.6);
// The level of the low voice.
const low = createParam(0, 1, 0.8);

const { gate, reset } = clock({ width: 0.1 });
const slow = lowClock({ noteLength: '1/8', width: 0.1 });

// Slow movement. Their lengths differ, so they never line up in the same way.
const change = wander({ loop: 1, attackMs: 9000, decayMs: 7000 }).level;
const light = swell({ loop: 1, attackMs: 10000, decayMs: 10000, decayBend: 0 }).level;

const a = highLoop({ clock: gate, reset, length: 16, chance: restless * change });
const high = highNotes({ value: a.value, gate: a.gate, scale, root: 57, range: 10 });
const highPluck = highGate({
  signal: highTone({ note: high.note, fold: 4 + 18 * bright * light }).signal,
  level: a.gate * (0.3 + 0.7 * a.value),
});

const b = lowLoop({ clock: slow.gate, reset: slow.reset, length: 7, chance: restless * change, seed: 5 });
const bass = lowNotes({ value: b.value, gate: b.gate, scale, root: 33, range: 5 });
const lowPluck = lowGate({
  signal: lowTone({ note: bass.note, fold: 16 * bright * (1 - light) }).signal,
  level: b.gate,
});

const x = echo({ signal: highPluck.signal }).signal;
const mixed = mixer({ a: x, b: lowPluck.signal, levelB: low, output: 5.1 }).signal;
out = plate({ signal: mixed }).signal;
```

- Each voice is a chain: a loop of random bits, the notes of a scale, a tone that sounds all the time, and a gate that plucks it. They are all [standard machines](machines.md), most of them for [sequencing](machines.md#sequencing).
- The high loop has 16 steps of a sixteenth, and the low one 7 of an eighth, so they fall together in a new way each time. Other values for `length` and `noteLength` give other patterns.
- `wander` is a slow envelope that starts itself again and again. While it is down, the loops hardly change, so a melody stays for some bars, and while it is up, it turns into another one. Set `restless` to 0 to keep what you hear, until you change the code.
- `swell` opens the timbre of one voice while it closes that of the other. The two envelopes have different lengths, so what they do together also changes all the time.
- High values of the high loop are not only high notes, but also louder and brighter ones, because they open its gate further.
- What the code does not set has a knob in the [group](app.md#params-of-machines) of its machine. Try `decayMs` of the gates first, which goes from short plucks to notes that ring into each other.

### Melody that drifts away

<!-- search: sliders, draw, mutate, shuffle, evolve, slow change, generative, button, reset, param table, original, pattern -->

A melody drawn with sliders, which changes a little in each round until a button brings it back:

```c
const { ad } = useLib('std_env');
const { follow, shuffle } = useLib('std_tables');
const { randomTrig } = useLib('std_random');
const { hold, stepTrig, trigProbability } = useLib('std_seq');
const { SCALES, stepToNote } = useLib('std_scales');
const { sine } = useLib('std_osc');
const drawn = createParamTable(16, 0, 15, [1, 0, 6, 8, 0, 6, 5, 0, 3, 0, 5, 6, 0, 11, 10, 8], { step: 1 });
const back = createButton();
const swaps = createParam(0, 1, 0.1);
const chance = createParam(0, 1, 0.5);

const time = beats * 4;
const step = floor(time);
const trig = stepTrig(time);

const steps = createTable(drawn.length);
follow(steps, drawn, { reset: back });
const round = stepTrig(time / steps.length) && step > 0;
shuffle(steps, randomTrig(round), round, { amount: swaps });
const change = trigProbability(round, chance, randomTrig(round));
if (change) steps.write(randomTrig(round) * steps.length, floor(randomTrig(round) * 16));

const x = steps.read(step);
const hit = trig && x > 0;
const note = hold(stepToNote(x - 1, { root: 45, scale: SCALES.minorPentatonic }), hit);
const env = ad(hit, { attack: msToSamples(3), decay: beatsToSamples(0.6) });
out[0] = sine(noteToHz(note)) * env * 0.3;
```

- Each slider is a note of the scale, counted from 1. At 0, the step is a rest, so the rhythm changes along with the melody.
- A patch cannot move the sliders, so [`follow`](libs.md#follow) copies them into a table. Press `back` to hear them again. If you move a slider, only that step goes back to it.
- At the start of each round, [`shuffle`](libs.md#shuffle) lets some steps change places, more with a higher `swaps`. This keeps the notes, and only changes their order. `chance` is how often a random step also gets a new note or a rest.
- With both knobs at 0, the melody stays as it is, so turn them down when you like what you hear. It is lost when you change the code, because only the sliders are saved.
- For a slower change, let it happen every fourth round, with `stepTrig(time / steps.length / 4)`.
- For a loop that is random from the start, see the [evolving melody](#evolving-melody).

### Drifting chords

<!-- search: ambient, drone, chord progression, harmony, Markov chain, matrix, weights, grid, organ, noise, distortion, reverb, generative, slow, texture -->

A worn organ in a cloud of noise and distortion, whose chords lead to each other by chance:

```c
const { markov, randomTrig } = useLib('std_random');
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const { hpf1, lpf1, svf } = useLib('std_filters');

// Each row is a chord, with the weights of those that can follow.
const names = ['Dm', 'Bb', 'F', 'Gm', 'Am'];
const next = createParamMatrix(names, names, 0, 1, [
  [0, 0.8, 0.3, 0.3, 0],
  [0.2, 0, 0.8, 0.3, 0],
  [0.2, 0, 0, 0.5, 0.6],
  [0.6, 0.4, 0, 0, 0.3],
  [0.8, 0.5, 0, 0, 0],
]);
const beatsPerChord = createParam(1, 32, 12, { step: 1 });
const brightness = createParam(200, 8000, 2400, { mid: 1500 });
const flicker = createParam(0, 1, 0.6);
const dust = createParam(0, 1, 0.5);
const decay = createParam(1, 30, 12, { mid: 8 });
const grit = createParam(2, 20, 9, { mid: 6 });

// The bass and three notes that move as little as possible.
const chords = [
  [38, 57, 60, 65],
  [34, 57, 62, 65],
  [29, 57, 60, 67],
  [31, 58, 62, 65],
  [33, 55, 60, 64],
];
const trig = stepTrig(beats / beatsPerChord);
const chord = chords[markov(makeList(next), randomTrig(trig), trig)];

// A worn organ: every note slides to the next chord, swells and flickers by itself.
fn tone(hz) => tanh(3 * sine(hz) + 1.5 * sine(hz * 2.003) + 0.5);
const pulse = stepTrig(beats * 2);
let left = 0;
let right = 0;
for (let i = 0; i < chord.length; i++) {
  const hz = smooth(noteToHz(chord[i]), secToSamples(1.5));
  const swell = 0.55 + 0.45 * sine(0.031 + 0.013 * i);
  const level = swell * (1 - flicker * smooth(randomTrig(pulse), msToSamples(60)));
  left += tone(hz * 0.997) * level;
  right += tone(hz * 1.003) * level;
}

// Noise that is tuned to the highest note, and comes in waves.
const air = smooth(noteToHz(chord[3] + 12), secToSamples(3));
const wave = pow(0.5 + 0.5 * sine(0.043), 2) * dust;
const cutoff = brightness * pow(2, sine(0.05));
fn color(x) => svf(x, cutoff, { resonance: 0.3 }).low * 0.12 + svf(noise(), air, { resonance: 0.9 }).band * wave * 0.25;
const dry = [color(left), color(right)];

// A long reverb, whose delays drift a little, so that the pitch blurs.
const lines = createDelays([2039, 2713, 3331, 4127, 5059, 6011, 7019, 8209]);
const drift = 12 * sine(0.13) - 13;
let sum = 0;
for (const line of lines) sum += line.read(line.length + drift);

let wetLeft = 0;
let wetRight = 0;
for (let i = 0; i < lines.length; i++) {
  const side = wrap(i, 0, 2);
  const own = lines[i].read(lines[i].length + drift);
  if (side == 0) wetLeft += own;
  else wetRight += own;
  const gain = dbToGain(-60 * lines[i].length / secToSamples(decay));
  lines[i].write(dry[side] * 0.4 * sqrt(1 - gain * gain) + lpf1(own - sum * 2 / lines.length, 7000) * gain);
}

// The distortion comes last, so it grinds the whole cloud together.
fn grind(x) => hpf1(tanh(x * grit), 40) * 0.3;
out[0] = grind(dry[0] * 0.4 + wetLeft);
out[1] = grind(dry[1] * 0.4 + wetRight);
```

- The chords are the states of a [Markov chain](libs.md#markov). The row of the [grid](app.md#matrices) is the chord that plays, and its cells are the weights of those that can follow. Raise one cell and lower the others in its row to force a move, or fill the diagonal to let chords stay for longer.
- A new chord comes every `beatsPerChord` [beats](language.md#beats). While Play is off, the last one goes on forever.
- To add a chord, add its name, a row and a column of weights, and a list with its four notes. The notes slide from one chord to the next, so keep them close to each other. For a clearer change, shorten the 1.5 seconds.
- Each note has a slow [`sine`](libs.md#sine) for its swell and a random level on every half beat, which [`smooth`](reference.md#smooth) rounds off. `flicker` is how deep these levels go, from a steady drone at 0 to loose fragments at 1.
- `dust` is the noise. It goes through a resonant [`svf`](libs.md#svf) an octave above the highest note, so it follows the harmony like a breath.
- The [reverb](#reverb) has longer delays, which all drift a little. This bends the pitch of what is already in them, and blurs the chords into each other. `decay` is its time in seconds.
- The distortion comes after the reverb. The tails of several chords therefore go through [`tanh`](reference.md#tanh) together, which adds the deep rumble between them. `grit` is how hard they push into it, and also makes everything louder.

### Piece with sections

<!-- search: form, song, structure, arrangement, sections, intro, break, end, ending, compose, composition, generative, glitch, stutter, broken beat, drums, ambient, melancholic, tape, tail, fade out -->

A broken machine in front of a distant, blurred melody, in sections that chance puts in order until the piece ends:

```c
const { ad } = useLib('std_env');
const { pick, randomAt } = useLib('std_random');
const { hold, jump, stepTrig, swing } = useLib('std_seq');
const { sine } = useLib('std_osc');
const { lpf1 } = useLib('std_filters');
const seed = createParam(0, 100, 1, { step: 1 });

// The sections: their length in beats, how much they have of everything, and the weights of those that can follow.
const SECTIONS = [
  // Far away
  { length: 32, haze: 0.8, beat: 0.1, glitch: 0, next: [0, 1, 0, 0, 0, 0] },
  // The machine
  { length: 64, haze: 0.6, beat: 0.8, glitch: 0.15, next: [0, 0, 2, 1, 0, 0] },
  // It breaks
  { length: 32, haze: 0.7, beat: 1.3, glitch: 0.5, next: [0, 1, 0, 2, 2, 0] },
  // Only the haze
  { length: 32, haze: 1, beat: 0, glitch: 0, next: [0, 1, 2, 0, 0, 0] },
  // It runs down
  { length: 32, haze: 0.7, beat: 0.4, glitch: 0.7, next: [0, 0, 0, 0, 0, 1] },
  // The end
  { length: 1e9, haze: 0, beat: 0, glitch: 0, next: [0, 0, 0, 0, 0, 1] },
];
const lengths = makeList(SECTIONS.length, fn(i) => SECTIONS[i].length);
const form = jump(beats, lengths, fn(i, count) => pick(SECTIONS[i].next, randomAt(count, { seed })));
const now = SECTIONS[form];
const left = now.length * (1 - fract(form));

// Random numbers for each step. They repeat after two bars, and every section has its own.
const time = swing(beats * 4, 0.12);
const trig = stepTrig(time);
const step = wrap(floor(time), 0, 32) + 32 * floor(form);
fn chance(voice) {
  const last = createZbuf();
  let x = last.read();
  if (trig) x = randomAt(step, { seed: seed * 10 + voice });
  last.write(x);
  return x;
}

// A short tone, bent by another one. Its level and pitch only count at the start.
fn drum(hit, level, { hz, bend = 0, ratio, depth, ms }) {
  const timer = createTimer();
  timer.restart(hit);
  const t = samplesToMs(timer.read());
  const gain = hold(level, hit);
  const pitch = hold(hz, hit);
  // Takes no time once it is silent.
  if (t > ms * 9) return 0;
  const env = exp(-t / ms);
  const phase = pitch * t / 1000 + bend * (1 - exp(-t / 12));
  return sin(2 * pi * phase + depth * env * sin(2 * pi * phase * ratio)) * env * gain;
}

const KICKS = [1, 0, 0, 0.4, 0, 0, 0.6, 0.2, 0, 0.3, 0.8, 0, 0, 0.4, 0, 0.3];
const SNARES = [0, 0, 0, 0.1, 0, 0.2, 0, 0.3, 2, 0, 0.1, 0.2, 0, 0.1, 0.4, 0.2];
const kick = trig && chance(1) < KICKS[time] * now.beat;
const snare = trig && chance(2) < SNARES[time] * now.beat;
const count = chance(3) < now.glitch ? [2, 3, 4, 8][chance(4) * 4] : 1;
const metal = stepTrig(time, { count }) && chance(5) < now.beat * 0.7;
const tone = chance(6);
let beat = drum(kick, 0.8, { hz: 47, bend: 2.5, ratio: 1.5, depth: 0.8, ms: 95 })
  + drum(snare, 0.4, { hz: 190, bend: 0.7, ratio: 2.3, depth: 9, ms: 45 })
  + drum(metal, 0.05 + 0.15 * tone, { hz: 2500 + 4000 * tone, ratio: 1.47, depth: 4, ms: 10 })
  + drum(trig && tone < now.beat * 0.2, 0.2, { hz: 200 + 6000 * tone, ratio: 3.01, depth: 2, ms: 22 });

// Now and then, the beat gets stuck, and a short piece of it repeats. The last two beats of a section always do.
const slice = createDelay(secToSamples(0.4));
const isLast = left < 2;
const size = isLast ? max(left / 8, 1 / 32) : [0.25, 0.125, 1 / 12, 1 / 24][chance(7) * 4];
if (now.beat > 0 && (isLast || chance(8) < now.glitch * 0.6)) beat = slice.read(beatsToSamples(size));
slice.write(beat);

// Slow chords and a melody, in which 0 is a rest, on a worn tape whose speed is never quite right.
const CHORDS = [[41, 56, 60, 63, 67], [37, 56, 60, 63, 65], [34, 56, 60, 61, 65], [36, 55, 58, 63, 65]];
const MELODY = [79, 0, 77, 75, 72, 0, 0, 75, 77, 0, 75, 72, 70, 0, 0, 67];
const wow = pow(2, 0.01 * sine(0.37) + 0.006 * sine(0.91));
fn tape(hz) => sine(hz * wow) + 0.3 * sine(hz * 2.004);
const level = smooth(now.haze, secToSamples(5));
let haze = 0;
for (let i = 0; i < 5; i++) {
  haze += tape(smooth(noteToHz(CHORDS[beats / 8][i]), secToSamples(2))) * (0.6 + 0.4 * sine(0.05 + 0.017 * i)) * level * 0.08;
}
const note = MELODY[beats / 2];
const sung = stepTrig(beats / 2) && note > 0;
const breath = ad(sung, { attack: msToSamples(180), decay: secToSamples(3) });
haze += tape(noteToHz(hold(note, sung))) * breath * hold(now.haze, sung) * 0.2;
if (noise() > 0.9998) haze += noise() * level;

// A long, dark reverb, whose delays drift.
const lines = createDelays([2039, 2713, 3331, 4127, 5059, 6011, 7019, 8209]);
const drift = 14 * sine(0.17) - 15;
let sum = 0;
for (const line of lines) sum += line.read(line.length + drift);
let wetLeft = 0;
for (let i = 0; i < lines.length; i++) {
  const own = lines[i].read(lines[i].length + drift);
  if (wrap(i, 0, 2) == 0) wetLeft += own;
  const gain = dbToGain(-60 * lines[i].length / secToSamples(9));
  lines[i].write((haze + beat * 0.04) * 0.5 * sqrt(1 - gain * gain) + lpf1(own - sum / 4, 3800) * gain);
}

// Every kick pushes the haze away for a moment.
const duck = 1 - 0.55 * ad(kick, { attack: msToSamples(8), decay: msToSamples(320), bend: 0 });
out[0] = tanh(lpf1(haze * 0.25 + wetLeft * 1.2, 1900) * duck + beat) * 0.7;
out[1] = tanh(lpf1(haze * 0.25 + (sum - wetLeft) * 1.2, 1900) * duck + beat) * 0.7;
```

- Each section is an [object](language.md#picking-objects-and-lists) with its length, its levels and what can follow. `now` is the one that plays, so everything below asks for `now.beat` or `now.glitch` and knows nothing else about the form. To change the form, edit this list.
- [`jump`](libs.md#jump) goes through the sections. At the end of each, [`pick`](libs.md#pick) chooses the next one by the weights in `next`. For a fixed order, use [`stretch`](libs.md#stretch) instead: `stretch(beats, lengths)`.
- `seed` gives another order and another beat. The same seed always plays the same piece, apart from the crackle, and Play starts it from the beginning. With a seed of 1, it lasts 256 beats.
- The last section has no sound, and no jump leaves it. What still rings fades out, and then it stays silent.
- Nothing is cut off between two sections. A note keeps the level that it starts with, because of [`hold`](libs.md#hold), and [`smooth`](reference.md#smooth) moves that of the chords. The `return` in `drum` saves the time for a drum that has faded out. This is better than an [`if`](language.md#memory-and-branches) for each section, which would stop its sounds dead.
- `left` is the number of beats until the next section. In the last two, the beat gets stuck: it is replaced by what it was a moment ago, again and again, in shorter and shorter pieces.
- The rhythms are weights too. `KICKS` and `SNARES` say how likely each step of a bar is to have a hit, and `now.beat` raises or lowers them all. Each section repeats its own random numbers every two bars, so it sounds like a pattern and not like chance.
- The melody and the chords go through a [reverb](#reverb) of nine seconds and a [lowpass](libs.md#lpf1) at 1900 Hz. That puts them far away, while the beat stays dry and close.

### Arpeggio

<!-- search: melody, chords, chord progression, synth, sequencer, generative, test source, machine, echo, dotted, tempo, delay, saw, pulse, FM -->

Four chords, one note after the other, with an echo in time:

```c
const { phasor, pulse, saw } = useLib('std_osc');
const { SCALES, stepToNote } = useLib('std_scales');
const { stepTrig } = useLib('std_seq');

const stepsPerBeat = createParam(2, 4, 4, { step: 1 });
const beatsPerChord = createParam(1, 8, 4, { step: 1 });
const root = createParam(36, 60, 48, { step: 1 });
const scale = createParam({ choices: ['major', 'minor', 'dorian', 'lydian', 'harmonicMinor', 'minorPentatonic', 'hiraJoshi'] });
const direction = createParam({ choices: ['up', 'down', 'upDown'], default: 'upDown' });
const size = createParam(2, 6, 4, { step: 1 });
const chords = createParamTable(4, 0, 6, [0, 5, 3, 4], { step: 1 });
const accents = createParamTable(16, 0, 1, [1, 0.6, 0.8, 0, 0.9, 0.6, 0, 0.7, 1, 0.6, 0.8, 0.5, 0, 0.7, 0.9, 0.6]);
const wave = createParam({ choices: ['saw', 'pulse', 'fm'] });
const brightness = createParam(1, 12, 3, { mid: 4 });
const resonance = createParam(0.7, 6, 1.5, { mid: 2 });
const decayMs = createParam(50, 1500, 300, { mid: 300 });
const echoSteps = createParam(1, 8, 3, { step: 1 });
const feedback = createParam(0, 0.9, 0.5);
const echoLevel = createParam(0, 1, 0.5);

fn oscillator(hz, env) {
  if (wave == 'saw') return saw(hz);
  if (wave == 'pulse') return pulse(hz, { width: 0.3 });
  const phase = phasor(hz);
  return sin(2 * pi * phase + 1.5 * env * sin(4 * pi * phase));
}

fn lowpass(x, hz, q) {
  const a = createZbuf();
  const b = createZbuf();
  const w = hzToRadians(min(hz, samplerate * 0.4)) / 2;
  const g = sin(w) / cos(w);
  const band = (a.read() + g * (x - b.read())) / (1 + g * (g + 1 / q));
  const low = b.read() + g * band;
  a.write(2 * band - a.read());
  b.write(2 * low - b.read());
  return low;
}

// Which note of the chord a step plays, counted from the lowest.
fn pickNote(step) {
  if (direction == 'up') return wrap(step, 0, size);
  if (direction == 'down') return size - 1 - wrap(step, 0, size);
  return size - 1 - abs(wrap(step, 0, 2 * size - 2) - (size - 1));
}

// The place in the pattern, which starts over with the first chord.
const stepsPerChord = beatsPerChord * stepsPerBeat;
const time = beats * stepsPerBeat;
const count = floor(time);
const chord = wrap(floor(count / stepsPerChord), 0, chords.length);
const step = wrap(count, 0, stepsPerChord);

const timer = createTimer();
timer.restart(accents.read(step) > 0 && stepTrig(time));

// The last note goes on where there is a rest.
const pitch = createZbuf(440);
const level = createZbuf();
const start = createZbuf();
const last = createZbuf();
if (timer.read() == 0) {
  // Every other note of the scale is a chord.
  const note = stepToNote(chords.read(chord) + 2 * pickNote(step), { root, scale: SCALES[scale] });
  pitch.write(noteToHz(note));
  level.write(accents.read(step));
  start.write(last.read());
}
const env = segments(timer.read(), start.read(), msToSamples(4), level.read(), msToSamples(decayMs), curve(0, 4));
last.write(env);

const hz = pitch.read();
const voices = oscillator(hz * 1.003, env) + oscillator(hz / 1.003, env);
const tone = lowpass(voices * 0.3, hz * (brightness + 4 * env * env), resonance) * env;

// 8 steps are up to 4 beats, which take 6 seconds at the slowest tempo.
const echo = createDelay(secToSamples(6));
const delayed = echo.read(smooth(beatsToSamples(echoSteps / stepsPerBeat), msToSamples(200)));
echo.write(tone + delayed * feedback);
out[0] = tanh(tone + delayed * echoLevel) * 0.5;
```

- This is the arpeggio of the [test source](app.md#test-source), extended by an echo and with controls instead of the Randomize button. The one in the test source is dry, so that you only hear the effects of your own patch.
- It follows the [tempo](app.md#tempo), with `stepsPerBeat` [steps](language.md#steps-in-time) in each beat: 4 are sixteenth notes, and 3 are triplets. While Play is off, no notes start, and the echo fades away.
- `echoSteps` is the time of the [echo](#echo), counted in steps. With 3, the repeats fall between the beats.
- `chords` are the notes of the scale on which the four chords start, with 0 for the `root`. A chord is every other note from there, and `size` is how many of them are played.
- `accents` are the levels of the steps, from the start of each chord. One that lasts for more than 16 steps goes through them again. A step at 0 is a rest, in which the last note rings out.
- `brightness` is the cutoff of the [filter](#resonant-filter) as a multiple of the frequency of the note, so high and low notes sound alike. Each note opens the filter a little further.
- To play it through an effect of your own, put that in the place of the echo.

## Triggers

### Clock

<!-- search: metronome, pulse, rhythm, tempo, BPM, gate, sequencer -->

Cuts the input into pieces of 50 ms, in time with the [tempo](app.md#tempo):

```c
const { stepTrig } = useLib('std_seq');
const perBeat = createParam(1, 8, 2, { step: 1 });

const timer = createTimer();
timer.restart(stepTrig(beats * perBeat));

out[0] = in[0] * (timer.read() < msToSamples(50));
```

[`stepTrig`](libs.md#steptrig) gives a trigger [whenever a new step begins](language.md#steps-in-time), which restarts the timer. What follows from `timer` then happens once per step, `perBeat` times in each [beat](language.md#beats). For steps that are longer than a beat, divide: with `beats / 4`, there is one per bar.

For a clock that has nothing to do with the tempo, use a phase, as in [sample and hold](#sample-and-hold). To move sequences on, there is the standard machine [`Clock`](machines.md#clock), with a gate and a reset.

### Trigger from the input

<!-- search: envelope follower, peak, threshold, onset, transient, drum -->

Plays a short tone whenever the input gets loud:

```c
const threshold = createParam(0.01, 1, 0.2);
const level = createZbuf();
level.write(max(abs(in[0]), level.read() * 0.999));

const timer = createTimer();
timer.restart(level.read() > threshold);

if (timer.read() < msToSamples(30)) {
  out[0] = sin(hzToRadians(880) * timer.read()) * 0.2;
}
```

- `level` jumps up to each peak of the input and then falls slowly. Without it, `abs(in[0]) > threshold` would trigger again with every half of a wave, because the input passes through 0 in between.
- Before the first trigger, the time is an [infinity](reference.md#createtimer), whose sine is NaN. The [`if`](language.md#running-only-one-side) keeps that out of the output, while multiplying by the condition would not.

### Sample and hold

<!-- search: S&H, downsample, sample rate reduction, lo-fi, decimate -->

Holds each level of the input for a while, 2000 times per second:

```c
const clock = createZbuf();
clock.write(fract(clock.read() + hzToPhase(2000)));
const timer = createTimer();
timer.restart(clock.read() < 0.5);

const held = createZbuf();
if (timer.read() == 0) held.write(in[0]);
out[0] = held.read();
```

- `clock` is a phase that runs from 0 to 1, like that of an [oscillator](#sine). `clock.read() < 0.5` holds during the first half of each period, so it [triggers](language.md#triggers) whenever a period begins. This makes a steady clock of any frequency, which does not follow the tempo.
- On the [first sample](language.md#triggers) after each trigger, `held` takes the level of the input. [Without a `write`](language.md#memory-and-branches), it keeps it.

## Envelopes

An envelope is a shape that a sound follows after each [trigger](language.md#triggers), most often in its level.

### Plucked sound

<!-- search: ADSR, attack, decay, AD, pluck, percussion, envelope -->

Turns the input into a series of plucked sounds. [`segments`](reference.md#segments) makes the envelope from the time since the trigger and a list of levels with the lengths between them:

```c
const { stepTrig } = useLib('std_seq');
const attackMs = createParam(0, 100, 5, { mid: 10 });
const decayMs = createParam(10, 1000, 300, { mid: 100 });

const timer = createTimer();
timer.restart(stepTrig(beats * 2));

const env = segments(timer.read(), 0,
  msToSamples(attackMs), 1,
  msToSamples(decayMs), curve(0, 5));
out[0] = in[0] * env;
```

- The envelope starts at 0, takes `attackMs` to get to 1 and then `decayMs` to get back to 0. There it stays until the next trigger of the [clock](#clock), which comes twice per beat. More segments make longer shapes. For this one, [`ad`](libs.md#ad) does the same in a single call.
- It is 0 before the first trigger too, because `segments` gives the last level for the [infinite time](reference.md#createtimer) that the timer reads until then.
- A segment is a straight line, unless [`curve`](reference.md#curve) bends it. Here, the sound falls quickly at first and then more and more slowly, which is closer to how plucked strings and drums fade. A negative amount does the opposite: the sound stays loud for longer and then ends suddenly.

### Exponential decay

<!-- search: exp, ring out, RT60, release, envelope -->

Many sounds fade by losing the same part of their level again and again, so that they fall quickly at first and never quite end. A `curve` has the same shape, but ends after a given time. [`exp`](reference.md#exp) gives the endless one, directly from the time since the trigger:

```c
// Turns the input into a series of sounds that ring out.
const { stepTrig } = useLib('std_seq');
const decayMs = createParam(10, 1000, 100, { mid: 100 });

const timer = createTimer();
timer.restart(stepTrig(beats * 2));

out[0] = in[0] * exp(-timer.read() / msToSamples(decayMs));
```

After `decayMs`, about a third of the level is left, and after seven times as long a thousandth, which is -60 dB. Before the first trigger, the infinite time gives a level of 0. The sound starts with a jump to the full level, which can click. Multiplying by a short attack made with `segments` avoids that.

### Sustain and release

<!-- search: ADSR, gate, note on, note off, key, envelope -->

Some envelopes also depend on when something ends, like a sound that lasts as long as a key is held. The condition for that is called a gate. One timer tells how long ago it opened, and a second one how long ago it closed:

```c
// Rises and falls to a steady level while the gate is open, and fades out once it closes.
const width = createParam(0.05, 0.95, 0.5);
const sustain = createParam(0, 1, 0.4);

// Opens every two beats.
const gate = fract(beats / 2) < width;

const opened = createTimer();
opened.restart(gate);
const closed = createTimer();
closed.restart(!gate);

const held = createZbuf();
let env = 0;
if (opened.read() < closed.read()) {
  env = segments(opened.read(), 0, msToSamples(10), 1, msToSamples(150), sustain);
  held.write(env);
} else {
  env = segments(closed.read(), held.read(), msToSamples(300), 0);
}
out[0] = in[0] * env;
```

- `width` is the part of the two [beats](language.md#beats) for which the gate is open. While Play is off, the gate stays as it is.
- While the gate is open, the envelope stays at `sustain` after the last segment, however long that takes.
- The condition compares the timers instead of using `gate`, because they restart one sample after the gate changes. For that one sample, `gate` would choose a timer that still has its old time.
- `held` is only written while the gate is open. After that it keeps the last level, so the fade starts there, even if the gate closes before `sustain` is reached. It starts at 0, so nothing is heard if the gate is closed at first.
- If the gate opens again during the fade, this envelope jumps down to 0. [`adsr`](libs.md#adsr) makes the whole envelope in a single call, and goes on from the current level instead.

### Held note

<!-- search: button, play, gate, attack, release, synth, by hand, envelope -->

Plays a note for as long as a [button](language.md#buttons) is held:

```c
// Fades in while the button is held, and out once it is released.
const { ar } = useLib('std_env');
const play = createButton();
const note = createParam(36, 84, 57, { step: 1 });
const attackMs = createParam(1, 1000, 20, { mid: 100 });
const releaseMs = createParam(1, 4000, 800, { mid: 300 });

const env = ar(play, { attack: msToSamples(attackMs), release: msToSamples(releaseMs) });

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(note))));
out[0] = sin(2 * pi * phase.read()) * env * 0.3;
```

- `play` is 1 while the button is held, and 0 otherwise, so it can be the gate of an envelope. [`ar`](libs.md#ar) rises while it is open, stays at the full level, and falls once it closes.
- The envelope always goes on from where it is. A press during the release therefore makes no click.
- For a level that falls after the attack while the button is still held, use [`adsr`](libs.md#adsr).

### Drawn note

<!-- search: draw, curve, breakpoints, function, pitch envelope, drum, kick, bass, envelope -->

Plays a note on every second beat, whose level and pitch follow shapes that you draw:

```c
const { stepTrig } = useLib('std_seq');
const level = createParamCurve(0, 1, [[0, 0], [0.01, 1], [0.3, 0.4, 4], [0.7, 0.3], [1, 0, 3]]);
// In semitones.
const pitch = createParamCurve(-12, 12, [[0, 12], [0.1, 0, 5], [1, 0]]);
const lengthMs = createParam(50, 4000, 800, { mid: 500 });
const note = createParam(24, 84, 45, { step: 1 });

const timer = createTimer();
timer.restart(stepTrig(beats / 2));
const position = timer.read() / msToSamples(lengthMs);
level.show(position);
pitch.show(position);

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(note + pitch.read(position)))));
out[0] = sin(2 * pi * phase.read()) * level.read(position) * 0.3;
```

- `position` goes from 0 to 1 within the length of the note, so [`lengthMs`](language.md#times) stretches both [curves](language.md#drawn-curves) without changing their shapes.
- `show` [marks the position](language.md#drawn-curves) on each curve, until the note is over.
- [Drag the points](app.md#curves) while it plays. With a low note, a short length and a deeper fall of the pitch, it becomes a drum.
- After the length, both curves stay at their last point. Keep that of `level` at 0, or the note never ends.
- A level that jumps can click, such as at a start above 0. Leave a little room between the points for a fade.
- For something else to follow a shape, add a curve and read it at the same `position`, for example for the cutoff of a filter.
- For a note that lasts as long as a gate is open, see the [next recipe](#held-drawn-note).

### Held drawn note

<!-- search: draw, curve, breakpoints, sustain, hold, loop, button, gate, envelope, vibrato, tremolo, pad, synth -->

Plays a note for as long as a [button](language.md#buttons) is held, and repeats a part of the shapes that you draw until then:

```c
const { curvePosition } = useLib('std_env');
// The ends of the loop, as positions in both curves.
const loopStart = createParam(0, 1, 0.25);
const loopEnd = createParam(0, 1, 0.5);
const level = createParamCurve(0, 1, [[0, 0], [0.05, 1], [0.25, 0.5, 4], [0.375, 0.8], [0.5, 0.5], [1, 0, 4]], { marks: [loopStart, loopEnd] });
// In semitones.
const pitch = createParamCurve(-12, 12, [[0, -5], [0.1, 0, 5], [0.25, 0], [0.375, 0.3], [0.5, 0], [1, 0]], { marks: [loopStart, loopEnd] });
const play = createButton();
const lengthMs = createParam(100, 8000, 2000, { mid: 1500 });
const note = createParam(24, 84, 57, { step: 1 });

const position = curvePosition(play, { length: msToSamples(lengthMs), loopStart, loopEnd });
level.show(position);
pitch.show(position);

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(note + pitch.read(position)))));
// Without smooth, a press during the end of a note would click.
out[0] = sin(2 * pi * phase.read()) * smooth(level.read(position), msToSamples(5)) * 0.3;
```

- [`curvePosition`](libs.md#curveposition) goes from 0 to 1 within the length. While the button is held, it goes round between `loopStart` and `loopEnd`, and once you let go, it goes on to 1, which is the release.
- Each [curve](language.md#drawn-curves) has the same height at both ends of the loop, so nothing jumps there. The option `marks` shows both ends [as lines on the curves](app.md#curves), so turn the knobs until each line is at a point. For the exact place, type the position of the point.
- `show` [marks the position](language.md#drawn-curves) on each curve, so you see it go round in the loop.
- Set `loopStart` and `loopEnd` to the same position to hold the note there, like the sustain of [`adsr`](libs.md#adsr).
- Keep the last point of `level` at 0, or the note never ends.

### Retriggering without a click

<!-- search: retrigger, current level, legato, envelope -->

If a trigger comes while an envelope is still above 0, a shape that starts at 0 jumps down, which can be heard as a click. The [gate above](#sustain-and-release) does this if it closes for a short time only. This [function](language.md#your-own-functions) starts the shape from the level reached so far instead:

```c
const { stepTrig } = useLib('std_seq');

fn envelope(trigger, attackMs, decayMs) {
  const timer = createTimer();
  timer.restart(trigger);

  const last = createZbuf();
  const start = createZbuf();
  const from = timer.read() == 0 ? last.read() : start.read();
  start.write(from);

  const env = segments(timer.read(), from, msToSamples(attackMs), 1, msToSamples(decayMs), 0);
  last.write(env);
  return env;
}

// The decay is longer than the time between two triggers.
out[0] = in[0] * envelope(stepTrig(beats * 2), 20, 800);
```

`last` holds the envelope of the previous sample. Right after a trigger, `from` takes that level, and `start` keeps it until the next trigger. The envelopes of the lib [`std_env`](libs.md#std_env) start from the current level as well.
