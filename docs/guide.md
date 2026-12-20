# Guide

This page explains how the language works. The [reference](reference.md) describes each of its names.

A patch is a list of statements that compute its outputs from its inputs. The whole list runs once for every sample, from top to bottom.

```c
// Plays the left channel of the input at half its level.
out[0] = in[0] * 0.5;
```

## Statements

<!-- search: semicolon, ;, = -->

A statement gives a value to an output channel, to a [variable](#variables), to a [zbuf](#zbufs) or to a [delay](#delays), or a condition to a [timer](#timers). It ends with a semicolon, which is required. A [loop](#loops) repeats other statements. Here are two statements:

```c
out[0] = in[0];
out[1] = 0.25;
```

`=` takes effect immediately, so a later statement can replace what an earlier one assigned, or [change](#changing-a-value) it. This patch plays the right channel only:

```c
out[0] = in[0];
out[0] = in[1];
```

An empty patch is valid, and silent.

## Channels

<!-- search: stereo, mono, left, right, input, output -->

[`in`](reference.md#in) and [`out`](reference.md#out) stand for the channels of the input and the output, with their number in brackets. 0 is the left one and 1 the right one. This patch swaps them:

```c
out[0] = in[1];
out[1] = in[0];
```

A patch has as many channels as the highest one it uses requires. With `out[0]` alone it is mono, and plays on both sides. This one has two outputs, because it uses `out[1]`, and plays on the right only:

```c
out[1] = in[0];
```

Instead of a number, a [constant expression](#constant-expressions) can select the channel, for example to give the channels names.

## Values

<!-- search: numbers, arithmetic, float, double, infinity, NaN, +, -, *, /, divide -->

Every value is a 64-bit floating-point number. Numbers are decimal, with an optional fraction and exponent: `2`, `0.5`, `.5` and `1e-3`.

`+`, `-`, `*` and `/` add, subtract, multiply and divide. `*` and `/` come before `+` and `-`, and operators of the same rank are evaluated from left to right:

```c
// The difference between the channels on the left, and their ring modulation on the right.
out[0] = in[0] * 0.5 - in[1] * 0.5;
out[1] = in[0] * in[1] * 0.8;
```

Parentheses group what has to be computed first, and a minus sign in front of a value negates it:

```c
// Mono on the left, and the input upside down on the right.
out[0] = (in[0] + in[1]) * 0.5;
out[1] = -in[0];
```

Division always keeps the fraction, so `1 / 2` is `0.5`. Dividing by zero is not an error: it gives an infinity, or NaN ("not a number") for `0 / 0`. These spread to whatever is computed from them. If one reaches an output, the [sound is muted](#loud-output).

A statement can have up to 1000 operators, counting minus signs and pairs of parentheses or brackets. Calls, objects and functions that are deeply nested in each other reach this limit earlier.

### Comparisons

<!-- search: <, <=, >, >=, ==, !=, equal, greater, less, gate, boolean -->

`<`, `<=`, `>` and `>=` compare two values by size. `==` tells whether they are equal, and `!=` whether they differ. A comparison gives a number like any other operator: 1 if it holds, and 0 if not. Multiplying by it therefore switches a signal on and off:

```c
// A simple gate, which silences everything up to the threshold.
const threshold = createParam(0, 1, 0.05);
out[0] = in[0] * (abs(in[0]) > threshold);
```

The parentheses are necessary, because comparisons come after `+` and `-`, with `==` and `!=` after the other four.

`==` holds for exactly equal values only, and computed ones are often off by a tiny amount: `0.1 + 0.2 == 0.3` gives 0. NaN is not equal to anything, not even to itself, so every comparison with it gives 0, except for `!=`, which gives 1. `-0` and `0` are equal. Both operators also compare [symbols](#symbols).

Comparisons cannot be chained. `0 < x < 1` would not check whether `x` lies between 0 and 1: it would compare the result of `0 < x`, which is 1 or 0, with 1. Write `0 < x && x < 1` instead.

### Combining conditions

<!-- search: &&, ||, !, and, or, not, boolean, logic -->

`&&` gives 1 if both of its sides hold, and `||` if at least one does. Otherwise they give 0:

```c
// 1 where the input is positive, but not above 0.5.
out[0] = in[0] > 0 && in[0] <= 0.5;

// 1 where either channel is loud.
out[1] = abs(in[0]) > 0.5 || abs(in[1]) > 0.5;
```

They come after the comparisons, with `&&` before `||`, so `a || b && c` means `a || (b && c)`.

`!` in front of a condition inverts it, giving 1 if it does not hold and 0 if it does. Like a minus sign, it applies only to the value right after it, so more than that needs parentheses:

```c
// The input, except where both channels are positive.
out[0] = in[0] * !(in[0] > 0 && in[1] > 0);
```

Any value can be a condition, not just a comparison. 0 and `-0` do not hold, and everything else does, even NaN.

### Choosing between two values

<!-- search: ?, :, if, else, ternary, conditional, switch, branch, square wave -->

`condition ? a : b` gives `a` if the condition holds, and `b` if not:

```c
// A square wave with adjustable width.
const frequency = createParam(20, 2000, 220);
const width = createParam(0.05, 0.95, 0.5);
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(frequency)));
out[0] = (phase.read() < width ? 1 : -1) * 0.2;
```

`?` and `:` come after all other operators, so the parentheses are necessary here too. Without them, only `-1` would be multiplied by 0.2. Several conditions in a row need none, and the first one that holds decides:

```c
// Only three levels are left of the input.
out[0] = in[0] > 0.3 ? 0.5 : in[0] < -0.3 ? -0.5 : 0;
```

Both values are computed, so choosing the simpler one saves no time. The other one has no effect on the result, even if it is an infinity or NaN. This makes it safe to exclude a division by zero:

```c
const amount = createParam(0, 10, 1);
out[0] = in[0] * (amount == 0 ? 1 : sin(amount) / amount);
```

The two values are numbers. If the condition is a [constant expression](#constant-expressions), they can also be two [symbols](#symbols), two [objects](#objects) or two [lists](#lists). If it only compares symbols, or comes from the [counter of a loop](#the-counter), the value that is not chosen is [left out](#symbols) of the patch.

## Functions

<!-- search: call, math -->

A function computes a value from those in its parentheses. [`abs`](reference.md#abs), [`sqrt`](reference.md#sqrt), [`floor`](reference.md#floor), [`fract`](reference.md#fract), [`sin`](reference.md#sin), [`cos`](reference.md#cos), [`exp`](reference.md#exp), [`log`](reference.md#log), [`tanh`](reference.md#tanh) and the [conversions](reference.md#times-and-frequencies) take one value, [`min`](reference.md#min), [`max`](reference.md#max) and [`pow`](reference.md#pow) two and [`clamp`](reference.md#clamp), [`wrap`](reference.md#wrap) and [`lerp`](reference.md#lerp) three, separated by commas. [`segments`](reference.md#segments) takes as many as its shape needs, and [`curve`](reference.md#curve) is only for use in there. A call is a value itself, so it can be a part of an expression, or stand inside another call:

```c
// The root of the input without its sign on the left, and the input rounded to steps of 0.1 on the right.
out[0] = sqrt(abs(in[0])) * 0.5;
out[1] = floor(in[1] * 10 + 0.5) / 10;
```

A call on its own, such as `abs(in[0]);`, would have no effect, and is an error.

A patch can also declare [functions of its own](#your-own-functions).

## Variables

<!-- search: let, const, var -->

A variable holds a value under a name. [`let`](reference.md#let) declares one that further statements can assign again:

```c
let mono = (in[0] + in[1]) * 0.5;
let side = in[0] - mono;
side *= 2;

// Twice the stereo width.
out[0] = mono + side;
out[1] = mono - side;
```

With [`const`](reference.md#const), it cannot be assigned again:

```c
const gain = 0.5;
const quiet = in[0] * gain;
out[0] = quiet;
```

Only the name is fixed, not the value: `quiet` is different for every sample. Use `const` for everything that is assigned once, so that a later statement cannot change it by mistake, and `let` for what is computed in several steps.

Variables are computed anew for every sample and keep nothing from one sample to the next. To keep a value, write it to a [zbuf](#zbufs) or a [delay](#delays). To know how long ago something happened, use a [timer](#timers).

### Changing a value

<!-- search: +=, -=, *=, /=, ++, increment, decrement, harmonics -->

`+=`, `-=`, `*=` and `/=` compute the new value of a `let` variable from its old one: `side *= 2;` is short for `side = side * 2;`. Everything after the operator is computed first, so `a *= b + 1;` means `a = a * (b + 1);`.

`i++;` and `i--;` are short for `i += 1;` and `i -= 1;`. They give no value, so they can only be statements of their own: `x = i++ * 2;` is an error. To subtract a negative value, put a space between the signs, as in `a - -b`.

All of these also work on an output, although it cannot be read in any other way. `out[0] += x;` adds `x` to what the patch has assigned to `out[0]` so far in this sample, starting from 0. This way, a sound can be put together in several steps:

```c
// Three harmonics, each at half the level of the one before.
const frequency = createParam(20, 500, 110);
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(frequency)));
const angle = 2 * pi * phase.read();

let gain = 0.5;
out[0] += sin(angle) * gain;
gain /= 2;
out[0] += sin(angle * 2) * gain;
gain /= 2;
out[0] += sin(angle * 3) * gain;
out[0] *= 0.3;
```

### Names

<!-- search: identifiers, reserved -->

A variable has to be declared before the statements that use it, and only once. Names consist of letters, digits and underscores, and cannot start with a digit. Upper and lower case differ. The names in the [reference](reference.md) are taken by the language. A patch can have up to 10000 variables, whichever way they are declared.

## Params

<!-- search: parameters, knobs, sliders, controls -->

A param is a value that can be changed from outside while the patch plays. Most are numbers, and some [choose between names](#choices). For a number, [`createParam`](reference.md#createparam) takes the minimum, the maximum and the default:

```c
const gain = createParam(0, 1, 0.5);
out[0] = in[0] * gain;
```

A param cannot be assigned. To compute something from it, declare another variable:

```c
const LIMIT = 2;
const width = createParam(0, LIMIT, LIMIT / 2);

const mono = (in[0] + in[1]) * 0.5;
const side = (in[0] - in[1]) * 0.5 * width;
out[0] = mono + side;
out[1] = mono - side;
```

The page shows a knob and a number field for each of these params. Drag the knob up or down to turn it, with Shift held for small changes. A number typed into the field applies with Enter or when leaving the field. Outside the range, it becomes the nearest end of it.

When the patch is compiled again, a param keeps its value if there was one with the same name before. The value is limited to the new range. A new default therefore only shows with the Reset button, which sets all params to their defaults. The values are [saved with the patch](#saved-patches).

A change applies at once, without smoothing. Such a jump can be heard: changing a gain while a sound plays may crackle.

### The travel of a knob

<!-- search: mid, logarithmic, scale, skew, slider -->

Halfway along its travel, a knob stands at the center of its range. From 1 to 100 that is 50.5, and the way from 1 to 2, which doubles a level, only takes a hundredth of the travel. The [option](#options) `mid` puts another value in the middle, so that the low values get more room:

```c
const drive = createParam(1, 100, 10, { mid: 10 });
out[0] = tanh(in[0] * drive) * 0.5;
```

The knob follows a smooth curve from the minimum over `mid` to the maximum. If the minimum is above 0, the square root of `minimum * maximum` in the middle, as here, makes equal turns multiply the value by equal factors. This suits frequencies and times as well. A `mid` above the center gives the high values more room instead.

The curve only changes how the knob turns. The patch always reads the value that the field shows.

### Steps

<!-- search: integer, quantize, bit crusher -->

Some values only make sense in steps, like a number of semitones or of repeats. The option `step` sets the distance between them:

```c
// Reduces the resolution of the input to a few levels.
const levels = createParam(1, 16, 4, { step: 1 });
out[0] = floor(in[0] * levels + 0.5) / levels;
```

The knob then goes from step to step, and the arrow keys move it by one. A value that is typed goes to the nearest step, and so does one that the param keeps from the previous patch. The patch can therefore rely on it: with steps of 1 from 1, `levels` is always a whole number, and `levels == 4` holds when the field shows 4.

`step` and `mid` can be used together, as in `{ mid: 640, step: 10 }`.

### Choices

<!-- search: options, menu, dropdown, enum -->

Some params choose between a few things that have names, such as the shapes of a wave. With `choices`, `createParam` takes these names instead of a range:

```c
const wave = createParam({ choices: ['sine', 'saw', 'square'], default: 'saw' });
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(220)));

const sine = sin(2 * pi * phase.read());
const saw = phase.read() * 2 - 1;
const square = phase.read() < 0.5 ? 1 : -1;
out[0] = (wave == 'saw' ? saw : wave == 'square' ? square : sine) * 0.2;
```

The page shows a menu with the names. In the patch, they are [symbols](#symbols), and all that can be done with such a param is to compare it with one of them, using `==` or `!=`. A name that is not among the choices is an error there, so a misspelled one cannot go unnoticed.

When the patch is compiled again, the param keeps its choice, even if others were added or the order is different. If that name is gone, it goes back to the default.

A param with choices can also be passed to a function that compares its argument with symbols, such as the [filter](#symbols) below. Every name that the function compares it with then has to be among the choices.

## Times

<!-- search: milliseconds, seconds, sample rate, fade -->

A patch runs once per sample, so it measures time in samples. How long a sample takes depends on the [sample rate](reference.md#samplerate), which is not the same on every device. [Conversions](reference.md#times-and-frequencies) such as [`msToSamples`](reference.md#mstosamples) let a patch use milliseconds or seconds instead, which last equally long at any sample rate:

```c
// Fades the input in.
const ms = createParam(1, 5000, 2000);
const level = createZbuf();
level.write(min(level.read() + 1 / msToSamples(ms), 1));
out[0] = in[0] * level.read();
```

The fade takes `msToSamples(ms)` samples, so each of them adds that fraction of the full level. `level` is a [zbuf](#zbufs), which keeps it from one sample to the next.

## Frequencies

<!-- search: Hz, pitch, phase, radians, sample rate -->

Oscillators and filters need to know how far a wave gets from one sample to the next. That is its frequency divided by the sample rate: at 48000 Hz, a 480 Hz wave gets through a hundredth of its period with every sample. There are two ways to measure it:

- In periods, with [`hzToPhase`](reference.md#hztophase). This suits a phase that runs from 0 to 1, as in the [oscillators](#a-triangle-oscillator) below.
- In radians, of which a full period has 2π, with [`hzToRadians`](reference.md#hztoradians). The formulas of filters use these, as in the [lowpass](#a-one-pole-lowpass) below.

[`hzToSamples`](reference.md#hztosamples) looks at it the other way round, and tells how many samples a whole period takes.

## Decibels and notes

<!-- search: dB, gain, volume, level, loudness, MIDI, pitch, semitones, octaves, log10 -->

Loudness and pitch are heard in ratios: twice the level is always the same step up, whether it starts from a quiet sound or a loud one. Decibels and note numbers count such steps, and [`pow`](reference.md#pow) turns them into the factors and frequencies that a patch computes with:

- `pow(10, db / 20)` is the factor for a number of decibels. 0 dB is 1, and every 20 dB are a factor of 10. About 6 dB double the level, and -6 dB halve it.
- `440 * pow(2, (note - 69) / 12)` is the frequency of a note as MIDI numbers them. Note 69 is the A at 440 Hz, a step of 1 is a semitone, and 12 of them are an octave, which doubles the frequency.

```c
// A sine wave with its pitch in semitones and its level in decibels.
const note = createParam(24, 96, 57, { step: 1 });
const db = createParam(-60, 0, -12);
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(440 * pow(2, (note - 69) / 12))));
out[0] = sin(2 * pi * phase.read()) * pow(10, db / 20);
```

The other way round, `20 * log(x) / log(10)` gives the decibels of a factor, with the natural logarithm [`log`](reference.md#log).

## Saturation

<!-- search: distortion, overdrive, drive, soft clip, waveshaper, tube, tape -->

A signal that gets too loud for an amplifier or a tape is not cut off at once. Its peaks are pressed together, more so the louder they are. This adds overtones, which make the sound warmer or, with more of them, distorted. [`tanh`](reference.md#tanh) has the right shape for this:

```c
const driveDb = createParam(0, 40, 12);
const drive = pow(10, driveDb / 20);
out[0] = tanh(in[0] * drive) * 0.5;
```

With little drive, the signal stays on the middle part of the curve, which is almost straight, so it hardly changes. With more, its peaks reach the flat ends, and a sine wave gets closer and closer to a square wave. The level can never get above that of the factor at the end, here 0.5.

[`clamp`](reference.md#clamp) limits a signal too, but with a sharp corner where it starts to. This sounds harsher.

## Zbufs

<!-- search: unit delay, z-1, state, history, memory, high-pass, highpass -->

A zbuf keeps one value from each sample to the next. This makes it a delay of one sample, the building block of filters. [`createZbuf`](reference.md#createzbuf) creates one:

```c
const z = createZbuf();

// The difference to the previous sample, which removes low frequencies.
out[0] = in[0] - z.read();
z.write(in[0]);
```

`z.read()` gives the value of the previous sample, and `z.write(in[0]);` stores one for the next. The order of the two makes no difference, so this patch does the same:

```c
const z = createZbuf();
z.write(in[0]);
out[0] = in[0] - z.read();
```

This is why a zbuf is not a variable. `=` takes effect immediately, so the order of assignments matters. `write` takes effect on the next sample, so it can be placed wherever the value is ready, and zbufs can feed each other without one of them being a sample late. Only the value that is written depends on the place: it is computed there, from what the variables hold at that point.

### The initial value

<!-- search: default, start -->

On the first sample there is no previous one, so `read` gives an initial value. That is 0, unless `createZbuf` is given another one. Some patches only work with that:

```c
// Fades the input out, from full level to silence.
const level = createZbuf(1);
out[0] = in[0] * level.read();
level.write(level.read() * 0.9999);
```

Started at 0, `level` would stay there, because 0 times anything is 0.

### Feedback

<!-- search: recursion, IIR, smoothing -->

A value that is computed from `z.read()` and written back to `z` goes round in a loop, so each output depends on all the input before it. This patch smooths the input, more so with more feedback:

```c
const feedback = createParam(0, 0.99, 0.9);
const z = createZbuf();

const y = in[0] * (1 - feedback) + z.read() * feedback;
z.write(y);
out[0] = y;
```

Feedback is powerful, and easy to get wrong:

- If more comes back than went in, the signal grows without end. Here, this would take a `feedback` above 1 or below -1. The output becomes too loud within moments and is [muted](#loud-output).
- Below 1 it can still get loud. Without the factor `1 - feedback`, the patch would raise low frequencies by up to 100 times.
- An infinity or NaN that gets into the loop usually stays there, even if the input and the params are fine again. The zbuf has to start over to get rid of it, which happens with Unmute or when a [changed patch](#compiling) is compiled.

### Tiny values

<!-- search: denormals, subnormals -->

After the input falls silent, feedback goes on with smaller and smaller values. Processors compute very slowly with the tiniest of them, called denormals, which can cause dropouts. [`write`](reference.md#createzbuf) therefore stores 0 in their place.

### A one-pole lowpass

<!-- search: low-pass, filter, LPF, cutoff, smoothing, RC -->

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

- `z` holds the previous output. Each sample, the output moves from there towards the input, by the fraction `g` of the distance. Slow changes of the input are followed, while fast ones are over before the output gets far.
- `w` is the cutoff in radians per sample. From it, `g` becomes a fraction between 0 and 1: close to 0 for a low cutoff, where the output moves slowly, and larger for a higher one.
- Because `g` is always below 1, the output never moves past the input, so this feedback cannot grow.

At the cutoff, the output is about 3 dB quieter than the input, and above it the level falls by about 6 dB per octave. Close to half the sample rate the curve deviates from this: with the cutoff at 20000 and a sample rate of 48000, the output is 4.7 dB quieter there, and higher frequencies fall off less.

`w / (1 + w)` is a simple stand-in for `1 - exp(-w)`. With that, the distance shrinks exactly as fast as in the electronic circuit that this filter imitates, for which [`exp`](reference.md#exp) is the natural curve. For low cutoffs, the two are almost the same. The higher the cutoff, the more `1 - exp(-w)` lets through: in the case above, the output is only 1.2 dB quieter at the cutoff.

### A triangle oscillator

<!-- search: triangle wave, saw, synth, phasor, waveform -->

This patch makes a sound of its own, a triangle wave with clipped peaks, without using the input:

```c
const frequency = createParam(20, 2000, 220, { mid: 200 });
const phase = createZbuf();

const next = phase.read() + hzToPhase(frequency);
phase.write(fract(next));

const triangle = 1 - 4 * abs(phase.read() - 0.5);
out[0] = clamp(triangle, -0.5, 0.5) * 0.3;
```

- `phase` tells how much of the current period is over, from 0 to 1. Each sample, it moves on by `hzToPhase(frequency)`, the part of a period that a sample takes.
- `fract(next)` is what `next` has after the decimal point. It takes `phase` back to the start when a period is complete.
- `abs(phase.read() - 0.5)` is the distance to the middle of the period, which falls from 0.5 to 0 and rises again. The rest of the line turns it into a wave from -1 to 1.
- `clamp(triangle, -0.5, 0.5)` cuts off what is above 0.5 or below -0.5.

### A sine oscillator

<!-- search: sine wave, synth, tone, waveform -->

With a phase that runs from 0 to 1 in the same way, [`sin`](reference.md#sin) makes the purest tone, which has no overtones:

```c
const frequency = createParam(20, 2000, 220, { mid: 200 });
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(frequency)));
out[0] = sin(2 * pi * phase.read()) * 0.3;
```

`sin` takes an angle in radians, so `2 * pi` turns one period of the phase into a full turn.

## Delays

<!-- search: echo, delay line, buffer, ping-pong, tap -->

A delay keeps the values of many samples, so a patch can read what was written a while ago. [`createDelay`](reference.md#createdelay) creates one. It takes the longest time that can be read, in samples. Here, that is one second:

```c
// An echo.
const ms = createParam(10, 1000, 300);
const feedback = createParam(0, 0.95, 0.5);
const echo = createDelay(secToSamples(1));

const delayed = echo.read(msToSamples(ms));
echo.write(in[0] + delayed * feedback);
out[0] = (in[0] + delayed) * 0.5;
```

- `echo.read(msToSamples(ms))` gives what was written that many samples ago, and silence until then.
- What is written is the input plus a part of what came out of the delay, so it goes round as in a [zbuf with feedback](#feedback). Each echo is followed by a quieter one. The same care is needed: with `feedback` at 1 or above, the echoes would never fade.

`write` takes effect at the end of the sample, as that of a [zbuf](#zbufs) does, so its place makes no difference here either. A time of 1 therefore gives the value of the previous sample, which makes such a delay the same as a zbuf.

A delay can be read more than once, at different times:

```c
// Four repeats, which alternate between left and right.
const step = msToSamples(200);
const tap = createDelay(step * 4);
tap.write(in[0]);
out[0] = in[0] * 0.5 + tap.read(step) * 0.4 + tap.read(step * 3) * 0.2;
out[1] = in[0] * 0.5 + tap.read(step * 2) * 0.3 + tap.read(step * 4) * 0.1;
```

### Changing times

<!-- search: chorus, flanger, vibrato, LFO, modulation, interpolation -->

A time that changes gradually also changes the pitch, because it plays what the delay holds faster or slower than it was written. A chorus uses this. It mixes the input with a copy whose delay swings back and forth, so that the two are always slightly out of tune:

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

Such times are rarely whole numbers of samples. [`read`](reference.md#createdelay) interpolates between the two nearest ones, so the copy glides. With whole numbers only, it would jump from one sample to the next, which is heard as noise. Interpolation has a side effect: it makes the highest frequencies quieter, most of all halfway between two samples.

A time that jumps, such as that of the echo above when its knob is turned, can be heard as a crackle, like any other [param](#params).

## Timers

<!-- search: clock, counter -->

A timer tells how long ago something happened, in samples. [`createTimer`](reference.md#createtimer) creates one:

```c
// Cuts the input into pieces of 50 ms, two per second.
const rate = createParam(0.5, 8, 2);
const clock = createZbuf();
clock.write(fract(clock.read() + hzToPhase(rate)));

const timer = createTimer();
timer.restart(clock.read() < 0.5);
out[0] = in[0] * (timer.read() < msToSamples(50));
```

`timer.restart(condition);` starts the timer again, and `timer.read()` gives the time since then. As with a [zbuf](#zbufs), the order of the two makes no difference.

### Triggers

<!-- search: events, edge, clock, envelope follower, sample and hold, sequencer -->

What restarts a timer is a trigger: the moment when a [condition](#combining-conditions) that did not hold begins to hold. There is nothing special to create for it, because any condition can be one. How long it goes on to hold does not matter. It has to stop holding before it can trigger again.

In the example above, the condition is `clock.read() < 0.5`. `clock` is a phase that runs from 0 to 1, like that of an [oscillator](#a-triangle-oscillator), only much slower. The condition holds during the first half of each period, so it triggers whenever a period begins. This makes a steady clock, with `rate` triggers per second. The first one comes at once, because `clock` starts at 0.

The level of the input can be a trigger as well:

```c
// Plays a short tone whenever the input gets loud.
const threshold = createParam(0.01, 1, 0.2);
const level = createZbuf();
level.write(max(abs(in[0]), level.read() * 0.999));

const timer = createTimer();
timer.restart(level.read() > threshold);

const tone = sin(hzToRadians(880) * timer.read()) * 0.2;
out[0] = timer.read() < msToSamples(30) ? tone : 0;
```

- `level` jumps up to each peak of the input and then falls slowly. Without it, `abs(in[0]) > threshold` would trigger again with every half of a wave, because the input passes through 0 in between.
- Before the first trigger, the time is an [infinity](reference.md#createtimer), whose sine is NaN. `?` and `:` [keep that out](#choosing-between-two-values) of the output, while multiplying by the condition would not.

`timer.read() == 0` holds for a single sample after each trigger. This helps to do something once, such as keeping a value:

```c
// Holds each level of the input for a while, 2000 times per second.
const clock = createZbuf();
clock.write(fract(clock.read() + hzToPhase(2000)));
const timer = createTimer();
timer.restart(clock.read() < 0.5);

const held = createZbuf();
const value = timer.read() == 0 ? in[0] : held.read();
held.write(value);
out[0] = value;
```

## Your own functions

<!-- search: fn, define, subroutine, macro -->

Often the same few statements are needed more than once, such as a filter for each channel. A function gives them a name, so that they are written only once. [`fn`](reference.md#fn) declares one:

```c
fn lowpass(x, cutoff) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(y);
  return y;
}

const cutoff = createParam(50, 5000, 800, { mid: 500 });
out[0] = lowpass(in[0], cutoff);
out[1] = lowpass(in[1], cutoff * 2);
```

`x` and `cutoff` are the arguments, which stand for the values that a call gives in the same order. The statements in the braces are those of the [lowpass](#a-one-pole-lowpass) above, with the more exact formula. [`return`](reference.md#return) ends them with the value of the call.

The result is the same as if the statements stood in the place of each call, down to the last digit. A function therefore makes a patch shorter, but not faster: two calls take twice as long to compute as one.

### Memory of a function

<!-- search: state, instances, static -->

Each call in the code has its own [zbufs](#zbufs), [delays](#delays) and [timers](#timers), and keeps them from one sample to the next. The two calls above are two filters that know nothing of each other. The same goes for calls within functions, so this one contains two filters, and the patch four:

```c
fn lowpass(x, cutoff) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(y);
  return y;
}

// Turns down what is above the cutoff twice as steeply.
fn steep(x, cutoff) {
  return lowpass(lowpass(x, cutoff), cutoff);
}

const cutoff = createParam(50, 5000, 800, { mid: 500 });
out[0] = steep(in[0], cutoff);
out[1] = steep(in[1], cutoff);
```

Every call runs on every sample, also on the side of [`?` and `:`](#choosing-between-two-values) that is not chosen, and after `&&` and `||`. A filter or an envelope there goes on in the background, and is up to date once its side is chosen. A side that can never be chosen, because of the [symbols](#symbols) that the condition compares or the [pass of a loop](#the-counter) that it stands in, is left out.

The maximum of a delay can come from an argument, as long as it is [fixed](#fixed-values) in each call:

```c
fn echo(x, ms, maxMs) {
  const line = createDelay(msToSamples(maxMs));
  const delayed = line.read(msToSamples(ms));
  line.write(x + delayed * 0.5);
  return delayed;
}

const ms = createParam(10, 500, 300);
out[0] = in[0] * 0.5 + echo(in[0], ms, 500) * 0.4;
out[1] = in[1] * 0.5 + echo(in[1], ms * 2, 1000) * 0.4;
```

### What a function can use

<!-- search: scope, globals -->

Besides its arguments, a function can read the [params](#params) and the variables declared with `const` that stand above it:

```c
const drive = createParam(1, 20, 4);
const LEVEL = 0.5;

fn saturate(x) {
  return tanh(x * drive) * LEVEL;
}

out[0] = saturate(in[0]);
out[1] = saturate(in[1]);
```

It cannot use `in`, `out`, or the `let` variables, zbufs, delays and timers of the patch. Whatever else it needs has to be passed in, and all that it does is to return a value. So a call shows everything that goes in and comes out.

The arguments and variables of a function exist only inside of it. They can have the same names as others in the patch, so a function can be copied from one patch to another. Inside, such a name stands for that of the function.

### Functions that call others

<!-- search: nesting, recursion, limits, size -->

A function can call those declared above it, but never itself, not even through others or through a function that it is given.

Functions that call others several times can make a patch very large with a few lines of code: if each of ten functions calls the one before it twice, the last one contains the first 512 times. From a certain size on, long after such a patch has become too heavy to play, the compiler reports an error. [Loops](#loops) with many passes can get there too.

## Objects

<!-- search: struct, record, members, fields, braces -->

An object holds several values, each under a name of its own. A function returns one value, so an object lets it return several at once:

```c
// Splits a signal into what is below and what is above a frequency.
fn split(x, cutoff) {
  const last = createZbuf();
  const low = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(low);
  return { low, high: x - low };
}

const cutoff = createParam(50, 5000, 800, { mid: 500 });
const bands = split(in[0], cutoff);
out[0] = bands.low;
out[1] = bands.high;
```

The braces enclose the members of the object, separated by commas. `high: x - low` gives the member `high` a value, and `low` on its own is short for `low: low`. A dot reads a member, as in `bands.low`. What is not needed can be left unread.

A member can be any number, whether it is constant or different for every sample, a [symbol](#symbols), a [function](#functions-as-values), a [list](#lists) or another object:

```c
const LEVELS = {
  left: { low: 1, high: 0.2 },
  right: { low: 0.2, high: 1 },
};

out[0] = in[0] * LEVELS.left.low + in[1] * LEVELS.left.high;
out[1] = in[0] * LEVELS.right.low + in[1] * LEVELS.right.high;
```

- An object never changes. Its members keep the values that they had when it was created, and none can be added or assigned later. So it can only be declared with `const`, not with `let`.
- It is not a number itself. To compute something or to assign an output, use its members.
- A member can have any name except for `let`, `const`, `fn`, `return` and `for`, also one that is otherwise taken by the language, such as `min`.
- A [zbuf](#zbufs), a [delay](#delays) or a [timer](#timers) cannot be a member, only a value that it reads.
- Objects cost nothing while a patch plays. The compiler takes them apart, and the result is the same, down to the last digit, as with a variable for each member.

Names in braces declare a variable for each member that is needed:

```c
fn rotate(x, y, angle) {
  return { x: x * cos(angle) - y * sin(angle), y: x * sin(angle) + y * cos(angle) };
}

// Turns the stereo image.
const angle = createParam(-1, 1, 0);
const { x, y } = rotate(in[0], in[1], angle);
out[0] = x * 0.7;
out[1] = y * 0.7;
```

This is the same as `const x = result.x;` and `const y = result.y;` for a single `result` of the call. It works with `let` too, if the members are numbers.

### Objects as arguments

A function can also take an object, and read its members:

```c
fn mix(levels, a, b) {
  return a * levels.dry + b * levels.wet;
}

const drive = createParam(1, 20, 8);
const LEVELS = { dry: 0.6, wet: 0.2 };
out[0] = mix(LEVELS, in[0], tanh(in[0] * drive));
out[1] = mix(LEVELS, in[1], tanh(in[1] * drive));
```

How the function uses an argument decides whether a call has to pass in a number, an object, a [symbol](#symbols), a [function](#functions-as-values) or a [list](#lists), and which members an object needs. It can have others too.

### Options

<!-- search: named arguments, optional, default -->

In a call like `echo(in[0], 300, 0.5)`, nothing tells what the numbers are for. With braces around some of the arguments, a call gives their names along with the values, and those with a default can be left out:

```c
fn echo(x, { ms, feedback = 0.5 }) {
  const line = createDelay(secToSamples(1));
  const delayed = line.read(msToSamples(ms));
  line.write(x + delayed * feedback);
  return delayed;
}

out[0] = in[0] * 0.5 + echo(in[0], { ms: 300 }) * 0.4;
out[1] = in[1] * 0.5 + echo(in[1], { feedback: 0.8, ms: 200 }) * 0.4;
```

- The call passes in an object, so the order does not matter, and a variable that holds an object works too. Inside of the function, each option is an argument of its own.
- `ms` has no default, so every call has to give it. If all options have one, the whole object can be left out at the end of a call.
- An option that the function does not have is an error, so a misspelled name cannot go unnoticed.
- A default can be anything that could stand at the start of the function: a number, an object, a [symbol](#symbols), a [function](#functions-as-values), a [list](#lists), or an expression with the arguments before it, as in `{ ms, maxMs = ms * 2 }`. It is only computed for the calls that leave the option out.

## Symbols

<!-- search: strings, enum, quotes, text, filter types -->

A symbol is a name in quotes, such as `'lowpass'`. It stands for nothing but itself, and is there to be compared. It names the [choices](#choices) of a param, and as an [option](#options), it can tell a function in words what to do:

```c
fn filter(x, { type = 'lowpass', cutoff }) {
  const last = createZbuf();
  const low = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(low);
  return type == 'lowpass' ? low : x - low;
}

out[0] = filter(in[0], { cutoff: 800 });
out[1] = filter(in[1], { type: 'highpass', cutoff: 800 });
```

`==` gives 1 if two symbols are the same and 0 if not, and `!=` the opposite. Nothing else can be done with them: a symbol is not a number, and cannot be changed or put together from others.

- A [param with choices](#choices) can take the place of a symbol in a comparison. Its choice can change while the patch plays, so the result is not constant then, and two such params cannot be compared with each other.
- A symbol can be held by a `const`, be a member of an [object](#objects), and be passed to a function and returned by one. It never changes, so a variable declared with `let` or a [zbuf](#zbufs) cannot hold one.
- Symbols only exist while the patch is compiled. A comparison of two is a [constant expression](#constant-expressions), and costs nothing while the patch plays.
- If the condition before `?` consists of nothing but such comparisons, only the side that is chosen gets into the patch. So a function can have many types, and each call only takes the time for its own. This does not apply to what is computed in a variable before, like `low` here.
- A function does not know which symbols it is meant for, so a misspelled one is not an error. Here, everything but `'lowpass'` gives the high frequencies.
- Single and double quotes mean the same. Between them can be any characters except for quotes, backslashes and tabs, also spaces if they are not at the start or the end: `'band pass'`. Upper and lower case differ.

## Functions as values

<!-- search: higher-order, callback, first-class -->

Some functions are the same except for one step in the middle. That step can be an argument too, because a function can be passed to another one like a number. Its name without parentheses stands for the function itself:

```c
fn drive(x) {
  return tanh(x * 4);
}

// Mixes a signal with what an effect makes of it.
fn wetDry(x, effect, mix) {
  return lerp(x, effect(x), mix);
}

const mix = createParam(0, 1, 0.5);
out[0] = wetDry(in[0], drive, mix);
out[1] = wetDry(in[1], sin, mix);
```

Inside of `wetDry`, `effect` is another name for the function that the call passes in. That can be one of the patch, like `drive`, or a built-in one, like [`sin`](reference.md#sin). `wetDry` works with any function that takes one value.

A function can also get another name with `const`, be an [option](#options) or its default, and be a member of an [object](#objects), which keeps those together that belong together:

```c
fn fold(x) {
  return sin(x * 5);
}

fn distort(x, { gain = 1, shape = tanh }) {
  return shape(x * gain) * 0.5;
}

const shapes = { soft: tanh, fold };
const favorite = shapes.fold;

out[0] = distort(in[0], { gain: 4 }) + shapes.soft(in[1]) * 0.2;
out[1] = distort(in[1], { shape: favorite });
```

The result is the same, down to the last digit, as with the body of the function in the place of the call, and costs nothing extra.

Passing a function does not share its [memory](#memory-of-a-function). As always, each call in the code has its own, also where the function goes by another name:

```c
fn smooth(x) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 0.1);
  last.write(y);
  return y;
}

// Two filters, one after the other, and not one that runs twice as fast.
fn twice(f, x) {
  return f(f(x));
}

out[0] = twice(smooth, in[0]);
out[1] = twice(tanh, in[1]);
```

### Functions without a name

<!-- search: anonymous, lambda, closure -->

A function that is only needed in one place can be written right there, without a name. If it only returns a value, `=>` makes it short:

```c
fn wetDry(x, effect, mix) {
  return lerp(x, effect(x), mix);
}

const limit = createParam(0.1, 1, 0.4);

out[0] = wetDry(in[0], fn(x) => clamp(x * 4, -limit, limit), 0.5);
out[1] = wetDry(in[1], fn(x) {
  const last = createZbuf();
  last.write(x);
  return x - last.read();
}, 0.5);
```

The first one reads the param `limit`. Such a function can use [the same as any other](#what-a-function-can-use), and within another function also the arguments and the `const` variables of that. This gives it values that the function which calls it knows nothing about: `wetDry` only passes in `x`.

### Functions that make functions

<!-- search: closure, currying, factory -->

A function can return another one, which keeps the arguments that it reads. This way, a function can be prepared in one place and used in others:

```c
fn makeDrive(amount) {
  return fn(x) => tanh(x * amount) / tanh(amount);
}

const warm = makeDrive(2);
const harsh = makeDrive(20);

out[0] = warm(in[0]) * 0.5;
out[1] = harsh(in[1]) * 0.2;
```

`makeDrive(2)(in[0])` does the same without a variable.

### Choosing between functions

The compiler has to know which function each call means, because it puts its body there. So the choice cannot change while the patch plays: a variable declared with `let` or a [zbuf](#zbufs) cannot hold a function, and `?` and `:` can only choose between two if the condition is a [constant expression](#constant-expressions), such as a comparison of [symbols](#symbols). To switch with a param, choose between the results:

```c
const shape = createParam({ choices: ['soft', 'hard'] });
const hard = fn(x) => clamp(x, -1, 1);
const loud = in[0] * 4;
out[0] = (shape == 'soft' ? tanh(loud) : hard(loud)) * 0.5;
```

Functions cannot be compared with each other either.

## Lists

<!-- search: arrays, items, length, index, [] -->

A list holds several values in a fixed order. Square brackets enclose its items, separated by commas, and an index in brackets reads one of them. The first item has the index 0:

```c
// A chord of three notes, tuned in whole ratios.
const ratios = [1, 5 / 4, 3 / 2];

fn tone(hz) {
  const phase = createZbuf();
  phase.write(fract(phase.read() + hzToPhase(hz)));
  return sin(2 * pi * phase.read());
}

const root = createParam(50, 500, 220);
const sum = tone(root * ratios[0]) + tone(root * ratios[1]) + tone(root * ratios[2]);
out[0] = sum / ratios.length * 0.3;
```

`ratios.length` is the number of items, so the last one has the index `ratios.length - 1`.

- An item can be any number, whether it is constant or different for every sample, a [symbol](#symbols), an [object](#objects), a [function](#functions-as-values) or another list. `shapes[0](x)` calls a function in a list, and `bands[1].low` reads a member of an object in one.
- A [zbuf](#zbufs), a [delay](#delays) or a [timer](#timers) cannot be an item, only a value that it reads.
- The index has to be a [constant expression](#constant-expressions). It cannot come from a param or a signal, so a list is not a table to play from. An index that the list does not have is an error.
- Like an object, a list never changes: its items keep the values that they had when it was created, and none can be added, removed or assigned. It can only be declared with `const`, and costs nothing while a patch plays.
- A list can be passed to a function and returned by one, and be an [option](#options) or a member of an object.
- To do something with every item, go through the list with a [loop](#loops).

## Loops

<!-- search: for, while, repeat, iterate, break, continue -->

A loop repeats statements. [`for`](reference.md#for) goes through the items of a [list](#lists), one after the other:

```c
// Four resonators, which ring at frequencies of their own.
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

The statements in the braces are the body of the loop. Each time they are repeated is a pass. In the first one, `hz` is 220, in the second one 410, and so on. All passes happen within the same sample, so after the loop, `sum` is complete.

The other form counts, here through the index of each item:

```c
const freqs = [220, 410, 660, 930];
const time = createZbuf();
time.write(time.read() + 1);

// Sine waves, each quieter than the one before.
for (let i = 0; i < freqs.length; i++) {
  out[0] += sin(hzToRadians(freqs[i]) * time.read()) * 0.2 / (i + 1);
}
```

The header reads: start with `i` at 0, go on as long as `i` is less than the length, and add 1 after each pass. Loops can also count [down or in larger steps](reference.md#for).

The compiler writes the body out, once for every pass. The result is the same as if you had done so yourself, down to the last digit. A loop therefore makes a patch shorter, but not faster: four passes take four times as long to compute as one.

### Memory of a pass

<!-- search: state, filter bank -->

Each pass has its own [zbufs](#zbufs), [delays](#delays) and [timers](#timers), and keeps them from one sample to the next. They belong to the pass, whether they are created in the body or in a [function that it calls](#memory-of-a-function). That makes the four resonators above separate filters, side by side.

When each pass goes on with the result of the one before it, the filters are in series instead:

```c
fn lowpass(x, cutoff) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(y);
  return y;
}

// Four filters in a row, which turn down what is above the cutoff four times as steeply.
const cutoff = createParam(50, 5000, 800, { mid: 500 });
let y = in[0];
for (let i = 0; i < 4; i++) y = lowpass(y, cutoff);
out[0] = y;
```

A body that is a single statement needs no braces.

What is declared in the body exists only there, and anew in each pass. To carry a value from one pass to the next, declare it with `let` above the loop, like `y` here. A zbuf cannot do this, because what is written to it arrives on the next sample. One that stands above the loop can be read in every pass, but not written, because only [one statement](reference.md#createzbuf) can do that, and several passes count as several statements.

### The counter

<!-- search: index, iterator -->

The counter of a loop, such as `i`, is a [constant expression](#constant-expressions). It can select a channel or an item, and set the length of a delay:

```c
// Echoes that alternate between left and right, each quieter than the one before.
for (let i = 0; i < 4; i++) {
  const line = createDelay(secToSamples(0.2 * (i + 1)));
  line.write(in[0]);
  out[wrap(i, 0, 2)] += line.read(secToSamples(0.2 * (i + 1))) * 0.5 / (i + 1);
}
```

If a condition before `?` is known because of the counter, or of the length of a list, only the side that is chosen gets into the patch. What the other one could not do in this pass is no error. So the first pass can be an exception:

```c
const levels = [0.5, 0.3, 0.1];
let difference = 0;
for (let i = 0; i < levels.length; i++) {
  // There is no item before the first one.
  difference += i == 0 ? 0 : levels[i - 1] - levels[i];
}
out[0] = in[0] * difference;
```

### The number of passes

<!-- search: count, limits -->

How often a loop repeats has to be known while compiling. Where it starts and ends, and the list that it goes through, therefore cannot depend on a [param](#params) or a signal. To let a param decide how much is heard, repeat up to the maximum, and choose within the body:

```c
// Adds up to eight harmonics.
const count = createParam(1, 8, 4, { step: 1 });
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(110)));
for (let i = 1; i <= 8; i++) {
  out[0] += i <= count ? sin(2 * pi * phase.read() * i) * 0.2 / i : 0;
}
```

In a function, the number can come from an argument, if it is constant in each call:

```c
fn lowpass(x, cutoff) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(y);
  return y;
}

fn steep(x, cutoff, count) {
  let y = x;
  for (let i = 0; i < count; i++) y = lowpass(y, cutoff);
  return y;
}

out[0] = steep(in[0], 800, 2);
out[1] = steep(in[1], 800, 6);
```

A loop can also have no passes at all, for example if a list is empty, and does nothing then.

Loops can stand inside each other, and the numbers of their passes multiply. They count towards the [size of a patch](#functions-that-call-others), so an extremely long loop is an error.

## Envelopes

<!-- search: ADSR, attack, decay, AD, pluck -->

An envelope is a shape that a sound follows after each [trigger](#triggers), most often in its level. [`segments`](reference.md#segments) makes one from the time since the trigger and a list of levels with the lengths between them:

```c
// Turns the input into a series of plucked sounds.
const rate = createParam(0.5, 8, 2);
const attackMs = createParam(0, 100, 5, { mid: 10 });
const decayMs = createParam(10, 1000, 300, { mid: 100 });

const clock = createZbuf();
clock.write(fract(clock.read() + hzToPhase(rate)));
const timer = createTimer();
timer.restart(clock.read() < 0.5);

const env = segments(timer.read(), 0,
  msToSamples(attackMs), 1,
  msToSamples(decayMs), curve(0, 5));
out[0] = in[0] * env;
```

- The envelope starts at 0, takes `attackMs` to get to 1 and then `decayMs` to get back to 0. There it stays until the next trigger. More segments make longer shapes.
- It is 0 before the first trigger too, because `segments` gives the last level for the [infinite time](reference.md#createtimer) that the timer reads until then.
- A segment is a straight line, unless [`curve`](reference.md#curve) bends it. Here, the sound falls quickly at first and then more and more slowly, which is closer to how plucked strings and drums fade. A negative amount does the opposite: the sound stays loud for longer and then ends suddenly.

### Exponential decays

<!-- search: exp, ring out, RT60, release -->

Many sounds fade by losing the same part of their level again and again, so that they fall quickly at first and never quite end. A `curve` has the same shape, but ends after a given time. [`exp`](reference.md#exp) gives the endless one, directly from the time since the trigger:

```c
// Turns the input into a series of sounds that ring out.
const rate = createParam(0.5, 8, 2);
const decayMs = createParam(10, 1000, 100, { mid: 100 });

const clock = createZbuf();
clock.write(fract(clock.read() + hzToPhase(rate)));
const timer = createTimer();
timer.restart(clock.read() < 0.5);

out[0] = in[0] * exp(-timer.read() / msToSamples(decayMs));
```

After `decayMs`, about a third of the level is left, and after seven times as long a thousandth, which is -60 dB. Before the first trigger, the infinite time gives a level of 0. The sound starts with a jump to the full level, which can click. Multiplying by a short attack made with `segments` avoids that.

### Gates

<!-- search: ADSR, sustain, release, note on, note off, key -->

Some envelopes also depend on when something ends, like a sound that lasts as long as a key is held. The condition for that is called a gate. One timer tells how long ago it opened, and a second one how long ago it closed:

```c
// Rises and falls to a steady level while the gate is open, and fades out once it closes.
const rate = createParam(0.5, 8, 1);
const width = createParam(0.05, 0.95, 0.5);
const sustain = createParam(0, 1, 0.4);

const clock = createZbuf();
clock.write(fract(clock.read() + hzToPhase(rate)));
const gate = clock.read() < width;

const opened = createTimer();
opened.restart(gate);
const closed = createTimer();
closed.restart(!gate);

const isOpen = opened.read() < closed.read();
const held = createZbuf();
const env = isOpen
  ? segments(opened.read(), 0, msToSamples(10), 1, msToSamples(150), sustain)
  : segments(closed.read(), held.read(), msToSamples(300), 0);
held.write(isOpen ? env : held.read());
out[0] = in[0] * env;
```

- While the gate is open, the envelope stays at `sustain` after the last segment, however long that takes.
- `isOpen` compares the timers instead of using `gate`, because they restart one sample after the gate changes. For that one sample, `gate` would choose a timer that still has its old time.
- `held` keeps the last level from before the gate closed, so the fade starts there, even if the gate closes before `sustain` is reached. It starts at 0, so nothing is heard if the gate is closed at first.

### Starting from the current level

<!-- search: retrigger, click, legato -->

If a trigger comes while an envelope is still above 0, a shape that starts at 0 jumps down, which can be heard as a click. The gate above does this at a high `rate`. This [function](#your-own-functions) starts the shape from the level reached so far instead:

```c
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

const clock = createZbuf();
clock.write(fract(clock.read() + hzToPhase(4)));

// The decay is longer than the time between two triggers.
out[0] = in[0] * envelope(clock.read() < 0.5, 20, 600);
```

`last` holds the envelope of the previous sample. Right after a trigger, `from` takes that level, and `start` keeps it until the next trigger.

## Constant expressions

<!-- search: compile time -->

A constant expression consists only of numbers, `pi`, comparisons of [symbols](#symbols), operators, parentheses, calls of [functions](#functions), [counters of loops](#the-counter) and names declared with `const` whose own value is a constant expression. A member of an [object](#objects) and an item of a [list](#lists) count by their own value, whatever the others are, and the length of a list is always constant. What a function is called with has to be constant too. [Your own functions](#your-own-functions) count as well, under [a few conditions](reference.md#fn). The compiler computes it once, with the same result as if the patch did.

One is required where a value has to be known before the patch starts: for channels, for the values that [`createParam`](reference.md#createparam) takes and for the initial value of a zbuf. Here, they give the channels names:

```c
const LEFT = 0;
const RIGHT = LEFT + 1;

// Plays the right channel of the input on both sides.
out[LEFT] = in[RIGHT];
out[LEFT + 1] = in[RIGHT];
```

Not constant are inputs, variables declared with `let`, [params](#params), what a [zbuf](#zbufs), a [delay](#delays) or a [timer](#timers) reads, [`samplerate`](reference.md#samplerate) and the [conversions](reference.md#times-and-frequencies), which use it. Neither is a `const` that depends on an input, a param, a zbuf, a delay, a timer, `samplerate` or on a `let` variable, like `quiet` [above](#variables).

### Fixed values

The maximum of a [delay](#delays) does not have to be constant, only fixed once the patch starts. So it can also depend on [`samplerate`](reference.md#samplerate) and the [conversions](reference.md#times-and-frequencies), directly or through a `const` that is computed from nothing else, like `step` in the example with four repeats. Everything else that is not constant is not fixed either.

The compiler does not know the sample rate, so it cannot tell whether such a maximum is too long. That shows when the patch [starts](#errors-and-warnings).

## Loud output

<!-- search: clipping, mute, unmute, limiter, protection, NaN -->

Full scale is the range from `-1` to `1`. Up to there, what you hear is exactly what the patch computes. Beyond it, the output is protected, because a small typo can make a patch dangerously loud:

- Up to 12 dB above full scale, which is a factor of about 4, the output is clipped to full scale and the page says so.
- Above that, or if an output is an infinity or NaN, both sides are muted before any of it is played. The page shows the reason.

The sound comes back with the next [changed patch](#compiling) that compiles, or with the Unmute button. If the output is still too loud, it is muted again.

Unmute also sets every [zbuf](#zbufs) of the patch back to its [initial value](#the-initial-value), empties every [delay](#delays), makes every [timer](#timers) wait for its first trigger again, and leaves the params as they are. A patch with [feedback](#feedback) that blew up can therefore be saved without compiling it again: turn down the param that caused it, then unmute.

The main volume comes after this protection. It never raises the level, and changes neither when the output clips nor when it is muted.

## Dropouts

<!-- search: CPU, performance, crackle, glitch, speed -->

The sound is computed in short blocks, and each one has to be ready when it is due. A patch that takes longer than that leaves gaps, which are heard as crackling or as a broken, stuttering sound. The page says so from the first gap until a few seconds after the last one, if the browser reports them.

What helps is a patch with less to compute for each sample. Functions such as [`sin`](reference.md#sin), [`exp`](reference.md#exp), [`pow`](reference.md#pow) and [`tanh`](reference.md#tanh) take much longer than `+` and `*`, so look for results that can be computed once and used several times. If a light patch drops out too, another program may be keeping the computer busy.

## Comments

<!-- search: //, /* -->

Everything from `//` to the end of the line is ignored:

```c
// On a line of its own,
out[0] = in[0]; // or after a statement.
```

## Compiling

<!-- search: run, build, shortcut, Ctrl+Enter, Cmd+Enter -->

The code is compiled when you pause while typing, and the new patch takes over from the old one with a short crossfade. A pause in the middle of a number can therefore be heard: on the way to `0.25`, `0.2` is a patch too. Turn off "Compile while typing" to decide yourself when to compile, with the button or Ctrl+Enter (Cmd+Enter on a Mac). These compile at once in either case.

If a change makes no difference to the patch, such as one in a comment or in the name of a variable, the patch keeps playing as it is. Its [zbufs](#zbufs), [delays](#delays) and [timers](#timers) start over only when a different patch takes over.

The browser remembers this setting when you close or reload the page.

## Errors and warnings

<!-- search: diagnostics, problems, F8 -->

The editor marks errors and warnings in the code while you type. Point at one to read it, or press F8 to go to the next one. Ctrl+Shift+M (Cmd+Shift+M on a Mac) lists them all.

An error inside of a function is marked there, once, however often the function is called. Some things depend on what a call passes in, such as whether the maximum of a delay is [fixed](#fixed-values), whether an [object](#objects-as-arguments) has the members that the function reads, or whether a [function](#functions-as-values) takes as many values as it is called with. If that is wrong, the call is marked, and the message names the function and what does not work in it. If functions call each other, the mark is at the outermost call that could be the reason.

An error inside of a [loop](#loops) is marked there as well, once for all passes. If it does not happen in the first pass, the message tells in which one, as in "This happens at i = 3".

Compiling also lists them below the code, with their line and column. If a patch has errors, its previous version keeps playing. After [opening](#saved-patches) a patch with errors, there is none, so nothing plays until they are fixed. More can appear once the first ones are fixed.

A patch without errors can still be unable to start, if its [delays](#delays) are too long for the sample rate or for the memory of the device. This is shown in the same place, and what plays then is the same as with errors. It is only known while DSP is on, or once it is switched on.

Warnings point out what is probably a mistake: a variable or an argument that is never read, a function that is never called, a zbuf or delay that is never read or never written, or a timer that is never read or never restarted. An argument is fine without being read if its function is used [as a value](#functions-as-values), because what calls it decides what it is given. They are shown once there are no errors, and the patch plays all the same.

## Saved patches

<!-- search: save, open, rename, delete, undo, presets -->

The browser keeps every patch under a name, with its code and the values of its [params](#params). It saves each change at once, so there is no button for it. The name of the current patch stands above the code, and the Patches button next to it shows or hides the list of all of them.

- Click a patch to open it. It is compiled at once, even if "Compile while typing" is off, and its params take the values that were saved with it, or else their defaults.
- New adds a patch with a short example, and opens it.
- The menu next to each name renames, duplicates, exports or deletes the patch. After deleting one, Undo brings it back as long as the button is shown.
- No two patches can have the same name, even if upper and lower case differ. What gets a taken name, such as a copy, gets a number after it.

In the list, the up and down arrow keys go from patch to patch, and Tab reaches the menu of each.

The undo history of the editor belongs to a patch too. It is kept until the page is closed.

If several tabs are open, the list is the same in all of them. If two show the same patch, each follows what is typed and turned in the other, and the last change counts.

### Files

<!-- search: import, export, backup, download -->

The patches are only in this browser, on this device, and are lost if its data for this page is deleted. Export them to keep them elsewhere:

- Export in the menu of a patch saves it as a text file. The values of its params follow the code as comments, so the file is a valid patch as it is:

  ```c
  const gain = createParam(0, 1, 0.5);
  const wave = createParam({ choices: ['soft', 'hard'] });
  const loud = in[0] * gain * 4;
  out[0] = (wave == 'soft' ? tanh(loud) : clamp(loud, -1, 1)) * 0.5;

  // Param values:
  // gain = 0.25
  // wave = 'hard'
  ```

- Export all saves every patch in a single file, as a backup.

Import takes both kinds, also several files at once, and adds what they contain. It never replaces a patch. The comments with the values can be edited, and lines among them that make no sense are ignored. They have to be the last lines of the file to be taken out of the code again.
