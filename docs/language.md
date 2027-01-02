# Language

This page explains how the yxz1 language works, from the first steps to what only larger patches need. To make sound without code, connect finished machines in the [patcher](app.md#patcher). Up to the [zbufs](#zbufs), it covers what a first filter takes. The [reference](reference.md) describes each name of the language, and the [recipes](recipes.md) are complete patches to start from.

A patch is a list of statements that compute its outputs from its inputs. The whole list runs once for every sample, from top to bottom.

```c
// Plays the left channel of the input at half its level.
out[0] = in[0] * 0.5;
```

## Statements

<!-- search: semicolon, ;, = -->

A statement gives a value to an output channel, to a [variable](#variables), to a [zbuf](#zbufs), to a [delay](#delays) or to a [table](#tables), or a condition to a [timer](#timers). It can also [call a function](#memory-as-an-argument) that does so. It ends with a semicolon, which is required. An [`if`](#running-only-one-side) decides whether other statements run, and a [loop](#loops) repeats them. Here are two statements:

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

## Comments

<!-- search: //, /* -->

Everything from `//` to the end of the line is ignored:

```c
// On a line of its own,
out[0] = in[0]; // or after a statement.
```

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

`out` without a number takes a whole sound at once: a list in brackets with a value for each channel, or a single value for all of them. This is the same as the first patch:

```c
out = [in[1], in[0]];
```

With a single value alone, as in `out = in[0];`, the patch is mono. A value can also be a [list](#lists) that something else gives, such as the two sides of a [stereo effect](#machines).

Instead of a number, a [constant expression](#constant-expressions) can select the channel, for example to give the channels names. In a [machine](#machines), [outputs](#outputs-with-names) and [inputs](#inputs-with-names) can have names of their own.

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

Division always keeps the fraction, so `1 / 2` is `0.5`. Dividing by zero is not an error: it gives an infinity, or NaN ("not a number") for `0 / 0`. These spread to whatever is computed from them. If one reaches an output, the [sound is muted](app.md#loud-output).

A statement can have up to 1000 operators, counting minus signs and pairs of parentheses or brackets. Calls, objects and functions that are deeply nested in each other reach this limit earlier.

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

Variables are computed anew for every sample and keep nothing from one sample to the next. To keep a value, write it to a [zbuf](#zbufs), a [delay](#delays) or a [table](#tables). To know how long ago something happened, use a [timer](#timers).

### Changing a value

<!-- search: +=, -=, *=, /=, ++, increment, decrement, overtones -->

`+=`, `-=`, `*=` and `/=` compute the new value of a `let` variable from its old one: `side *= 2;` is short for `side = side * 2;`. Everything after the operator is computed first, so `a *= b + 1;` means `a = a * (b + 1);`.

`i++;` and `i--;` are short for `i += 1;` and `i -= 1;`. They give no value, so they can only be statements of their own: `x = i++ * 2;` is an error. To subtract a negative value, put a space between the signs, as in `a - -b`.

All of these also work on an output, although it cannot be read in any other way. `out[0] += x;` adds `x` to what the patch has assigned to `out[0]` so far in this sample, starting from 0. This way, a sound can be put together in several steps:

```c
// The input with its square and its cube, which add overtones.
let power = in[0];
out[0] += power * 0.5;
power *= in[0];
out[0] += power * 0.3;
power *= in[0];
out[0] += power * 0.2;
```

### Names

<!-- search: identifiers, reserved -->

A variable has to be declared before the statements that use it, and only once. Names consist of letters, digits and underscores, and cannot start with a digit. Upper and lower case differ. The names in the [reference](reference.md) are taken by the language. A patch can have up to 10000 variables, whichever way they are declared.

## Built-in functions

<!-- search: call, math -->

A function computes a value from those in its parentheses, which are separated by commas. A call is a value itself, so it can be a part of an expression, or stand inside another call:

```c
// The root of the input without its sign on the left, and the input rounded to steps of 0.1 on the right.
out[0] = sqrt(abs(in[0])) * 0.5;
out[1] = floor(in[1] * 10 + 0.5) / 10;
```

[`abs`](reference.md#abs) and [`sqrt`](reference.md#sqrt) take one value. Others take more, such as [`min`](reference.md#min) with two and [`clamp`](reference.md#clamp) with three. The reference describes all of them, sorted by what they are for: [time](reference.md#time), [frequency](reference.md#frequency), [level](reference.md#level), [waves](reference.md#waves), [transitions](reference.md#transitions), [limits](reference.md#limits), [rounding](reference.md#rounding) and [powers](reference.md#powers).

A call on its own, such as `abs(in[0]);`, would have no effect, and is an error.

A patch can also declare [functions of its own](#your-own-functions).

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

The page shows a [knob](app.md#knobs-and-menus) for each of these params. For many values of the same kind, there is a [row of sliders](#sliders) under a single name.

A change applies at once, without smoothing. Such a jump can be heard: changing a gain while a sound plays may crackle.

### The travel of a knob

<!-- search: mid, logarithmic, scale, skew, slider -->

Halfway along its travel, a knob stands at the center of its range. From 1 to 100 that is 50.5, and the way from 1 to 2, which doubles a level, only takes a hundredth of the travel. The [option](#options) `mid` puts another value in the middle, so that the low values get more room:

```c
const drive = createParam(1, 100, 10, { mid: 10 });
out[0] = tanh(in[0] * drive) * 0.5;
```

The knob follows a smooth curve from the minimum over `mid` to the maximum. If the minimum is above 0, the square root of `minimum * maximum` in the middle, as here, makes equal turns multiply the value by equal factors. This suits frequencies and times as well. A `mid` above the center gives the high values more room instead.

The curve only changes how the knob turns. The patch always reads the value that the field shows. To move the value from there with an LFO or an envelope, along the same curve, there is [`modulate`](libs.md#modulate).

### Steps

<!-- search: integer, quantize, bit crusher -->

Some values only make sense in steps, like a number of semitones or of repeats. The option `step` sets the distance between them:

```c
// Reduces the resolution of the input to a few levels.
const levels = createParam(1, 16, 4, { step: 1 });
out[0] = floor(in[0] * levels + 0.5) / levels;
```

The param then never has a value in between, so the patch can rely on it: with steps of 1 from 1, `levels` is always a whole number, and `levels == 4` holds when the field shows 4.

`step` and `mid` can be used together, as in `{ mid: 640, step: 10 }`.

### Toggles

<!-- search: switch, on, off, checkbox, boolean, bypass, enable, latch, step sequencer, pattern -->

A param from 0 to 1 with a step of 1 is either off or on. The page shows it as a [toggle](app.md#toggles) and not as a knob, and the patch can use it as a [condition](#conditions):

```c
// Lets the input through while the toggle is on, without clicks.
const isOn = createParam(0, 1, 1, { step: 1 });
out[0] = in[0] * smooth(isOn, msToSamples(10));
```

The same range and step make a row of toggles of the [sliders](#sliders) of a table, and a grid of the amounts of a [matrix](#matrices). Both suit patterns, with a toggle for each step.

### Params that Randomize leaves alone

<!-- search: randomize, random, dice, toggle, protect, lock, level, mix -->

In the patcher, a module has a button that gives its params [random values](app.md#randomize-a-module). For some params, that is rarely wanted, such as a level, a `mix` or a note that is tuned by hand. The option `randomize: 0` leaves such a param alone:

```c
const drive = createParam(1, 20, 4);
const level = createParam(0, 1, 0.3, { randomize: 0 });
out[0] = tanh(in[0] * drive) * level;
```

This is only how a new module starts. Each one has a toggle for every param, which can turn it on there. The patch itself sounds the same with and without this option. It also works for [choices](#choices), [sliders](#sliders) and [matrices](#matrices).

## Zbufs

<!-- search: unit delay, z-1, state, history, memory -->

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

This is a first filter. The [lowpass](recipes.md#lowpass) is the same one, with a cutoff in Hz.

Feedback is powerful, and easy to get wrong:

- If more comes back than went in, the signal grows without end. Here, this would take a `feedback` above 1 or below -1. The output becomes too loud within moments and is [muted](app.md#loud-output).
- Below 1 it can still get loud. Without the factor `1 - feedback`, the patch would raise low frequencies by up to 100 times.
- An infinity or NaN that gets into the loop usually stays there, even if the input and the params are fine again. The zbuf has to start over to get rid of it, which happens with Unmute, with [Restart](app.md#memory-after-a-change) or when a changed patch is compiled.

### Tiny values

<!-- search: denormals, subnormals -->

After the input falls silent, feedback goes on with smaller and smaller values. Processors compute very slowly with the tiniest of them, called denormals, which can cause dropouts. [`write`](reference.md#createzbuf) therefore stores 0 in their place.

### Functions with memory

<!-- search: noise, smooth, crossfade, random, glide, state -->

A few built-in functions keep values from one sample to the next by themselves, as if they had a zbuf inside. [`smooth`](reference.md#smooth) follows a value gradually, which keeps a knob from crackling, and [`noise`](reference.md#noise) gives a new random number on every sample. [`crossfade`](reference.md#crossfade) fades between signals, which comes up [later](#picking-by-name). Each call has memory of its own, so two calls give two different noises:

```c
// Noise with a level that changes without crackling, different on each side.
const level = createParam(0, 0.1, 0.02);
const gain = smooth(level, msToSamples(20));
out[0] = noise() * gain;
out[1] = noise() * gain;
```

### Reproducible noise

<!-- search: random, seed, deterministic, repeatable -->

The numbers of `noise` only sound random. They are computed from a starting number, so a patch with noise sounds the same every time it starts, and again after the [output protection](app.md#loud-output) muted it. Each call has its own starting number, which stays the same when noise is added [elsewhere](reference.md#noise).

## Conditions

<!-- search: boolean, true, false, gate -->

A condition tells whether something holds. It is a number like any other: 1 if it holds, and 0 if not. Multiplying by it therefore switches a signal on and off:

```c
// A simple gate, which silences everything up to the threshold.
const threshold = createParam(0, 1, 0.05);
out[0] = in[0] * (abs(in[0]) > threshold);
```

Any value can be a condition, not just a comparison like this one. 0 and `-0` do not hold, and everything else does, even NaN.

### Comparisons

<!-- search: <, <=, >, >=, ==, !=, equal, greater, less, boolean -->

`<`, `<=`, `>` and `>=` compare two values by size. `==` tells whether they are equal, and `!=` whether they differ.

In an expression, comparisons come after `+` and `-`, with `==` and `!=` after the other four. This is why the one in the gate above has parentheses.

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

### Choosing between two values

<!-- search: ?, :, ternary, conditional -->

`condition ? a : b` gives `a` if the condition holds, and `b` if not:

```c
// Turns the input into a square wave.
out[0] = (in[0] > 0 ? 1 : -1) * 0.2;
```

`?` and `:` come after all other operators, so the parentheses are necessary here too. Without them, only `-1` would be multiplied by 0.2. Several conditions in a row need none, and the first one that holds decides:

```c
// Only three levels are left of the input.
out[0] = in[0] > 0.3 ? 0.5 : in[0] < -0.3 ? -0.5 : 0;
```

Both values are computed in every sample, so choosing the simpler one saves no time, unlike with an [`if`](#running-only-one-side). The other one has no effect on the result, even if it is an infinity or NaN. This makes it safe to exclude a division by zero:

```c
const amount = createParam(0, 10, 1);
out[0] = in[0] * (amount == 0 ? 1 : sin(amount) / amount);
```

The two values are numbers, or two [objects](#objects) or [lists](#lists) of [the same shape](#picking-objects-and-lists). They can also be two [symbols](#symbols-that-change). If the condition is a [constant expression](#constant-expressions), they can be two [functions](#choosing-between-functions) too, or objects and lists of any shape. If it only compares symbols, or comes from the [counter of a loop](#the-counter), the value that is not chosen is [left out](#symbols) of the patch.

### Running only one side

<!-- search: if, else, elif, switch, case, branch, bypass, CPU, memory -->

[`if`](reference.md#if) runs statements only in the samples in which its condition holds. [`else`](reference.md#else) can follow with those for all others:

```c
const threshold = createParam(0, 1, 0.3);

// Saturates the loud parts, and leaves the rest as it is.
if (abs(in[0]) > threshold) {
  out[0] = tanh(in[0] * 4) * 0.5;
} else {
  out[0] = in[0];
}
```

Each side is a branch. What is declared in one exists only there. To use a result further down, declare a variable with `let` above the `if`, and assign it in the branch.

The difference to `?` and `:` is what goes on in the background. These compute both sides in every sample, and only then choose. A branch that does not run takes no time, and its memory stands still:

```c
const isOn = createParam(0, 1, 1, { step: 1 });

if (isOn) {
  const phase = createZbuf();
  phase.write(fract(phase.read() + hzToPhase(2)));
  out[0] = in[0] * phase.read();
}
```

While `isOn` is 0, `phase` keeps its value, and the sound goes on from there when it is 1 again. If `phase` stood above the `if`, it would go on in silence, and be further along by then. Both can be right: a branch saves time, while what stands above it stays up to date.

### Memory and branches

<!-- search: if, else, zbuf, delay, timer, pause, freeze, hold, reset -->

What is created in a branch belongs to it, also in the [functions](#memory-of-a-function) that it calls. While the branch does not run, a [zbuf](#zbufs) keeps its value, a [delay](#delays) does not move on, a [timer](#timers) does not count, a [table](#tables) keeps its items, and [`noise`, `smooth` and `crossfade`](#functions-with-memory) stand still. They all go on where they stopped. The same goes for a function in the condition of an `else if`, which is only computed if no condition before it holds.

What is created above the `if` goes on in every sample, whatever the branches do. They only decide what it is given:

- A zbuf keeps its value until a branch writes another one.
- A delay moves on, and holds silence for the samples in which nothing was written to it.
- A timer counts on. In the samples in which its `restart` does not run, its condition counts as not holding. So `if (a) timer.restart(b);` does the same as `timer.restart(a && b);`.

This makes it simple to hold a value, here the latest peak above the threshold:

```c
const held = createZbuf();
if (abs(in[0]) > 0.5) held.write(in[0]);
out[0] = held.read() * 0.2;
```

As always, what is written arrives on the next sample. Only [one statement](reference.md#createzbuf) can write to a zbuf or a delay in the same sample, so each branch can have its own. A [table](#tables) is different in both ways: it changes at once, and can be written by any number of statements.

## Times

<!-- search: milliseconds, seconds, sample rate, fade -->

A patch runs once per sample, so it measures time in samples. How long a sample takes depends on the [sample rate](reference.md#samplerate), which is not the same on every device. [Conversions](reference.md#time) such as [`msToSamples`](reference.md#mstosamples) let a patch use milliseconds or seconds instead, which last equally long at any sample rate:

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

- In periods, with [`hzToPhase`](reference.md#hztophase). This suits a phase that runs from 0 to 1, as [oscillators](recipes.md#sine) do.
- In radians, of which a full period has 2π, with [`hzToRadians`](reference.md#hztoradians). The formulas of filters use these, as in a [lowpass](recipes.md#lowpass).

[`hzToSamples`](reference.md#hztosamples) looks at it the other way round, and tells how many samples a whole period takes.

## Delays

<!-- search: echo, delay line, buffer, tap -->

A delay keeps the values of many samples, so a patch can read what was written a while ago. [`createDelay`](reference.md#createdelay) creates one. It takes the longest time that can be read, in samples. Here, that is one second:

```c
// Adds a single echo.
const ms = createParam(10, 1000, 300);
const echo = createDelay(secToSamples(1));
echo.write(in[0]);
out[0] = (in[0] + echo.read(msToSamples(ms))) * 0.5;
```

`echo.read(msToSamples(ms))` gives what was written that many samples ago, and silence until then.

`write` takes effect at the end of the sample, as that of a [zbuf](#zbufs) does, so its place makes no difference here either. A time of 1 therefore gives the value of the previous sample, which makes such a delay the same as a zbuf.

A delay can be read more than once, at different times, as in a [ping-pong echo](recipes.md#ping-pong-echo). For an [echo that repeats](recipes.md#echo), a part of what it gives is written to it again.

What a delay holds moves on with every sample. For a recording that stays where it is, use a [table](#tables).

### Changing times

<!-- search: modulation, interpolation, vibrato, Doppler -->

A time that changes gradually also changes the pitch, because it plays what the delay holds faster or slower than it was written. A [chorus](recipes.md#chorus) uses this.

Such times are rarely whole numbers of samples. [`read`](reference.md#createdelay) interpolates between the two nearest ones, so the sound glides. With whole numbers only, it would jump from one sample to the next, which is heard as noise. Interpolation has a side effect: it makes the highest frequencies quieter, most of all halfway between two samples.

A time that jumps, such as that of an echo when its knob is turned, can be heard as a crackle, like any other [param](#params).

## Timers

<!-- search: clock, counter -->

A timer tells how long ago something happened, in samples. [`createTimer`](reference.md#createtimer) creates one:

```c
// Whenever the input rises above 0.5, lets it through for 50 ms.
const timer = createTimer();
timer.restart(in[0] > 0.5);
out[0] = in[0] * (timer.read() < msToSamples(50));
```

`timer.restart(condition);` starts the timer again, and `timer.read()` gives the time since then. As with a [zbuf](#zbufs), the order of the two makes no difference.

### Triggers

<!-- search: events, edge, clock -->

What restarts a timer is a trigger: the moment when a [condition](#conditions) that did not hold begins to hold. There is nothing special to create for it. How long it goes on to hold does not matter. It has to stop holding before it can trigger again.

A condition that holds for one sample only is called a trigger as well, and one that holds for longer a gate. A timer takes both. Where something should happen once per gate without a timer, [`gateTrig`](libs.md#gatetrig) turns the gate into a trigger.

Any condition can be a trigger, so one that looks at the [beats](#beats) makes a steady [clock](recipes.md#clock), and one that looks at the level of the input [reacts to a sound](recipes.md#trigger-from-the-input). What follows a trigger is often an [envelope](recipes.md#envelopes).

`timer.read() == 0` holds for a single sample after each trigger. This helps to do something once, such as [keeping a value](recipes.md#sample-and-hold).

### Buttons

<!-- search: press, hold, gate, push, momentary, play, by hand -->

[`createButton`](reference.md#createbutton) puts a [button](app.md#buttons) on the page. It gives 1 for as long as the button is held, and 0 otherwise. This is a condition like any other, so a press is a [trigger](#triggers):

```c
// Lets the input through for 200 ms after each press.
const play = createButton();
const timer = createTimer();
timer.restart(play);
out[0] = in[0] * (timer.read() < msToSamples(200));
```

The button also tells how long it is held, so it can keep something going until it is released:

```c
// Lets the input through while the button is held, without clicks.
const play = createButton();
out[0] = in[0] * smooth(play, msToSamples(10));
```

For something that stays on without being held, use a [toggle](#toggles) instead.

## Beats

<!-- search: tempo, bpm, transport, position, clock, rhythm, step, sequencer, sync, bar, sixteenth, notes -->

The page has a [tempo](app.md#tempo), and counts beats at that. [`beats`](reference.md#beats) is the position in them, and [`tempo`](reference.md#tempo) how many there are per minute. What follows from `beats` stays in time by itself, however long it runs and whenever the tempo changes.

`fract(beats * 4)` is a phase that runs from 0 to 1 with every sixteenth note, and `floor(beats * 4)` the number of that note. To repeat a pattern, wrap the number: `wrap(floor(beats * 4), 0, 16)` starts over after 16 steps, which is a bar of four beats.

### Steps in time

<!-- search: trigger, new step, note on, metronome, sequencer, play, stop, clock -->

What a sequencer plays starts with a [trigger](#triggers) at each new step. That is when the time goes past the number of the step. [`stepTrig`](libs.md#steptrig) notices this. It comes from a [lib](#libs) that is always there:

```c
// Lets the input through at the start of every sixteenth note.
const { stepTrig } = useLib('std_seq');
const timer = createTimer();
timer.restart(stepTrig(beats * 4));
out[0] = in[0] * (timer.read() < msToSamples(50));
```

While [Play](app.md#tempo) is off, the beats stand still. The time does not go past any number then, so no step starts, and what follows from the timer comes to its end: an [envelope](recipes.md#envelopes) fades out, and the patch is silent. What follows from `beats` itself stops where it is, so a level such as `fract(beats * 4)` would let a note go on without end. When Play is switched on again, the beats start from 0, and the first step is a trigger again.

### Lengths in beats

<!-- search: division, note length, quarter, eighth, sixteenth, dotted, triplet, sync, delay time, envelope, slowest tempo -->

[`beatsToSamples`](reference.md#beatstosamples) tells how many samples a number of beats takes at the current tempo. This keeps a delay or an envelope in time:

```c
// Repeats the input after three quarters of a beat.
const echo = createDelay(secToSamples(1.5));
echo.write(in[0]);
out[0] = (in[0] + echo.read(beatsToSamples(0.75))) * 0.5;
```

Notes are plain numbers. A quarter note is one beat, so an eighth note is 0.5 and a sixteenth note 0.25. A dotted note is one and a half times as long, which makes 0.75 of the eighth note. Three triplets share the time of two notes, so for eighth notes, each is `1 / 3`.

The maximum of a delay has to be [fixed](#fixed-values), but these lengths change with the tempo. Choose it for the slowest tempo, which is 40: one beat takes 1.5 seconds there, so a delay of up to two beats needs `secToSamples(3)`.

The [echo](recipes.md#echo) has a menu for the length.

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

`x` and `cutoff` are the arguments, which stand for the values that a call gives in the same order. The statements in the braces are those of the [lowpass](recipes.md#lowpass), with the more exact formula. [`return`](reference.md#return) ends them with the value of the call.

The result is the same as if the statements stood in the place of each call, down to the last digit. A function therefore makes a patch shorter, but not faster: two calls take twice as long to compute as one.

### Memory of a function

<!-- search: state, instances, static -->

Each call in the code has its own [zbufs](#zbufs), [delays](#delays), [timers](#timers), [tables](#tables) and [functions with memory](#functions-with-memory), and keeps them from one sample to the next. The two calls above are two filters that know nothing of each other. The same goes for calls within functions, so this one contains two filters, and the patch four:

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

Every call runs on every sample, also on the side of [`?` and `:`](#choosing-between-two-values) that is not chosen, and after `&&` and `||`. A filter or an envelope there goes on in the background, and is up to date once its side is chosen. Only in a [branch](#memory-and-branches) that does not run, it stands still. A side that can never be chosen, because of the [symbols](#symbols) that the condition compares or the [pass of a loop](#the-counter) that it stands in, is left out.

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

### Returning early

<!-- search: return, early exit, guard, if, else -->

`return` can also stand in an [`if`](#running-only-one-side). If its condition holds, the function ends there:

```c
// Folds back what is beyond 1 and -1.
fn fold(x) {
  if (x > 1) return 2 - x;
  if (x < -1) return -2 - x;
  return x;
}

out[0] = fold(in[0] * 2) * 0.5;
```

What follows works like the `else` of that `if`. A function that [gives no value](#memory-as-an-argument) ends early with `return;`. In the samples in which the function has ended before, it takes no time, and its [memory stands still](#memory-and-branches). A filter that should always go on therefore belongs above the first `return`.

While the patch plays, only numbers can be returned this way. To choose between objects or lists, use [`?` and `:`](#picking-objects-and-lists) instead. If the condition is a [constant expression](#constant-expressions), such as one that asks for an [option](#options), each `return` can also give something else.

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

It cannot use `in`, `out`, or the `let` variables, zbufs, delays, timers and tables of the patch. Whatever else it needs has to be passed in, also the [memory](#memory-as-an-argument) that it reads or writes. So a call shows everything that goes in, and all that can change.

The arguments and variables of a function exist only inside of it. They can have the same names as others in the patch, so a function can be copied from one patch to another. Inside, such a name stands for that of the function.

### Memory as an argument

<!-- search: pass, share, reference, void, procedure, no value, write -->

A function can be given a [zbuf](#zbufs), a [delay](#delays), a [timer](#timers), a [table](#tables), a [matrix](#matrices), a [curve](#drawn-curves) or a [scope](#scopes). It reads and writes it as if its statements stood in the place of the call:

```c
fn feed(line, x, feedback) {
  line.write(x + line.read(line.length) * feedback);
}

fn tap(line, ms) {
  return line.read(msToSamples(ms)) * 0.4;
}

// Echoes from the same delay, at different times on each side.
const echo = createDelay(msToSamples(500));
feed(echo, in[0], 0.5);
out[0] = in[0] * 0.5 + tap(echo, 120);
out[1] = in[0] * 0.5 + tap(echo, 310);
```

`feed` has no `return`, so it gives no value, and its call is a statement of its own. If such a function consists of a single `write`, `restart` or call, [`=>`](reference.md#fn) makes it short: `fn put(t, x) => t.write(0, x);`. A function that gives a value can also be called as a statement, if it writes to what it is given.

- As anywhere, only [one statement](reference.md#createzbuf) can write a zbuf, a delay or a scope in the same sample, or restart a timer. This counts across calls, so a second `feed(echo, ...)` would be an error. Tables have no such limit.
- What a function does with an argument decides what can be passed in: `line.read(time)` works for a delay, a table and a curve, `z.read()` for a zbuf and a timer.
- An item of a [list of zbufs or delays](#lists-of-zbufs-and-delays) or of [tables](#lists-of-tables) can be passed too, as in `feed(lines[i], x, 0.5)`, and so can the whole list.
- The memory still belongs to where it was created. It only [stands still](#memory-and-branches) if that is in a branch that does not run, wherever the call stands.
- It can only be passed as an argument of its own. It cannot be returned, be an [option](#options), be chosen with `?` and `:` or get another name with `const`. A [function within another one](#functions-without-a-name) has to be given it as well.

### Functions that call others

<!-- search: nesting, recursion, limits, size -->

A function can call those declared above it, but never itself, not even through others or through a function that it is given.

Functions that call others several times can make a patch very large with a few lines of code: if each of ten functions calls the one before it twice, the last one contains the first 512 times. From a certain size on, long after such a patch has become too heavy to play, the compiler reports an error. [Loops](#loops) with many passes and long [computed lists](#computed-lists) can get there too.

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

The braces enclose the members of the object, separated by commas. `high: x - low` gives the member `high` a value, and `low` on its own is short for `low: low`. A dot reads a member, as in `bands.low`. What is not needed can be left unread. A param can also [pick a member](#picking-by-name).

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
- A member can have any name except for `let`, `const`, `if`, `else`, `fn`, `return` and `for`, also one that is otherwise taken by the language, such as `min`.
- A [zbuf](#zbufs), a [delay](#delays), a [timer](#timers) or a [table](#tables) cannot be a member, only a value that it reads. A function takes them as [arguments of their own](#memory-as-an-argument).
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

How the function uses an argument decides whether a call has to pass in a number, an object, a [symbol](#symbols), a [function](#functions-as-values), a [list](#lists) or [memory](#memory-as-an-argument), and which members an object needs. It can have others too.

### Options

<!-- search: named arguments, optional, default, rename, colon -->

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

A colon gives an option another name inside of the function. That way, a call can use a name that the function cannot declare, because it is part of the language, such as `min`:

```c
// Keeps a signal in a range, and turns it down first.
fn limit(x, { min: low, max: high = 1, gain = 1 }) {
  return min(max(x * gain, low), high);
}

out[0] = limit(in[0], { min: -0.2, gain: 0.8 });
out[1] = limit(in[1], { min: -0.2, max: 0.5 });
```

The call uses the name in front of the colon, and the function and the defaults the one behind it. Here, `min` in the function is still the built-in [`min`](reference.md#min).

## Symbols

<!-- search: strings, enum, quotes, text, filter types -->

A symbol is a name in quotes, such as `'lowpass'`. It stands for nothing but itself, and is there to be compared, or to [pick a member](#picking-by-name) of an object. It names the [choices](#choices) of a param, and as an [option](#options), it can tell a function in words what to do:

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

`==` gives 1 if two symbols are the same and 0 if not, and `!=` the opposite. A symbol is not a number, and cannot be changed or put together from others.

- A [param with choices](#choices) can take the place of a symbol, and so can one that is [picked while the patch plays](#symbols-that-change).
- A symbol can be held by a `const`, be a member of an [object](#objects) or an item of a [list](#lists), and be passed to a function and returned by one. A variable declared with `let` or a [zbuf](#zbufs) cannot hold one.
- Symbols only exist while the patch is compiled. A comparison of two is a [constant expression](#constant-expressions), and costs nothing while the patch plays.
- If the condition before `?` or of an [`if`](reference.md#if) consists of nothing but such comparisons, only the side that is chosen gets into the patch. So a function can have many types, and each call only takes the time for its own. This does not apply to what is computed in a variable before, like `low` here.
- A function does not know which symbols it is meant for, so a misspelled one is not an error. Here, everything but `'lowpass'` gives the high frequencies.
- Single and double quotes mean the same. Between them can be any characters except for quotes, backslashes and tabs, also spaces if they are not at the start or the end: `'band pass'`. Upper and lower case differ.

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

The page shows a [menu](app.md#knobs-and-menus) with the names. In the patch, they are [symbols](#symbols). Such a param can be compared with one of them, using `==` or `!=`, or [pick a member](#picking-by-name) with that name. It is not a number itself. A name that is not among the choices is an error there, so a misspelled one cannot go unnoticed.

A param with choices can also be passed to a function that compares its argument with symbols, such as the [filter](#symbols) above. Every name that the function compares it with then has to be among the choices.

### Symbols that change

<!-- search: modulate, modulation, menu, automate, sequence, pick, switch, dynamic -->

A patch can also pick a symbol itself, with [`?` and `:`](#choosing-between-two-values) or from a list [by number](#picking-by-number). Here, each beat has another wave:

```c
const WAVES = ['sine', 'square', 'saw'];
const wave = WAVES[floor(beats)];

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(220)));
const p = phase.read();
out[0] = (wave == 'saw' ? p * 2 - 1 : wave == 'square' ? (p < 0.5 ? 1 : -1) : sin(2 * pi * p)) * 0.2;
```

The result works like a [param with choices](#choices), and wherever one does. Its choices are the different names that can be picked. It is most useful for the [menu of a machine](#setting-params).

- As with a param, a name that is not among the choices is an error in a comparison, and so is a choice for which an object has no member.
- The names can come from params with choices too, as in `in[0] > 0 ? wave : 'noise'`, and from an object with symbols as its members, as in `NAMES[mode]`.
- Two symbols that can both change, whether they are picked or params, cannot be compared with each other.
- A symbol and a number cannot be picked in place of each other.
- With a condition or an index that is a [constant expression](#constant-expressions), the result is an ordinary symbol, which never changes.

### Picking by name

<!-- search: selector, select, switch, source, route, routing, index, [], lookup, preset -->

In brackets behind an object, a param with choices picks the member that has the name of its choice, and so does a [symbol that changes](#symbols-that-change). This selects one of several signals:

```c
const source = createParam({ choices: ['input', 'low', 'high'] });
const last = createZbuf();
const low = lerp(last.read(), in[0], 1 - exp(-hzToRadians(800)));
last.write(low);

const signals = { input: in[0], low, high: in[0] - low };
out[0] = signals[source];
```

- Every choice has to be a member of the object, or it is an error. The object can have other members too.
- The members that the param picks from have to be numbers, [symbols](#symbols-that-change), or [objects or lists of the same shape](#picking-objects-and-lists).
- It switches at once, as any param does, which can click. For a fade, write [`crossfade(signals, source, msToSamples(20))`](reference.md#crossfade) instead of `signals[source]`, as the [selector](recipes.md#selector) does.
- All members are computed in every sample, whichever is picked, as with [`?` and `:`](#choosing-between-two-values). So a filter goes on running while it is not heard.

A symbol can stand in the brackets too: `signals['low']` is the same as `signals.low`, for any kind of member. This way, an [option](#options) can name a value in a table of constants:

```c
const GAINS = { soft: 1.5, hard: 20 };

fn drive(x, { type = 'soft' }) {
  return tanh(x * GAINS[type]) * 0.4;
}

out[0] = drive(in[0]);
out[1] = drive(in[1], { type: 'hard' });
```

Unlike in a comparison, a misspelled name is an error here. A function can take the object, the name or both as arguments, and the name can be a symbol in one call and a param with choices in another.

To pick with a number instead of a name, use a [list](#picking-by-number).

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
- A [zbuf](#zbufs), a [delay](#delays), a [timer](#timers) or a [table](#tables) cannot be an item, only a value that it reads. Several zbufs or delays can be [created as a list](#lists-of-zbufs-and-delays) of their own kind, though.
- The index can change while the patch plays, and then [picks one of several](#picking-by-number). If it is a [constant expression](#constant-expressions), it can read any kind of item, and one that the list does not have is an error.
- Like an object, a list never changes: its items keep the values that they had when it was created, and none can be added, removed or assigned. It can only be declared with `const`, and costs nothing while a patch plays.
- A list can be passed to a function and returned by one, and be an [option](#options) or a member of an object.
- To do something with every item, go through the list with a [loop](#loops).

### Picking by number

<!-- search: selector, select, switch, source, route, routing, index, [], wrap, clamp, ends, range, modulo, sequence -->

The index can come from a param, a signal or anything else that changes. This goes through four waves, one after the other:

```c
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(110)));
const p = phase.read();

const time = createZbuf();
time.write(time.read() + hzToPhase(2));

const waves = [sin(2 * pi * p), 1 - 4 * abs(p - 0.5), 2 * p - 1, p < 0.5 ? 1 : -1];
out[0] = waves[time.read()] * 0.2;
```

- Fractions round down, so the index 1.9 reads the same item as 1. Nothing is blended.
- Past the ends, it goes round: after the last item comes the first one again, and the index -1 reads the last one. This is why the waves above repeat, although `time` goes on counting. An index that is not a number, such as `0 / 0`, or that is infinite, reads the first item.
- The items have to be numbers, [symbols](#symbols-that-change), or [objects or lists of the same shape](#picking-objects-and-lists).
- As when [picking by name](#picking-by-name), it switches at once, which can click, and all items are computed in every sample, whichever is picked. Of constant numbers, only the one that is picked is read, however many there are. [`crossfade(waves, time.read(), msToSamples(5))`](reference.md#crossfade) picks the same items, but fades.

To stop at the ends instead of going round, limit the index with [`clamp`](reference.md#clamp):

```c
// The louder the input, the more it is distorted.
const x = in[0];
const stages = [x, tanh(x * 2), tanh(x * 5), sin(x * 9)];
const i = abs(x) * 8;
out[0] = stages[clamp(i, 0, stages.length - 1)] * 0.4;
```

A param that is the index itself has to fit the list, or it is an error. For four items, that is a range from 0 to 3, best with [`{ step: 1 }`](#steps):

```c
const which = createParam(0, 3, 0, { step: 1 });
const cutoffs = [200, 800, 3000, 12000];

const last = createZbuf();
const low = lerp(last.read(), in[0], 1 - exp(-hzToRadians(cutoffs[which])));
last.write(low);
out[0] = low;
```

What is computed from a param goes round like any other index, as in `cutoffs[which + 1]`.

A [table](#tables) can be read at a changing position as well. It is the better choice for a blend between its values, for those that a function [computes](#computed-tables), and for those that the patch writes. For constant numbers that are picked as they are, a list is as fast, however long it is. Only a list of lists with two changing indexes, as in `SHAPES[shape][i]`, takes longer the more items it has, because the first index picks a whole list.

### Picking objects and lists

<!-- search: selector, select, stereo, pair, preset, shape, nested -->

What is picked can also be an object or a list, such as a stereo signal. This selects one of three, with both of its channels:

```c
const source = createParam({ choices: ['input', 'swapped', 'wide'] });
const mid = (in[0] + in[1]) / 2;
const side = in[0] - in[1];

const signals = {
  input: { left: in[0], right: in[1] },
  swapped: { left: in[1], right: in[0] },
  wide: { left: mid + side, right: mid - side },
};

const { left, right } = signals[source];
out[0] = left * 0.7;
out[1] = right * 0.7;
```

A number picks from a list in the same way, for example a preset with several values:

```c
const PRESETS = [
  { drive: 1, level: 0.8 },
  { drive: 5, level: 0.5 },
  { drive: 30, level: 0.3 },
];

const which = createParam(0, 2, 0, { step: 1 });
const { drive, level } = PRESETS[which];
out[0] = tanh(in[0] * drive) * level;
```

[`?` and `:`](#choosing-between-two-values) can choose between two of them too, as in `in[0] > 0 ? PRESETS[0] : PRESETS[1]`.

- All that can be picked needs the same shape: objects with the same members, in any order, or lists of the same length. They can contain other objects and lists, for which the same goes, so `BANKS[bank][slot].drive` works as well.
- In the end, there have to be numbers or [symbols](#symbols-that-change), and the same of the two in each place. [Functions](#functions-as-values) cannot be picked while the patch plays, also not inside of an object. [Choose between the results](#choosing-between-functions) instead.
- [`crossfade`](reference.md#crossfade) takes them too, and fades all of their numbers together. It cannot fade between symbols.
- What is picked is a value like any other, so it keeps its numbers even if the index changes further down.

### Computed lists

<!-- search: generate, map, fill, reverse, rotate, join, concatenate, slice, weights, table to list -->

[`makeList`](reference.md#makelist) takes the number of items and a [function](#functions-as-values) that gives the item for each position:

```c
// The levels 1, 1/2, 1/3 and so on.
const levels = makeList(8, fn(i) => 1 / (i + 1));
out[0] = in[0] * levels[beats];
```

In a function of your own, the number of items can come from an argument. This way, it can make a new list from others, like those in [`std_lists`](libs.md#std_lists):

```c
fn reverse(list) {
  return makeList(list.length, fn(i) => list[list.length - 1 - i]);
}

fn join(a, b) {
  return makeList(a.length + b.length, fn(i) => i < a.length ? a[i] : b[i - a.length]);
}

const notes = reverse(join([57, 60, 64], [67, 69]));
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(notes[beats * 2]))));
out[0] = sin(2 * pi * phase.read()) * 0.2;
```

- The result is a list like any other, as if its items were written out in brackets. They can change on every sample, or be objects, functions and lists as well.
- The number of items has to be known while compiling, like [that of the passes of a loop](#the-number-of-passes).
- The function can have [memory](#memory-of-a-function), and each item gets its own: `makeList(8, fn(i) => noise())` gives eight different noises.
- With a [table](#tables) alone, `makeList` gives a list of its items. A function that goes through a list, such as [`pick`](libs.md#pick), can then use values from [sliders](#sliders). With a [matrix](#matrices), it gives a list of the rows, each a list of amounts.

## Loops

<!-- search: for, while, repeat, iterate, break, continue -->

A loop repeats statements. [`for`](reference.md#for) goes through the items of a [list](#lists), one after the other:

```c
// Echoes after three different times.
const echo = createDelay(msToSamples(500));
echo.write(in[0]);

let sum = in[0];
for (const ms of [120, 310, 500]) {
  sum += echo.read(msToSamples(ms));
}
out[0] = sum / 4;
```

The statements in the braces are the body of the loop. A single one needs no braces. Each time they are repeated is a pass. In the first one, `ms` is 120, in the second one 310, and so on. All passes happen within the same sample, so after the loop, `sum` is complete.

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

<!-- search: state, instances, series, parallel -->

Each pass has its own [zbufs](#zbufs), [delays](#delays), [timers](#timers), [tables](#tables) and [functions with memory](#functions-with-memory), and keeps them from one sample to the next. They belong to the pass, whether they are created in the body or in a [function that it calls](#memory-of-a-function). That makes the filters in a [bank of resonators](recipes.md#bank-of-resonators) separate ones, side by side. When each pass goes on with the result of the one before it, they are in series instead, as in a [steep lowpass](recipes.md#steep-lowpass).

What is declared in the body exists only there, and anew in each pass. To carry a value from one pass to the next, declare it with `let` above the loop, like `sum` in the first example. A zbuf cannot do this, because what is written to it arrives on the next sample. One that stands above the loop can be read in every pass, but not written, because only [one statement](reference.md#createzbuf) can do that in a sample, and several passes count as several statements. With a [list of zbufs](#lists-of-zbufs-and-delays), every pass can write its own, and read those of the others.

### The counter

<!-- search: index, iterator -->

The counter of a loop, such as `i`, is a [constant expression](#constant-expressions). It can select a channel or any kind of item, and set the length of a delay:

```c
// Echoes that alternate between left and right, each quieter than the one before.
for (let i = 0; i < 4; i++) {
  const line = createDelay(secToSamples(0.2 * (i + 1)));
  line.write(in[0]);
  out[wrap(i, 0, 2)] += line.read(secToSamples(0.2 * (i + 1))) * 0.5 / (i + 1);
}
```

If a condition before `?` or of an [`if`](reference.md#if) is known because of the counter, or of the length of a list, only the side that is chosen gets into the patch. What the other one could not do in this pass is no error. So the first pass can be an exception:

```c
const levels = [0.5, 0.3, 0.1];
let difference = 0;
for (let i = 0; i < levels.length; i++) {
  // There is no item before the first one.
  if (i > 0) difference += levels[i - 1] - levels[i];
}
out[0] = in[0] * difference;
```

### The number of passes

<!-- search: count, limits -->

How often a loop repeats has to be known while compiling. Where it starts and ends, and the list that it goes through, therefore cannot depend on a [param](#params) or a signal. To let a param decide how much is heard, repeat up to the maximum, and leave out the rest with an [`if`](#running-only-one-side), which also saves the time for it:

```c
// Adds up to eight harmonics.
const count = createParam(1, 8, 4, { step: 1 });
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(110)));
for (let i = 1; i <= 8; i++) {
  if (i <= count) out[0] += sin(2 * pi * phase.read() * i) * 0.2 / i;
}
```

In a function, the number can come from an argument, if it is constant in each call:

```c
// Folds the peaks back, again and again.
fn fold(x, count) {
  let y = x;
  for (let i = 0; i < count; i++) y = sin(y * 2);
  return y;
}

out[0] = fold(in[0], 2) * 0.5;
out[1] = fold(in[1], 6) * 0.5;
```

A loop can also have no passes at all, for example if a list is empty, and does nothing then.

Loops can stand inside each other, and the numbers of their passes multiply. They count towards the [size of a patch](#functions-that-call-others), so an extremely long loop is an error.

### Lists of zbufs and delays

<!-- search: array, network, neighbor, shared memory, matrix, several -->

What a pass creates is [out of reach](#memory-of-a-pass) for the other passes. If they need each other's memory, create it above the loop, as a list. [`createDelays`](reference.md#createdelays) takes a list with the maximum time of each delay:

```c
// Four delays, each of which also gets what comes out of the others.
const lines = createDelays([5000, 7000, 11000, 13000]);

let sum = 0;
for (const line of lines) sum += line.read(line.length);

for (let i = 0; i < lines.length; i++) {
  const own = lines[i].read(lines[i].length);
  lines[i].write(in[0] * 0.25 + (own - sum * 0.5) * 0.8);
}
out[0] = sum * 0.5;
```

The first loop adds up what all of them give, and the second one uses that sum for each of them. `lines.length` is the number of delays, and `lines[i].length` the maximum time of one. The [reverb](recipes.md#reverb) is built like this.

[`createZbufs`](reference.md#createzbufs) creates zbufs in the same way. It takes their number, or a list of their initial values. In a [chain of springs](recipes.md#chain-of-springs), every pass reads the zbufs of its neighbors.

Each item is a zbuf or delay like any other, with [one statement](reference.md#createzbuf) that writes it in a sample. In a loop, `lines[i]` is another one in each pass, so a single statement there can write them all. Unlike in a list of values or of [tables](#lists-of-tables), the index has to be a [constant expression](#constant-expressions), so a param or a signal [cannot pick](#picking-by-number) one of them.

## Tables

<!-- search: array, buffer, memory, looper, sampler, sequencer, wavetable, granular, record, lookup -->

A table is a row of values that a patch can read and write at any position, while it plays. [`createTable`](reference.md#createtable) creates one, from a [list](#lists) of the values that it starts with:

```c
// Plays a melody of eight notes, four per second.
const notes = createTable([57, 60, 64, 67, 69, 67, 64, 60]);
const time = createZbuf();
time.write(time.read() + hzToPhase(4));

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(notes.read(floor(time.read()))))));
out[0] = sin(2 * pi * phase.read()) * 0.2;
```

`notes.read(0)` gives the first item, as the index 0 does for a list. The position can come from a param, a signal or a zbuf, as here.

With a number instead of a list, a table has that many items, which are 0 at first. `write` takes a position and the value to store there:

```c
// Records the input for two seconds, and then goes on repeating it.
const loop = createTable(secToSamples(2));
const time = createZbuf();
time.write(time.read() + 1);
if (time.read() < loop.length) loop.write(time.read(), in[0]);
out[0] = loop.read(time.read());
```

`loop.length` is the number of items. The [looper](recipes.md#looper) lets you decide when to record.

### Writing at once

<!-- search: order, read, write, several, overwrite -->

`write` takes effect immediately, as `=` does for a variable. A `read` further down in the code already gives the new value in the same sample, and one further up still the old one. So the order matters, unlike with a [zbuf](#zbufs) or a [delay](#delays).

Within a statement, everything is computed from left to right, also the arguments of a call. This matters for a function that [writes to a table](#memory-as-an-argument) and gives a value:

```c
// Stores a value in the first item, and gives the one that was there before.
fn swap(table, x) {
  const old = table.read(0);
  table.write(0, x);
  return old;
}

const last = createTable(1);
// The input of the previous sample, and then that of this one.
out[0] = (swap(last, in[0]) + last.read(0)) * 0.5;
```

With `last.read(0) + swap(last, in[0])`, both would be the one of the previous sample. The sides of `?` and `:`, `&&` and `||` are [all computed](#memory-of-a-function), so what they write is written whichever counts. To write only sometimes, use an [`if`](#running-only-one-side).

Any number of statements can write to the same table, also in [loops](#loops). If two of them write to the same position, the later one counts.

What is written stays until something else is written there. It is not saved with the patch: the table [starts over](reference.md#createtable) with its first values when a changed patch is compiled, unless it is in a [machine](#machines), which [plays on](app.md#memory-after-a-change).

### Positions

<!-- search: interpolation, wrap, clamp, ends, range, index, fraction, modulo -->

A position can be any number:

- Between two items, `read` blends them: `notes.read(1.5)` is the average of `notes.read(1)` and `notes.read(2)`. A recording can therefore be played at any speed without steps in the sound. To avoid the blend, round the position with [`floor`](reference.md#floor), as in the melody above.
- `write` stores the value at the next whole number below, so `loop.write(1.5, x)` does the same as `loop.write(1, x)`.
- Past the ends, a table goes round, as a [list](#picking-by-number) does: after the last item comes the first one again. This is why the melody and the recording above repeat, although `time` goes on counting.

For a curve, going round is wrong. With the [option](#options) `{ ends: 'clamp' }`, a table stops at its ends instead, so everything below 0 stands for the first item, and everything beyond the last item for that:

```c
// Bends the level of the input along a curve of five points.
const shape = createTable([0, 0.5, 0.75, 0.9, 1], { ends: 'clamp' });
out[0] = shape.read(abs(in[0]) * 4) * (in[0] < 0 ? -1 : 1) * 0.5;
```

### Computed tables

<!-- search: wavetable, lookup table, fill, function, precompute -->

After the number of items can follow a [function](#functions-as-values), which gives the value for each position. It is called once per item while the patch is compiled, so it takes no time later, however much it computes:

```c
// A tone with five harmonics.
const wave = createTable(256, fn(i) {
  let sum = 0;
  for (let k = 1; k <= 5; k++) sum += sin(2 * pi * i * k / 256) / k;
  return sum;
});
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(220)));
out[0] = wave.read(phase.read() * wave.length) * 0.15;
```

The number of items and all that the function uses have to be [constant](#constant-expressions). Its own `let` variables, as here, are fine. The [wavetable](recipes.md#wavetable) recipe mixes two such waves.

### Lists of tables

<!-- search: wavetable, morph, pattern, switch, bank, several, picking, index, createTables -->

[`createTables`](reference.md#createtables) creates several tables of the same length at once. It takes their number, the number of items in each, and a function that gets the number of the table and the position:

```c
// Eight waves, from a sine to almost a square. The knob goes through them.
const shape = createParam(0, 7, 2);
const waves = createTables(8, 256, fn(w, i) => tanh(sin(2 * pi * i / 256) * (1 + w * w)));

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(110)));
const position = phase.read() * 256;
const next = min(floor(shape) + 1, 7);
out[0] = lerp(waves[shape].read(position), waves[next].read(position), fract(shape)) * 0.2;
```

`waves[shape]` is one of the tables. Unlike in a [list of zbufs or delays](#lists-of-zbufs-and-delays), the index can change while the patch plays, by the same rules as when [picking by number](#picking-by-number): it rounds down and goes round past the ends. Only the table that is picked is read, however many there are. Nothing is blended between two tables, so the patch above does that itself.

Written out by hand, a list with a list for each table is enough. This suits patterns to switch between:

```c
// Three patterns of four notes. The knob picks one of them.
const which = createParam(0, 2, 0, { step: 1 });
const patterns = createTables([[45, 48, 52, 57], [45, 50, 53, 57], [43, 47, 50, 55]]);
const time = createZbuf();
time.write(time.read() + hzToPhase(4));
const note = patterns[which].read(floor(time.read()));

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(note))));
out[0] = sin(2 * pi * phase.read()) * 0.2;
```

The tables can also have names, which the function gets instead of the number. A param with [choices](#choices) then picks one of them:

```c
const shape = createParam({ choices: ['soft', 'hollow', 'bright'] });
const waves = createTables(['soft', 'hollow', 'bright'], 256, fn(name, i) {
  const p = i / 256;
  if (name == 'soft') return sin(2 * pi * p);
  if (name == 'hollow') return sin(2 * pi * p) + sin(6 * pi * p) / 3;
  return 1 - 2 * p;
});

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(110)));
out[0] = waves[shape].read(phase.read() * 256) * 0.2;
```

A picked table can also be written, as in `patterns[which].write(0, 60);`, or [passed to a function](#memory-as-an-argument).

### Sliders

<!-- search: param table, step sequencer, multislider, draw, curve, params, several, array, show, playhead, current step -->

[`createParamTable`](reference.md#createparamtable) creates a table that is set from outside, by a [row of sliders](app.md#sliders). It takes their number, the minimum, the maximum and the default, which can be a [list](#lists) with one for each slider:

```c
// Eight sliders for a melody, from C2 to C6.
const steps = createParamTable(8, 36, 84, [57, 60, 64, 67, 69, 67, 64, 60], { step: 1 });
const time = createZbuf();
time.write(time.read() + hzToPhase(4));

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(steps.read(floor(time.read()))))));
out[0] = sin(2 * pi * phase.read()) * 0.2;
```

A patch reads it as any other table, with the same [positions](#positions). It cannot write to it, because only the sliders set it, as a knob does with a [param](#params). Their values are saved with the patch. For a pattern that starts with the sliders and then changes, [`follow`](libs.md#follow) copies them into a table.

With `show`, the page marks the slider that plays, or the [toggle](#toggles). It takes the position, and does not change the sound:

```c
const steps = createParamTable(8, 0, 1, 0.5);
const time = createZbuf();
time.write(time.read() + hzToPhase(4));
const step = floor(time.read());
steps.show(step);
out[0] = noise() * steps.read(step) * 0.2;
```

### Audio files

<!-- search: sample, sampler, sound file, wav, mp3, load, import, one-shot, loop, break, player, drum, recording, several files, kit, createAudioFile, createAudioFiles, show -->

[`createAudioFile`](reference.md#createaudiofile) gives a patch the sound of an audio file, which you pick on the page. It is a pair of tables, one for each side:

```c
// Plays the file once, each time the button is pressed.
const hit = createAudioFile();
const play = createButton();
const speed = createParam(0.25, 4, 1, { mid: 1 });

const timer = createTimer();
timer.restart(play);
const position = timer.read() * speed;
const isOver = position >= hit[0].length;
out[0] = isOver ? 0 : hit[0].read(position);
out[1] = isOver ? 0 : hit[1].read(position);
```

`hit[0]` is the left side and `hit[1]` the right one. In a mono file, both are the same. The file has one item for each sample, so a position that moves on by 1 per sample plays it as it is. At twice that speed, it is an octave higher, and backwards it plays with a falling position.

The two tables work as any others, with the same [positions](#positions), so a file repeats unless something stops it, as `isOver` does here. A patch can only read them. `hit[0].length` is the number of samples. It is [fixed](#fixed-values), but not known while the code is compiled, so a [loop](#loops) cannot go through all of them.

Until a file is picked, the tables have a single item, which is 0, so the patch is silent.

For several files, [`createAudioFiles`](reference.md#createaudiofiles) creates a list, with one control for all of them. An index picks the file, and a second one its side. It can change at any time, so a signal can switch between the files while they play:

```c
// Holds a random file for each beat, and reads all of them at the same position.
const loops = createAudioFiles(8);
const position = createZbuf();
position.write(position.read() + 1);

const { hold, stepTrig } = useLib('std_seq');
const which = floor(hold(noise(), stepTrig(beats)) * loops.length);
loops.show(which, wrap(position.read(), 0, loops[which][0].length));
out[0] = loops[which][0].read(position.read());
out[1] = loops[which][1].read(position.read());
```

`loops.length` is the number of files that are picked, so `which` reaches all of them, however many there are. `show` marks the one that plays, and the place in it, in the waveform on the page.

## Matrices

<!-- search: matrix, mixer, routing, sends, modulation matrix, patchbay, amounts, several signals -->

When several signals go to several places, each pair of them needs an amount. [`createParamMatrix`](reference.md#createparammatrix) creates all of these at once. It takes the names of the signals, the names of where they go, and the minimum, the maximum and the default of the amounts:

```c
const amounts = createParamMatrix(['dry', 'drive'], ['left', 'right'], 0, 1, 0.3);

const signals = { dry: in[0], drive: tanh(in[0] * 4) };
const { left, right } = amounts.mix(signals, msToSamples(20));
out[0] = left;
out[1] = right;
```

`mix` takes an [object](#objects) with a signal for each row, and gives one with a member for each column. Here, `left` is `dry` times its amount for `left`, plus `drive` times its own. If a signal is missing or its name is misspelled, that is an error.

The time after the signals makes the amounts glide as with [`smooth`](reference.md#smooth), so that nothing crackles while they are changed. The signals themselves are not smoothed. Without the time, a new amount applies at once.

The amounts are [set on the page](app.md#matrices), like [params](#params), and the patch can only read them. `amounts.read('dry', 'left')` gives a single one, for example to modulate something with it.

### Numbers instead of names

<!-- search: matrix, list, channels, loop -->

If the rows or the columns have no names worth telling, their number is enough. `mix` then takes or gives a [list](#lists):

```c
// Any of the inputs to any of the outputs. At first, each goes to its own.
const routing = createParamMatrix(2, 2, 0, 1, [[1, 0], [0, 1]]);
const mixed = routing.mix([in[0], in[1]], msToSamples(20));
for (let i = 0; i < 2; i++) out[i] = mixed[i];
```

The default is a list here, with a list for each row that has a number for each column. This works with names as well.

To use the amounts for something other than mixing, [`makeList(routing)`](reference.md#makelist) gives them as a list of rows. A matrix can then be a grid of numbers for any purpose, such as the chances of a [Markov chain](libs.md#markov).

## Drawn curves

<!-- search: curve, breakpoints, points, envelope, function, draw, shape, lfo, waveshaper, automation, params, show, playhead, marker, current position, createParamCurve -->

The [sliders](#sliders) of a table are evenly spaced, so a shape that changes quickly in one place needs many of them. [`createParamCurve`](reference.md#createparamcurve) creates a curve with points that can be anywhere, and that you [edit on the page](app.md#curves). It takes the minimum and the maximum of its height, and the points that it starts with, each with a position from 0 to 1 and a height:

```c
// A short tone that starts anew twice per second.
const shape = createParamCurve(0, 1, [[0, 0], [0.02, 1], [1, 0, 4]]);

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(2)));

const tone = createZbuf();
tone.write(fract(tone.read() + hzToPhase(220)));
out[0] = sin(2 * pi * tone.read()) * shape.read(phase.read()) * 0.2;
```

`read` gives the height at a position. The curve rises to 1 at the position 0.02 here, and falls back to 0 at the end. The third number of the last point bends the segment that leads there, as [`curve`](reference.md#curve) does in [`segments`](reference.md#segments).

The curve does not know what it is for. The position decides that:

- `shape.read(timer.read() / secToSamples(2))` is an envelope of two seconds, with a [timer](#timers). Afterwards, it stays at the last point.
- `shape.read(curvePosition(gate, { length: secToSamples(2), loopEnd: 0.5 }))` waits in the middle until a gate closes, with [`curvePosition`](libs.md#curveposition) of the lib `std_env`. It can also repeat a part until then.
- `shape.read(phase.read())` repeats it, as above.
- `shape.read(abs(in[0]))` distorts the input.
- `shape.read(fract(beats / 16))` moves something over 16 [beats](#beats).

With `show`, the page marks where the patch reads the curve. It takes the same position as `read`, and does not change the sound:

```c
const shape = createParamCurve(0, 1, [[0, 0], [0.1, 1], [1, 0, 4]]);
const position = fract(beats / 2) * 2;
shape.show(position);
out[0] = noise() * shape.read(position) * 0.2;
```

From 1 on, the curve is over, so nothing is marked. Here, that is during every second beat.

If params hold positions in the curve, such as the two ends of a loop, the [option](#options) `marks` shows them as lines on it. This only changes what the page shows:

```c
const { curvePosition } = useLib('std_env');
const loopStart = createParam(0, 1, 0.25);
const loopEnd = createParam(0, 1, 0.75);
const shape = createParamCurve(0, 1, [[0, 0], [0.25, 1], [0.5, 0.3], [0.75, 1], [1, 0]], { marks: [loopStart, loopEnd] });
out[0] = in[0] * shape.read(curvePosition(fract(beats / 4) < 0.7, { length: beatsToSamples(1), loopStart, loopEnd }));
```

Like the values of [params](#params), the points are saved with the patch, and the patch can only read the curve. The [drawn note](recipes.md#drawn-note) recipe has one for the level and one for the pitch, and the [held drawn note](recipes.md#held-drawn-note) repeats a part of its curves.

## Scopes

<!-- search: scope, oscilloscope, display, monitor, debug, probe, print, log, show, signal, waveform, spectrum, spectrogram, createScope -->

The oscilloscope of the app only shows what is played. [`createScope`](reference.md#createscope) shows a signal from inside of the patch, such as an envelope or a gate, [between the knobs](app.md#scopes):

```c
const view = createScope({ seconds: 2, min: 0, max: 1 });

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(2)));
const envelope = pow(1 - phase.read(), 3);

view.write(envelope);
out[0] = in[0] * envelope;
```

It covers two seconds here, and a range from 0 to 1. Without these, it covers a twentieth of a second, and its range follows the signal. You can set both on the page as well. With `createScope({ show: 'spectrum' })`, it starts with the [spectrum](app.md#scopes) of the signal in place of the wave.

`write` also takes two signals, as in `view.write(in[0], envelope)`, to see one next to the other. A scope only shows what it is given: the patch cannot read it, and sounds the same without it.

A [function](#memory-as-an-argument) can write to a scope that is passed to it, but not create one. A [machine](#machines) can have scopes of its own, and each instance shows them in its [group](app.md#params-of-machines). To look at something for a moment, there is the standard machine [`Scope`](machines.md#scope), which can be called [as a statement](#machines-as-a-statement).

## Panels

<!-- search: panel, look, layout, arrange, appearance, theme, color, background, skin, design, big knob, rows, title, heading, module -->

On a [module](app.md#patcher), the controls of a machine stand in the order of its code. With [`panel`](reference.md#panel), the code can arrange them in another way, and give the module a color:

```c
const cutoff = createParam(20, 20000, 800, { mid: 632 });
const resonance = createParam(0, 1, 0.4);
const drive = createParam(1, 8, 1);
const mix = createParam(0, 1, 1);

const { svf } = useLib('std_filters');
out[0] = lerp(in[0], svf(tanh(in[0] * drive), cutoff, { resonance }).low, mix);

panel({
  color: 'orange',
  background: 'glow',
  big: [cutoff],
  rows: [
    [cutoff, resonance],
    'level',
    [drive, mix],
  ],
});
```

Each row is a [list](#lists) with the variables of the params that stand next to each other. A text in quotes is a title between the rows. What is in none of the rows follows below them, so nothing is lost if you add a param later.

A panel belongs to the machine, so all modules with that machine look the same. It changes nothing in the sound, and a machine plays on while you work on its panel.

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
fn lowpass(x) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 0.1);
  last.write(y);
  return y;
}

// Two filters, one after the other, and not one that runs twice as fast.
fn twice(f, x) {
  return f(f(x));
}

out[0] = twice(lowpass, in[0]);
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

The first one reads the param `limit`. Such a function can use [the same as any other](#what-a-function-can-use), and within another function also the arguments and the `const` variables of that. This gives it values that the function which calls it knows nothing about: `wetDry` only passes in `x`. [Memory](#memory-as-an-argument) has to be passed in here too.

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

## Oversampling

<!-- search: oversample, aliasing, antialiasing, alias, sample rate, distortion, nonlinear, upsample, downsample, filter, latency, linear phase -->

A distortion adds overtones. Those that are too high for the sample rate do not disappear, but come back as lower frequencies that do not fit the sound. This is called aliasing, and is heard most with high notes. [`oversample`](reference.md#oversample) runs statements several times per sample, here 4 times, so that there is room for the overtones. Those that are too high are then filtered out:

```c
const drive = createParam(1, 20, 8);

let y = 0;
oversample (4) {
  y = tanh(in[0] * drive);
}
out[0] = y * 0.5;
```

As with the branches of an [`if`](#running-only-one-side), what is declared inside exists only there, so the result goes into a variable from above. The filters are there by themselves, for what the statements read as well as for what they assign.

The amount can be 2, 4 or 8. More of it removes more aliasing, but the statements also take that many times as long to compute. So put only into it what needs it, which is what bends the signal. A filter, a mix or a change of the level adds no overtones.

### The delay of oversampling

<!-- search: latency, lowLatency, linearPhase, dry, wet, mix, comb filter, phase -->

The filters delay the signal by 32 samples, whatever the amount is. This is less than a millisecond, but if you add the signal from outside, some frequencies cancel each other out. So mix the two inside, where both have the same delay:

```c
const mix = createParam(0, 1, 0.5);

let y = 0;
oversample (4) {
  y = lerp(in[0], tanh(in[0] * 8), mix);
}
out[0] = y * 0.5;
```

For something that you play live, or a signal that goes back into a feedback loop, there is an [option](#options) with a much shorter delay, of 3 to 4 samples for most of the sound. In exchange, it delays the highest frequencies longer than the others:

```c
let y = 0;
oversample (4, { filter: 'lowLatency' }) {
  y = tanh(in[0] * 8);
}
out[0] = y * 0.5;
```

### Memory and times inside

<!-- search: zbuf, delay, timer, samplerate, msToSamples, trigger, gate, step -->

Zbufs, delays and timers move on each time that the statements run, so they have to be created inside. This also goes for those of the functions that are called there. [`samplerate`](reference.md#samplerate) is the higher rate, and all [times](#times) and [frequencies](#frequencies) follow it. A filter or an oscillator therefore sounds the same inside as outside:

```c
const filters = useLib('std_filters');
const cutoff = createParam(100, 8000, 1000, { mid: 1000 });

let y = 0;
oversample (2) {
  y = filters.svf(tanh(in[0] * 4), cutoff, { resonance: 0.7, drive: 2 }).low;
}
out[0] = y * 0.5;
```

A length in samples only fits where it was computed. `msToSamples(10)` from outside is too short inside, so compute it there.

[Params](#params) and [conditions](#conditions) from outside keep their value while the statements run for one sample. A [trigger](#triggers) therefore holds several times in a row. [`gateTrig`](libs.md#gatetrig) makes a single one of it again.

## Spectrum

<!-- search: spectral, FFT, fourier, STFT, frequency domain, bin, bins, frame, gate, filter -->

A filter changes a signal by what it does to one sample after the other. [`spectral`](reference.md#spectral) takes the signal apart into its frequencies instead, lets a function change each of them, and puts it together again:

```c
const top = createParam(100, 10000, 1000, { mid: 1000 });
out[0] = spectral(in[0], fn(bin) => bin.frequency < top ? 1 : 0);
```

The signal is cut into short, overlapping pieces, the frames. Each of them consists of many narrow ranges of frequencies, the bins. The [function](#functions-as-values) runs for every bin, and gives its gain: 1 leaves it as it is, and 0 removes it. Above, everything from `top` on is gone almost at once, without the slope of a usual filter.

The function can also decide by how loud each frequency is, which is `bin.level`, and that is something no filter does. This only keeps what is loud, whatever its pitch:

```c
const threshold = createParam(0, 0.1, 0.01);
out[0] = spectral(in[0], fn(bin) => bin.level > threshold ? 1 : 0);
```

### The size and the delay

<!-- search: latency, resolution, dry, wet, mix, delay, smear, transient, comb filter -->

A frame has to be complete before it can be taken apart, so the result comes later, by 1024 samples. The [option](#options) `size` changes that. With more, close pitches are told apart better, but the delay is longer, and short sounds such as drums get blurred. To mix the result with the dry signal, delay that by as much:

```c
const SIZE = 2048;
const mix = createParam(0, 1, 0.5);

const dry = createDelay(SIZE);
dry.write(in[0]);
const wet = spectral(in[0], fn(bin) => bin.level > 0.01 ? 1 : 0, { size: SIZE });
out[0] = lerp(dry.read(SIZE), wet, mix);
```

### Memory of a bin

<!-- search: zbuf, timer, delay, smooth, crossfade, samplerate, msToSamples, time, frame, noise, random, phase, whisper -->

A [zbuf](#zbufs) or a [timer](#timers) that is created in the function belongs to the bin, so each bin has its own. It moves on with each frame instead of each sample. Here, each bin gets quieter slowly, whatever the others do:

```c
const keep = createParam(0, 0.99, 0.9);

out[0] = spectral(in[0], fn(bin) {
  const last = createZbuf();
  const level = max(bin.level, last.read() * keep);
  last.write(level);
  return bin.level > 0 ? min(level / bin.level, 20) : 0;
});
```

The same goes for [`smooth`](reference.md#smooth) and for the functions of [libs](#libs). As in an [`oversample`](#memory-and-times-inside), [times](#times) follow what they count, which are frames here. So convert them in the function, as in `smooth(gain, msToSamples(50))`. A length in samples from outside is far too long.

Each bin also has its own [delays](#delays), so it can come back after a time of its own. Here, the highs come later than the lows:

```c
out[0] = spectral(in[0], fn(bin) {
  const re = createDelay(secToSamples(1));
  const im = createDelay(secToSamples(1));
  re.write(bin.re);
  im.write(bin.im);
  const time = floor(secToSamples(bin.frequency / 24000));
  return { re: re.read(time), im: im.read(time) };
});
```

The [`floor`](reference.md#floor) makes the time a whole number of frames. Between two of them, `read` blends their values. That is fine for levels, but the phase turns from frame to frame, so a blend of `re` and `im` can be much quieter, or even silent. The time therefore moves in steps of a frame, which is 5.3 ms with the default size at 48 kHz.

[`noise`](reference.md#noise) gives each bin other numbers, a new one with each frame. With a random phase for each, a voice whispers:

```c
out[0] = spectral(in[0], fn(bin) {
  const angle = noise() * pi;
  return { re: bin.level * cos(angle), im: bin.level * sin(angle) };
});
```

What the function reads from outside is the value of the moment at which the frame is complete.

### Other bins

<!-- search: read, neighbor, neighbors, blur, smooth, envelope, shift, transpose, peak, index -->

The function can also look at the other bins of the frame. `bin.read(index)` gives the `level`, `re` and `im` of the one with that number, and `bin.index` is that of the bin itself. This only keeps the peaks, the bins that are louder than the two next to them:

```c
out[0] = spectral(in[0], fn(bin) {
  const below = bin.read(bin.index - 1).level;
  const above = bin.read(bin.index + 1).level;
  return bin.level > below && bin.level > above ? 1 : 0;
});
```

- It gives what came in, whatever the function does to that bin, so the order of the bins makes no difference.
- Below the first bin and above the last one, there is silence.
- The index is rounded down. For a level between two bins, blend theirs with [`lerp`](reference.md#lerp). This does not work for `re` and `im`: in bins next to each other, the same tone has opposite signs, so it would cancel itself out.

A [loop](#loops) can read many bins, for example to average their levels. Each pass runs for every bin, and all of a frame is computed at once. A few dozen passes are fine, but hundreds of them can take so long that the sound [drops out](#what-takes-time).

### Several signals

<!-- search: vocoder, cross synthesis, sidechain, carrier, modulator, inputs, list, stereo, link, duck -->

One sound can change another. Give `spectral` a [list](#lists) of signals, and the function gets a bin of each, with the same number and from the same frame. Its gain is for the first one. Here, the second input makes room for itself, only at the frequencies that it has:

```c
out[0] = spectral([in[0], in[1]], fn(pad, voice) => smooth(voice.level > 0.01 ? 0.2 : 1, msToSamples(50)));
```

To make a new bin out of several, return its `re` and `im`. This takes the louder one of the two everywhere:

```c
out[0] = spectral([in[0], in[1]], fn(a, b) => a.level > b.level ? a.read(a.index) : b.read(b.index));
```

There is always a single result. For an effect that treats the left and the right alike, call `spectral` twice with the same function, and swap the signals:

```c
fn gate(own, other) => smooth(max(own.level, other.level) > 0.01, msToSamples(80));
out[0] = spectral([in[0], in[1]], gate);
out[1] = spectral([in[1], in[0]], gate);
```

Each signal has to be taken apart, so every further one takes about half as much time again as a `spectral` with a single one.

The function can return what it reads. As every bin then gives what is 8 bins below it, all frequencies move up, here by 375 Hz at 48 kHz:

```c
out[0] = spectral(in[0], fn(bin) => bin.read(bin.index - 8));
```

Only multiples of 4 bins work this simply. With others, the frames no longer fit together where they overlap, and the sound gets quieter. The recipe for a [spectral shift](recipes.md#spectral-shift) solves that.

### Changing the phase

<!-- search: re, im, real, imaginary, complex, phase, angle, rotate -->

Besides its level, each bin has a phase. The two are in `bin.re` and `bin.im`, the real and the imaginary part of a complex number. Instead of a gain, the function can give an object with both of them. This turns every frequency by a quarter of its period:

```c
out[0] = spectral(in[0], fn(bin) => ({ re: bin.im, im: -bin.re }));
```

The recipe for a [freeze](recipes.md#freeze) uses this to let a sound go on.

## Libs

<!-- search: library, module, package, import, include, export, useLib, share, reuse, private, public -->

Functions that several patches need can go into a lib, so that they are written only once. Libs have a [tab of their own](app.md#libs) next to the patches. A lib has a name, and consists of functions and of variables declared with `const`. This one is called `Filters`:

```c lib Filters
fn getFactor(hz) {
  return 1 - exp(-hzToRadians(hz));
}

export const BRIGHT = 4000;

export fn lowpass(x, hz) {
  const last = createZbuf();
  const y = lerp(last.read(), x, getFactor(hz));
  last.write(y);
  return y;
}
```

[`export`](reference.md#export) makes a function or a constant visible to patches. The rest is private, such as `getFactor`. A patch gets what is visible with [`useLib`](reference.md#uselib), as the members of an [object](#objects):

```c
const filters = useLib('Filters');

out[0] = filters.lowpass(in[0], 800);
out[1] = filters.lowpass(in[1], filters.BRIGHT);
```

The name in front of the dot keeps functions of different libs apart, even if they have the same name. Like any object, a lib can also be taken apart:

```c
const { lowpass } = useLib('Filters');

out[0] = lowpass(in[0], 800);
```

A function of a lib works like one of the patch, and also has [memory](#memory-of-a-function) of its own for each call. If the lib changes, so do all of the patches that use it. To keep a version, [duplicate the lib](app.md#libs).

Some libs are always there, such as those with filters and oscillators to start from. They have [a page of their own](libs.md).

### What a lib can contain

A lib has no inputs, outputs, [params](#params) or `let` variables, and no zbufs, delays, timers or tables outside of its functions. What a function needs from the patch is [passed in](#what-a-function-can-use) as an argument, such as the value of a param.

An error in a lib is shown at the `useLib` of the patch, with the name of the lib and the line.

### Libs that use other libs

A lib gets the functions of another one in the same way as a patch, with `useLib` outside of its functions. This one is called `Warmth`, and uses the `Filters` from above:

```c lib Warmth
const { lowpass } = useLib('Filters');

export fn warm(x, hz) => lowpass(tanh(x * 2), hz);
```

What a lib gets from another one is private to it, and it cannot export it again. A patch that needs `lowpass` too uses both libs:

```c
const { warm } = useLib('Warmth');
const { lowpass } = useLib('Filters');

out[0] = warm(in[0], 3000);
out[1] = lowpass(in[1], 3000);
```

Libs cannot use each other in a circle. If there is one, the error names all libs that are part of it. An error in a lib that another one uses is shown at the `useLib` of the patch too, with the libs that lead there.

## Machines

<!-- search: instrument, voice, synth, effect, module, patch in a patch, compose, song, useMachine -->

A whole patch can be a part of another one, as a machine. Unlike a function of a [lib](#libs), it brings its own inputs, outputs, [params](#params) and memory along. Machines have a [tab of their own](app.md#machines) in the list of patches, and only what is there can be used. This one is called `Pulse`:

```c machine Pulse
const pitch = createParam(30, 80, 45);
const decay = createParam(50, 900, 200);

// Plays a note on every beat.
const time = fract(beats) * beatsToSamples(1);
out[0] = sin(2 * pi * fract(beats * 60 / tempo * noteToHz(pitch))) * exp(-time / msToSamples(decay));
```

And this one is called `Wide`. It has one input and two outputs:

```c machine Wide
const ms = createParam(1, 30, 12);

const line = createDelay(msToSamples(30));
line.write(in[0]);
out[0] = in[0];
out[1] = line.read(msToSamples(ms));
```

[`useMachine`](reference.md#usemachine) gives one instance of a machine, which is then called like a function:

```c
const bass = useMachine('Pulse');
const wide = useMachine('Wide');

const dry = bass();
const wet = wide(dry);
out[0] = wet[0] * 0.5;
out[1] = wet[1] * 0.5;
```

A single input or output is a number, and several are a [list](#lists), so what one machine gives fits into the next, and into [`out`](#channels) as a whole. Only [outputs](#outputs-with-names) and [inputs](#inputs-with-names) with names are different. The number of inputs has to match. For a machine with two inputs, two signals go into brackets, as in `swap([left, right])`.

The params of a machine become params of the patch, with the name of the variable in front: `bass.pitch`, `bass.decay` and `wide.ms`. The page shows them in a [group for each machine](app.md#params-of-machines).

When you change the patch, its machines [play on](app.md#memory-after-a-change), while the memory of the patch itself starts over.

### Setting params

The patch can also set params of a machine itself, in braces at the end of the call. They can change with every sample, and are no knobs any more. The others stay as they are, here `bass.decay` and `wide.ms`:

```c
const NOTES = [45, 45, 57, 48];

const bass = useMachine('Pulse');
const wide = useMachine('Wide');

const wet = wide(bass({ pitch: NOTES[floor(beats)] }));
out[0] = wet[0] * 0.5;
out[1] = wet[1] * 0.5;
```

The value is limited to what the knob could have: to the range of the param, and to its steps. If it is constant and does not fit, that is an error. A [button](#buttons) is held as long as its value is not 0, so a condition can press it, as in `kick({ play: isHit })`. A param with [choices](#choices) takes one of their names in quotes, as in `lead({ wave: 'saw' })`. The name [can change](#symbols-that-change) too, as in `lead({ wave: in[0] > 0 ? 'saw' : 'sine' })`, and come from a param of the patch. All names that it can be have to be among the choices, but there can be fewer of them, in any order. A number is an error, also if it changes.

### Start values

<!-- search: default, initial value, preset, knob, useMachine -->

To leave a param of a machine to its knob, but let that start somewhere else than at its default, give `useMachine` the value in braces after the name:

```c
const bass = useMachine('Pulse', { decay: 600 });

out[0] = bass({ pitch: 40 });
```

`bass.decay` is a knob that starts at 600 here, while `bass.pitch` is set by the call and has none. The value has to be [constant](#constant-expressions) and has to fit the param. One with [choices](#choices) takes one of their names in quotes. A patch that is saved keeps what its knobs are turned to, so the start value only counts where there is nothing else yet.

[Sliders](#sliders), [matrices](#matrices) and [drawn curves](#drawn-curves) can have one too, although a call cannot set them. It is written like the default of each: a list with a number for each slider, a list with a list for each row, or a list of points. For the sliders and the matrix, it can also be a single number for all. Here a note gets a curve of its own:

```c
const clock = useMachine('Clock');
const envelope = useMachine('Curve Envelope', { shape: [[0, 0], [0.02, 1], [0.4, 0.2, 4], [1, 0]] });

out[0] = in[0] * envelope({ gate: clock().gate }).level;
```

### Outputs with names

The outputs of a machine can have names instead of numbers, which tell what each is for. A name after `out` is for sound. One after [`cv`](reference.md#cv) is for anything else, such as a control signal, and is never heard. This machine is called `Riff`. It gives a note number and a gate, which is 1 while the note is held and 0 otherwise:

```c machine Riff
const NOTES = [45, 45, 57, 48];

cv.note = NOTES[floor(beats * 2)];
cv.gate = fract(beats * 2) < 0.5;
```

Its call gives an [object](#objects), with a member for each name, whether it comes from `out` or `cv`:

```c
const riff = useMachine('Riff');
const bass = useMachine('Pulse');

const { note, gate } = riff();
out[0] = bass({ pitch: note }) * smooth(gate, msToSamples(5));
```

It is an object also if there is only one name, so a machine can get another output later without a change to the patches that use it. The outputs of a machine have either names or numbers, not both. Next to `cv`, those of `out` therefore need names too.

### Inputs with names

The inputs of a machine can have names too, after `in`. This one is called `Amp`. It has two inputs, a signal and a gate that opens it:

```c machine Amp
const drive = createParam(1, 20, 4);

out[0] = tanh(in.signal * drive) * smooth(in.gate, msToSamples(5));
```

The call sets them in braces, next to the [params](#setting-params) and in any order:

```c
const riff = useMachine('Riff');
const bass = useMachine('Pulse');
const amp = useMachine('Amp');

const { note, gate } = riff();
out[0] = amp({ signal: bass({ pitch: note }), gate, drive: 8 }) * 0.5;
```

An input takes any number, which can change with every sample. Unlike a param, it has no range and no knob, and is silent if the call does not set it. A machine can therefore get another input later without a change to the patches that use it.

Only braces in the call itself can set inputs. With `amp(riff())`, the gate of one would go into the gate of the other just because their names are equal, so that is an error. An input and a param of the same machine cannot have the same name, so one that [modulates](libs.md#modulate) a param needs a name of its own. The inputs have either names or numbers, not both, whatever the outputs have.

### Pairs

<!-- search: stereo, left, right, both sides, chain -->

An input or an output with a name can be a pair, for a stereo sound under a single name. An output is one if it is assigned a [list](#lists) of two, the left side and the right one. An input is one if an index follows it, as in `in.signal[0]`. This machine is called `Spread`, and has a pair as its input and as its output:

```c machine Spread
const width = createParam(0, 2, 1);

const mid = (in.signal[0] + in.signal[1]) * 0.5;
const side = (in.signal[0] - in.signal[1]) * 0.5 * width;
out.signal = [mid + side, mid - side];
```

Its call gives an object as with any name, whose `signal` is a list of two. So one machine goes into the next in the same way as with a single number:

```c
const spread = useMachine('Spread');
const wider = useMachine('Spread');

out = wider({ signal: spread({ signal: [in[0], in[1]] }).signal, width: 2 }).signal;
```

A single number given to a pair goes to both sides, as in `spread({ signal: in[0] })`. The other way around, a list given to an input for a single number is an error, because there is no telling which side is meant. Give it one of them, as in `signal[0]`, or the sum of both.

Without an index, `in.signal` is the whole list, for example to pass it to a function. That alone does not make it a pair, so if the code never needs one side, write out both, as in `[in.signal[0], in.signal[1]]`. An output is always assigned as a whole. `+=` and the like change both sides, each by its item of a list, or both by the same number. The outputs of `cv` can be pairs too.

### Several instances

Each `useMachine` is an instance of its own, with its own memory and its own params, and can only be called once. One that is never called makes no sound and has no params, and there is a warning. To play the same machine twice, declare two:

```c
const low = useMachine('Pulse');
const high = useMachine('Pulse');

out[0] = (low() + high()) * 0.3;
```

A machine can be called in a [branch](#running-only-one-side), and stands still while that does not run. A loop or a function cannot call one. If the code of a machine changes, so do all of the patches that use it.

### Machines as a statement

<!-- search: scope, call without a value, no outputs, display -->

A machine with a [scope](#scopes) can also be called without using what it gives, only to look at a signal. The standard machine [`Scope`](machines.md#scope) is made for that:

```c
const riff = useMachine('Riff');
const bass = useMachine('Pulse');
const scope = useMachine('Scope');

const { note, gate } = riff();
scope({ a: gate });
out[0] = bass({ pitch: note }) * smooth(gate, msToSamples(5));
```

Such a machine needs no outputs. Without a scope, also in the machines that it uses, the call would have no effect, and is an error.

### Machines that use other machines

A machine can use others in the same way. This one is called `Duo`:

```c machine Duo
const left = useMachine('Pulse');
const right = useMachine('Pulse');
const interval = createParam(0, 12, 7, { step: 1 });

out[0] = left({ pitch: 45 });
out[1] = right({ pitch: 45 + interval });
```

Its knobs have the names of all variables that lead to them. In this patch, they are `duo.left.decay`, `duo.right.decay` and `duo.interval`:

```c
const duo = useMachine('Duo');

const notes = duo();
out[0] = notes[0] * 0.5;
out[1] = notes[1] * 0.5;
```

A call only sets params of the machine itself, not of those that it uses. Machines cannot use each other in a circle. An error in one of them is shown at the `useMachine` of the patch, with the machines that lead there.

## Constant expressions

<!-- search: compile time -->

A constant expression consists only of numbers, `pi`, comparisons of [symbols](#symbols), operators, parentheses, calls of [functions](#built-in-functions) other than [`noise`](reference.md#noise), [counters of loops](#the-counter) and names declared with `const` whose own value is a constant expression. A member of an [object](#objects) and an item of a [list](#lists), if its index is constant, count by their own value, whatever the others are, and the length of a list is always constant. What a function is called with has to be constant too. [Your own functions](#your-own-functions) count as well, under [a few conditions](reference.md#fn). The compiler computes it once, with the same result as if the patch did.

One is required where a value has to be known before the patch starts: for channels, for the values that [`createParam`](reference.md#createparam) takes and for the initial value of a zbuf. Here, they give the channels names:

```c
const LEFT = 0;
const RIGHT = LEFT + 1;

// Plays the right channel of the input on both sides.
out[LEFT] = in[RIGHT];
out[LEFT + 1] = in[RIGHT];
```

Not constant are inputs, variables declared with `let`, [params](#params), what a [zbuf](#zbufs), a [delay](#delays), a [timer](#timers), a [table](#tables), a [matrix](#matrices) or a [curve](#drawn-curves) reads, [`samplerate`](reference.md#samplerate) and the [conversions](reference.md#time) with samples, which use it, and [`tempo`](reference.md#tempo) and [`beats`](reference.md#beats). Neither is a `const` that depends on an input, a param, a zbuf, a delay, a timer, a table, a matrix, a curve, `samplerate` or on a `let` variable, like `quiet` [above](#variables).

### Fixed values

The maximum of a [delay](#delays) and the number of items of a [table](#tables) do not have to be constant, only fixed once the patch starts. So they can also depend on the length of an [audio file](#audio-files), on [`samplerate`](reference.md#samplerate) and the [conversions](reference.md#time) with samples other than [`beatsToSamples`](#lengths-in-beats), directly or through a `const` that is computed from nothing else, such as `const time = msToSamples(300);`. Everything else that is not constant is not fixed either.

The compiler does not know the sample rate, so it cannot tell whether such a delay or table is too long. That shows when the patch [starts](app.md#errors-and-warnings).

## What takes time

<!-- search: CPU, performance, speed, slow, fast, expensive, cheap, optimize, load, block -->

A patch has to compute each sample before the next one is due. Most patches need only a small part of that time, so it is best to write down what is easy to read first. If a patch gets too slow, it helps to know what takes the time:

- Adding, multiplying and comparing are cheap. [`sin`](reference.md#sin), [`exp`](reference.md#exp), [`log`](reference.md#log) and [`tanh`](reference.md#tanh) take many times as long, and [`pow`](reference.md#pow) about as long as three or four of these, or as one if its first value is constant.
- A [loop](#loops) and an [`oversample`](#oversampling) multiply the time of what they repeat.
- [`spectral`](#spectrum) takes about as long as a few hundred additions per sample, hardly more with a larger `size`. Its function runs about twice per sample, so what it computes counts twice.
- An [`if`](#running-only-one-side) skips the side that does not run, while `?` and `:` always compute both.
- What only depends on [params](#params) and [`tempo`](reference.md#tempo) is computed once for a whole block of samples, not in every sample. So it takes almost no time, wherever it stands in the patch.

Here, `pow` is computed once per block, and `tanh` in every sample:

```c
const drive = createParam(0, 1, 0.5);
out[0] = tanh(in[0] * pow(30, drive)) * 0.3;
```

With `smooth(drive, msToSamples(20))` instead of `drive`, the value would change from sample to sample, and `pow` would be computed in each. It is faster to smooth the result, as in `smooth(pow(30, drive), msToSamples(20))`.
