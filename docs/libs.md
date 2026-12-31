# Libs

The standard [libs](language.md#libs), which every patch can use with [`useLib`](reference.md#uselib). Their code can be [read in the app](app.md#libs), and copied to make a lib of your own from it.

What is in them stays as it is, so that your patches keep their sound. Only new functions and options are added.

## `std_delays`

<!-- search: standard library, delay, echo, repeats, time, building block, stereo, mix, dry, wet, crossfade, glide, tape, pitch, change the time, pitch shifter, transpose -->

Ready-made delays, for what is more than a single [`createDelay`](reference.md#createdelay), and a pitch shifter, which is made of one.

```c
// A stereo input with an echo that alternates between left and right.
const { pingPong } = useLib('std_delays');
const mix = createParam(0, 1, 0.5);
const result = pingPong([in[0], in[1]], { mix: smooth(mix, msToSamples(20)) });
out[0] = result[0];
out[1] = result[1];
```

- Times are in samples, so [`msToSamples`](reference.md#mstosamples) and [`beatsToSamples`](reference.md#beatstosamples) both work. They can be fractions, and change on every sample.
- `maxTime` is the longest time, in samples as well. Longer ones are limited to it. It has to be [fixed](language.md#fixed-values) once the patch starts, because it decides how much memory a call takes from the [limit for all delays](reference.md#createdelay) of a patch. If it is left out, it is 3 s, except in `diffuse`. In `pitchShift`, it is called `maxWindow`. The slowest [tempo](app.md#tempo) has two beats in that time.

[`pingPong`](#pingpong), [`multitap`](#multitap) and [`pitchShift`](#pitchshift) are complete effects. This is what goes for all of them:

- They take a stereo signal as a [list](language.md#lists), `[left, right]`, and give one back, as the [machines](machines.md) do. So the result of one can go straight into another. For a mono signal, there is [`toStereo`](#tostereo).
- `mix` goes from the dry signal, as it is, at 0 to the effect alone at 1. It is a straight line, so in the middle both have half of their level. If it is left out, it is 0.5, and 1 in `pitchShift`.
- For a knob that changes `mix`, use [`smooth`](reference.md#smooth), so that it does not crackle.

`pingPong` and `multitap` also share these:

- `feedback` is the factor for the level from one round of the repeats to the next. It is limited to 0.998 on both sides of 0, so that it always fades, and a negative one turns every other round over. If it is left out, it is 0.5. Close to 1, steady tones can add up to many times their level.
- `lowCut` and `highCut` are in Hz, and take away what is below and above them, by 6 dB per octave. They are a part of the loop, so each round gets thinner and darker. If they are left out, they are 150 and 6000. With 0, the `lowCut` is off, and with 20000 the `highCut` is hardly heard.
- `timeChange` says what happens when a time changes. It is `'crossfade'` if it is left out, and anything but these two is an error:
  - `'crossfade'` fades from the old time to the new one in 50 ms, so the pitch stays as it is. If the time changes during a fade, the next one follows and goes to the latest time. A time that moves all the time is heard as many small fades.
  - `'glide'` moves the time, which bends the pitch, as when a tape changes its speed. The bend is an octave at most, so a longer way takes longer: a time gets 100 ms shorter in about 0.2 s, and 100 ms longer in about 0.3 s.
- The times are rounded to whole samples when they stand still, so that the repeats keep their highs.
- The times, `lowCut` and `highCut` can jump without a click. Any other option needs a `smooth`, as `mix` does.

### `diffuse`

<!-- search: Schroeder, allpass, all-pass, diffusion, diffuser, diffusor, blur, smear, smooth, reverb, reverberation, echo, density, plate, room -->

`diffuse(x, time, { feedback, maxTime })`

Blurs a sound into many quick repeats.

```c
// An echo that turns into a soft cloud, because each round blurs it more.
const { diffuse } = useLib('std_delays');
const feedback = createParam(0, 0.9, 0.6);
const repeats = createParam(0, 0.9, 0.6);
const echo = createDelay(msToSamples(400));
let late = echo.read(msToSamples(400));
for (const ms of [7, 13, 23, 41]) late = diffuse(late, msToSamples(ms), { feedback });
echo.write(in[0] + late * repeats);
out[0] = (in[0] + late) * 0.5;
```

- It is a delay with a feedback, and with just as much of the input as it takes to keep the level of all frequencies. This is the allpass of Schroeder, a building block of most reverbs. A steady tone comes out as loud as it goes in, while a click is spread out in time.
- It is meant to be used several times in a row, as in the example, so that the repeats of one are repeated by the next. Times that are not multiples of each other blur best.
- It is a part for reverbs and echoes, and not an effect by itself. So `x` and the result are a single channel, and there is no dry signal to mix in. For stereo, call it once per side, with slightly different times for a wide sound.
- `time` is the time between the repeats, and is limited to at least one sample. Up to about 20 ms they melt together, and from about 50 ms on they are heard one by one.
- `feedback` goes from -1 to 1, and is limited to 0.998 on both sides, so that it always fades. It is the factor for the level after each repeat, so more of it gives a longer tail. If it is left out, it is 0.6, where the input and its first repeat come out about equally loud, which spreads a click the most. With 0, it is a plain delay.
- The input itself comes out at once, at `-feedback` times its level. With a positive `feedback` it is turned over, and with a negative one every other repeat is.
- `maxTime` is 200 ms if it is left out, more than reverbs usually need. At 48000 Hz, a call then takes about a thousandth of the memory that all delays of a patch can have. A longer `time` needs a longer `maxTime`.
- A time that moves slowly, as in a plate reverb, stays clean. While it moves, the highest frequencies lose a little: about 0.2 dB at 10000 Hz. In a time that stands still, they lose nothing, even if it is a fraction, except between 1 and 1.5 samples.
- A jump of `time` cuts into the sound that is in the delay, which can crackle. For a knob, take [`smooth`](reference.md#smooth), which bends the pitch instead.
- It stays stable however fast the time and the `feedback` change. Peaks can get louder than the input, because the repeats of different moments add up.
- [`allpass`](#allpass) in `std_filters` keeps the level of all frequencies too, but has no delay. It only turns their phase around one frequency, as for a phaser, and is not heard as a blur.

### `pingPong`

<!-- search: ping pong, ping-pong delay, stereo delay, echo, bounce, alternate, left, right, feedback, repeats, tempo, sync, width, wide, dub -->

`pingPong(signal, { time, timeChange, feedback, lowCut, highCut, width, mix, maxTime })`

An echo that alternates between left and right.

```c
// An echo in time with the tempo, on dotted eighth notes or any other length.
const { pingPong } = useLib('std_delays');
// In beats.
const length = createParam(0.25, 2, 0.75, { step: 0.25 });
const timeChange = createParam({ choices: ['crossfade', 'glide'] });
const feedback = createParam(0, 0.95, 0.5);
const mix = createParam(0, 1, 0.5);
const result = pingPong([in[0], in[1]], {
  time: beatsToSamples(length),
  timeChange,
  feedback: smooth(feedback, msToSamples(20)),
  mix: smooth(mix, msToSamples(20)),
});
out[0] = result[0];
out[1] = result[1];
```

- `time` is the time from one repeat to the next. If it is left out, it is half a beat. The options that are not described here are [the same as in `multitap`](#std_delays).
- The repeats are made of the average of both sides, as by [`toMono`](#tomono), so all of the signal is heard on either side. The dry part stays stereo.
- The first repeat is on the left. To start on the right, swap the sides of the signal and those of the result.
- `feedback` counts for each repeat, so with 0.5, the second one on the right has half the level of the first one on the left. With 0, only the first one is left.
- `width` goes from 0, where all repeats are in the middle, to 1, where each is on one side only. If it is left out, it is 1. Less of it is easier on headphones. In the middle, a repeat has half of its level on each side.
- For other places and rhythms, there is [`multitap`](#multitap).
- With knobs for all of this, there is the machine [`Ping-Pong Delay`](machines.md#ping-pong-delay).
- To see how such an echo works, there is the recipe [Ping-pong echo](recipes.md#ping-pong-echo).

### `multitap`

<!-- search: multi-tap, multi tap, taps, delay, echo, rhythm, pattern, rhythmic delay, several, heads, tape, pan, position, stereo delay, feedback, tempo, sync, early reflections -->

`multitap(signal, { taps, timeChange, feedback, lowCut, highCut, mix, maxTime })`

An echo with a rhythm of several repeats.

```c
// Four repeats from left to right, of which the second one can move.
const { multitap } = useLib('std_delays');
// In beats.
const second = createParam(0.25, 1, 0.75, { step: 0.25 });
const feedback = createParam(0, 0.95, 0.4);
const result = multitap([in[0], in[1]], {
  taps: [
    { time: beatsToSamples(0.25), level: 0.6, position: -1 },
    { time: beatsToSamples(second), position: -0.3 },
    { time: beatsToSamples(1.25), level: 0.5, position: 0.3 },
    { time: beatsToSamples(1.5), level: 0.8, position: 1 },
  ],
  feedback: smooth(feedback, msToSamples(20)),
});
out[0] = result[0];
out[1] = result[1];
```

- `taps` is a [list](language.md#lists) with an [object](language.md#objects) for each repeat, of any length. It can be [computed](language.md#computed-lists) too, as in `makeList(8, fn(i) => ({ time: beatsToSamples((i + 1) / 4) }))`. A misspelled setting is an error. Each tap has these:
  - `time` is the time after the signal, and not after the tap before it. It cannot be left out.
  - `level` goes from -1 to 1, and a negative one turns the repeat over. If it is left out, it is 1.
  - `position` goes from left at -1 to right at 1, as in [`panMono`](#panmono). If it is left out, it is 0, the middle.
- If `taps` is left out, there are three within two beats, after 0.75, 1.5 and 2 of them. They go from the left to the right and the middle, with levels of 1, 0.7 and 0.5.
- `feedback` repeats the whole pattern, which starts over at the last tap, the one with the longest `time`. Its `level` makes no difference for that. So a tap with a `level` of 0 can be there just to set the length: after two beats for a pattern that fits a bar.
- The other options are [the same as in `pingPong`](#std_delays). `timeChange` goes for all taps, but each moves by itself.
- The repeats are made of the average of both sides, as by [`toMono`](#tomono), and the dry part stays stereo.
- Many loud taps close to each other add up. Lower their levels, or the `mix`.
- All taps share the memory of a single delay, and each further one takes a little longer to compute.

### `pitchShift`

<!-- search: pitch shifter, pitch shifting, transpose, transposition, semitones, cents, octave, octaver, harmony, harmonizer, detune, doubling, doubler, double, chorus, fifth, up, down, higher, lower, tune, granular, grain, window, shimmer, voice, vocal, whammy -->

`pitchShift(signal, semitones, { window, mix, maxWindow })`

Makes a sound higher or lower, at the same speed.

```c
// Doubles a voice: a copy on the left is a bit too high, and one on the right a bit too low.
const { pitchShift } = useLib('std_delays');
const cents = createParam(4, 50, 12);
const amount = smooth(cents, msToSamples(20)) / 100;
const high = pitchShift([in[0], in[1]], amount);
const low = pitchShift([in[0], in[1]], -amount, { window: msToSamples(35) });
out[0] = in[0] * 0.5 + high[0] * 0.5;
out[1] = in[1] * 0.5 + low[1] * 0.5;
```

- `semitones` goes from -24 to 24, two octaves down and up. 12 is an octave up, and a fraction such as 0.12 is 12 cents. It can jump or change on every sample without a click, also through 0.
- For a harmony, add shifted copies to the sound, as in `pitchShift(signal, 7)` for a fifth above. A `mix` of 0.5 does this for a single one. All notes move by the same amount, whatever the key is.
- The shifted sound is late, on average by half of the `window`, which is 25 ms if that is left out. From one moment to the next, that changes by up to a quarter of the `window` in both directions, and by up to half after the direction has changed.
- With 0 it changes nothing: after a short fade, the sound is exactly the input, late by half of the `window`. To add it to the input is then an echo of 25 ms, which sounds hollow.
- `window` is in samples, like the [times](#std_delays) of the others, and can change without a click. It plays pieces of the sound faster or slower, and is about as long as two of them. Short windows sound rough, above all with low and steady notes, and long ones blur attacks. A shift up plays some moments twice, and one down leaves some out, so a very short click can get lost. If it is left out, it is 50 ms. For drums, try 30 ms, and for slow chords 100 ms.
- `maxWindow` is the longest `window`, and has to be [fixed](language.md#fixed-values), as `maxTime` [in the other delays](#std_delays). If it is left out, it is 200 ms.
- `mix` is 1 if it is left out, unlike in the other delays, so only the shifted sound is heard.
- Where one piece fades into the next, a steady tone gets quieter for a moment, because both do not fit together. This is the slight warble of all shifters of this kind. It gets faster with the amount, and is rare for a detuning of a few cents.
- Highs get a bit duller, by about 0.5 dB at 10000 Hz and 1.4 dB at 15000 Hz. Before a shift up, what would get above half the sample rate is taken away, so that it does not come back mirrored.
- Both sides move together, so the stereo image stays.
- It never gets louder than about the input, so it can be a part of a feedback loop, where each round shifts the sound further. A reverb with such a loop is [`shimmer`](#shimmer).
- [`freqShift`](#freqshift) in `std_filters` adds the same number of Hz to all frequencies instead. That is not late, but notes lose their harmony.
- In the loop of a delay, it makes a [climbing echo](recipes.md#climbing-echo).
- With knobs and a feedback, there is the machine [`Pitch Shifter`](machines.md#pitch-shifter).

## `std_drums`

<!-- search: standard library, drum machine, percussion, analog, beat, rhythm, accent, velocity -->

Drums in the style of analog drum machines. Each call is a finished sound that needs only a trigger:

```c
// A kick on every beat. The first one of each bar is louder.
const { kick } = useLib('std_drums');
const { stepTrig } = useLib('std_seq');
const accent = wrap(floor(beats), 0, 4) == 0 ? 1 : 0.6;
out[0] = kick(stepTrig(beats) * accent) * 0.7;
```

- The height of the trigger is the level of the hit, from 0 to 1, and is limited to this range. `trig * 0.4` is a soft one. A gate counts as one trigger, when it opens, with the height that it has then.
- A hit at full level gets close to 1, and none goes beyond it. Several drums together can, so turn them down in the mix.
- Each hit keeps the options that it starts with. A knob, or a sequence of values, therefore counts from the next hit on.
- `decay` is the time in samples in which the sound falls by 60 dB, so [`msToSamples`](reference.md#mstosamples) and [`beatsToSamples`](reference.md#beatstosamples) both work. It is limited to at least one sample.
- A trigger during the sound starts it again from the beginning. What is left of the last hit fades out within a few milliseconds, so it does not click.
- Once a hit has faded out, by 100 dB, the drum is silent and takes almost no time.

### `kick`

<!-- search: bass drum, BD, kick drum, 808, 909, boom, thump, sub, low, pitch sweep, click, punch -->

`kick(trig, { hz, sweep, decay, click })`

A bass drum: a sine whose pitch falls.

```c
// A kick on every beat, with a knob for each option.
const { kick } = useLib('std_drums');
const { stepTrig } = useLib('std_seq');
const hz = createParam(30, 100, 50);
const sweep = createParam(0, 5, 2.5);
const decayMs = createParam(50, 2000, 500, { mid: 400 });
const click = createParam(0, 1, 0.3);
out[0] = kick(stepTrig(beats), { hz, sweep, decay: msToSamples(decayMs), click }) * 0.7;
```

- `hz` is the pitch that it falls to. If it is left out, it is 50.
- `sweep` is how far above that it starts, in octaves. Most of the fall is over after 30 ms, so it is heard as a punch and not as a melody. If it is left out, it is 2.5. With 0, the pitch stays the same.
- `decay` is 500 ms if it is left out. With a second or more, it booms, and `hz` is heard as a note.
- `click` is the level of a short tick at the start, from 0 to 1, and is limited to this range. If it is left out, it is 0.3. A soft hit has less of it, so it is darker too.
- It has no noise, so all hits with the same options are exactly the same.
- `hz` with the sweep is limited to a sixth of the [sample rate](reference.md#samplerate).

### `snare`

<!-- search: snare drum, SD, 808, 909, wires, rattle, noise, backbeat, snap, snappy -->

`snare(trig, { hz, decay, snap })`

A snare drum: two sines and filtered noise.

```c
// A snare on every second beat, with a knob for each option.
const { snare } = useLib('std_drums');
const { stepTrig } = useLib('std_seq');
const hz = createParam(100, 400, 180);
const decayMs = createParam(50, 1000, 250, { mid: 250 });
const snap = createParam(0, 1, 0.5);
const isBackbeat = wrap(floor(beats), 0, 2) == 1;
out[0] = snare(stepTrig(beats) * isBackbeat, { hz, decay: msToSamples(decayMs), snap }) * 0.7;
```

- `hz` is the pitch of the lower sine. It starts about half an octave above that, and most of the fall is over after 20 ms. The other sine is 1.83 times as high and fades faster. If it is left out, it is 180.
- `decay` is 250 ms if it is left out. It counts for the sines and the noise alike.
- `snap` is the balance between the sines and the noise, from 0 to 1, and is limited to this range. With 0, there are only the sines, like a small tom, and with 1 only the noise. If it is left out, it is 0.5.
- The noise is different in each hit, so the peaks are too: most are between 0.9 and 1. With a `decay` below 100 ms, they can be lower.
- `hz` with the fall is limited to a sixth of the [sample rate](reference.md#samplerate).

### `hat`

<!-- search: hi-hat, hihat, HH, CH, OH, 808, 909, open hat, closed hat, cymbal, metal, tick, sizzle -->

`hat(trig, { decay, tone })`

A hi-hat: six pulses and noise through a highpass.

```c
// A hat on every quarter of a beat, with a knob for each option. The third of each four is open.
const { hat } = useLib('std_drums');
const { stepTrig } = useLib('std_seq');
const closedMs = createParam(10, 200, 50, { mid: 50 });
const openMs = createParam(100, 2000, 400, { mid: 400 });
const tone = createParam(0, 1, 0.5);
const isOpen = wrap(floor(beats * 4), 0, 4) == 2;
const decay = isOpen ? msToSamples(openMs) : msToSamples(closedMs);
out[0] = hat(stepTrig(beats * 4), { decay, tone }) * 0.4;
```

- `decay` is 50 ms if it is left out, which is a closed hat. With 200 ms or more, it is an open one. Because each hit has a decay of its own, a single call plays both, and a closed hit cuts off an open one.
- `tone` is the cutoff of the highpass, from 0 to 1, and is limited to this range. It goes from 3500 Hz, which is darker and fuller, to 10500 Hz, which is thin and bright. In the middle, it is about 6060 Hz. The level stays about the same. If it is left out, it is 0.5.
- The pulses have fixed pitches from 205 to 800 Hz, whose overtones never line up, so they sound like metal and not like a note.
- The pulses go on from hit to hit and the noise is different in each, so the peaks are too: most are between 0.85 and 0.95. With a `decay` below 50 ms, they can be lower.

### `clap`

<!-- search: handclap, hand clap, claps, CP, CLP, 808, 909, hands, bursts, noise, backbeat -->

`clap(trig, { decay, tone })`

A clap: short bursts of noise and a tail, through a bandpass.

```c
// A clap on every second beat, with a knob for each option.
const { clap } = useLib('std_drums');
const { stepTrig } = useLib('std_seq');
const decayMs = createParam(20, 1000, 200, { mid: 200 });
const tone = createParam(0, 1, 0.5);
const isBackbeat = wrap(floor(beats), 0, 2) == 1;
out[0] = clap(stepTrig(beats) * isBackbeat, { decay: msToSamples(decayMs), tone }) * 0.6;
```

- Three bursts come 10 ms apart, like the hands of several people, and the tail starts 10 ms after the last of them.
- `decay` is 200 ms if it is left out. It only counts for the tail, from its start, which is 30 ms after the trigger. The bursts are always the same, and the tail is never shorter than one of them.
- `tone` is the frequency of the bandpass, from 0 to 1, and is limited to this range. It goes from 600 Hz, which is darker and fuller, to 2400 Hz, which is bright and thin. In the middle, it is 1200 Hz. The level stays about the same. If it is left out, it is 0.5.
- The noise is different in each hit, so the bursts and the peaks are too: most peaks are between 0.9 and 1. With a `decay` below 100 ms, they can be lower.

## `std_dynamics`

<!-- search: standard library, dynamics, dynamic range, loudness, level, volume, sidechain, side chain, envelope -->

For the level of a signal: how loud it is, turning it down where it is too loud or too quiet, and shaping its attacks and tails.

```c
// A stereo input with less difference between loud and quiet.
const { compress } = useLib('std_dynamics');
const threshold = createParam(-60, 0, -20);
const makeup = createParam(0, 24, 6);
const result = compress([in[0], in[1]], { threshold, makeup: smooth(makeup, msToSamples(20)) });
out[0] = result[0];
out[1] = result[1];
```

- A signal is a [list](language.md#lists) of channels, of any length: `[in[0], in[1]]` for stereo, or `[x]` for a single one. An effect gives back a list of the same length, so `compress([x])[0]` is the result for one channel.
- All channels share one gain, which goes by the loudest of them at each moment. So a stereo image does not move when only one side is loud. In `compressBands`, each band has such a gain.
- `key` is another list, which the effect listens to instead of the signal. This is known as a sidechain. It can have another number of channels, and is not heard itself. If it is left out, it is the signal. Only `limit` has none, because it could not keep its ceiling then.
- `attack` and `release` are times in samples, so [`msToSamples`](reference.md#mstosamples) and [`beatsToSamples`](reference.md#beatstosamples) both work. After this time, 63% of the way is done, after twice the time 86%, and after three times 95%. The attack is the way up to a louder level, or to a stronger effect, and the release the way back. With 0 or less, it happens at once, except in `compressBus`, which has fixed steps. Only in `transients`, `attack` is not a time but an amount in dB.
- Levels are measured by their peaks, so a sine from -1 to 1 has a level of 1, or 0 dB, whatever its pitch is.
- The options can change on every sample. For a knob that changes the gain directly, such as `makeup` or `mix`, use [`smooth`](reference.md#smooth), so that it does not crackle.

### `followLevel`

<!-- search: envelope follower, envelope detector, amplitude, peak, meter, loudness, auto-wah, autowah, ducking, ducker, modulation, rectify -->

`followLevel(signal, { attack, release })`

The level of a signal, as a smooth curve.

```c
// An auto-wah: the louder the input, the higher the filter goes.
const { followLevel } = useLib('std_dynamics');
const { svf } = useLib('std_filters');
const octaves = createParam(0, 6, 4);
const level = followLevel([in[0]]);
out[0] = svf(in[0], 200 * pow(2, octaves * level), { resonance: 0.7 }).low * 0.5;
```

- The result is a single number for all channels, from 0 up, and not in dB, for which there is [`gainToDb`](reference.md#gaintodb). For a steady tone it is about the height of its peaks.
- If it is left out, `attack` is 5 ms and `release` 100 ms.
- With a short `release`, the result follows each wave of a low tone and not only its level, which distorts what it controls. With the defaults, it moves by less than 1% at 100 Hz, and by 2% at 50 Hz.
- To turn one sound down while another one plays, multiply it by `1 - level`, or use [`compress`](#compress) with a `key`.

### `compress`

<!-- search: compressor, compression, dynamic range, limiter, limiting, threshold, ratio, knee, makeup, make-up, gain reduction, sidechain, side chain, ducking, ducker, pumping, parallel, New York, punch, glue -->

`compress(signal, { threshold, ratio, knee, attack, release, makeup, mix, key })`

A compressor: turns down what is too loud.

```c
// A kick on every beat, which makes room for itself in a steady chord.
const { compress } = useLib('std_dynamics');
const { kick } = useLib('std_drums');
const { stepTrig } = useLib('std_seq');
const { saw } = useLib('std_osc');
const threshold = createParam(-60, 0, -30);
const ratio = createParam(1, 20, 4, { mid: 4 });
const releaseMs = createParam(10, 1000, 150, { mid: 150 });

const drum = kick(stepTrig(beats)) * 0.6;
const chord = (saw(110) + saw(164.8) + saw(220.5)) * 0.1;
const ducked = compress([chord], { threshold, ratio, attack: msToSamples(2), release: msToSamples(releaseMs), key: [drum] });
out[0] = drum + ducked[0];
```

- `threshold` is the level in dB above which it turns down. If it is left out, it is -20.
- `ratio` says by how much. With 4, a signal that is 4 dB further above the threshold only comes out 1 dB louder. If it is left out, it is 4. With 1 it does nothing, which is also the lower limit, and `1 / 0` lets nothing stay above the threshold.
- `knee` is the width in dB of the bend at the threshold, with half of it on each side. If it is left out, it is 6. With 0, the compression sets in all at once, and with more, it does so more gently. It is limited to 100.
- `attack` is 10 ms if it is left out. A longer one lets more of the start of each sound through, which gives it punch. A very short one keeps the peaks down, but no `attack` except 0 keeps all of them below a level. For that, there is [`limit`](#limit).
- `release` is 100 ms if it is left out. A short one makes it denser and louder, but with one of a few milliseconds, low tones distort. A long one is less noticeable, and one in time with the music pumps.
- `makeup` is a gain in dB after the compression, up to 100. If it is left out, it is 0, so the result is never louder than the signal.
- `mix` goes from the signal as it is at 0 to the compressed one at 1, and is limited to this range. If it is left out, it is 1. In between, it is known as parallel compression. The `makeup` only counts for the compressed part, so with some of it, quiet parts come up more than loud ones.
- It works in dB, so the attack and the release take the same time for a small reduction as for a large one. It does not delay the signal, and what stays below the knee comes out exactly as it went in.
- To compress the lows, the mids and the highs by themselves, there is [`compressBands`](#compressbands).
- For a whole mix, there is [`compressBus`](#compressbus).
- With knobs for all of this, there is the machine [`Compressor`](machines.md#compressor).

### `compressBands`

<!-- search: multiband, multi-band, band, bands, split, crossover, Linkwitz-Riley, compressor, compression, low, mid, high, bass, de-esser, deesser, sibilance, dynamic EQ, mastering, master, loudness, makeup, sidechain, side chain, ducking, parallel, phase -->

`compressBands(signal, { freqs, bands, makeup, mix, key })`

Compresses the lows, mids and highs by themselves.

```c
// Three bands, each with a threshold and a makeup of its own.
const { compressBands } = useLib('std_dynamics');
const lowThreshold = createParam(-60, 0, -18);
const midThreshold = createParam(-60, 0, -21);
const highThreshold = createParam(-60, 0, -24);
const lowMakeup = createParam(0, 12, 2);
const midMakeup = createParam(0, 12, 2);
const highMakeup = createParam(0, 12, 2);
const mix = createParam(0, 1, 1);

const time = msToSamples(20);
const result = compressBands([in[0], in[1]], {
  freqs: [200, 2000],
  bands: [
    { threshold: lowThreshold, makeup: smooth(lowMakeup, time) },
    { threshold: midThreshold, makeup: smooth(midMakeup, time) },
    { threshold: highThreshold, ratio: 3, makeup: smooth(highMakeup, time) },
  ],
  mix: smooth(mix, time),
});
out[0] = result[0];
out[1] = result[1];
```

- Take it if one part of the spectrum disturbs the others: a loud bass does not turn down the voice above it, and sharp highs can be held back without making the rest duller. For a single sound, [`compress`](#compress) is simpler, faster to compute and leaves the phase alone. To hold a whole mix together, there is [`compressBus`](#compressbus).
- `freqs` is a [list](language.md#lists) with the frequencies in Hz to split at, from low to high, as in [`splitBands`](#splitbands). There is one band more than frequencies. If it is left out, it is `[200, 2000]`, for three bands.
- `bands` is a list with an [object](language.md#objects) for each band, from low to high. Each has the settings `threshold`, `ratio`, `knee`, `attack`, `release` and `makeup`, which mean the same as in [`compress`](#compress). Any of them can be left out, so `{}` is a band with all of its defaults. If `bands` is left out, that goes for every band.
- A `bands` with more or fewer objects than there are bands is an error. So for another number of bands, change both lists. A setting with a misspelled name is an error too.
- The defaults are gentle, and depend on the place of the band. The lowest one has a `threshold` of -18 dB, an `attack` of 20 ms and a `release` of 200 ms, and the highest one -24 dB, 5 ms and 50 ms, because music has less level there and changes faster. Those between are at even steps, so with three bands, the middle one has -21 dB, 10 ms and 100 ms. The `ratio` is 2, the `knee` 6 and the `makeup` 0 in all of them.
- To leave a band as it is, give it a `ratio` of 1.
- `makeup` next to `bands` is a gain in dB for all bands. It is added to the `makeup` of each, which sets the balance between them. If it is left out, it is 0.
- `mix` goes from the signal without any compression at 0 to the compressed one at 1, for all bands together. If it is left out, it is 1.
- With a `key`, each band listens to the same band of that. A kick as the `key` mostly turns down the bass of the signal, and little of the rest. The `key` has to be split too, so it takes longer to compute with one.
- What no band turns down keeps its level at every frequency, but [not its phase](#splitbands), which turns around each of the `freqs`. So do not mix the result with the signal that went in, or some frequencies cancel out. Use `mix` instead, which takes the untouched bands. This goes for a `mix` of 0 too, so the result is never exactly the input.
- The turned phase moves the peaks, so the result can have higher ones than the signal, even without any `makeup`. If they must not go beyond a level, put [`limit`](#limit) after it.
- It does not delay the signal. The bands overlap a little, since they fall by 24 dB per octave, so a very loud tone close to one of the `freqs` counts in both bands.
- Each further band takes longer to compute than the one before it.
- With knobs for three bands, there is the machine [`Multiband Compressor`](machines.md#multiband-compressor).

### `compressBus`

<!-- search: bus compressor, buss, mix bus, master, mastering, glue, console, desk, VCA, feedback, auto release, automatic release, program dependent, compressor, compression, soft knee, sidechain, side chain, highpass, parallel, group, drums -->

`compressBus(signal, { threshold, ratio, attack, release, autoRelease, makeup, mix, key })`

A compressor that holds a whole mix together.

```c
// Holds a mix together. The highpass keeps the bass from turning everything else down.
const { compressBus } = useLib('std_dynamics');
const { hpf1 } = useLib('std_filters');
const threshold = createParam(-40, 0, -20);
const ratios = { gentle: 2, firm: 4, hard: 10 };
const amount = createParam({ choices: ['gentle', 'firm', 'hard'] });
const lowCut = createParam(20, 300, 60, { mid: 100 });
const makeup = createParam(0, 12, 2);
const key = [hpf1(in[0], lowCut), hpf1(in[1], lowCut)];
const result = compressBus([in[0], in[1]], { threshold, ratio: ratios[amount], key, makeup: smooth(makeup, msToSamples(20)) });
out[0] = result[0];
out[1] = result[1];
```

- Take it for a mix, or for a group such as all drums, where a few dB make the parts sound like one. It lets the start of short hits through and comes back slowly after dense passages, so it is hard to notice. For a single sound, a precise shape or [ducking](#compress), take [`compress`](#compress), which has free values and reacts more to each peak: after a click of 1 ms at full scale, everything is turned down by up to 12 dB there, and by 1.4 dB here, both with a `ratio` of 4 and otherwise the defaults.
- `threshold` is the level in dB above which it turns down. If it is left out, it is -20, which takes about 2 to 4 dB from a mix with peaks between -6 and 0 dB. That is a good amount to start with.
- `ratio` is 2, 4 or 10, as in [`compress`](#compress). If it is left out, it is 2. The lower it is, the softer the compression sets in: the knee is 10 dB wide with 2, 5 dB with 4, and 2 dB with 10.
- `attack` is 0.1, 0.3, 1, 3, 10 or 30 ms, in samples as always. If it is left out, it is 10 ms. A longer one keeps more punch. That is the time for what is clearly above the `threshold`. At the `threshold` itself it takes longer, up to 2.6 times with a `ratio` of 10.
- With `autoRelease`, the release adapts to the music, and `release` does not count. A single hit is over after about 50 ms, but the longer the compression goes on, the slower the gain comes back: after a second, it takes more than 3 seconds. It is on if it is left out, and 0 turns it off.
- `release` is 100, 300, 600 or 1200 ms, in samples too, and only counts with an `autoRelease` of 0. If it is left out, it is 300 ms. It is the time towards no compression at all. If the level only falls a little, the gain gets to its new place sooner.
- For any other `ratio`, `attack` or `release`, the nearest step counts. Between two steps, the border is where both are equally far away as a factor: 3 counts as 4, and 5 ms as 3 ms. Switching between steps does not click.
- `makeup` is a gain in dB for the compressed signal, up to 100, and `mix` goes from the signal as it is at 0 to the compressed one at 1. If they are left out, they are 0 and 1. Both work as in [`compress`](#compress).
- It listens to its own result, not to what comes in, like the compressors in old mixing consoles. With a `key`, it listens to that, turned down by the same gain as the signal.
- A wave is only at its peak for a part of the time, so a tone is turned down a little less than a steady level: at full scale with a `ratio` of 4, by 14 dB instead of 15. With an `attack` of 30 ms and a `release` of 100 ms, it is less than 12.
- Low tones distort a little, because the gain moves within their waves: at -6 dB, 50 Hz gets 0.4% with the defaults. With the shortest `attack` and `release` and a `ratio` of 4, it is 3%, which gives a bass some grit.
- It has no saturation and does not delay the signal. What stays below the knee comes out exactly as it went in, once the gain is back.
- With knobs and a saturation, there is the machine [`Bus Compressor`](machines.md#bus-compressor).

### `limit`

<!-- search: limiter, limiting, brickwall, brick wall, ceiling, peak, clipping, clipper, maximizer, loudness, lookahead, look-ahead, latency, delay, true peak, inter-sample, mastering, master -->

`limit(signal, { ceiling, lookahead, release })`

A limiter: never lets a sample go beyond a level.

```c
// Makes the input louder, up to full scale but never beyond it.
const { limit } = useLib('std_dynamics');
const gainDb = createParam(0, 24, 6);
const releaseMs = createParam(10, 1000, 100, { mid: 100 });
const gain = smooth(dbToGain(gainDb), msToSamples(20));
const result = limit([in[0] * gain, in[1] * gain], { release: msToSamples(releaseMs) });
out[0] = result[0];
out[1] = result[1];
```

- `ceiling` is the highest level in dB. If it is left out, it is 0, which is full scale. No sample ever goes beyond it, however loud the signal is and however the options move.
- That goes for the samples, not for the curve between them, which can be a little higher where it becomes sound or is converted to another format. If that matters, leave some room with a `ceiling` of about -1.
- `lookahead` is how far it sees a peak coming, in samples, so that the gain can go down smoothly before it. If it is left out, it is 5 ms. It has to be [fixed](language.md#fixed-values) once the patch starts, goes from 0 to 4096, and a fraction is dropped.
- The result is late by exactly the `lookahead`. To mix it with another signal, [delay](language.md#delays) that by as much, with `floor(msToSamples(5))` samples for the default.
- With a `lookahead` of 0, nothing is late, but the gain drops at once at each peak, which distorts more. Low tones need a longer one: with the defaults, a loud tone stays clean from 100 Hz up, and has less than 0.1% of distortion at 50 Hz and about 0.6% at 30 Hz.
- `release` is the time in which the gain comes back after a peak. If it is left out, it is 100 ms. A shorter one is louder, but distorts low tones more.
- A signal that stays within the ceiling comes out exactly as it went in, only later.
- In a patch that plays too loud by mistake, the app [protects the output](app.md#loud-output) by itself. That clips or mutes, so it does not replace a limiter.
- With knobs, also for the gain before it, there is the machine [`Limiter`](machines.md#limiter).

### `noiseGate`

<!-- search: gate, noise gate, gating, expander, noise reduction, denoise, hiss, hum, bleed, background, silence, mute, threshold, hysteresis, hold, range, floor, gated reverb, drums, sidechain, side chain -->

`noiseGate(signal, { threshold, hysteresis, attack, hold, release, range, key })`

A noise gate: turns down what is too quiet.

```c
// Takes away the noise between the sounds of a recording.
const { noiseGate } = useLib('std_dynamics');
const threshold = createParam(-80, 0, -40);
const holdMs = createParam(0, 500, 50, { mid: 50 });
const releaseMs = createParam(10, 1000, 100, { mid: 100 });
const result = noiseGate([in[0], in[1]], { threshold, hold: msToSamples(holdMs), release: msToSamples(releaseMs) });
out[0] = result[0];
out[1] = result[1];
```

- `threshold` is the level in dB at which it opens. If it is left out, it is -40. Set it above the noise, but below the quietest sound that you want to keep.
- `hysteresis` says by how many dB the level has to fall below the `threshold` before it closes. If it is left out, it is 6. This keeps it from opening and closing all the time while the level is close to the `threshold`. Less than 0 counts as 0.
- `attack` is the time in which it opens, so here it is the way back to the signal as it is. If it is left out, it is 1 ms. A shorter one keeps more of the start of a drum, but can click, and a longer one makes the start softer.
- `hold` is a time in samples too. The gate stays open for as long after the last peak that was loud enough, and only then the `release` begins. If it is left out, it is 50 ms.
- A wave goes through 0 all the time, so the `hold` also has to last from one of its peaks to the next. The default is enough for any tone from 20 Hz up. With less than 10 ms, the gate can close and open again within the waves of a bass, which distorts it.
- `release` is the time in which it closes. If it is left out, it is 100 ms. The sound falls evenly, by about 9 dB in each `release`, like something that fades out by itself. A long one keeps the end of a sound, and a short one cuts it off.
- `range` is by how many dB the closed gate turns down. If it is left out, it is 80, which is close to silence. With 10 to 20, some of the noise stays, which is often less noticeable than if it comes and goes. `1 / 0` makes it silent, and 0 or less does nothing.
- With a `key`, the signal is only heard while something else plays, such as a chord in the rhythm of a drum.
- It does not delay the signal, so it only begins to open once a sound has reached the `threshold`. A gate that is fully open leaves the signal exactly as it is.
- It is an effect, and not one of the [gates](language.md#triggers) that an envelope such as [`adsr`](#adsr) takes. Those are conditions, which say how long a note lasts.
- With knobs for all of this, there is the machine [`Noise Gate`](machines.md#noise-gate).

### `transients`

<!-- search: transient shaper, transient designer, attack, sustain, punch, snap, click, body, tail, decay, room, ambience, tighten, drums, percussion, envelope, expander, sidechain, side chain -->

`transients(signal, { attack, sustain, key })`

Makes attacks and tails louder or softer.

```c
// More punch and less tail for the drums of a beat.
const { transients } = useLib('std_dynamics');
const { kick, snare } = useLib('std_drums');
const { stepTrig } = useLib('std_seq');
const attack = createParam(-24, 24, 6);
const sustain = createParam(-24, 24, -9);
const isBackbeat = wrap(floor(beats), 0, 2) == 1;
const drums = kick(stepTrig(beats)) * 0.25 + snare(stepTrig(beats) * isBackbeat) * 0.2;
const result = transients([drums], { attack: smooth(attack, msToSamples(20)), sustain: smooth(sustain, msToSamples(20)) });
out[0] = result[0];
```

- `attack` is by how many dB the start of each sound gets louder, or softer if it is negative. Unlike in the rest of this lib, it is an amount and not a time. More gives a drum more punch, and less moves it into the background.
- `sustain` is the same for what comes after the start, while the sound fades out. More brings out the body of a drum and the room around it, and less makes it short and dry.
- Both go from -24 to 24, and are 0 if they are left out. With both at 0, the signal comes out exactly as it went in.
- They are also the most that the gain ever changes. A hit after a pause gets all of the `attack` at first, about 70% of it after 20 ms, and less than 20% after 50 ms. The faster a sound fades out, the more of the `sustain` it gets: about 90% if it falls by 60 dB in a second, and less than half if that takes three.
- There is no threshold, because it only compares the level with what it was just before. So quiet sounds are shaped like loud ones.
- What stays equally loud, such as a held tone, is left alone. Dense chords and noise are never quite steady, so with large amounts their level moves a little.
- The noise after a tail is turned up along with it, but only for a little more than half a second.
- The `attack` can raise the peaks by its full amount, and a lot of `sustain` can make the body of a kick louder than its start. If that is too loud, put [`limit`](#limit) after it.
- With a `key`, the hits of another sound shape the signal, such as a chord that gets louder with each hit of a drum.
- It does not delay the signal, and its times are fixed. For other times, there is [`compress`](#compress): a long `attack` there brings out the start of each sound too, but only above its `threshold`.
- With knobs, there is the machine [`Transient Shaper`](machines.md#transient-shaper).

## `std_env`

<!-- search: standard library, envelope, modulation -->

[Envelopes](recipes.md#envelopes) in a single call. They give a level from 0 to 1, to multiply a sound with or to move anything else. Lengths are in samples, so [`msToSamples`](reference.md#mstosamples) and [`beatsToSamples`](reference.md#beatstosamples) both work.

[`ad`](#ad) is for triggers: it always runs to its end, and [`adWithEnd`](#adwithend) also tells when it gets there. [`adsr`](#adsr) and [`ar`](#ar) are for gates: they last until the gate closes. For a shape that you draw, [`curvePosition`](#curveposition) gives the place in it.

### `ad`

<!-- search: envelope, attack, decay, percussive, percussion, pluck, drum, LFO, loop, cycle, retrigger, trigger, curve, bend, one-shot -->

`ad(trig, { attack, decay, attackBend, bend, loop })`

An envelope that rises and falls on each trigger.

```c
// A soft tone on every beat, with a slow loop that makes it swell.
const { ad } = useLib('std_env');
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const env = ad(stepTrig(beats), { attack: msToSamples(5), decay: beatsToSamples(0.8) });
const swell = ad(0, { attack: secToSamples(3), decay: secToSamples(3), bend: 0, loop: 1 });
out[0] = sine(330) * env * (0.2 + 0.8 * swell) * 0.3;
```

- It rises from 0 to 1 during `attack`, in a straight line unless there is an `attackBend`, and falls back to 0 during `decay`. After that, it is exactly 0, as before the first trigger, so `if (env > 0)` can [skip](language.md#running-only-one-side) what would be silent.
- `trig` is any [condition](language.md#conditions). A gate counts as one trigger, when it opens. The envelope starts on that sample, like the value of [`hold`](#hold).
- A trigger before the end starts the attack again from the level reached so far, so it does not click. The attack still takes its full length.
- `bend` is the amount of [`curve`](reference.md#curve) for the decay. If it is left out, it is 4, which falls quickly at first. 0 is a straight line, and a negative amount falls slowly at first.
- `attackBend` is the same for the attack: a positive amount rises quickly at first, and a negative one slowly. If it is left out, it is 0.
- With `loop`, it starts again whenever it ends, and needs no trigger to begin, so it works as an LFO with a shape of its own. A trigger starts the round again from the current level. `loop` can change: once it is 0, the last round still ends. If it is left out, there is no loop.
- A length of 0 or below is a jump. If both are, the level stays at 0.
- The lengths can change at any time. The envelope then goes on from the same place in its shape, faster or slower.
- For notes of different levels, multiply: `env * hold(level, trig)`. If a note can start before the last one has ended, the level jumps there.
- The standard machine [`Envelope`](machines.md#envelope) has knobs for it.

### `adWithEnd`

<!-- search: envelope, attack, decay, loop, cycle, end of cycle, EOC, end of rise, chain, follow, circle, trigger, LFO -->

`adWithEnd(trig, { attack, decay, attackBend, bend, loop })`

An envelope like `ad` that also tells when it ends.

```c
// A tone rises and falls in a loop. A second one answers whenever it is silent again.
const { adWithEnd, ad } = useLib('std_env');
const { sine } = useLib('std_osc');
const low = adWithEnd(0, { attack: msToSamples(300), decay: msToSamples(700), loop: 1 });
const high = ad(low.end, { attack: msToSamples(2), decay: msToSamples(400) });
out[0] = (sine(220) * low.level + sine(660) * high) * 0.2;
```

- It gives an [object](language.md#objects). `level` is what [`ad`](#ad) gives with the same options, and `end` is a [trigger](language.md#triggers) on the sample on which a round ends, which is the first one at 0.
- With `loop`, there is a trigger after each round, on the sample on which the next one starts. Because that need not be exactly on the end of the round, the level can already be a little above 0.
- A round that is started again before its end gives no trigger, also if that is on the very sample on which it would end.
- If a loop is shorter than two samples, the triggers of its rounds merge into a single one that does not end.

### `adsr`

<!-- search: envelope, attack, decay, sustain, release, gate, button, held note, keyboard, note on, note off, synth, retrigger, bend -->

`adsr(gate, { attack, decay, sustain, release, bend })`

An envelope with a sustain level, for gates.

```c
// A tone that is open for half of every second beat.
const { adsr } = useLib('std_env');
const { sine } = useLib('std_osc');
const sustain = createParam(0, 1, 0.4);
const env = adsr(fract(beats / 2) < 0.5, {
  attack: msToSamples(10),
  decay: msToSamples(200),
  sustain,
  release: msToSamples(500),
});
out[0] = sine(330) * env * 0.3;
```

- It rises from 0 to 1 in a straight line during `attack`, falls to the level `sustain` during `decay`, and stays there. Once the gate closes, it falls to 0 during `release`. After that, it is exactly 0, as before the gate opens for the first time, so `if (env > 0)` can [skip](language.md#running-only-one-side) what would be silent.
- `gate` is any [condition](language.md#conditions), such as a [button](language.md#buttons). The attack and the release start on the sample on which it changes. A gate that is open from the start begins with the attack.
- Whenever the gate changes, the envelope goes on from the level reached so far, so it does not click. This goes for a gate that closes during the attack or the decay, and for one that opens during the release. Each part still takes its full length.
- A trigger, which is a gate of a single sample, closes before the attack gets anywhere. Unless `attack` is 0, nothing is heard. For triggers, use [`ad`](#ad).
- `sustain` is a level from 0 to 1. It can move while the gate is open, and the envelope follows it at once. To avoid clicks from a knob, [`smooth`](reference.md#smooth) it. The release starts from the last level.
- `bend` is the amount of [`curve`](reference.md#curve) for the decay and the release. If it is left out, it is 4, which falls quickly at first. 0 is a straight line, and a negative amount falls slowly at first.
- A length of 0 or below is a jump.
- The lengths can change at any time. The envelope then goes on from the same place in its shape, faster or slower.
- The recipe [Sustain and release](recipes.md#sustain-and-release) shows how to build an envelope like this one by hand.

### `ar`

<!-- search: envelope, attack, release, gate, button, held note, pad, organ, fade in, fade out, ASR, bend -->

`ar(gate, { attack, release, bend })`

An envelope that stays up while a gate is open.

```c
// A tone for as long as the button is held.
const { ar } = useLib('std_env');
const { sine } = useLib('std_osc');
const play = createButton();
const env = ar(play, { attack: msToSamples(50), release: msToSamples(800) });
out[0] = sine(330) * env * 0.3;
```

- It rises from 0 to 1 in a straight line during `attack`, and stays at 1. Once the gate closes, it falls back to 0 during `release`.
- Everything else is the same as for [`adsr`](#adsr).

### `curvePosition`

<!-- search: envelope, drawn, breakpoints, multi-segment, multisegment, MSEG, sustain, hold, loop, gate, button, held note, playhead, phase, position, createParamCurve -->

`curvePosition(gate, { length, loopStart, loopEnd, restart })`

The position to read in a curve, for a gate.

```c
// A tone on every second beat, which pulses until its gate closes.
const { curvePosition } = useLib('std_env');
const { sine } = useLib('std_osc');
const shape = createParamCurve(0, 1, [[0, 0], [0.05, 1], [0.2, 0.3], [0.4, 0.8], [0.6, 0.3], [1, 0, 4]]);
const position = curvePosition(fract(beats / 2) < 0.7, { length: secToSamples(1), loopStart: 0.2, loopEnd: 0.6 });
out[0] = sine(330) * shape.read(position) * 0.3;
```

- Once the gate opens, it goes from 0 to 1 within `length` samples. A [drawn curve](language.md#drawn-curves) that is read there becomes an envelope, and several curves can share the position.
- With `loopStart` and `loopEnd`, which are positions too, it goes round between the two for as long as the gate is open. Once the gate closes, it goes on from where it is to 1. If the gate closes before the loop, it goes straight through.
- With `loopEnd` only, or with both the same, it stays there until the gate closes, which makes a sustain. With `loopStart` only, the loop ends at 1. Without either, it goes to 1 however long the gate is open.
- Before the gate opens for the first time and after the end, it is exactly 1. A curve that ends at 0 is therefore silent then, and one that ends above 0 is never silent.
- `gate` is any [condition](language.md#conditions). The position is 0 on the sample on which it opens. A trigger plays the curve once.
- If the gate opens again before the end, the position goes back to 0. If the curve has another height there, that is a jump, which can click. To soften it, [`smooth`](reference.md#smooth) what the curve gives, as in `smooth(shape.read(position), msToSamples(5))`. [`adsr`](#adsr) does not have this problem.
- `restart` is a trigger that goes back to 0 as well, also while the gate is open. With a gate that is always open, `loopStart: 0` and a trigger here, the whole curve repeats and still starts on time. If it is left out, only the gate starts it.
- The loop makes a jump as well, unless the curve has the same height at both ends. A round takes exactly `(loopEnd - loopStart) * length` samples, also if that is a fraction, so it stays in time.
- `length` can change at any time. The position then goes on from the same place, faster or slower. With 0 or below, it jumps to `loopEnd`, and to 1 once the gate closes.
- The loop can change as well. If `loopEnd` moves back past the position, that jumps into the loop. If it moves further on, the position goes there at its normal speed.
- Both ends are limited to the range from 0 to 1, and a `loopStart` beyond `loopEnd` counts as the same. They are positions, not points, so they stay where they are when you move a point [on the page](app.md#curves). If they are params, the option `marks` of [`createParamCurve`](reference.md#createparamcurve) shows them there. With [`shape.show(position)`](reference.md#createparamcurve), the page also marks the position itself, except before the start and after the end.
- The standard machine [`Curve Envelope`](machines.md#curve-envelope) has knobs for it, and starts again without a click.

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
- For an allpass with a delay, which blurs a sound as in a reverb, there is [`diffuse`](#diffuse) in `std_delays`.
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
- At `hz`, `low`, `high` and `band` are all Q times as loud as the input. That is 20 dB louder at 0.95, so turn the output down. `band * (2 - 2 * resonance)` has a peak of 0 dB, as in the [formant filter](recipes.md#formant-filter).
- `drive` saturates the resonance with [`tanh`](reference.md#tanh). The higher it is, the more the filter holds back what is loud around `hz`, while quiet signals pass as they are. If it is left out or 0, the filter is linear.
- It stays stable however fast `hz` moves, so it is the one to modulate.

### `lpf4`

<!-- search: lowpass, low-pass, LPF, Butterworth, steep, slope, four-pole, fourth-order, high cut, flat, clean, cutoff -->

`lpf4(x, hz)`

A steep lowpass with 24 dB per octave.

```c
const filters = useLib('std_filters');
const cutoff = createParam(20, 20000, 1000, { mid: 640 });
out[0] = filters.lpf4(in[0], cutoff);
```

- It is a Butterworth filter, which has no resonance: the level stays as flat as it can be up to `hz`, where the output is 3 dB quieter than the input, exactly so at any sample rate.
- A sudden change of the input overshoots a little, by about 11%.
- If `hz` is 0, the output stays where it is.
- It stays stable however fast `hz` moves. For a filter with resonance, take [`svf`](#svf).

### `hpf4`

<!-- search: highpass, high-pass, HPF, Butterworth, steep, slope, four-pole, fourth-order, low cut, rumble, flat, clean, cutoff -->

`hpf4(x, hz)`

A steep highpass with 24 dB per octave.

```c
// Takes the rumble away and leaves the rest as it is.
const filters = useLib('std_filters');
out[0] = filters.hpf4(in[0], 40);
```

- It is the counterpart of [`lpf4`](#lpf4): flat above `hz`, where the output is 3 dB quieter than the input, exactly so at any sample rate, and stable however fast `hz` moves.
- Both with the same `hz` do not add up to the input, unlike [`lpf1`](#lpf1) and [`hpf1`](#hpf1). To split a signal, take [`splitBands`](#splitbands).

### `splitBands`

<!-- search: crossover, Linkwitz-Riley, LR4, multiband, band splitter, split, bands, low, mid, high, lowpass, highpass, bandpass, compressor, saturation, isolator, kill, EQ, phase -->

`splitBands(x, freqs)`

Splits a signal into bands that add up again.

```c
// A level for each of three bands.
const { splitBands } = useLib('std_filters');
const low = createParam(0, 1, 1);
const mid = createParam(0, 1, 1);
const high = createParam(0, 1, 1);

const bands = splitBands(in[0], [200, 2000]);
out[0] = bands[0] * low + bands[1] * mid + bands[2] * high;
```

- `freqs` is a [list](language.md#lists) with the frequencies to split at, from low to high. The result is a list too, with one band more, also from low to high. A single frequency, as in `splitBands(x, [500])`, gives two bands, and an empty list only the signal itself.
- The bands have 24 dB per octave on each side. Where two of them meet, both are 6 dB quieter than the input, exactly so at any sample rate, and together as loud as the input. This is known as a Linkwitz-Riley crossover.
- The sum of all bands has the level of the input at every frequency, but not its phase, which each crossover turns by up to 360 degrees. So do not mix the bands with the dry signal, or some frequencies cancel out. Take the sum of the untouched bands as the dry signal instead.
- The same goes for an effect that delays one band. The others need the same delay.
- The frequencies can change on every sample, and it stays stable however fast they move. The level of the sum is only the same for each frequency while they stand still.
- A frequency below the one before it is raised to that one. The band between them is then not silent, but a narrow one around that frequency, with a peak at -12 dB.
- Each further frequency costs more than the one before it, because all bands below have to follow its phase.
- [Multiband saturation](recipes.md#multiband-saturation) is a complete example, and [`compressBands`](#compressbands) a finished compressor for each band.

### `ladder`

<!-- search: transistor ladder, resonance, resonant, self-oscillation, oscillate, lowpass, low-pass, LPF, highpass, high-pass, HPF, bandpass, band-pass, four-pole, slope, saturation, drive, analog, synth, synthesizer, subtractive, bass, warm, fat, squelch, sweep, cutoff -->

`ladder(x, hz, { resonance, drive, keepBass })`

The round, resonant lowpass of analog synths.

```c
// A bass whose notes open the filter.
const filters = useLib('std_filters');
const osc = useLib('std_osc');
const cutoff = createParam(50, 5000, 300, { mid: 500 });
const resonance = createParam(0, 1, 0.7);
const drive = createParam(0.5, 4, 1);
const type = createParam({ choices: ['low24', 'low18', 'low12', 'low6', 'band12', 'high24'] });

const env = exp(-6 * osc.phasor(2));
const y = filters.ladder(osc.saw(55), cutoff * (1 + 8 * env), { resonance, drive, keepBass: 0.5 });
out[0] = y[type] * 0.25;
```

- It follows the circuit with transistors: four simple lowpasses in a row, called stages, and a feedback around them that makes the resonance.
- The result is an [object](language.md#objects), whose names say how many dB per octave each output falls by. `low6`, `low12`, `low18` and `low24` are the levels after each stage, so `low24` is the classic one. `band12` falls on both sides, and `high24` below `hz`. These two are mixed from the stages.
- `resonance` goes from 0 to 1, and is limited to 0.995, where the filter rings for long. If it is left out, it is 0. `low24` is then 12 dB quieter than the input at `hz`, because each stage takes 3 dB. At 0.75 it is as loud as the input there, and at 0.95 it is 14 dB louder.
- `drive` saturates each stage with [`tanh`](reference.md#tanh), which makes the filter warmer and rougher and holds back the resonance. Quiet signals pass as they are. It counts as a factor for the level, so 1 is subtle for a signal at half of full scale, and 4 is a lot. If it is left out or 0, the filter is linear.
- With a `drive` of about 0.3 or more, a `resonance` of 1 lets the filter oscillate by itself, close to a sine wave and in tune at `hz`. With a drive of 1, this starts at a resonance of about 0.95. Its level in `low24` is then about 0.1, or 0.5 with all of the bass kept, and gets lower with more drive. The outputs with a lower slope are louder, `band12` most of all, by a factor of 4. It needs some sound to start.
- The bass gets weaker with more resonance, as in the circuit: by 12 dB at 0.75. `keepBass` brings it back, from 0 for not at all to 1 for all of it. The resonance gets louder along with it, but the saturation stays as it is. `high24` loses nothing, so it does not change. If it is left out, it is 0.
- With a drive, high notes can have aliasing. An [`oversample`](reference.md#oversample) block around the filter takes most of it away, and the cutoff stays the same inside.
- It stays stable however fast `hz` moves. For a cleaner filter, which also takes less time to compute, take [`svf`](#svf).

### `diodeLadder`

<!-- search: diode ladder, acid, resonance, resonant, self-oscillation, oscillate, lowpass, low-pass, LPF, four-pole, saturation, drive, analog, synth, synthesizer, subtractive, bass, bassline, rubbery, squelch, sweep, cutoff -->

`diodeLadder(x, hz, { resonance, drive, keepBass })`

The rubbery, squelching lowpass of acid basses.

```c
// A bass line whose notes open the filter.
const filters = useLib('std_filters');
const osc = useLib('std_osc');
const cutoff = createParam(100, 2000, 500, { mid: 500 });
const resonance = createParam(0, 1, 0.8);
const drive = createParam(0.5, 8, 2, { mid: 2 });

const env = exp(-6 * osc.phasor(4));
const y = filters.diodeLadder(osc.saw(55), cutoff * (1 + 6 * env), { resonance, drive, keepBass: 1 });
out[0] = y * 0.3;
```

- It follows the circuit with diodes. Like [`ladder`](#ladder), it has four stages and a feedback around them, but each stage also loads the one before it, and the first has half the capacitor. The feedback goes through a highpass at 92 Hz, or at half of `hz` if that is lower.
- The result is a number, the lowpass after all four stages. It falls by 24 dB per octave far above `hz`, and reaches that slowly, with a softer knee than `ladder`.
- `hz` is where it resonates. Without resonance it already gets quieter far below: it is 3 dB down at about a tenth of `hz`, and 25 dB at `hz`, or up to 31 dB if `hz` is low. So it needs a higher `hz` than other filters to sound as bright.
- `resonance` goes from 0 to 1, and is limited to 0.995, where the filter rings for long. If it is left out, it is 0. At 0.95 the output is about as loud as the input at `hz`, and with all of the bass kept it already is at 0.5.
- `drive` saturates each stage with [`tanh`](reference.md#tanh), as in `ladder`: it makes the filter rougher and holds back the resonance, while quiet signals pass as they are. 1 is subtle for a signal at half of full scale, and 4 is a lot. If it is left out or 0, the filter is linear.
- With a `drive` of about 0.3 or more, a `resonance` of 1 lets the filter oscillate by itself, close to a sine wave and in tune at `hz`. With a drive of 1, this starts at a resonance of about 0.96. Its level is then about 0.02, or 0.5 with all of the bass kept, and gets lower with more drive. It needs some sound to start.
- The whole sound below `hz` gets much weaker with more resonance, as in the circuit: by 23 dB at 0.75. The highpass only saves what is lower than about 10 Hz. `keepBass` brings it back, from 0 for not at all to 1 for all of it, and makes the resonance louder along with it. As in `ladder`, the saturation stays as it is. If it is left out, it is 0.
- With a drive, high notes can have aliasing. An [`oversample`](reference.md#oversample) block around the filter takes most of it away, and the cutoff stays the same inside.
- It stays stable however fast `hz` moves. The recipe [Bassline](recipes.md#bassline) plays it with a sequence.

### `sallenKeyLow`

<!-- search: Sallen-Key, Sallen Key, resonance, resonant, self-oscillation, oscillate, lowpass, low-pass, LPF, two-pole, clipping, distortion, saturation, drive, analog, synth, synthesizer, subtractive, dirty, aggressive, screaming, scream, sweep, cutoff -->

`sallenKeyLow(x, hz, { resonance, drive })`

The dirty, screaming lowpass of analog synths.

```c
// The highpass and the lowpass in a row, with a resonance for each of them.
const filters = useLib('std_filters');
const osc = useLib('std_osc');
const highpass = createParam(20, 2000, 100, { mid: 200 });
const highResonance = createParam(0, 1, 0.5);
const lowpass = createParam(50, 8000, 500, { mid: 700 });
const lowResonance = createParam(0, 1, 0.9);
const drive = createParam(0.5, 4, 1);

const env = exp(-6 * osc.phasor(2));
const y = filters.sallenKeyHigh(osc.saw(55), highpass, { resonance: highResonance, drive });
out[0] = filters.sallenKeyLow(y, lowpass * (1 + 8 * env), { resonance: lowResonance, drive }) * 0.4;
```

- It follows the early version of the circuit: two simple lowpasses that load each other, and an amplifier that clips. What it gives is the output, and goes back into the first lowpass, which makes the resonance.
- The result is a number. It falls by 12 dB per octave above `hz`, half as steep as [`ladder`](#ladder), so more of the highs come through.
- `resonance` goes from 0 to 1, and is limited to 0.995, where the filter rings for long. If it is left out, it is 0. The output is then 7 dB quieter than the input at `hz`. At 0.57 it is as loud as the input there, and at 0.95 it is 19 dB louder. The bass stays as it is, unlike in the ladders.
- `drive` lets the amplifier clip, and holds back the resonance. What is loud gets cut off, with a sharper bend than that of [`tanh`](reference.md#tanh), and this also goes for what is far below `hz`. 1 is subtle for a signal at half of full scale, and 4 is a lot. If it is left out or 0, the filter is linear.
- More drive makes loud signals quieter. A gain after the filter, `pow(1 + pow(drive, 4), 1 / 8)`, makes up for half of that in dB. So quiet signals get louder instead: by 1 dB with a drive of 1, by 3 dB with 2 and by 6 dB with 4. The output never gets beyond this gain divided by `drive`, which is 2 with a drive of 0.5, 1.1 with 1 and 0.5 with 4.
- A loud signal takes the resonance away for as long as it clips, so with a drive, it screams between the peaks of the input.
- With a `drive` of about 0.2 or more, a `resonance` of 1 lets the filter oscillate by itself, in tune at `hz`. With a drive of 1, this starts at a resonance of about 0.91. Its level is then about 0.9, and gets lower with more drive, to about 0.45 with 4. That is a lot louder than in the ladders, unless those keep their bass. It needs some sound to start.
- With a drive, high notes can have aliasing. An [`oversample`](reference.md#oversample) block around the filter takes most of it away, and the cutoff stays the same inside.
- It stays stable however fast `hz` moves. For a cleaner filter with the same slope, take [`svf`](#svf).

### `sallenKeyHigh`

<!-- search: Sallen-Key, Sallen Key, resonance, resonant, self-oscillation, oscillate, highpass, high-pass, HPF, one-pole, clipping, distortion, saturation, drive, analog, synth, synthesizer, subtractive, dirty, aggressive, screaming, scream, thin, sweep, cutoff -->

`sallenKeyHigh(x, hz, { resonance, drive })`

The highpass that goes with `sallenKeyLow`.

```c
// Drums or a loop with a resonance that an LFO moves through the bass.
const filters = useLib('std_filters');
const osc = useLib('std_osc');
const resonance = createParam(0, 1, 0.8);
const drive = createParam(0.5, 4, 1);
const hz = 200 * pow(3, osc.sine(0.2));
out[0] = filters.sallenKeyHigh(in[0], hz, { resonance, drive }) * 0.4;
```

- It is the same circuit as [`sallenKeyLow`](#sallenkeylow), and only the input goes in elsewhere, so `resonance` and `drive` work in the same way, with the same gain, and so does the oscillation. With a drive, the highs clip as well.
- It falls by only 6 dB per octave below `hz`, so a part of the bass stays, and the resonance stands out from it.
- Without resonance, the output is 3 dB quieter than the input at `hz`. It is as loud as the input there at about 0.3, and 23 dB louder at 0.95.
- Before `sallenKeyLow`, as in the example there, the two leave a band between them, with a resonance at each end. With a drive, the order matters: the highpass takes away the bass that would make the lowpass clip.

### `comb`

<!-- search: comb filter, delay, feedback, resonator, resonance, resonant, tuned, pitch, string, pluck, plucked, Karplus-Strong, physical model, metallic, flanger, harmonics, damping, decay, tube, reverb, drive, saturation -->

`comb(x, hz, { feedback, damping, drive })`

A tuned feedback that rings like a string.

```c
// A plucked string: each note starts with one period of noise, which then goes round in the loop.
const { comb, dcBlocker } = useLib('std_filters');
const { phasor } = useLib('std_osc');
const transpose = createParam(-12, 12, 0);
const seconds = createParam(0.1, 10, 3, { mid: 2 });
const damping = createParam(0, 1, 0.4);
const drive = createParam(0, 4, 0);

const notes = [45, 52, 57, 60, 64, 60, 57, 52];
const time = phasor(0.5) * 8;
const hz = noteToHz(notes[time] + smooth(transpose, msToSamples(50)));
const pluck = fract(time) * hz < 4 ? noise() : 0;
const feedback = dbToGain(-60 / (hz * seconds));
out[0] = dcBlocker(comb(pluck, hz, { feedback, damping, drive })) * 0.4;
```

- It is a delay as long as one period of `hz`, whose output goes back into it. So `hz` and all of its multiples resonate, and what goes in keeps ringing at that pitch. The input itself comes out without a delay, and so does the start of a plucked note.
- `feedback` goes from -1 to 1, and is limited to 0.998 on both sides, so that it always fades. It is the factor for the level after each round. To fade by 60 dB in some seconds at any pitch, set it to `dbToGain(-60 / (hz * seconds))`, as in the example. If it is left out, it is 0.7.
- With a negative `feedback`, the sound is hollow and an octave lower: it resonates at half of `hz` and the odd multiples of that.
- The level is not evened out. The input passes as it is, and what goes on at a resonance gets up to `1 / (1 - abs(feedback))` times as loud. That is 3 times with 0.7, 10 times with 0.9 and 500 times at the limit, so turn the output down for anything longer than a pluck. A factor of `1 - abs(feedback)` keeps a steady tone at its level, and `sqrt(1 - feedback * feedback)` does so roughly for noise.
- `damping` is a lowpass in the loop. The highs then fade before the lows, as on a string. It goes from 0 for none to 1, where only a short, dull thud is left. It does the same to every note, as the lowpass is at `2 * hz / pow(damping, 3)`. If it is left out, it is 0.
- `drive` saturates the loop with [`tanh`](reference.md#tanh). It holds back a high feedback, so that the output never gets much louder than the input and `1 / drive` together. Quiet signals pass as they are. If it is left out or 0, the filter is linear. With a drive, high notes can have aliasing, which an [`oversample`](reference.md#oversample) block around the filter mostly takes away.
- `hz` is limited to at least 20 here. The pitch is within a cent up to 5000 Hz, and within 6 cents with a lot of damping, because the delay is shortened by what the lowpass delays.
- A jump of `hz` cuts into the sound that is in the delay, which can crackle. For a knob, take [`smooth`](reference.md#smooth), as in the example. A slow change bends the pitch.
- It stays stable however fast `hz` moves, but the highest harmonics fade faster while it does.
- 0 Hz is one of the resonances with a positive feedback, so a constant offset in the input gets loud as well. [`dcBlocker`](#dcblocker) takes it away.
- For a finished plucked string, there is [`pluck`](#pluck), and [`string`](#string) for one with a decay as a time.

### `hilbert`

<!-- search: Hilbert transform, quadrature, 90 degrees, phase, phase shift, analytic signal, single sideband, SSB, envelope follower, amplitude, all-pass, real, imaginary, sine and cosine -->

`hilbert(x)`

Two signals that are 90 degrees apart.

```c
// Shifts all frequencies up on the left and down on the right, with a single transform for both.
const { hilbert } = useLib('std_filters');
const shift = createParam(0, 200, 5, { mid: 20 });
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(shift)));
const angle = 2 * pi * phase.read();

const { re, im } = hilbert(in[0]);
out[0] = (re * cos(angle) - im * sin(angle)) * 0.4;
out[1] = (re * cos(angle) + im * sin(angle)) * 0.4;
```

- The result is an [object](language.md#objects). `re` and `im` both have the level of the input at every frequency, and `im` is 90 degrees behind `re`: if `re` is a cosine, `im` is the sine.
- So `re * cos(angle) - im * sin(angle)` shifts all frequencies up when `angle` grows, and with a plus they go down. For a single shift, [`freqShift`](#freqshift) does it all.
- `sqrt(re * re + im * im)` is the level of a sound at each moment. For a single tone it is steady, without the ripple that `abs` has.
- Both are turned in phase against the input, by an angle that depends on the frequency. Mixed with the input, either of them cancels out some frequencies, as in a phaser. For a dry signal that fits, take `re`.
- They are 90 degrees apart within 0.08 degrees, from 20 Hz to 20000 Hz at a sample rate of 44100 or more. Outside of this range, they get closer to the same phase.
- The turned phase changes the shape of a wave, so the peaks can be higher than those of the input, up to about 2.5 times with a square wave or noise.

### `freqShift`

<!-- search: frequency shifter, shift, single sideband, SSB, ring modulation, ring modulator, inharmonic, metallic, bell, detune, barber pole, barberpole, phaser, Hilbert, heterodyne -->

`freqShift(x, hz)`

Shifts all frequencies by the same number of Hz.

```c
// The knob goes down on the left and up on the right.
const { freqShift } = useLib('std_filters');
const hz = createParam(-500, 500, 80);
out[0] = freqShift(in[0], smooth(hz, msToSamples(20))) * 0.4;
```

- A tone of 440 Hz becomes one of 540 Hz if `hz` is 100, and one of 340 Hz if it is -100. This is not a change of pitch, which would multiply all frequencies: the harmonics of a note are no longer multiples of the lowest one, so it sounds like metal or a bell. A few Hz only detune it. For a change of pitch, there is [`pitchShift`](#pitchshift).
- `hz` can change on every sample without a click, also through 0. It is limited to half the sample rate, up and down.
- Each frequency keeps its level. At 0 Hz, the output is as loud as the input, but it is [turned in phase](#hilbert), and its peaks can be higher.
- Mixed with the input, a shift of less than about 1 Hz makes a phaser whose notches always move in the same direction.
- With [`hilbert`](#hilbert), the other sideband, which is what a ring modulator adds on the other side, is at -63 dB or lower from 20 Hz to 20000 Hz. Below, it gets louder: it is at about -23 dB at 10 Hz. A constant offset becomes a tone at `hz`, so put a [`dcBlocker`](#dcblocker) before it if there is one.
- What would get below 0 Hz comes back mirrored: 100 Hz shifted by -300 is at 200 Hz. If that disturbs, take the lows away first, as in `freqShift(hpf4(x, 300), -300)`.
- What would get above half the sample rate comes back mirrored too. An [`oversample`](reference.md#oversample) block around it takes that away, which only matters for large shifts.
- In a feedback, what is below 20 Hz can get up to 3 dB louder in each round, so put a highpass such as [`hpf1`](#hpf1) into the loop. The recipe [Spiral echo](recipes.md#spiral-echo) shows this.

### `lowpassGate`

<!-- search: lowpass gate, low-pass gate, LPG, vactrol, opto, pluck, plucked, percussion, percussive, woody, wood, drum, West Coast, VCA, VCF, envelope, trigger, gate, decay, ping, resonance, natural -->

`lowpassGate(x, level, { decay, resonance, mode })`

Plucks a sound: its level and its brightness fall together.

```c
// A melody from triggers alone. Every other note is softer, and so it is darker too.
const { lowpassGate } = useLib('std_filters');
const { stepTrig } = useLib('std_seq');
const { saw } = useLib('std_osc');
const decayMs = createParam(50, 4000, 1000, { mid: 600 });
const resonance = createParam(0, 0.9, 0.2);
const mode = createParam({ choices: ['both', 'lowpass', 'level'] });

const notes = [45, 57, 52, 60, 45, 64, 57, 55];
const time = beats * 4;
const accent = wrap(floor(time), 0, 2) == 0 ? 1 : 0.4;
const tone = saw(noteToHz(notes[time]));
out[0] = lowpassGate(tone, stepTrig(time) * accent, { decay: msToSamples(decayMs), resonance, mode }) * 0.25;
```

- It is a lowpass and a level, which open and close together. What moves them behaves like a vactrol, a lamp that shines on a light-sensitive resistor: it opens fast and closes slowly, and ever more slowly towards the end. Like this, a short trigger already sounds like something that was struck, such as wood or a drum.
- `level` goes from 0 for closed to 1 for open, and is limited to this range. It can be a trigger, a gate, an envelope or an LFO.
- A [trigger](#std_seq) opens it fully, although it only lasts for one sample. A lower one, as in `trig * 0.4`, opens it less, which gives a softer and darker sound. One that comes while it still closes goes on from there, without a click, and does nothing if it is still open further than that.
- It opens within 10 ms, and closes on its own once `level` is lower. If `level` falls more slowly than that, it follows it. So for a shape of your own, take an envelope from [`std_env`](#std_env) with a short `decay` here. If `level` moves as fast as a tone, it stays close to the peaks.
- `decay` is the time in samples in which it closes from 1 to 0.001, which is by 60 dB. At a tenth of this time, it is already 20 dB down, and at about half of it 40 dB. If it is left out, it is one second, `msToSamples(1000)`, and it is limited to at least 1 ms. A softer pluck is on the slower part from the start.
- `resonance` goes from 0 to 1 and is limited to 0.995, as in [`svf`](#svf), so the output can get much louder with a high one. If it is left out, it is 0. With more, the closing lowpass sweeps through the overtones.
- `mode` is a [symbol](language.md#symbols), which can [change](language.md#symbols-that-change), or a param with some of the modes as its [choices](language.md#choices). `'both'` moves the lowpass and the level, `'lowpass'` only the lowpass, and `'level'` only the level, without a filter. If it is left out, it is `'both'`.
- The lowpass falls by 12 dB per octave. It is at 20000 Hz times how far the gate is open, so at 2000 Hz when the level is down by 20 dB. Fully open, it takes away at most 0.4 dB at 10000 Hz with a sample rate of 48000, and 1.6 dB at 96000.
- Once closed, it is silent in all modes. `'lowpass'` alone lets the bass through for longest, and fades it out when it gets below 20 Hz.
- The recipe [Plucked folded FM](recipes.md#plucked-folded-fm) shows it with a sound that has many overtones.
- The standard machine [`Lowpass Gate`](machines.md#lowpass-gate) has knobs for it.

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

- `type` is a [symbol](language.md#symbols), which can [change](language.md#symbols-that-change), or a param with some of the types as its [choices](language.md#choices). `'low'` and `'high'` fall by 12 dB per octave. `'band'` is 0 dB at `hz` and falls by 6 dB per octave on both sides. `'notch'` takes `hz` out, and `'allpass'` only turns the phase, by -180 degrees at `hz`.
- `'bell'` changes the level around `hz` by `gain`. `'lowShelf'` does so below `hz` and `'highShelf'` above it, with half of the gain at `hz` itself.
- `gain` is in dB, from -100 to 100, and has no effect on the other types. If it is left out, it is 0.
- `q` goes from 0.1 to 100. The higher it is, the narrower are `'band'`, `'notch'` and `'bell'`. `'low'` and `'high'` are `q` times as loud as the input at `hz`. If it is left out, it is 0.707, with which these two and the shelves have no bump.
- The response is that of the Audio EQ Cookbook by Robert Bristow-Johnson. It stays stable however fast `hz`, `q` and `gain` move, as does [`svf`](#svf). Take that one for a drive, or for several outputs at once.
- The standard machine [`EQ`](machines.md#eq) has knobs for a low cut, two shelves and two bells.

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

## `std_granular`

<!-- search: standard library, granular, grain, grains, cloud, texture, freeze, particles, microsound, ambient -->

[`grains`](#grains) plays many short pieces of the input that overlap, each from another moment. The result is anything from a blur or a cloud to a single moment that stands still. [`fileGrains`](#filegrains) does the same with [audio files](language.md#audio-files), from any place in them and at any speed.

### `grains`

<!-- search: granular, granulator, grain, cloud, clouds, texture, freeze, hold, stutter, glitch, scatter, spray, density, overlap, pitch, transpose, detune, shimmer, pad, drone, ambient, time, window, stereo, random, jitter, microsound -->

`grains(signal, { time, scatter, length, hz, jitter, trig, semitones, detune, window, width, freeze, mix, maxTime })`

A cloud of short pieces of the latest input.

```c
// Hold the button to freeze the cloud, and turn the time to move through what it holds.
const { grains } = useLib('std_granular');
const timeMs = createParam(0, 2500, 300, { mid: 500 });
const semitones = createParam(-12, 12, 0, { step: 1 });
const hold = createButton();
const result = grains([in[0], in[1]], {
  time: msToSamples(timeMs),
  length: msToSamples(150),
  hz: 40,
  semitones,
  freeze: hold,
});
out[0] = result[0];
out[1] = result[1];
```

- It takes a stereo signal as a [list](language.md#lists), `[left, right]`, and gives one back, as the [effects of `std_delays`](#std_delays) and the [machines](machines.md) do. For a mono signal, there is [`toStereo`](#tostereo).
- `time` is how long ago the sound of a grain was, and `scatter` is how much further back it can be, at random. Both are in samples, so [`msToSamples`](reference.md#mstosamples) and [`beatsToSamples`](reference.md#beatstosamples) both work. If they are left out, they are 200 and 100 ms.
- `length` is that of a grain, in samples too, from 1 ms on. If it is left out, it is 100 ms. Below about 30 ms, the grains get a tone of their own, and long ones leave more of the sound as it was.
- `hz` is how many grains start per second. If it is left out, it is 20. With `length`, it decides how dense the cloud is: these defaults play two grains at a time. Up to 16 can play at once, and `hz` is limited to what they are enough for.
- `jitter` goes from 0, where the grains start evenly, to 1, where they are spread at random. If it is left out, it is 1. Evenly, 20 or more per second are heard as a tone.
- `trig` starts a grain too, on each [trigger](language.md#triggers) that holds for one sample. With a `hz` of 0, it starts all of them, such as in time with [`stepTrig`](#steptrig). If all 16 are playing, it does nothing.
- `semitones` changes the pitch, from -24 to 24, but not the tempo, and `detune` is how far that of each grain can be off at random, up or down. If they are left out, they are 0.
- `window` is the shape in which a grain fades in and out, one of the types of [`window`](#window) that end at 0: `'hann'`, which is the default, `'sine'`, `'triangle'`, `'tukey'`, `'blackman'`, `'blackmanHarris'` or `'gaussian'`. It can be a param with some of these as its [choices](language.md#choices).
- `width` goes from 0, where both sides stay as they are, to 1, where each grain can be anywhere between left and right. If it is left out, it is 1.
- `freeze` stops recording while it is on, which is any value but 0. The grains go on with what is there, for as long as you like, and `time` moves through it. The dry part is still heard.
- `mix` goes from the dry signal, as it is, at 0 to the grains alone at 1, in a straight line. If it is left out, it is 0.5.
- `maxTime` is how much of the input is kept, in samples. If it is left out, it is 3 s. It has to be [fixed](language.md#fixed-values) once the patch starts, and each call takes twice as much from the [limit for all tables](reference.md#createtable) of a patch.
- A grain keeps the settings that it starts with, so all of them can change on every sample without a click. Only `window` counts at once, with a short fade. For a knob that changes `mix`, use [`smooth`](reference.md#smooth), so that it does not crackle.
- A grain never gets to the latest sample, or a freeze would cut it off. So it always starts at least its own length ago, twice that for a shift up by an octave, even if `time` is less.
- The level stays about the same, however many grains there are. With fewer than two at a time, there are gaps, so it is quieter. Without a `scatter` or a shift, dense grains add up to the input as it was, only later.
- In a feedback loop, some moments can still get louder on each round, so limit what goes back, such as with [`tanh`](reference.md#tanh).
- Without a `freeze`, the grains follow the input, so this cannot stretch it.
- With the defaults, it takes about 13 times the computing time of a [`pingPong`](#pingpong), and with all 16 grains about five times as much as that.
- With knobs for all of this, there is the machine [`Granular`](machines.md#granular).
- To see how grains work, there is the recipe [Grains](recipes.md#grains).

### `fileGrains`

<!-- search: granular, granulator, grain, cloud, clouds, texture, audio file, sample, sampler, time stretch, timestretch, stretch, scan, slow motion, freeze, scatter, spray, density, pitch, detune, reverse, pad, drone, ambient, microsound -->

`fileGrains(files, { file, position, scatter, length, hz, jitter, trig, semitones, detune, reverse, window, width })`

A cloud of short pieces of audio files.

```c
// Goes through the files at the speed of the knob, and keeps their pitch.
const { fileGrains } = useLib('std_granular');
const files = createAudioFiles(8);
const speed = createParam(-2, 2, 0.25);
const place = createZbuf();
place.write(wrap(place.read() + speed / files[0][0].length, 0, 1));
out = fileGrains(files, { position: place.read(), hz: 40 });
```

- It takes a list from [`createAudioFiles`](reference.md#createaudiofiles), and gives a stereo signal as a [list](language.md#lists), `[left, right]`. For a single file, create a list for one.
- `file` is the number of the file that a grain reads, as an index of the list. If it is left out, it is 0. With a random number, such as `noise() * 2 + 2`, the files mix in one cloud.
- `position` is the place in the file, from 0 at its beginning to 1 at its end. If it is left out, it is 0. It can stand still for as long as you like. A position that moves on by `1 / files[0][0].length` per sample goes through the file at its natural speed, and a slower one stretches it.
- `scatter` is how far from there a grain can start at random, before or after, in samples. If it is left out, it is 20 ms. Without any, a position that stands still sounds like a tone.
- `semitones` goes from -48 to 48. A high one can sound rough, because what gets above half the sample rate comes back mirrored.
- `reverse` plays a grain backwards, if it is any value but 0. For some of them, compare a random number, as in `noise() > 0.5`.
- `length`, `hz`, `jitter`, `trig`, `detune`, `window` and `width` are as for [`grains`](#grains), with up to 16 grains at once too.
- A grain keeps the settings that it starts with, so all of them can change on every sample without a click. Only `window` counts at once, with a short fade.
- A grain stays within its file. Only a file that is shorter than the grain repeats in it.
- The level stays about that of the files, however many grains there are. With fewer than two at a time, there are gaps, so it is quieter.
- With knobs for all of this, there is the machine [`Grain Cloud`](machines.md#grain-cloud).

### `grainTrig`

<!-- search: granular, grain, trigger, random, density, dust, rate, jitter, clock, rhythm -->

`grainTrig(hz, { jitter })`

A trigger at a rate, evenly or at random.

```c
// A click at each of the triggers.
const { grainTrig } = useLib('std_granular');
const jitter = createParam(0, 1, 1);
out[0] = grainTrig(8, { jitter }) * 0.5;
```

- This is what starts the grains of [`grains`](#grains) and [`fileGrains`](#filegrains). Pass it to their `trig`, with a `hz` of 0, to use the same triggers for something else too.
- `hz` is how many there are per second, up to one per sample.
- `jitter` goes from 0, where they are even, to 1, where each is anywhere in its share of the time. So the number per second stays the same. If it is left out, it is 1.

## `std_lists`

<!-- search: standard library, array, sequence, pattern, operators -->

Functions that take [lists](language.md#lists) and give new ones. They can be chained, as in `reverse(join(a, b))`.

- They are for combining lists, and for giving a new one to something else, such as [`stretch`](#stretch) or [`pick`](#pick). To only read a list in another order, change the index, which [goes round](language.md#picking-by-number): `list[-1 - floor(time)]` is backwards, and `list[time + 1]` starts with the second item.
- The items can be anything that a list can hold, and the lists that go in stay as they are.
- How many items a list has must be known while compiling. For the values of a table or of sliders, make a list of them first, as in `reverse(makeList(sliders))`.
- An index that changes [computes all items](language.md#picking-by-number) on every sample. For a long pattern of constant values, a [table](reference.md#createtable) made from the result is cheaper: `createTable(join(a, b))`.

### `reverse`

<!-- search: backwards, retrograde, mirror, palindrome, flip -->

`reverse(list)`

The items from the last to the first.

```c
// A melody that is played forwards and then backwards.
const { join, reverse } = useLib('std_lists');
const { sine } = useLib('std_osc');
const { stepTrig } = useLib('std_seq');
const time = beats * 4;
const melody = [57, 60, 64, 62];
const notes = join(melody, reverse(melody));
const timer = createTimer();
timer.restart(stepTrig(time));
out[0] = sine(noteToHz(notes[time])) * exp(-timer.read() / msToSamples(80)) * 0.2;
```

- The ends are played twice here. [`bounce`](#bounce) goes back and forth without that.

### `rotate`

<!-- search: shift, move, offset, phase, canon, rotation, later, earlier -->

`rotate(list, shift)`

Moves all items later by a number of positions.

```c
// Two voices with the same lengths, of which the second one starts with the last length.
const { rotate } = useLib('std_lists');
const { sine } = useLib('std_osc');
const { stepTrig, stretch } = useLib('std_seq');
fn play(lengths, note) {
  const timer = createTimer();
  timer.restart(stepTrig(stretch(beats * 4, lengths)));
  return sine(noteToHz(note)) * exp(-timer.read() / msToSamples(80)) * 0.2;
}
const lengths = [3, 3, 4, 2, 4];
out[0] = play(lengths, 57);
out[1] = play(rotate(lengths, 1), 64);
```

- `rotate([1, 2, 3, 4], 1)` gives 4, 1, 2, 3, so what leaves the end comes to the front. A negative `shift` moves the items earlier. Fractions are rounded down.
- `shift` can change while the patch plays, if the items are numbers, or [objects or lists of the same shape](language.md#picking-objects-and-lists). Each item is then picked from all others, which takes a lot of time for a long list: twice as many items take four times as long. If only one item is read at a time, `list[time - floor(shift)]` gives the same for much less.

### `join`

<!-- search: concatenate, append, add, combine, chain, sections, song, form -->

`join(a, b)`

The items of one list, then those of another.

```c
// The first bar three times, and then another one.
const { join, slice } = useLib('std_lists');
const { sine } = useLib('std_osc');
const { stepTrig } = useLib('std_seq');
const time = beats * 2;
const a = [57, 60, 64, 60];
const b = [55, 59, 62, 67];
const notes = join(slice(a, 0, 3 * a.length), b);
const timer = createTimer();
timer.restart(stepTrig(time));
out[0] = sine(noteToHz(notes[time])) * exp(-timer.read() / msToSamples(120)) * 0.2;
```

- For more than two, join the result again: `join(a, join(b, c))`.
- One of them can be empty, and the result is then the same as the other one.

### `slice`

<!-- search: part, section, window, sublist, segment, repeat, loop, take, crop -->

`slice(list, start, count)`

A number of items from a position on.

```c
// Four notes of a longer melody. The param moves on to others.
const { slice } = useLib('std_lists');
const { sine } = useLib('std_osc');
const { stepTrig } = useLib('std_seq');
const start = createParam(0, 7, 0, { step: 1 });
const time = beats * 4;
const melody = [57, 60, 64, 62, 67, 64, 69, 72];
const notes = slice(melody, start, 4);
const timer = createTimer();
timer.restart(stepTrig(time));
out[0] = sine(noteToHz(notes[time])) * exp(-timer.read() / msToSamples(80)) * 0.2;
```

- `slice([1, 2, 3, 4], 1, 2)` gives 2, 3. The first item has the position 0. A negative `start` counts from the end, and fractions are rounded down.
- Past the end, it goes on with the first item. So a `count` above the length repeats the list: `slice(list, 0, 2 * list.length)` has it twice.
- `count` has to be a [constant expression](language.md#constant-expressions) and a whole number. `start` can change while the patch plays, with the same limits as the shift of [`rotate`](#rotate).

### `interleave`

<!-- search: alternate, zip, lace, weave, in turns, merge, mix -->

`interleave(a, b)`

The items of two lists in turns.

```c
// A melody, with a low note after each of its notes.
const { interleave } = useLib('std_lists');
const { sine } = useLib('std_osc');
const { stepTrig } = useLib('std_seq');
const time = beats * 4;
const notes = interleave([69, 72, 76, 74], [45, 45, 48, 43]);
const timer = createTimer();
timer.restart(stepTrig(time));
out[0] = sine(noteToHz(notes[time])) * exp(-timer.read() / msToSamples(80)) * 0.2;
```

- `interleave([1, 2], [7, 8])` gives 1, 7, 2, 8.
- What a longer list has left comes at the end: `interleave([1, 2, 3], [7])` gives 1, 7, 2, 3. So every item is there exactly once.

## `std_modulation`

<!-- search: standard library, modulation, effect, LFO, sweep, swirl, movement, stereo, sync, tempo, rate, vibrato -->

Effects that an LFO moves, a slow wave that is not heard itself.

```c
// A phaser that takes four beats for each sweep, however fast they are.
const { phaser } = useLib('std_modulation');
const result = phaser([in[0], in[1]], { hz: 0, phase: beats / 4 });
out[0] = result[0];
out[1] = result[1];
```

This is what goes for all of them:

- They take a stereo signal as a [list](language.md#lists), `[left, right]`, and give one back, as the [effects of `std_delays`](#std_delays) and the [machines](machines.md) do. For a mono signal, there is [`toStereo`](#tostereo).
- `hz` is how often the LFO swings per second. It goes on whether Play is on or off.
- `phase` moves the place in the swing, as a part of a period, and can change on every sample. If it is left out, it is 0. With a `hz` of 0, it moves the effect alone: `beats / 4` follows the [tempo](app.md#tempo), and half of an envelope goes from one end of the swing to the other. If `hz` only gets to 0 while the patch plays, the LFO stops where it is, and `phase` counts from there.
- `spread` is how far the right side is ahead of the left one, as a part of a period too. With 0, both move together, and with 0.5 in opposite directions.
- All of these can jump without a click, and so can the ends of the swing, such as `low`, `time` or `depth`.

[`phaser`](#phaser), [`flanger`](#flanger) and [`chorus`](#chorus) also have a `mix`:

- It goes from the dry signal, as it is, at 0 to the effect alone at 1, in a straight line. If it is left out, it is 0.5, where these effects are strongest, because they come from the two together. Alone, what is left is mostly a slight vibrato.
- For a knob that changes `mix` or `feedback`, use [`smooth`](reference.md#smooth), so that it does not crackle.

### `phaser`

<!-- search: phase shifter, phasing, allpass, all-pass, notch, stages, poles, sweep, swirl, feedback, resonance -->

`phaser(signal, { hz, phase, spread, low, high, stages, feedback, mix })`

Moves a few notches up and down through the sound.

```c
const { phaser } = useLib('std_modulation');
const { saw } = useLib('std_osc');
const hz = createParam(0.05, 5, 0.3, { mid: 0.5 });
const x = saw(110) * 0.2;
const result = phaser([x, x], { hz, stages: 6 });
out[0] = result[0];
out[1] = result[1];
```

- The options that are not described here are [the same in all effects of the lib](#std_modulation). If they are left out, `hz` is 0.3 and `spread` 0.25.
- `low` and `high` are the ends of the sweep, in Hz, for the middle of the notches. It is at `low` where the phase is 0, and takes the same time for each octave. If they are left out, they are 200 and 2000. They are limited to 20 and just below half the [sample rate](reference.md#samplerate).
- `stages` is the number of allpasses in a row, from 1 to 16. Every two of them make a notch. It has to be [constant](language.md#constant-expressions). If it is left out, it is 4, for two notches, at about 0.4 and 2.4 times the middle.
- `feedback` sharpens the sound: the notches get wider, and a peak is left between them. A negative one makes the notches narrower instead. It is limited to 0.998 on both sides of 0. If it is left out, it is 0.4.
- With a `mix` of 0.5, the notches are complete, whatever the feedback is, and no steady tone gets louder than it was.
- To let an envelope sweep it, as in an auto-wah, use a `hz` of 0 and half of the envelope as the `phase`.
- With knobs for all of this, there is the machine [`Phaser`](machines.md#phaser).

### `flanger`

<!-- search: flanging, comb filter, jet, tape, short delay, sweep, metallic, feedback, resonance -->

`flanger(signal, { hz, phase, spread, low, high, feedback, mix })`

Mixes a sound with a copy that is barely late. How late it is swings, and moves gaps through the sound.

```c
// Noise shows the sweep best.
const { flanger } = useLib('std_modulation');
const x = noise() * 0.1;
const result = flanger([x, x], { feedback: 0.7 });
out[0] = result[0];
out[1] = result[1];
```

- The options that are not described here are [the same in all effects of the lib](#std_modulation). If they are left out, `hz` is 0.2 and `spread` 0.25.
- The time is one period of a frequency, which sweeps from `low` to `high` and back, in Hz. That frequency and its multiples stay, and halfway between them, the sound is gone. The sweep is at `low` where the phase is 0, and takes the same time for each octave. If they are left out, they are 150 and 2500, which is 6.7 and 0.4 ms. They are limited to 20 and just below half the [sample rate](reference.md#samplerate).
- `feedback` leaves less between the multiples, so that they ring more like a note. The sound also gets quieter, as less is left of it. A negative one makes the gaps narrower instead. It is limited to 0.998 on both sides of 0. If it is left out, it is 0.4.
- With a `mix` of 0.5, no steady tone gets more than a little louder than it was.
- For a resonance at a fixed pitch, there is [`comb`](#comb).
- With knobs for all of this, there is the machine [`Flanger`](machines.md#flanger).

### `chorus`

<!-- search: ensemble, detune, doubling, doubler, wide, widen, vibrato, short delay, strings, pad -->

`chorus(signal, { hz, phase, spread, time, depth, mix })`

Adds a copy that is slightly out of tune. This makes a sound wider and softer.

```c
const { chorus } = useLib('std_modulation');
const { saw } = useLib('std_osc');
const depth = createParam(0, 1, 0.3);
const x = (saw(110) + saw(165) + saw(220)) * 0.1;
const result = chorus([x, x], { depth });
out[0] = result[0];
out[1] = result[1];
```

- The options that are not described here are [the same in all effects of the lib](#std_modulation). If they are left out, `hz` and `spread` are both 0.5, so while the copy on one side is too high, the one on the other is too low.
- `time` is how late the copy is on average, in samples, so [`msToSamples`](reference.md#mstosamples) works. If it is left out, it is 7 ms. It is limited to 50 ms.
- `depth` is how far the time swings, as a part of `time`, from 0 to 1. With 0.3, it goes from 0.7 to 1.3 times as long. If it is left out, it is 0.3. The copy is latest where the phase is 0.
- The copy gets further out of tune with each of `hz`, `time` and `depth`. By default, that is up to about 11 cents.
- A vibrato is the copy alone: a `mix` of 1 and a `spread` of 0, with a `hz` of about 5.
- The [recipe](recipes.md#chorus) shows how it works.
- With knobs for all of this, there is the machine [`Chorus`](machines.md#chorus).

### `tremolo`

<!-- search: auto-pan, autopan, auto pan, panner, panning, amplitude modulation, AM, volume, level, pulse, rotate, side to side, ping-pong -->

`tremolo(signal, { hz, phase, spread, depth })`

Lets the level swing, also from side to side.

```c
// An auto-pan that takes two beats from left to right and back.
const { tremolo } = useLib('std_modulation');
const result = tremolo([in[0], in[1]], { hz: 0, phase: beats / 2, spread: 0.5, depth: 1 });
out[0] = result[0];
out[1] = result[1];
```

- The options that are not described here are [the same in all effects of the lib](#std_modulation). If they are left out, `hz` is 5 and `spread` 0.
- `depth` is how much is taken away at the lowest point, from 0 to 1: with 0.5, half of the level is left there, and with 1 nothing. If it is left out, it is 0.5.
- It is loudest where the phase is 0, so with `beats`, it is loudest on the beat. It never gets louder than the input.
- With a `spread` of 0.5, one side gets quieter while the other gets louder, so the sound starts on the left and goes to the right and back. With a `depth` of 1, both together keep the same power.
- The level is smoothed a little, over about 5 ms, so a `hz` far above 20 has less effect.
- The [recipe](recipes.md#tremolo) shows how it works, and has a menu for the note length.
- With knobs for all of this, there is the machine [`Tremolo`](machines.md#tremolo).

## `std_noise`

<!-- search: standard library, colored noise, coloured noise, noise color, hiss -->

Noises that are darker than [`noise`](reference.md#noise), which is white and has the same power at every frequency. Each call is a noise of its own, so one per channel gives a wide sound.

Both have an RMS level of -12 dB at any sample rate, about 7 dB below that of `noise`. They stay between -1 and 1: the rare peaks beyond that are cut off, which cannot be heard.

The machine [`Noise`](machines.md#noise) has both of them with a level knob, next to white noise at the same level and a crackle.

### `pink`

<!-- search: pink noise, 1/f, rain, surf, wind, test signal, -3 dB per octave -->

`pink()`

Noise that is equally loud in every octave.

```c
// Waves on a beach, different on each side.
const { pink } = useLib('std_noise');
const { sine } = useLib('std_osc');
const wave = 0.55 + 0.45 * sine(0.1);
out[0] = pink() * wave * 0.5;
out[1] = pink() * wave * 0.5;
```

- It falls by 3 dB per octave, within 0.7 dB from 20 to 20000 Hz.
- It consists of four lowpasses for the same noise. The recipe for [pink noise](recipes.md#pink-noise) explains how that works, with a filter for each octave.

### `brown`

<!-- search: brown noise, brownian, red noise, 1/f2, rumble, thunder, wind, -6 dB per octave -->

`brown()`

Deep noise, darker than pink.

```c
// Wind that rises and falls.
const { brown } = useLib('std_noise');
const { drift } = useLib('std_random');
const { svf } = useLib('std_filters');
const hz = 400 * pow(2, drift(0.5));
out[0] = svf(brown(), hz, { resonance: 0.6 }).low * 0.5;
```

- It falls by 6 dB per octave from about 50 Hz on. Close to half the sample rate, it falls a little less.
- Below 20 Hz it gets quieter again, so that it has no offset, and what is too low to hear does not take up the level.
- Most of its level is in the bass, so it sounds quieter than pink noise, above all on small speakers.

## `std_osc`

<!-- search: standard library, oscillator, wave, start phase, offset, reset, restart, retrigger, phase modulation, PM, FM, hard sync, kick -->

Oscillators. They start with the patch, or again with each trigger, and `hz` can be different for every sample. If it is negative, they run backwards.

All of them take two more options:

- `phase` moves the place in the wave, as a part of a period: 0.25 is a quarter further. Any number works, and only its fraction counts. If it is left out, it is 0.
- `reset` is a [trigger](language.md#triggers) that restarts the oscillator. On that sample, it is at `phase`, like at the start of the patch. A gate restarts it once, when it opens.

[`sine`](#sine), [`saw`](#saw), [`pulse`](#pulse) and [`triangle`](#triangle) have two more, for hard sync:

- `sync` is the frequency of a second oscillator, the master, which is not heard, but restarts the wave at each of its periods. The sound then has the pitch of `sync`, and `hz` changes its timbre. If it is left out, or 0 or below, there is none.
- `syncTo` is a signal to use as the master instead, such as another oscillator. It restarts the wave each time it rises through 0.

```c
// A kick on every beat. The reset gives each one the same attack.
const { ad } = useLib('std_env');
const { sine } = useLib('std_osc');
const { stepTrig } = useLib('std_seq');
const trig = stepTrig(beats);
const hz = 50 + 250 * ad(trig, { attack: 0, decay: msToSamples(80) });
const level = ad(trig, { attack: msToSamples(1), decay: msToSamples(300) });
out[0] = sine(hz, { reset: trig }) * level * 0.6;
```

```c
// Two LFOs, a quarter of a period apart, move a tone around between the sides.
const { sine } = useLib('std_osc');
const apart = createParam(0, 1, 0.25);
const tone = sine(330) * 0.2;
out[0] = tone * (0.5 + 0.5 * sine(0.5));
out[1] = tone * (0.5 + 0.5 * sine(0.5, { phase: apart }));
```

```c
// A synced saw that sweeps down on every beat. The pitch stays the same.
const { ad } = useLib('std_env');
const { saw } = useLib('std_osc');
const { stepTrig } = useLib('std_seq');
const hz = createParam(50, 1000, 110, { mid: 200 });
const env = ad(stepTrig(beats), { attack: msToSamples(2), decay: beatsToSamples(0.9) });
out[0] = saw(hz * (1 + 5 * env), { sync: hz }) * env * 0.3;
```

- A reset in the middle of the wave is a jump, which clicks if it is heard. It does not where the level is 0. [`ad`](#ad) and [`adsr`](#adsr) go on from the level reached so far, so with them, the sound has to end before the next trigger.
- A reset always falls on a sample, which has a lot of aliasing if it comes at audio rate. For that, there is `sync`.
- `phase` can change on every sample, which is phase modulation: `sine(220, { phase: 0.3 * sine(440) })`. [`fm`](#fm) is the short form of this, with more options. In `saw`, `pulse` and `triangle`, fast changes add aliasing, because the rounding only follows `hz`.
- A sync falls exactly between two samples and is rounded there, so it has little aliasing. For high notes, an [`oversample`](reference.md#oversample) block makes it cleaner still.
- Each sync goes back to `phase`. A `reset` restarts the master too.
- `sync` can change at any time, so `sync: isOn ? hz : 0` is a switch. Turned on, the wave goes on from where it is, and the first restart comes after a whole period of the master.
- To hear the master as well, add an oscillator with its frequency: `saw(hz) + saw(hz * 2.6, { sync: hz })`. Both start with the patch, so they stay together. If one has a `reset`, give the other the same.
- `syncTo` has as little aliasing with a sine, a triangle or a saw, whose way through 0 tells where it is between two samples. With a pulse, it has a little more. A gate only opens on a sample, so with one it is like a `reset`.
- The restarts of `syncTo` come one sample late, because it takes the next sample to know where the signal went through 0. While there is such a signal, `sync` does nothing. A `reset` only restarts the wave, not the signal.
- `sync` is limited to half the [sample rate](reference.md#samplerate), and with it, so is `hz`, as with `syncTo`. If `hz` gets close to that, a synced `sine` can go a little beyond -1 and 1.

### `phasor`

<!-- search: ramp, sawtooth, saw, phase, LFO -->

`phasor(hz, { phase, reset })`

Goes from 0 to 1, `hz` times per second.

```c
// Fades in twice per second.
const osc = useLib('std_osc');
out[0] = in[0] * osc.phasor(2);
```

- It starts at 0, and starts over before it gets to 1.
- [`phase` and `reset`](#std_osc) work as in all oscillators.
- As a sawtooth wave it has aliasing, which is heard at high frequencies. For a sound, use [`saw`](#saw).

### `sine`

<!-- search: sin, oscillator, LFO, vibrato, tremolo -->

`sine(hz, { phase, reset, sync, syncTo })`

A sine wave from -1 to 1.

```c
// A tone with vibrato.
const osc = useLib('std_osc');
out[0] = osc.sine(440 + 6 * osc.sine(5)) * 0.3;
```

- It starts at 0, and goes up first.
- [`phase`, `reset`, `sync` and `syncTo`](#std_osc) work as in all oscillators that have them.

### `table`

<!-- search: wavetable, oscillator, waveform -->

`table(wave, hz, { phase, reset })`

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
- [`phase` and `reset`](#std_osc) work as in all oscillators.

### `saw`

<!-- search: sawtooth, oscillator, waveform, antialiasing, anti-aliased, aliasing, bandlimited, band-limited, polyblep, synth, bass, lead, strings -->

`saw(hz, { phase, reset, sync, syncTo })`

A sawtooth wave from -1 to 1, with little aliasing.

```c
// Two saws, slightly out of tune with each other.
const { saw } = useLib('std_osc');
const frequency = createParam(20, 2000, 110, { mid: 200 });
out[0] = (saw(frequency * 1.003) + saw(frequency / 1.003)) * 0.15;
```

- It starts at -1, and rises. If `hz` is negative, it falls.
- [`phase`, `reset`, `sync` and `syncTo`](#std_osc) work as in all oscillators that have them.
- Its phase is that of [`phasor`](#phasor), so it is the same as `2 * phasor(hz) - 1`, except for the samples right before and after each jump. These are rounded (2-point polyBLEP), which also holds while `hz` changes fast.
- The rounding makes the highest harmonics a little quieter: at 48 kHz, by 1.3 dB at 10 kHz and 3 dB at 15 kHz.
- `hz` is limited to half the [sample rate](reference.md#samplerate) in both directions.
- At 0 Hz it stands still, which is a DC offset.

### `pulse`

<!-- search: square, rectangle, PWM, pulse width, duty cycle, oscillator, waveform, antialiasing, anti-aliased, aliasing, bandlimited, band-limited, polyblep, synth, bass, lead -->

`pulse(hz, { width, phase, reset, sync, syncTo })`

A square or pulse wave, with little aliasing.

```c
// A tone whose width moves slowly.
const { pulse, sine } = useLib('std_osc');
out[0] = pulse(110, { width: 0.5 + 0.4 * sine(0.3) }) * 0.2;
```

- `width` is the part of each period for which it is high, from 0 to 1. If it is left out, it is 0.5, which makes a square wave. It can change at any time.
- It starts with the high part. If `hz` is negative, it runs backwards.
- [`phase`, `reset`, `sync` and `syncTo`](#std_osc) work as in all oscillators that have them.
- It has no DC offset at any width, so it does not always go from -1 to 1. It is high at `2 - 2 * width` and low at `-2 * width`: from -1 to 1 with 0.5, and from -0.2 to 1.8 with 0.1. Leave room for peaks of up to 2 if it can get narrow.
- The narrower or wider it gets, the quieter it is. At 0 and 1, it is silent.
- For a gate or an LFO that is 0 or 1, compare a phase instead, as in `phasor(2) < width`.
- The antialiasing and the limits of `hz` are the same as for [`saw`](#saw).

### `triangle`

<!-- search: triangular, ramp, skew, slope, asymmetric, variable shape, LFO, oscillator, waveform, antialiasing, anti-aliased, aliasing, bandlimited, band-limited, polyblamp, synth, bass, lead, flute -->

`triangle(hz, { rise, phase, reset, sync, syncTo })`

A triangle wave from -1 to 1, with little aliasing.

```c
// A soft tone that slowly gets brighter, up to a saw, and soft again.
const { triangle } = useLib('std_osc');
out[0] = triangle(220, { rise: 0.75 + 0.25 * triangle(0.2) }) * 0.3;
```

- It starts at 0 and goes up first, like [`sine`](#sine).
- `rise` is the part of each period for which it rises, from 0 to 1. If it is left out, it is 0.5, which makes a triangle. With 1 it is a saw that rises, and with 0 one that falls. It can change at any time.
- At any `rise`, it goes through 0 where a sine does, and has no DC offset. With a `rise` of 1, it is therefore half a period apart from [`saw`](#saw).
- If `hz` is negative, it runs backwards, so it falls for the part that `rise` says.
- [`phase`, `reset`, `sync` and `syncTo`](#std_osc) work as in all oscillators that have them.
- The samples right before and after each corner are rounded (2-point polyBLAMP), which also holds while `hz` changes fast. At high frequencies, it therefore does not quite reach -1 and 1: at 48 kHz, it gets to about 0.9 at 4 kHz.
- The highest harmonics get quieter by as much as those of [`saw`](#saw), and the limits of `hz` are the same.

### `fm`

<!-- search: frequency modulation, phase modulation, PM, operator, carrier, modulator, index, ratio, DX, oscillator, bell, electric piano, bass, metal, synth -->

`fm(hz, { ratio, depth, feedback, phase, reset })`

A sine modulated by a second one, from -1 to 1.

```c
// A bell on every other beat, whose sound gets softer while it fades.
const { ad } = useLib('std_env');
const { fm } = useLib('std_osc');
const { stepTrig } = useLib('std_seq');
const ratio = createParam(0.5, 8, 3.5);
const env = ad(stepTrig(beats / 2), { attack: msToSamples(2), decay: secToSamples(3) });
out[0] = fm(330, { ratio, depth: 4 * env }) * env * 0.3;
```

- `ratio` is how many times faster than `hz` the second sine runs. If it is left out, it is 1. Whole numbers give the harmonics of `hz`. With others the sound is that of bells and metal, without a clear pitch.
- `depth` is how far the phase moves in each direction, in radians. If it is left out, it is 1. With 0 it is a sine, and the higher it is, the brighter. An envelope for it makes a sound that changes while it lasts.
- `feedback` lets the second sine modulate itself, in radians too. If it is left out, it is 0. Up to about 1 it turns towards a saw, which is brighter, and further up into noise. It takes the mean of its last two samples for this.
- All of them can change on every sample.
- [`phase` and `reset`](#std_osc) work as in all oscillators, and count for both sines. If `ratio` is not a whole number, a jump of `phase` by 1 is heard, because the second sine is then elsewhere.
- It has aliasing if high notes, a high `ratio` and much `depth` or `feedback` come together. This can be a sound of its own. To avoid it, lower the `depth` for high notes.
- The same without `feedback` is `sine(hz, { phase: depth / (2 * pi) * sine(hz * ratio) })`.
- For an instrument with an envelope and knobs, there is the machine [`FM`](machines.md#fm), and for a drone that is also folded, [`Complex`](machines.md#complex).

## `std_physical`

<!-- search: standard library, physical modeling, physical modelling, waveguide, acoustic, instrument -->

Models of things that sound, such as a string or a bell. [`pluck`](#pluck) and [`strike`](#strike) are finished instruments that need only a trigger. [`string`](#string) and [`modes`](#modes) are what rings in them, and any signal can make them sound. The machine [`Strike`](machines.md#strike) has both instruments with knobs, and lets their notes ring together. The [`Resonator`](machines.md#resonator) has the other two, for any sound, and keeps their level in check.

- `decay` is the time in samples in which the sound falls by 60 dB, so [`msToSamples`](reference.md#mstosamples) and [`beatsToSamples`](reference.md#beatstosamples) both work. It counts for the note itself, at `hz`, is the same for low and high notes, and is limited to at least one sample and at most 100 seconds.
- `damping` is how much faster the overtones fade, from 0 to 1, and is limited to this range. With 0, all of them last as long as the lowest one, like on a wire. With 1, only that one is left after a moment, which is dull and soft. It does not change how long the note itself lasts.
- `position` is the place where the sound goes in, on a string or anything else, from 0 at one end to 1 at the other, and is limited to 0.01 to 0.99. Close to an end, the sound is thin and bright. In the middle, at 0.5, every second overtone is missing, which makes a string hollow. Both sides of the middle sound the same.

### `string`

<!-- search: string resonator, resonance, resonant, sympathetic, waveguide, Karplus-Strong, tuned, guitar, harp, wire, vibrato, glide, slide, exciter, excitation, damping -->

`string(x, hz, { decay, damping, position })`

A string that any signal can make sound.

```c
// Each note starts with a short burst of noise, and has a vibrato.
const { string } = useLib('std_physical');
const { sine } = useLib('std_osc');
const vibrato = createParam(0, 1, 0.2);
const seconds = createParam(0.1, 10, 3, { mid: 2 });
const damping = createParam(0, 1, 0.4);
const position = createParam(0, 0.5, 0.15);

const notes = [45, 52, 57, 60, 64, 60, 57, 52];
const time = beats * 2;
const hz = noteToHz(notes[time] + vibrato * sine(5));
const burst = fract(time) * beatsToSamples(0.5) < msToSamples(4) ? noise() : 0;
out[0] = string(burst, hz, { decay: secToSamples(seconds), damping, position }) * 0.3;
```

- It adds its sound to what goes in, which comes out at once. Try it with a drum loop, as in `string(in[0], 220) * 0.1`, or several of them with the notes of a chord.
- If it is left out, `decay` is 3 seconds, `damping` 0.4 and `position` 0.15.
- The level is not evened out. A short burst keeps about its level, but a sound that goes on adds up, the more the longer the `decay` and the higher the note. With the defaults, steady noise gets about 4 times as loud at 110 Hz and 10 times at 440 Hz, and a steady tone at the pitch of the string far more, so turn the output down.
- A [trigger](language.md#triggers) lasts for a single sample, so it is very quiet here. [`pluck`](#pluck) is made for that.
- `hz` can change on every sample, for a vibrato or a slide, and the string stays stable however fast it moves. It is limited to at least 20 and at most 0.49 times the [sample rate](reference.md#samplerate).
- While `hz` moves, high notes and the highest overtones fade faster. A jump of `hz` cuts into the sound that is in the string, which can crackle. For a knob, take [`smooth`](reference.md#smooth).
- The pitch is exact, within a cent. Only low notes with a lot of `damping` and a `decay` below half a second get flat, as the sound is over after a few periods.
- [`comb`](#comb) is the simpler relative: its feedback is a number and not a time, it has no `position`, and it can also be negative or saturated.

### `pluck`

<!-- search: plucked string, guitar, harp, harpsichord, bass, koto, lute, pick, Karplus-Strong, melody, arpeggio, note, velocity, accent, instrument -->

`pluck(trig, hz, { decay, damping, position })`

A plucked string, from a trigger alone.

```c
// A melody. Every other note is softer, and so it is darker too.
const { pluck } = useLib('std_physical');
const { stepTrig } = useLib('std_seq');
const seconds = createParam(0.1, 10, 3, { mid: 2 });
const damping = createParam(0, 1, 0.4);
const position = createParam(0, 0.5, 0.15);

const notes = [45, 52, 57, 60, 64, 60, 57, 52];
const time = beats * 2;
const accent = wrap(floor(time), 0, 2) == 0 ? 1 : 0.5;
const hz = noteToHz(notes[time]);
out[0] = pluck(stepTrig(time) * accent, hz, { decay: secToSamples(seconds), damping, position }) * 0.7;
```

- The height of the trigger is the strength, from 0 to 1, and is limited to this range. A softer note is quieter and also darker. A gate counts as one trigger, when it opens, with the height that it has then.
- A note never goes beyond 1. How close it gets depends on `position`: with full strength, it is about 0.7 with the default, and 0.4 in the middle of the string.
- If it is left out, `decay` is 3 seconds, `damping` 0.4 and `position` 0.15.
- Each note keeps the `hz` and the options that it starts with, so a sequence can already move on to the next note while this one rings. For a vibrato or a slide, take [`string`](#string).
- It is a single string: a new trigger stops the last note and starts again from silence. What is left of the last note fades out within a few milliseconds, so it does not click. For notes that ring together, use a call for each of them.
- To stop a note early, multiply the output with an envelope from [`std_env`](#std_env).
- It has no noise, so all notes with the same options are exactly the same.
- `hz` is limited to at least 20 and at most 0.49 times the [sample rate](reference.md#samplerate).
- Once a note has faded out, by 100 dB, it is silent and takes almost no time.

### `modes`

<!-- search: modal synthesis, resonator, resonator bank, resonance, resonant, marimba, xylophone, vibraphone, glockenspiel, bar, bell, glass, bowl, drumhead, membrane, wood, metal, skin, inharmonic, partials, ratios, exciter, excitation -->

`modes(x, hz, { material, ratios, decay, damping, position })`

Resonances that any signal can make sound. They are those of a bar, a bell, a glass or a drumhead, or your own.

```c
// Each note starts with a short burst of noise. A knob bends all of them.
const { modes } = useLib('std_physical');
const material = createParam({ choices: ['wood', 'metal', 'glass', 'bell', 'skin'], default: 'metal' });
const position = createParam(0, 0.5, 0.15);
const bend = createParam(-12, 12, 0);

const notes = [57, 64, 69, 72, 76, 72, 69, 64];
const time = beats * 2;
const hz = noteToHz(notes[time] + smooth(bend, msToSamples(50)));
const burst = fract(time) * beatsToSamples(0.5) < msToSamples(4) ? noise() : 0;
out[0] = modes(burst, hz, { material, position });
```

- The overtones of a [`string`](#string) are at 2, 3, 4 and so on times its pitch. Those of other things are not, and this is what makes them sound like wood or metal. `material` picks where they are, and sets the defaults of `decay` and `damping` that suit them:
  - `'wood'`: the tuned bar of a marimba, with resonances at 1, 3.93 and 6.1 times `hz` and so on. The `decay` is 0.6 seconds, and the `damping` 0.5.
  - `'metal'`: an even bar, as in a glockenspiel, at 1, 2.756, 3.57 and so on, with 4 seconds and 0.25.
  - `'glass'`: a glass or a bowl, at 1, 2.32, 4.25 and so on, with 1.5 seconds and 0.3.
  - `'bell'`: a church bell, at 0.5, 1, 1.183, 1.506, 2 and so on, with 5 seconds and 0.5.
  - `'skin'`: a drumhead, at 1, 1.594, 2.136 and so on, with 0.8 seconds and 0.6.
- If they are left out, `material` is `'metal'` and `position` 0.15. A param with [choices](language.md#choices) can pick the material too.
- `ratios` is a [list](language.md#lists) of your own that takes the place of the resonances of the material, as multiples of `hz`, as in `modes(in[0], 220, { ratios: [1, 1.5, 2.8, 4.1] })`. It can have any number of items. The higher a ratio is, the quieter it is and the faster it fades. For `position`, their order counts: in the middle, every second one in the list is missing. Ratios of 0 or below are left out.
- The bell starts with a clang, from resonances at 2, 3 and 4 times `hz` that are loud but fade fast. Its hum is an octave below `hz`, and lasts about twice as long as `decay` with the default `damping`. Two pairs of resonances lie close together, so they beat slowly. In the middle, at a `position` of 0.5, the bell loses its minor third. All this belongs to the material, and not to its ratios.
- What goes in is not passed on, only what rings. Try it with a drum loop, as in `modes(in[0], 220, { material: 'glass' })`.
- The level is not evened out, but does not depend on the note. A short burst of noise gets quieter. Steady noise adds up, the more the longer the `decay`, to about 5 with full scale and the defaults, and a steady tone at one of the resonances to far more, so turn the output down.
- A [trigger](language.md#triggers) lasts for a single sample, so it is very quiet here. [`strike`](#strike) is made for that.
- `hz` can change on every sample. What rings keeps its level and moves along without a click, and stays stable however fast that is. The resonances are computed again on each sample then, which takes about five times as long.
- `hz` is limited to at least 20 and at most 0.49 times the [sample rate](reference.md#samplerate). Resonances above half the sample rate are left out, so the highest notes have fewer of them.

### `strike`

<!-- search: struck, hit, mallet, marimba, xylophone, vibraphone, glockenspiel, kalimba, chime, bar, bell, glass, bowl, tom, drum, drumhead, percussion, wood, metal, skin, modal synthesis, melody, note, velocity, accent, instrument -->

`strike(trig, hz, { material, ratios, decay, damping, position, hardness })`

A struck bar, bell, glass or drumhead. It needs only a trigger.

```c
// A melody. Every other note is softer, and so it is darker too.
const { strike } = useLib('std_physical');
const { stepTrig } = useLib('std_seq');
const material = createParam({ choices: ['wood', 'metal', 'glass', 'bell', 'skin'], default: 'wood' });
const position = createParam(0, 0.5, 0.15);
const hardness = createParam(0, 1, 0.5);

const notes = [57, 64, 69, 72, 76, 72, 69, 64];
const time = beats * 2;
const accent = wrap(floor(time), 0, 2) == 0 ? 1 : 0.5;
const hz = noteToHz(notes[time]);
out[0] = strike(stepTrig(time) * accent, hz, { material, position, hardness }) * 0.7;
```

- `material`, `ratios` and their defaults are the same as those of [`modes`](#modes).
- `hardness` is that of the mallet, from 0 for felt to 1 for metal, and is limited to this range. The softer it is, the longer it touches, and the darker the sound is. If it is left out, it is 0.5. It has little effect on how loud a note is.
- The height of the trigger is the strength, from 0 to 1, and is limited to this range. A softer note is quieter and also darker. A gate counts as one trigger, when it opens, with the height that it has then.
- A note never goes beyond 1. With full strength and the defaults, it gets to between 0.4 and 0.8.
- Each note keeps the `hz` and the options that it starts with, so a sequence can already move on to the next note while this one rings. For a pitch that moves, take [`modes`](#modes).
- A new trigger stops the last note and starts again from silence. What is left of the last note fades out within a few milliseconds, so it does not click. For notes that ring together, use a call for each of them.
- To stop a note early, multiply the output with an envelope from [`std_env`](#std_env).
- It has no noise, so all notes with the same options are exactly the same.
- `hz` is limited to at least 20 and at most 0.49 times the [sample rate](reference.md#samplerate).
- Once a note has faded out, by 100 dB, it is silent and takes almost no time.

## `std_random`

<!-- search: standard library, probability, chance, generative, stochastic -->

Chance for melodies, rhythms and sounds. It comes in two parts: a random number from 0 to 1, and functions that turn it into a choice.

- [`randomAt`](#randomat) gives a number that belongs to a step, so what follows from it repeats. [`randomTrig`](#randomtrig) gives a new one on each [trigger](language.md#triggers), so it goes on without repeating.
- [`pick`](#pick), [`pickOther`](#pickother), [`walk`](#walk), [`shiftReg`](#shiftreg) and [`markov`](#markov) take either of them as `random`. One number can also decide several things, such as a note and its level.
- What picks gives a position, counted from 0, for a [list](language.md#lists) or a [table](language.md#tables). For an even choice, multiply the number by the length: `notes[random * notes.length]`. For a table, round that down with [`floor`](reference.md#floor), because it [blends](language.md#positions) between two items.
- [`drift`](#drift) needs neither a number nor a trigger. It moves by itself, for modulation.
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

- `weights` is a list, whose items can change at any time. To draw them, create [sliders](language.md#sliders) and write `pick(makeList(sliders), random)`, with [`makeList`](reference.md#makelist). They do not have to add up to 1: with `[6, 3, 1]`, the first position comes six times as often as the last.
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

### `drift`

<!-- search: smooth random, random LFO, wander, slow noise, modulation, analog, unstable, humanize, value noise -->

`drift(hz)`

Moves smoothly between random values.

```c
// Two saws that are never quite in tune.
const { drift } = useLib('std_random');
const { saw } = useLib('std_osc');
const { lpf1 } = useLib('std_filters');
const left = saw(noteToHz(45 + 0.15 * drift(0.7)));
const right = saw(noteToHz(45 + 0.15 * drift(0.7)));
out[0] = lpf1(left, 1500) * 0.2;
out[1] = lpf1(right, 1500) * 0.2;
```

- It goes from -1 to 1, like [`sine`](#sine), so it can take the place of an LFO. It gets to a new value `hz` times per second, and slows down shortly before and after each.
- It starts at 0. Each call has values of its own.
- `hz` can change at any time. If it is 0, the value stands still. A negative one counts as positive, and above the sample rate, there is a new value on every sample.
- The values come from [`noise`](reference.md#noise), so they start over when the patch does, but not with Play. For a value that moves on triggers, there is [`walk`](#walk).

### `shiftReg`

<!-- search: shift register, loop, looping, bits, lock, evolving, mutate, generative, random sequence, chance -->

`shiftReg(random, trig, { length, chance, seed, reset })`

A random loop that changes by chance.

```c
// A melody of eight notes. Turn the chance up for other notes, and down to 0 to keep them.
const { randomTrig, shiftReg } = useLib('std_random');
const { stepTrig } = useLib('std_seq');
const { SCALES, stepToNote } = useLib('std_scales');
const { sine } = useLib('std_osc');
const chance = createParam(0, 1, 0.1);
const trig = stepTrig(beats * 4);
const x = shiftReg(randomTrig(trig), trig, { length: 8, chance });
const note = stepToNote(x * 14, { root: 48, scale: SCALES.minorPentatonic });
out[0] = sine(noteToHz(note)) * 0.2;
```

- It is a row of bits, each of them 0 or 1. On each trigger, the one from `length` triggers ago comes back as the newest, and is flipped if `random` is below `chance`.
- With a `chance` of 0, the loop repeats as it is. With 0.5, every bit is random, so nothing repeats. With 1, every bit is flipped, so the loop takes twice as long to repeat.
- The result goes from 0 to just below 1, and is made from the last 32 bits. The newest counts for a half, the one before for a quarter, and so on. A flipped bit is therefore heard at once, and fades over the next steps until it comes back.
- For a rhythm, take the newest bit alone: `trig && x >= 0.5`.
- `length` goes from 1 to 32, and fractions are rounded down. It can change at any time, and counts from the next trigger. The value of a very short loop needs a few rounds to settle, because it also depends on older bits.
- `seed` picks the bits that it starts with, on the first trigger and whenever the seed changes. If it is left out, it is 0, and the loop has no shorter one inside, whatever its length. With others, a loop of 4 may be one of 2 played twice, for example.
- `reset` is another trigger, after which the next `trig` gives the first step of the loop again. If both come at once, that one is the first step already. The loop stays as it is now, with all that has been flipped. For the bits that it started with, change the `seed`.
- It keeps its value between the triggers. Before the first one, it is 0.
- The standard machine [`Shift Register`](machines.md#shift-register) has knobs for it, and a gate for a rhythm.

### `markov`

<!-- search: Markov chain, state machine, transition, matrix, weights, probability, next, chord progression, generative, grid -->

`markov(weights, random, trig, { start, reset })`

Moves from state to state on each trigger. The current state has weights of its own, which decide what the next one is.

```c
// Each note decides which one can follow. Edit the grid while it plays.
const { markov, randomTrig } = useLib('std_random');
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const names = ['a', 'c', 'e', 'g'];
const grid = createParamMatrix(names, names, 0, 1, [
  [0, 0.8, 0.2, 0],
  [0.3, 0, 0.7, 0],
  [0.5, 0, 0.2, 0.3],
  [1, 0, 0, 0],
]);
const trig = stepTrig(beats * 4);
const state = markov(makeList(grid), randomTrig(trig), trig);
out[0] = sine(noteToHz([57, 60, 64, 67][state])) * 0.2;
```

- The result is the number of the state, counted from 0, for a [list](language.md#lists) or a [table](language.md#tables).
- `weights` is a list with a list for each state, which has a weight for each state that can follow. In `[[0, 1], [3, 1]]`, state 0 always leads to state 1, which goes back three times as often as it stays. For a grid, create a [matrix](language.md#matrices) with the same names for the rows and the columns, and pass [`makeList(grid)`](reference.md#makelist).
- Within a row, the weights work as in [`pick`](#pick). They can change at any time, and count from the next trigger.
- If a row has no weight above 0, it stays in that state. This can be an end, until a `reset`.
- The first trigger gives the state `start`, and the second one makes the first move. Before that, the result is `start` too. If it is left out, it is 0.
- `reset` is another trigger, after which the next `trig` gives `start` again. Until then, the state stays. If both come at once, that one is the start already.
- Each state depends on the one before. With [`randomAt`](#randomat), it therefore only repeats if it also starts over at the same step.

## `std_reverbs`

<!-- search: standard library, reverb, reverberation, room, hall, space, ambience, tail, echo, stereo, mix, dry, wet, decay, RT60, size, damping, freeze, predelay -->

Ready-made reverbs, which put a sound into a space.

```c
// A stereo input in a small room.
const { room } = useLib('std_reverbs');
const mix = createParam(0, 1, 0.3);
const result = room([in[0], in[1]], { decay: msToSamples(600), size: 0.6, mix: smooth(mix, msToSamples(20)) });
out[0] = result[0];
out[1] = result[1];
```

This is what all of them share:

- They take a stereo signal as a [list](language.md#lists), `[left, right]`, and give one back, as the [effects of `std_delays`](#std_delays) and the [machines](machines.md) do. For a mono signal, there is [`toStereo`](#tostereo).
- The reverb is made of the average of both sides, as by [`toMono`](#tomono), and is different on the left and on the right. The dry part stays stereo.
- `decay` is the time in which the tail fades by 60 dB, or in [`shimmer`](#shimmer) each pitch of it, in samples, so [`secToSamples`](reference.md#sectosamples) and [`msToSamples`](reference.md#mstosamples) both work. It goes from 100 ms to 60 s. A steady sound gives about the same level with any `decay`. A short one starts a longer tail, which is quieter at first.
- `damping` goes from 0 to 1, and is how much faster the highs fade. With 0, all frequencies fade in the same time. At 5000 Hz, 0.3 makes it half of the `decay`, 0.5 a third and 1 a tenth.
- `lowCut` is in Hz, and takes away what is below it, by 6 dB per octave, before it gets into the reverb. This keeps a kick or a bass from booming. If it is left out, it is 150. The lowest is 10, which is hardly heard.
- `predelay` is the time before the reverb starts, in samples, up to 250 ms. Some of it, such as 20 to 50 ms, keeps a voice or a drum clear of its reverb. If it is left out, it is 0. A new one fades in within 50 ms.
- `width` goes from 0, where the reverb is in the middle, to 1, which is the default.
- `freeze` holds the tail while it is on, which is any value but 0. It neither fades nor grows, and nothing new gets in, but the dry part is still heard. Once it is off, the tail fades as before.
- `mix` goes from the dry signal, as it is, at 0 to the reverb alone at 1, in a straight line. If it is left out, it is 0.3. For a reverb that several sounds share, use 1 and add the result to them.
- All options can change on every sample. For a knob that changes `width` or `mix`, use [`smooth`](reference.md#smooth), so that it does not crackle. The others are smooth by themselves.

### `room`

<!-- search: Freeverb, Schroeder, Moorer, reverb, reverberation, hall, chamber, space, ambience, comb filter, allpass, diffusion, density, size, small, large, modulation, chorus, infinite, hold, drone -->

`room(signal, { decay, size, damping, lowCut, diffusion, modulation, predelay, width, freeze, mix })`

The reverb of a room, or of a hall.

```c
// Hold the button to freeze the tail, and play on top of it.
const { room } = useLib('std_reverbs');
const seconds = createParam(0.2, 20, 3, { mid: 2 });
const size = createParam(0.25, 2, 1.4, { mid: 1 });
const hold = createButton();
const result = room([in[0], in[1]], { decay: secToSamples(seconds), size, modulation: 0.3, freeze: hold });
out[0] = result[0];
out[1] = result[1];
```

- The options that are not described here are [the same in all reverbs](#std_reverbs). If they are left out, `decay` is 1.5 s and `damping` 0.3.
- `size` goes from 0.25 to 2, and scales all delays inside. If it is left out, it is 1. Small ones sound like a box or a pipe, and with large ones, the single echoes of a short sound can be heard. It does not change the `decay`, so a small room can have a long tail.
- A new `size` glides there in about 0.3 s, which bends the pitch of the tail: up when the room gets smaller, and down when it gets larger.
- `diffusion` goes from 0 to 1, and is how much the echoes are blurred. If it is left out, it is 0.7, the value of the original. Less of it makes attacks grainy, and more of it makes them softer.
- `modulation` goes from 0 to 1, and is how far the delays drift, by up to 1% and back in 2 s. This detunes the tail a little, which takes away some of its metallic ring. If it is left out, it is 0. While they drift, the highest frequencies fade a bit faster, which is heard with a long `decay` and little `damping`.
- With `freeze`, the delays do not drift, and a new `size` waits until it is off.
- With a `decay` below about 0.3 s, a large room takes longer to fade, because its first echoes are already that late.
- A long and steady tone that fits the delays can add up to more than its own level.
- This is Freeverb, by Jezar at Dreampoint, who gave it to the public domain: eight [combs](#comb) side by side on each side, and then four [allpasses](#diffuse) in a row. It has the original lengths, but its allpasses keep the level of all frequencies, which those of the original do not quite. `decay`, `damping` and the level are also set in another way, so that they do not depend on each other.
- It takes about ten times the computing time of a [`pingPong`](#pingpong), and more while `size` or `decay` move. A single one for several sounds saves that.
- With knobs for all of this, there is the machine [`Room Reverb`](machines.md#room-reverb).
- To see how a reverb works, there is the recipe [Reverb](recipes.md#reverb).

### `plate`

<!-- search: Dattorro, Griesinger, plate reverb, metal, vocal, snare, reverb, reverberation, ambience, allpass, diffusion, density, bright, smooth, modulation, chorus, infinite, hold, drone -->

`plate(signal, { decay, size, damping, lowCut, diffusion, modulation, predelay, width, freeze, mix })`

The reverb of a large metal plate.

```c
// A bright plate for a voice or a snare, a bit later than the sound itself.
const { plate } = useLib('std_reverbs');
const seconds = createParam(0.2, 20, 2.5, { mid: 2 });
const mix = createParam(0, 1, 0.3);
const result = plate([in[0], in[1]], { decay: secToSamples(seconds), damping: 0.1, lowCut: 300, predelay: msToSamples(30), mix: smooth(mix, msToSamples(20)) });
out[0] = result[0];
out[1] = result[1];
```

- The options that are not described here are [the same in all reverbs](#std_reverbs). If they are left out, `decay` is 1.8 s and `damping` 0.2.
- Next to [`room`](#room), it is smoother and denser, has no walls whose echoes could be heard, and rings less on single notes. The level is about the same with the same options, so one can be swapped for the other.
- `size` goes from 0.25 to 2, and scales all delays inside. If it is left out, it is 1. Small ones are tighter and more metallic, and large ones start more slowly. It does not change the `decay`.
- A new `size` glides there in about 1.5 s, which bends the pitch of the tail, as in [`room`](#room). It takes longer here because the delays are longer.
- `diffusion` goes from 0 to 1, and is how much the echoes are blurred, both on the way in and in the tail. If it is left out, it is 0.9, the value of the original. With 0, single echoes can be heard.
- `modulation` goes from 0 to 1, and is how far two of the delays drift, by up to 1 ms and back in a second. This keeps the tail from ringing on fixed notes. If it is left out, it is 0.25, about as in the original. More of it sounds like a chorus.
- With `freeze`, the delays do not drift, and a new `size` waits until it is off. One that still glides gets to its end first.
- With a `decay` below about 1 s, the highs fade less fast than the `damping` says, because each of its lowpasses comes after a long delay.
- A long and steady tone that fits the delays can add up to more than its own level, above all with a long `decay` and a small `size`.
- This is the plate of the paper "Effect Design, Part 1" by Jon Dattorro (1997), in the style of David Griesinger: four [allpasses](#diffuse) in a row, and then a loop of two halves, each with two more allpasses, two delays and a lowpass. It has the original lengths, gains and taps, for any sample rate. `decay`, `damping` and the level are set in another way, so that they do not depend on each other, and each delay has a lowpass of its own.
- It takes about as much computing time as [`room`](#room).
- With knobs for all of this, there is the machine [`Plate Reverb`](machines.md#plate-reverb).

### `spring`

<!-- search: spring reverb, spring tank, guitar, amp, amplifier, surf, dub, reggae, boing, drip, splash, chirp, flutter, dispersion, tension, reverb, reverberation, echo, metal, drive, saturation, allpass, infinite, hold, drone -->

`spring(signal, { tank, decay, tension, damping, lowCut, chirp, drive, predelay, width, freeze, mix })`

The reverb of metal springs, full of chirps.

```c
// Throws the input into loose springs while the button is held.
const { spring } = useLib('std_reverbs');
const throwIt = createButton();
const tension = createParam(0, 1, 0.3);
const send = smooth(throwIt, msToSamples(10));
const result = spring([send * in[0], send * in[1]], { tension, chirp: 1, decay: secToSamples(4), lowCut: 300, mix: 1 });
out[0] = in[0] + 0.7 * result[0];
out[1] = in[1] + 0.7 * result[1];
```

- The options that are not described here are [the same in all reverbs](#std_reverbs). If they are left out, `decay` is 2.5 s and `damping` 0.3.
- `tank` is the kind of springs. `'dub'` has long and clear chirps, as an effect by itself, and is the default. `'amp'` is that of a guitar amplifier: its chirps are shorter, so that drums drip, its springs are more alike, and it is dark above about 4000 Hz. It can also be a [param with choices](language.md#choices). A new one glides there, which bends the pitch of the tail a little.
- `tension` goes from 0 to 1, and is how fast the sound goes back and forth in the springs. If it is left out, it is 0.5. Loose ones have slow, separate echoes, about 120 ms apart, and tight ones a fast flutter, about 40 ms apart. It does not change the `decay`. A new one glides there in about half a second, which bends the pitch of the tail.
- `chirp` goes from 0 to 1, and is how much each echo is smeared. If it is left out, it is 0.8. The lows come first and the highs later, so each echo is a chirp that rises, and it gets longer each time. With 0, they are plain echoes.
- `drive` is how hard the springs are hit, in dB from 0 to 30. If it is left out, it is 18. Loud sounds are saturated before they get into the springs, which makes them splash. The level of what peaks at about -20 dB stays about the same. What is much louder is held back, and what is quieter gets through as it is. With 0, there is no saturation.
- `width` is how far the springs are apart: one is on the left, one on the right, and one in the middle.
- The first echo comes after half of the time between them, so by itself, the reverb starts 20 to 60 ms late.
- It has nothing above about 4500 Hz, as real springs have little there. So a `damping` is heard up to that, and is about the same as in the others.
- With `freeze`, a new `tank`, `tension` or `chirp` waits until it is off. One that still glides gets to its end first.
- This follows the paper "Efficient Dispersion Generation Structures for Spring Reverb Emulation" by Julian Parker (2011), and the model by Vesa Välimäki, Parker and Jonathan Abel that it sums up: each of the three springs is a loop of a delay and a long row of allpasses. As the paper suggests, it runs at a lower sample rate inside, about 12000 Hz, and leaves out the much quieter echoes above the chirps.
- It takes about twice as much computing time as [`room`](#room).
- With knobs for all of this, there is the machine [`Spring Reverb`](machines.md#spring-reverb).

### `shimmer`

<!-- search: shimmer reverb, octave, octave up, pitch shifter, pitch shifting, rising, falling, climb, ambient, pad, choir, organ, strings, heaven, plate, Dattorro, reverb, reverberation, tail, semitones, fifth, feedback, infinite, hold, drone -->

`shimmer(signal, { semitones, feedback, decay, size, damping, lowCut, diffusion, modulation, predelay, width, freeze, mix })`

A plate reverb whose tail rises, octave by octave.

```c
// A long tail in fifths behind slow chords, darker and less of it than by default.
const { shimmer } = useLib('std_reverbs');
const feedback = createParam(0, 1, 0.5);
const mix = createParam(0, 1, 0.4);
const result = shimmer([in[0], in[1]], { semitones: 7, feedback, decay: secToSamples(6), damping: 0.5, mix: smooth(mix, msToSamples(20)) });
out[0] = result[0];
out[1] = result[1];
```

- It is a [`plate`](#plate) whose output goes through [`pitchShift`](#pitchshift) and back into its input. So the plain tail stays, and the shifted sound comes in after it, one more shift higher on each round.
- `semitones` is how far each round is shifted, from -24 to 24. If it is left out, it is 12, an octave up. With 7, the tail climbs in fifths, which are only the same notes at first. A negative one lets it sink. It can jump or change on every sample without a click.
- `feedback` goes from 0 to 1, and is how much of the shifted sound goes back in. If it is left out, it is 0.7. With 0, it is exactly the plain plate. With 1, the first octave gets louder than what is left of the note after a second or two.
- The options that are not described here are [the same in all reverbs](#std_reverbs), or as in [`plate`](#plate). If they are left out, `decay` is 4 s and `damping` 0.3.
- `decay` is the time in which each pitch fades by itself, as in the plate. As the next ones only come in while it does, the `feedback` makes the whole tail last longer.
- `damping` decides how bright the tail gets when it rises. A tail that sinks gathers in the lows, which `lowCut` takes away a bit more on each round. Below 50 Hz, little goes back in, whatever it is.
- `predelay` counts for each round, so with a long one, the octaves come in as steps.
- It always fades. With a shift of less than a quarter of a semitone, less of it goes back in than the `feedback` says, and even less the longer the `decay` and the smaller the `size` are, because a tone that stays where it is would build up. What goes back in never gets beyond full scale either.
- With `freeze`, the tail stops rising, and goes on once it is off.
- It takes up to twice as much computing time as [`plate`](#plate), and the least with fixed `semitones`.
- With knobs for all of this, there is the machine [`Shimmer Reverb`](machines.md#shimmer-reverb).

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
- The standard machine [`Quantizer`](machines.md#quantizer) has knobs for it, and keeps each note until the next gate.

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

Triggers for sequences, and what follows from them. A [trigger](language.md#triggers) is 1 for a single sample, and 0 otherwise. It can restart a [timer](reference.md#createtimer), or be the condition of an [`if`](reference.md#if).

- [`stepTrig`](#steptrig) and [`gateTrig`](#gatetrig) give triggers. [`euclid`](#euclid) and [`trigProbability`](#trigprobability) decide which of them count, and [`swing`](#swing), [`stretch`](#stretch) and [`jump`](#jump) when they come.
- [`hold`](#hold) and [`advance`](#advance) give a value that only changes with a trigger, such as the pitch of a note. [`pickStep`](#pickstep) plays the steps in another order.
- Another time gives another sequence: `time + 1` starts one step further, `time * 2` is twice as fast, and [`bounce`](#bounce) goes back and forth. `-time` runs [backwards](recipes.md#melody-with-a-variation).
- Triggers are conditions, so they need no functions to [combine](language.md#combining-conditions) them: `a || b` merges two, and `a && !mute` leaves some out.
- For a timer, triggers on neighboring samples count as one, because the condition does not stop holding in between.
- Call these functions outside of an `if`, and use the result in it. In a branch that does not run, their [memory stands still](language.md#memory-and-branches), so they miss what happens in the meantime.

### `stepTrig`

<!-- search: new step, trigger, clock, metronome, pulse, beat, bar, sixteenth, note on, roll, ratchet, repeat, rest, pattern -->

`stepTrig(time, { count })`

A trigger at the start of each step, or several.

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
- `count` is how many triggers a step has, evenly spread, which makes a roll. If it is left out, it is 1. With 0, the step is a rest. Fractions are rounded down.
- The count can be another one for each step, so a list of counts is a whole pattern: `stepTrig(time, { count: [1, 0, 3, 2][time] })`.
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

### `trigProbability`

<!-- search: chance, random, probability, skip, coin, mute, generative -->

`trigProbability(trig, chance, random)`

Lets a trigger through with a given chance.

```c
// Sixteenth notes, of which about half are left out, the same ones in each bar.
const { stepTrig, trigProbability } = useLib('std_seq');
const { randomAt } = useLib('std_random');
const { sine } = useLib('std_osc');
const chance = createParam(0, 1, 0.5);
const time = beats * 4;
const timer = createTimer();
timer.restart(trigProbability(stepTrig(time), chance, randomAt(wrap(time, 0, 16))));
out[0] = sine(880) * (timer.read() < msToSamples(30)) * 0.2;
```

- `chance` goes from 0, which lets nothing through, to 1, which lets everything through.
- `random` is a number from 0 to 1. With [`randomAt`](#randomat), a loop leaves out the same steps each time, and a higher chance only adds some. With [`randomTrig(trig)`](#randomtrig), each trigger has a new chance.
- It takes a trigger, not a gate. For a gate, use [`gateTrig`](#gatetrig) first.

### `euclid`

<!-- search: euclidean rhythm, bjorklund, polyrhythm, pattern, tresillo, rotation, hits, pulses -->

`euclid(step, hits, length, { shift })`

Whether a step has a hit in an even rhythm.

```c
// Three hits in eight steps, and five in sixteen on another note.
const { euclid, stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const time = beats * 4;
const trig = stepTrig(time);
const low = createTimer();
low.restart(trig && euclid(time, 3, 8));
const high = createTimer();
high.restart(trig && euclid(time, 5, 16, { shift: 2 }));
const length = msToSamples(30);
out[0] = (sine(440) * (low.read() < length) + sine(1100) * (high.read() < length)) * 0.2;
```

- The hits are spread over the steps as evenly as possible: 3 in 8 give `x..x..x.`, and 7 in 16 give `x..x.x.x..x.x.x.`. The pattern repeats after `length` steps.
- It is a [condition](language.md#conditions) that holds for the whole step, not a trigger. Combine it with [`stepTrig`](#steptrig), as in the example.
- `shift` moves the hits later by a number of steps, and a negative one earlier. If it is left out, it is 0, and the first step has a hit.
- With 0 hits, no step has one, and with `length` or more, all of them have.
- It follows from the step alone, so it is right wherever playback starts, and everything can change at any time. Fractions are rounded down.

### `swing`

<!-- search: shuffle, groove, triplet, feel, humanize, late, timing -->

`swing(time, amount)`

Moves every other step of a time later.

```c
// Sixteenth notes that swing.
const { stepTrig, swing } = useLib('std_seq');
const { sine } = useLib('std_osc');
const amount = createParam(0, 0.5, 0.2);
const time = swing(beats * 4, amount);
const timer = createTimer();
timer.restart(stepTrig(time));
out[0] = sine(1200) * (timer.read() < msToSamples(20)) * 0.2;
```

- It gives a time in steps again. Use that for everything that should swing: the triggers, and the number of the step.
- `amount` is how much later the second step of each pair comes, as a part of a step. 0 is straight, and `1 / 3` gives triplets. It has to be below 1, and one below 0 makes the step come earlier, down to -1.
- The first step of a pair stays where it is, so it is still in time with everything else.
- The time inside of a step gets slower or faster to match, so [rolls](#steptrig) fill the longer and the shorter steps evenly.
- To swing the eighth notes of a pattern in sixteenths, count in eighths inside: `swing(beats * 2, 0.2) * 2`.

### `stretch`

<!-- search: durations, note lengths, long, short, uneven, irregular, rhythm, dotted, warp, sections -->

`stretch(time, lengths)`

Gives each step a length of its own.

```c
// A long note, a short one and one in between.
const { stepTrig, stretch } = useLib('std_seq');
const { sine } = useLib('std_osc');
const lengths = [3, 1, 2];
const time = stretch(beats * 4, lengths);
const timer = createTimer();
timer.restart(stepTrig(time));
const note = [57, 64, 60][time];
const isOn = timer.read() < beatsToSamples(lengths[time] / 4) * 0.8;
out[0] = sine(noteToHz(note)) * smooth(isOn, msToSamples(5)) * 0.2;
```

- It gives a time in steps again, in which each item of `lengths` takes a whole number, however long it is. So [`stepTrig`](#steptrig) gives a trigger at the start of each, a [list](language.md#picking-by-number) or a table reads its own value for each, and `fract(time)` runs from 0 to 1 within each.
- The lengths are in steps of the time that goes in. With `beats * 4`, a 3 is three sixteenth notes. Fractions work too. `lengths[time]` is the length of the current step, which lets a note last as long as that.
- After the last length, it starts over with the first one, while the time goes on counting. A list with as many items as there are lengths stays together with them, and one with another number shifts against them.
- A step with a length of 0 or below is skipped, along with its values. If all of them are, the time stays at 0.
- It follows from the time alone, so it is right wherever playback starts. The lengths can change, but as the past counts with the new ones too, the sequence may jump to another place.
- To swing it, swing what goes in: `stretch(swing(beats * 4, 0.2), lengths)`.
- With long lengths, the steps are the sections of a piece: `stretch(beats, [32, 64, 32])`. The beats since a section began are `fract(time) * lengths[time]`. A last section of silence with a length of `1e9` is an end, because it never gets past that.
- For the notes in a section, take the triggers from `beats`. The beats since the section began jump back to 0 with each new one, so [`stepTrig`](#steptrig) would mostly miss its first note.

### `jump`

<!-- search: sections, form, song, structure, arrangement, next, order, random durations, chance, route, Markov chain, goto, end -->

`jump(time, lengths, next)`

Gives each step a length, in any order. It is like [`stretch`](#stretch), but a function picks which length comes next.

```c
// Four notes, each with its own length, in an order that chance decides.
const { jump, stepTrig } = useLib('std_seq');
const { randomAt } = useLib('std_random');
const { sine } = useLib('std_osc');
const lengths = [3, 1, 2, 1];
const time = jump(beats * 4, lengths, fn(i, count) => randomAt(count) * lengths.length);
const timer = createTimer();
timer.restart(stepTrig(time));
const note = [57, 64, 60, 67][time];
out[0] = sine(noteToHz(note)) * exp(-timer.read() / msToSamples(120)) * 0.2;
```

- It gives a time in steps as [`stretch`](#stretch) does, so a [list](language.md#picking-by-number) reads the value for the current length, `fract(time)` is how far through it is, and [`stepTrig`](#steptrig) gives a trigger at each jump. The time always goes on counting, also when it jumps to an earlier item or to the same one again.
- It starts with the first length. At the end of each, `next(i, count)` gives the position of the one that follows, counted from 0. `i` is the position of the current one, and `count` the number of the jump, from 1 on. The function has to take both, even if it only uses one. Fractions are rounded down, and past the ends it goes round.
- A list is a fixed route: `fn(i, count) => [2, 0, 1][i]`. For chances that depend on where it is, give each item a list of weights: `fn(i, count) => pick(weights[i], randomAt(count, { seed }))`, with [`pick`](#pick) and [`randomAt`](#randomat). The [piece with sections](recipes.md#piece-with-sections) does this.
- An item with a length of `1e9` is an end, since no jump leaves it.
- When the time goes back, as when Play starts the beats again, it starts over. If the choice only depends on `i` and `count`, the same order comes again.
- If the time is far ahead, as after a change of the code while the beats go on, it catches up by one length per sample, so it is soon where it would have been.
- A changed length counts for the current item, and from then on. One of 0 or below is passed without a trigger.

### `bounce`

<!-- search: ping-pong, back and forth, up and down, pendulum, triangle, mirror, palindrome, reverse, arpeggio, position, index -->

`bounce(step, length)`

A position that goes back and forth.

```c
// Up and down through four notes.
const { bounce, stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const time = beats * 4;
const notes = [57, 60, 64, 67];
const timer = createTimer();
timer.restart(stepTrig(time));
const note = notes[bounce(time, notes.length)];
out[0] = sine(noteToHz(note)) * exp(-timer.read() / msToSamples(80)) * 0.2;
```

- The ends are not played twice: a length of 4 gives 0, 1, 2, 3, 2, 1, and then starts over with 0. So it repeats after `2 * length - 2` steps.
- It gives whole positions, for a [list](language.md#lists) or a [table](language.md#tables). Fractions are rounded down.
- With a length of 1 or below, it is always 0.
- It follows from the step alone, so it is right wherever playback starts.

### `pickStep`

<!-- search: order, direction, forward, backward, reverse, back and forth, pendulum, random, sequence, position, index -->

`pickStep(count, length, order)`

The step at a count, in one of four orders.

```c
// Eight notes, in an order that a knob picks.
const { hold, pickStep, stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const order = createParam(0, 3, 0, { step: 1 });
const time = beats * 4;
const trig = stepTrig(time);
const timer = createTimer();
timer.restart(trig);
const notes = [45, 57, 60, 52, 64, 57, 67, 62];
const step = hold(pickStep(time, notes.length, order), trig);
out[0] = sine(noteToHz(notes[step])) * exp(-timer.read() / msToSamples(80)) * 0.2;
```

- `order` is 0 for forward, 1 for backward, 2 for back and forth, and 3 for random. It is a number, so that a signal can change it.
- All orders begin with step 0 at a `count` of 0. Backward then goes on with the last step, and back and forth is as with [`bounce`](#bounce).
- The random order is that of [`randomAt`](#randomat), so it is always the same one, and any step can come twice in a row.
- It gives whole positions from 0 up to `length`, without `length` itself. Fractions of all three are rounded down, and a length below 1 counts as 1.
- It follows from the count alone, so it is right wherever playback starts, and two sequences with the same count and length stay together. If the length or the order changes, it jumps to where the new one would be.
- To change them only with the next step, put it into [`hold`](#hold), as above.

### `hold`

<!-- search: sample and hold, S&H, latch, keep, freeze, note, pitch -->

`hold(x, trig)`

Keeps a value from one trigger to the next.

```c
// The pitch follows a slow wave, but each note keeps the one it starts with.
const { hold, stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const trig = stepTrig(beats * 2);
const timer = createTimer();
timer.restart(trig);
const note = hold(60 + 12 * sine(0.3), trig);
out[0] = sine(noteToHz(note)) * exp(-timer.read() / msToSamples(150)) * 0.2;
```

- On the trigger itself, it already gives the new value. Before the first one, it is 0.
- With a gate instead of a trigger, it follows `x` for as long as the gate is open, and keeps the last value after that.
- For a new random number on each trigger, there is [`randomTrig`](#randomtrig).

### `advance`

<!-- search: counter, count, next, sequence, position, index, reset, restart, rest -->

`advance(length, trig, { reset })`

A position that moves on with each trigger.

```c
// Every note of the list is heard, although the rhythm has rests.
const { advance, stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const time = beats * 4;
const trig = stepTrig(time) && [1, 0, 0, 1, 0, 1, 1, 0][time];
const notes = [57, 60, 64, 67, 69];
const timer = createTimer();
timer.restart(trig);
const position = advance(notes.length, trig, { reset: stepTrig(beats / 16) });
out[0] = sine(noteToHz(notes[position])) * exp(-timer.read() / msToSamples(80)) * 0.2;
```

- The first trigger gives position 0, for the first item of a [list](language.md#lists) or a [table](language.md#tables). After `length` positions, it starts over.
- With `notes[time]`, a note that falls on a rest is skipped. Here, it waits for the next trigger.
- `reset` is another trigger, after which the next `trig` gives position 0 again. Until then, the position stays, so a note that rings out keeps its pitch. If both come at once, that one is the first already.
- Without `reset`, it goes on where it was when Play starts the beats again. `stepTrig(beats / 16)` starts it over then, and also every 16 beats.

## `std_shapers`

<!-- search: standard library, distortion, waveshaper, waveshaping, shaper, nonlinear, drive -->

Distortions. Each of them bends a signal of one channel, which adds overtones. For stereo, call it once per side.

Those of high notes can be too high for the sample rate, and come back as wrong notes. Nothing in the shapers prevents that, so put an [`oversample`](reference.md#oversample) block around them:

```c
const { saturate } = useLib('std_shapers');
const drive = createParam(0, 40, 12);

let y = 0;
oversample (4) {
  y = saturate(in[0], { drive });
}
out[0] = y * 0.5;
```

- [Oversampling](language.md#oversampling) explains the block. It delays the signal, so to mix it with the dry one, do that [inside](language.md#the-delay-of-oversampling). Only [`bitcrush`](#bitcrush) belongs outside of one.
- `drive` is how much louder the signal gets before the shape, in dB. If it is left out, it is 0. It can be negative, and is limited to 100.
- Nothing makes up for the level. More drive is louder, until the signal is at the limit most of the time. A factor behind the shape turns it down, like the 0.5 here.
- The filters of the block can take peaks beyond the limit of a shape: by up to about a quarter, or to almost twice the limit with `{ filter: 'lowLatency' }`. If the output must not go beyond a level, leave some room, or put a [`clamp`](reference.md#clamp) after the block.
- The options can change on every sample. For a knob, use [`smooth`](reference.md#smooth), so that it does not crackle.

### `softClip`

<!-- search: soft clipping, clipper, limit, distortion, overdrive, cubic, saturation, even harmonics, asymmetric, bias, antialiasing -->

`softClip(x, { drive, bias })`

Rounds off the peaks, up to a limit of 1.

```c
// The input, with its peaks rounded off.
const { softClip } = useLib('std_shapers');
const drive = createParam(0, 40, 12);
let y = 0;
oversample (4) y = softClip(in[0], { drive });
out[0] = y * 0.5;
```

- It is the curve `x - x^3 * 4 / 27`. Quiet signals keep their level. From an input of 1.5 on, the result is exactly 1, and from -1.5 on exactly -1. An input of 1 gives 0.85.
- There is no corner where it reaches the limit, so it sounds softer than [`hardClip`](#hardclip). [`saturate`](#saturate) bends more from the start, but never quite gets to its limit.
- `bias` goes from 0 to 1, and is limited to that. It works like that of [`saturate`](#saturate): one side is bent more than the other, which adds even harmonics, and the offset that comes from it is removed. Quiet signals get quieter by 5 dB at 1. With it, the peaks can get to almost 2.

### `hardClip`

<!-- search: hard clipping, clipper, limit, clamp, distortion, fuzz, digital, square, even harmonics, asymmetric, bias, antialiasing -->

`hardClip(x, { drive, bias })`

Cuts off what is beyond -1 or 1.

```c
// The harsh sound of a signal that is far too loud.
const { hardClip } = useLib('std_shapers');
const drive = createParam(0, 40, 20);
let y = 0;
oversample (8) y = hardClip(in[0], { drive });
out[0] = y * 0.3;
```

- What is within the limits stays exactly as it is. The corners where it starts to cut make it the harshest of the shapes, and the one with the most aliasing, so it gains the most from 8 steps.
- `bias` goes from 0 to 1, and is limited to that. One side is then cut off earlier than the other, which adds even harmonics, and the offset that comes from it is removed. At 1, only one half of a quiet signal is left. With it, the peaks can get to almost 2.
- Without a `bias`, it is [`clamp`](reference.md#clamp) with a drive.

### `saturate`

<!-- search: saturation, tanh, overdrive, distortion, warm, tube, tape, even harmonics, asymmetric, asymmetry, bias, offset, antialiasing -->

`saturate(x, { drive, bias })`

Presses loud signals together, like a tape.

```c
// A sine with a bias that comes and goes.
const { saturate } = useLib('std_shapers');
const { sine } = useLib('std_osc');
let y = 0;
oversample (4) {
  const bias = 0.5 + 0.5 * sine(0.2);
  y = saturate(sine(220), { drive: 6, bias });
}
out[0] = y * 0.2;
```

- Without a `bias`, it is exactly [`tanh`](reference.md#tanh), the curve of the recipe [Saturation](recipes.md#saturation). It treats both sides of the signal in the same way, which only adds odd harmonics.
- `bias` goes from 0 to 1, and is limited to that. It moves the signal along the curve, `tanh(x + bias) - tanh(bias)`, so that one side is bent more than the other. This adds even harmonics, which sound fuller and less hollow. For a sine with a peak of 2 after the drive, the second harmonic is at -23 dB with a bias of 0.2, and at -9 dB with 1.
- A bias also makes quiet signals quieter, by 2 dB at 0.5 and by 7.5 dB at 1. With much drive, it hardly changes the level.
- The constant offset that comes from the bias is removed, as by a [`dcBlocker`](#dcblocker). One that the input has already is not.
- Without a bias, the result stays from -1 to 1. With one, the peaks of a steady tone get to about 1.2, and those of a sudden start to almost 1.8.

### `wavefold`

<!-- search: wavefolder, fold, folding, foldback, timbre, West Coast, sine, triangle, mirror, distortion, waveshaper, even harmonics, symmetry, bias, offset, antialiasing -->

`wavefold(x, { drive, bias, type })`

Folds loud signals back instead of clipping them.

```c
// A sine that gets brighter and darker, as with a filter.
const { wavefold } = useLib('std_shapers');
const { sine } = useLib('std_osc');
const bias = createParam(0, 1, 0.2);
let y = 0;
oversample (4) {
  const drive = 12 + 12 * sine(0.2);
  y = wavefold(sine(110), { drive, bias });
}
out[0] = y * 0.3;
```

- What goes beyond the limit turns around and comes back, and with more `drive`, it does so again and again. Each fold adds higher overtones, so the drive works like a knob for the brightness. This is heard best with simple sounds, such as a sine or a triangle.
- `type` is a [symbol](language.md#symbols), which can [change](language.md#symbols-that-change), or a param with the types as its [choices](language.md#choices). `'sine'` is `sin(x)`, which is round, and folds above 1.57. It is what you get if you leave it out. `'triangle'` has straight lines and folds above 1, with sharp corners, so it sounds brighter and harsher. Below that, it changes nothing.
- Once it folds, the level of a sine stays within about 3 dB, however far the drive goes. Quiet signals keep their level with both types.
- `bias` goes from 0 to 1, and is limited to that. It moves the signal along the curve, by up to a quarter of its period, which adds even harmonics. At 1, only these are left of a sine, so it sounds an octave higher.
- With the sine, a bias also makes quiet signals quieter, by 3 dB at 0.5 and 8 dB at 0.75. At 1, they almost vanish, so a sound that fades out ends early. With the triangle, this only happens right at 1.
- The constant offset that comes from the bias is removed, as by a [`dcBlocker`](#dcblocker). One that the input has already is not.
- Without a bias, the result stays from -1 to 1. With one, the peaks of a steady tone get to about 1.4, and those of a sudden start to almost 2.
- Folding makes many overtones, so it needs the [`oversample`](reference.md#oversample) block more than the other shapes, above all the triangle, for which 8 steps are clearly better than 4. With the sine, 4 are enough for most sounds.
- For a sine that a second one modulates before it is folded, there are a [recipe](recipes.md#folded-fm) and the machine [`Complex`](machines.md#complex).

### `bitcrush`

<!-- search: bitcrusher, bit crusher, bit depth, bit reduction, quantize, sample rate reduction, downsample, decimator, sample and hold, lo-fi, lofi, retro, 8-bit, digital, aliasing -->

`bitcrush(x, { bits, hz })`

Lowers the number of bits and the sample rate.

```c
const { bitcrush } = useLib('std_shapers');
const bits = createParam(1, 16, 6, { step: 1 });
const hz = createParam(500, 48000, 8000, { mid: 6000 });
out[0] = bitcrush(in[0], { bits, hz }) * 0.5;
```

With `hz` alone, it only reduces the sample rate:

```c
// The sample rate goes up and down.
const { bitcrush } = useLib('std_shapers');
const { sine } = useLib('std_osc');
const hz = 4000 * pow(4, sine(0.1));
out[0] = bitcrush(in[0], { hz }) * 0.5;
```

- `bits` rounds each sample to the nearest of a number of steps. They are `2^(1 - bits)` apart: 1 with 1 bit, 0.5 with 2 bits, and half as far with each further one. It is rounded down to a whole number from 1 to 24. If it is left out, or 24, the signal is not rounded.
- One of the steps is 0, so silence stays silent. What is less than half a step away from 0 becomes silent too. With 1 bit, only -1, 0 and 1 are left for a signal within full scale, and nothing is heard of one below 0.5. Turn a quiet signal up before.
- `hz` is the lower sample rate. Each sample is held until the next one is due. It does not have to divide the real sample rate. If it is left out, or at least the real sample rate, nothing is held. At 0, the sound stands still.
- What is too high for the lower sample rate comes back as other frequencies. This aliasing is the effect, so do not put it into an [`oversample`](reference.md#oversample) block, whose filters would take a part of it away. For a cleaner sound, put a [lowpass](#lpf1) before it.
- It does not limit the signal. For that, use [`hardClip`](#hardclip) first.

## `std_tables`

<!-- search: standard library, table, mutate, evolve, generative, shift, change, pattern -->

For [tables](language.md#tables) that change while they play, so that a melody or a rhythm slowly turns into another one. The functions write to the table that they are given, and are statements of their own.

- [`shuffle`](#shuffle) mixes the items. [`follow`](#follow) fills a table from [sliders](language.md#sliders), which a patch cannot write to, and gets back to them.
- To change one random step, write to it: `if (trig) notes.write(randomTrig(trig) * notes.length, x)`. With [`trigProbability`](#trigprobability), this only happens sometimes.
- To replace the oldest value with a new one, write to the step that is due: `if (trig) notes.write(step, x)`. The table goes round, so this forgets each value after one round.
- What is written [counts at once](language.md#writing-at-once), so read the table after these statements. It is not saved with the patch.
- The length of the table has to be a [constant expression](language.md#constant-expressions). The functions are meant for patterns: they insert code for each item, which gets too much for a patch from a few hundred on.

### `shuffle`

<!-- search: mix, permute, random order, scramble, swap, reorder, mutate, drift, evolve -->

`shuffle(table, random, trig, { amount })`

Mixes the items of a table on each trigger.

```c
// Two of the notes or so change places in each round.
const { shuffle } = useLib('std_tables');
const { randomTrig } = useLib('std_random');
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const notes = createTable([45, 48, 52, 55, 57, 60, 64, 67]);
const time = beats * 4;
const trig = stepTrig(time / notes.length);
shuffle(notes, randomTrig(trig), trig, { amount: 0.2 });
out[0] = sine(noteToHz(notes.read(floor(time)))) * 0.2;
```

- `random` is a number from 0 to 1, which decides the whole order. With [`randomTrig`](#randomtrig), each shuffle is another one, and with [`randomAt`](#randomat), it can repeat.
- `amount` goes from 0 to 1. If it is left out, it is 1, and every order is equally likely. With less, fewer items change places. With 0.1, these are about two of 16 on average, but sometimes none.
- Each shuffle starts from the order that the last one left, and no item gets lost.
- The trigger has to hold for one sample only, or the table is mixed on each sample. [`gateTrig`](#gatetrig) makes one from a button.
- To play several tables in the same new order, such as notes and their levels, shuffle a table of positions, `createTable(16, fn(i) => i)`, and read the others there: `levels.read(order.read(step))`.
- For another order in each round without a table, there is [`shuffleAt`](#shuffleat).

### `follow`

<!-- search: copy, sliders, param table, reset, restore, original, back, load, duplicate, drawn -->

`follow(table, source, { reset })`

Fills a table from another one, such as sliders.

```c
// Notes from the sliders, which change by chance. The button brings the drawn ones back.
const { follow } = useLib('std_tables');
const { randomTrig } = useLib('std_random');
const { stepTrig } = useLib('std_seq');
const { sine } = useLib('std_osc');
const drawn = createParamTable(8, 36, 72, [45, 48, 52, 55, 57, 60, 64, 67], { step: 1 });
const back = createButton();
const notes = createTable(drawn.length);
follow(notes, drawn, { reset: back });
const trig = stepTrig(beats);
if (trig) notes.write(randomTrig(trig) * notes.length, 48 + 12 * noise());
out[0] = sine(noteToHz(notes.read(floor(beats * 4)))) * 0.2;
```

- It copies all items when the patch starts, and for as long as `reset` holds. This can be a button or a trigger.
- In between, it copies an item whenever that changes in `source`. So a slider that is moved is heard at once, and the other steps keep what was written to them.
- `source` can be any table. If it is shorter, its items [repeat](language.md#positions), and if it is longer, the rest is left out.
- It compares all items on every sample, so call it outside of an `if`.

## `std_utils`

<!-- search: standard library, utilities, helpers, stereo, left, right, channels, modulation -->

Small helpers, all but [`modulate`](#modulate) for stereo signals. Such a signal is a [list](language.md#lists) with both sides, `[left, right]`. The input is `[in[0], in[1]]`, and a result goes to the outputs one side at a time, as in `out[0] = signal[0]` and `out[1] = signal[1]`.

- What gives a stereo signal fits into what takes one, so the calls can be nested: `gainStereo(widenStereo(signal, 1.5), 0.5)`.
- Apart from the filters of [`splitStereo`](#splitstereo), they have no memory. They smooth nothing, so an LFO or any other signal can move a position or an amount at full speed. For a knob, use [`smooth`](reference.md#smooth), as in the examples, so that it does not crackle.

### `toStereo`

<!-- search: mono to stereo, both sides, duplicate, split, dual mono, convert -->

`toStereo(x)`

The same signal on both sides.

```c
// A tone in the middle, with noise around it that is different on each side.
const { toStereo, addStereo } = useLib('std_utils');
const { sine } = useLib('std_osc');
const { pink } = useLib('std_noise');
const tone = toStereo(sine(220) * 0.2);
const result = addStereo(tone, [pink() * 0.1, pink() * 0.1]);
out[0] = result[0];
out[1] = result[1];
```

- `toStereo(x)` is `[x, x]`. Each side is as loud as `x`. In the middle of [`panMono`](#panmono), it is 3 dB lower.

### `toMono`

<!-- search: stereo to mono, sum, average, downmix, collapse, convert, mono compatibility -->

`toMono(signal)`

The average of both sides.

```c
// A filter for the middle of the input only needs one channel.
const { toMono } = useLib('std_utils');
const { lpf1 } = useLib('std_filters');
out[0] = lpf1(toMono([in[0], in[1]]), 800);
```

- It never gets louder than the louder side. A signal that is the same on both sides keeps its level.
- What is opposite on both sides cancels out. For listening, this shows what is lost on a mono speaker.

### `panMono`

<!-- search: pan, panner, panorama, position, place, left, right, equal power, constant power, auto-pan -->

`panMono(x, position)`

Places a mono signal between left and right.

```c
// A tone that wanders from side to side.
const { panMono } = useLib('std_utils');
const { sine } = useLib('std_osc');
const result = panMono(sine(330) * 0.2, sine(0.2));
out[0] = result[0];
out[1] = result[1];
```

- `position` goes from -1, only left, over 0, the middle, to 1, only right. Beyond that, it stays at the end.
- The power of both sides together is always the same, so a sound seems equally loud everywhere. In the middle, each side is at -3 dB, and at the ends, one has the full level and the other is silent.
- For a signal that is already stereo, there is [`balanceStereo`](#balancestereo).

### `balanceStereo`

<!-- search: balance, pan, left, right, position, level -->

`balanceStereo(signal, position)`

Turns down one side of a stereo signal.

```c
const { balanceStereo } = useLib('std_utils');
const position = createParam(-1, 1, 0);
const result = balanceStereo([in[0], in[1]], smooth(position, msToSamples(20)));
out[0] = result[0];
out[1] = result[1];
```

- `position` goes from -1, only left, to 1, only right, and stays at the end beyond that. At 0, the signal is as it was.
- It turns down the opposite side in a straight line, and never makes the other one louder. At 0.5, the left side is at half its level.
- What is only on the side that is turned down gets lost, and does not move to the other one.

### `toMidSide`

<!-- search: mid/side, M/S, MS, middle, center, encode, sum and difference -->

`toMidSide(signal)`

Splits a stereo signal into mid and side.

```c
// Takes the bass out of the side, so that it is mono.
const { toMidSide, fromMidSide } = useLib('std_utils');
const { hpf1 } = useLib('std_filters');
const midSide = toMidSide([in[0], in[1]]);
const result = fromMidSide([midSide[0], hpf1(midSide[1], 200)]);
out[0] = result[0];
out[1] = result[1];
```

- The result is the list `[mid, side]`. The mid is what both sides share, the average of left and right. The side is what is different, half of left minus right. For a signal that is the same on both sides, the side is 0.
- [`fromMidSide`](#frommidside) gives the stereo signal back. To only change the level of the side, [`widenStereo`](#widenstereo) does it in one call.

### `fromMidSide`

<!-- search: mid/side, M/S, MS, middle, center, decode, sum and difference -->

`fromMidSide(midSide)`

Turns mid and side back into left and right.

```c
// A tone in the middle, and noise that is only on the side: it is gone in mono.
const { fromMidSide } = useLib('std_utils');
const { sine } = useLib('std_osc');
const { pink } = useLib('std_noise');
const result = fromMidSide([sine(220) * 0.2, pink() * 0.2]);
out[0] = result[0];
out[1] = result[1];
```

- It takes the list `[mid, side]` from [`toMidSide`](#tomidside). Left is `mid + side`, and right is `mid - side`.
- There and back gives the same signal again, apart from rounding errors that are far too small to hear.

### `widenStereo`

<!-- search: width, stereo width, wide, narrow, image, spread, widener, mono, mid/side -->

`widenStereo(signal, width)`

Makes a stereo signal narrower or wider.

```c
// Two noises that go from mono to wide and back.
const { widenStereo } = useLib('std_utils');
const { pink } = useLib('std_noise');
const { sine } = useLib('std_osc');
const result = widenStereo([pink() * 0.3, pink() * 0.3], 1 + sine(0.2));
out[0] = result[0];
out[1] = result[1];
```

- With a `width` of 0, the result is mono, with the [average](#tomono) on both sides. 1 leaves the signal as it is, and 2 doubles the difference between the sides. A negative width counts as 0.
- There is no upper limit. A larger width gets louder, so leave some room.
- A signal that is the same on both sides stays as it is at any width, because there is no difference to change.

### `mixStereo`

<!-- search: dry/wet, dry, wet, mix, blend, crossfade, fade, amount, effect -->

`mixStereo(dry, wet, amount)`

Fades between a dry and a wet stereo signal.

```c
// The input and a distorted version of it.
const { mixStereo } = useLib('std_utils');
const amount = createParam(0, 1, 0.5);
const dry = [in[0], in[1]];
const wet = [tanh(in[0] * 6) * 0.4, tanh(in[1] * 6) * 0.4];
const result = mixStereo(dry, wet, smooth(amount, msToSamples(20)));
out[0] = result[0];
out[1] = result[1];
```

- An `amount` of 0 gives exactly `dry`, and 1 exactly `wet`. Beyond that, it stays at the end.
- The fade is a straight line, and the two levels always add up to 1. So similar signals keep their level, while that of very different ones dips a little in the middle, as with [`crossfade`](reference.md#crossfade).
- To add an effect without turning down the dry signal, use [`addStereo`](#addstereo).

### `gainStereo`

<!-- search: gain, volume, level, multiply, scale, amplify, attenuate, dB, trim -->

`gainStereo(signal, gain)`

Multiplies both sides by the same factor.

```c
// A volume knob in dB.
const { gainStereo } = useLib('std_utils');
const level = createParam(-60, 0, -12);
const result = gainStereo([in[0], in[1]], smooth(dbToGain(level), msToSamples(20)));
out[0] = result[0];
out[1] = result[1];
```

- `gain` is a factor, not a level in dB, for which there is [`dbToGain`](reference.md#dbtogain). 1 leaves the signal as it is, and 0 is silence.
- It has no limits. A negative factor also turns the signal upside down.

### `addStereo`

<!-- search: sum, add, mix, combine, merge, layer, bus -->

`addStereo(a, b)`

The sum of two stereo signals.

```c
// Two tones in different places.
const { addStereo, panMono } = useLib('std_utils');
const { sine } = useLib('std_osc');
const low = panMono(sine(220) * 0.2, -0.6);
const high = panMono(sine(330) * 0.2, 0.6);
const result = addStereo(low, high);
out[0] = result[0];
out[1] = result[1];
```

- The levels add up, so turn the signals down if there are many.
- It takes exactly two, such as a dry signal and an effect. For any number of them in a list, there is [`sumStereo`](#sumstereo).

### `splitStereo`

<!-- search: crossover, Linkwitz-Riley, multiband, band splitter, split, bands, low, mid, high, stereo bands, width per band, mono bass, phase -->

`splitStereo(signal, freqs)`

Splits a stereo signal into stereo bands.

```c
// A width for each band: mono bass, and wide highs.
const { splitStereo, widenStereo } = useLib('std_utils');
const lowWidth = createParam(0, 2, 0);
const midWidth = createParam(0, 2, 1);
const highWidth = createParam(0, 2, 1.6);

const widths = [lowWidth, midWidth, highWidth];
const bands = splitStereo([in[0], in[1]], [150, 3000]);
for (let i = 0; i < bands.length; i++) {
  const band = widenStereo(bands[i], smooth(widths[i], msToSamples(20)));
  out[0] += band[0];
  out[1] += band[1];
}
```

- The result is a [list](language.md#lists) of stereo signals from low to high, one more than there are frequencies in `freqs`. So `bands[0]` is the lowest band, and `bands[0][1]` its right side.
- It is [`splitBands`](#splitbands) for each side, with the same frequencies. What its entry says about `freqs` and the slopes also goes for this one. It takes twice as long to compute.
- The bands add up to the level of the input, but [not to its phase](#splitbands). So do not mix them with the signal that went in. For a dry signal, take [`sumStereo(bands)`](#sumstereo) of the untouched bands.
- Both sides turn their phase by the same amount, so the stereo image stays as it is.

### `sumStereo`

<!-- search: sum, add, mix, combine, merge, bands, multiband, layers, voices, bus, list -->

`sumStereo(bands)`

The sum of a list of stereo signals.

```c
// Distorts each band by itself, and fades between the sum of the untouched bands and that of the distorted ones.
const { splitStereo, sumStereo, mixStereo } = useLib('std_utils');
const { saturate } = useLib('std_shapers');
const amount = createParam(0, 1, 0.5);

const drives = [6, 15, 3];
const bands = splitStereo([in[0], in[1]], [200, 2500]);
const wet = makeList(bands.length, fn(i) => [
  saturate(bands[i][0], { drive: drives[i] }) * 0.4,
  saturate(bands[i][1], { drive: drives[i] }) * 0.4,
]);
const result = mixStereo(sumStereo(bands), sumStereo(wet), smooth(amount, msToSamples(20)));
out[0] = result[0];
out[1] = result[1];
```

- `bands` can be the bands of [`splitStereo`](#splitstereo), or any other list of stereo signals, such as voices or layers. The levels add up, so turn the signals down if there are many.
- It takes a single list with any number of signals, while [`addStereo`](#addstereo) takes two signals: `sumStereo([a, b])` is the same as `addStereo(a, b)`. An empty list gives silence, `[0, 0]`.
- To change each band before the sum, make a new list with [`makeList`](reference.md#makelist), as above.

### `modulate`

<!-- search: modulation, amount, depth, attenuverter, LFO, envelope, sweep, vibrato, CV, control voltage, range, travel, knob, octaves, exponential, logarithmic, cutoff, mod matrix -->

`modulate(value, by, { min, max, mid })`

Moves a value by a share of a knob's travel.

```c
// A slow and a fast LFO move the cutoff together. Each has its own amount.
const { modulate } = useLib('std_utils');
const { sine } = useLib('std_osc');
const { svf } = useLib('std_filters');
const cutoff = createParam(20, 15000, 800, { mid: 548 });
const slowAmount = createParam(-1, 1, 0.2);
const fastAmount = createParam(-1, 1, 0.05);

const by = slowAmount * sine(0.2) + fastAmount * sine(7);
const hz = modulate(cutoff, by, { min: 20, max: 15000, mid: 548 });
out[0] = svf(in[0], hz, { resonance: 0.6 }).low * 0.5;
```

- `by` is the share: 1 is the whole travel up, -1 the whole travel down, and 0 leaves the value exactly as it is. For several modulations, add them up first, each times its own amount, as above.
- The travel is that of a [param](language.md#the-travel-of-a-knob) with the same `min`, `max` and `mid`. `mid` has to be between the other two. If it is left out, the travel is a straight line, so `by` is a share of the range.
- For frequencies and times, use the geometric mean as `mid`, which is `sqrt(min * max)`. The movement is then the same in octaves wherever the value is. From 20 to 15000, that is 548, and the whole travel is about 9.6 octaves, so 0.1 is almost one octave.
- The range stands for itself, and need not be that of a param. The result never leaves it. A `value` outside is moved to the nearest end first, also if `by` is 0.
- All of them can change with every sample. With a fixed range, or one that only depends on params, a call takes a little longer than an [`exp`](reference.md#exp), and almost no time without `mid`. If the range itself changes with every sample, it takes several times as long.
- In a machine, the modulation can come in through an [input](language.md#inputs-with-names). That needs another name than the param, because the two cannot share one, as in `modulate(cutoff, in.lfo, { min: 20, max: 15000, mid: 548 })` for a param `cutoff`. Nothing moves as long as the input is not set.
- To move a param of a machine that is there already, it needs no such input. The call can [set the param](language.md#setting-params), as in `envelope({ gate, decayMs: modulate(500, amount * lfo, { min: 0.1, max: 10000, mid: 100 }) })`. The knob is then one of the patch.

## `std_windows`

<!-- search: standard library, window, windowing, function, taper, shape, envelope, grain, granular, FFT, analysis -->

[`window`](#window) fades a short piece of sound in and out again, so that it can start and end anywhere without a click. Pieces that overlap make up grains, for example, and an analysis of frequencies needs such pieces too.

### `window`

<!-- search: windowing, taper, fade, crossfade, overlap, Hann, Hanning, Hamming, Blackman, Harris, Tukey, Gauss, Gaussian, bell, triangle, triangular, Bartlett, sine, cosine, rectangle, rectangular, grain, granular, FFT, spectrum -->

`window(x, { type })`

The level of a classic window at a position.

```c
// Two short pieces of noise per beat, each as long as the pause after it.
const { window } = useLib('std_windows');
const type = createParam({ choices: ['hann', 'sine', 'triangle', 'tukey', 'blackman', 'gaussian'] });
const x = fract(beats * 2) * 2;
out[0] = noise() * window(x, { type }) * 0.2;
```

- `x` is 0 at the start of the window, 0.5 in the middle, where the level is 1, and 1 at the end. Outside of that, the result is 0, so a position that goes on past the end stays silent. Both halves are the same.
- `type` is a [symbol](language.md#symbols), which can [change](language.md#symbols-that-change), or a param with some of the types as its [choices](language.md#choices). If it is left out, it is `'hann'`.
- These end at 0, so they do not click:
  - `'hann'` is round and smooth. Windows that start half a length apart add up to 1, as those of `'triangle'` do.
  - `'sine'` is a bit wider. Half a length apart, the squares add up to 1, so sounds that have nothing in common keep their power.
  - `'triangle'` goes up and down on straight lines.
  - `'tukey'` stays at 1 in the middle half, and fades like `'hann'` in the quarters before and after it. It leaves the most of the sound as it is.
  - `'blackman'` and `'gaussian'` are narrower, and the level stays low for longer at both ends. The second one is a bell curve with a standard deviation of 0.15, moved down a little so that it gets to 0.
  - `'blackmanHarris'` is the narrowest. It ends at 0.00006, which is not heard.
- `'hamming'` ends at 0.08, and `'rectangle'` is 1 everywhere. Both are for analysis, and click as a fade.
- For a window in a [table](language.md#computed-tables), compute it from the position of the item: `createTable(1024, fn(i) => window(i / 1024))`. That leaves out the last 0, as frames that overlap need it. For one that has both ends, divide by 1023.
