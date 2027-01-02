# Reference

Every name that is part of the language. None of them can be declared as a variable. The page about the [language](language.md) explains how they work together. From the editor, a [shortcut](app.md#looking-up-a-name) leads to the entry of a name.

All of the [functions](language.md#built-in-functions) except for [`curve`](#curve) can also be [passed to other functions](language.md#functions-as-values), by their name without parentheses.

## Channels

### `in`

<!-- search: input, channel, left, right, stereo -->

`in[channel]` or `in.name`

The current sample of an input channel. `in[0]` is the left channel and `in[1]` the right one.

```c
// Both channels of the input, mixed to mono.
out[0] = (in[0] + in[1]) * 0.5;
```

- The channel is a [constant expression](language.md#constant-expressions) that gives a whole number from 0 to 31.
- It can only be read, not assigned.
- With a name instead of a number, as in `in.signal`, the call of a machine [sets it in braces](language.md#inputs-with-names). A patch or a machine uses either names or numbers for all of its inputs. The names are channels in the order in which they first appear in the code, also in a branch that does not run, and there can be up to 32. A [param](#createparam) cannot have the same name.
- An input with a name is a [pair](language.md#pairs) if an index of 0 or 1 follows it anywhere in the code, as in `in.signal[0]`. `in.signal` is then a [list](language.md#lists) of its two sides, and counts as two channels.
- Where a patch or a machine plays by itself, the input is stereo, so channels from `in[2]` on are silent. With names, only the first one in the code gets the input, and the others are silent. If the first one is called `gate`, `clock`, `reset` or `end`, or `gate` with more behind it, as in `gateA`, it is silent too, because it is no sound. A pair gets both sides, or a mono sound on both, and a single input gets the left one. The built-in [test source](app.md#test-source) plays the same signal on `in[0]` and `in[1]`, unless it is a stereo [audio file](app.md#audio-files).

### `out`

<!-- search: output, channel, left, right, stereo -->

`out[channel] = value;`, `out = value;` or `out.name = value;`

Sets the current sample of an output channel.

```c
// The input on the left, and the same at half its level on the right.
out[0] = in[0];
out[1] = in[0] * 0.5;
```

- The channel is a [constant expression](language.md#constant-expressions) that gives a whole number from 0 to 31.
- Without a channel, `out` takes a [list](language.md#lists) with an item for each channel, from the first one on, or a number for all of them. If nothing else in the code needs more, a number alone gives a single channel. After a number, no more channels can be added, so start with a list if one follows, as in `out = [0, 0];`.
- It can be assigned more than once, and the last value is the one you hear.
- It cannot be read, only [changed](language.md#changing-a-value) with `+=` and the like.
- If `out[0]` is the only output, it plays on both sides. Otherwise `out[0]` plays on the left and `out[1]` on the right, and the others are not heard. With names, these are the first two channels in the code, so a [pair](language.md#pairs) that comes first plays on both sides as it should.
- An output that is never assigned is silent if the patch uses a higher one.
- With a name instead of a number, as in `out.dry`, it becomes a [member](language.md#outputs-with-names) of what the call of a machine gives. A patch or a machine uses either names or numbers for all of its outputs. The names are channels in the order in which they first appear in the code, also in a branch that does not run, and there can be up to 32.
- With a name, it can take a list of two instead of a number, as in `out.signal = [left, right];`, and is a [pair](language.md#pairs) then, which counts as two channels. It is assigned as a whole, and a number goes to both sides. A list in brackets shows that it is one, and otherwise its first value does. So start with `out.signal = [0, 0];` and not with `0` if a list from a variable or a call follows.
- Full scale is the range from `-1` to `1`. Beyond it, the output is [protected](app.md#loud-output).

### `cv`

<!-- search: output, control, voltage, signal, gate, note, trigger, modulation, silent -->

`cv.name = value;`

Sets the current sample of a silent output. It is for what one machine gives to another and is not sound, such as a note number or a gate, and never goes to the speakers.

```c
// An envelope for other patches to use, and a tone that can be heard.
const level = exp(-3 * fract(beats));
cv.level = level;
out.tone = sin(2 * pi * fract(beats * 110)) * level * 0.5;
```

- It always has a name, which becomes a [member](language.md#outputs-with-names) of what the call of a machine gives, in the same object as the outputs of [`out`](#out).
- Next to it, the outputs of `out` need names too. A name can only be in one of the two, and there can be up to 32 outputs in all.
- Otherwise it works like `out`: it can be a [pair](language.md#pairs), the last value counts, `+=` and the like change it, and it cannot be read.
- It does not count for what plays on which side, and cannot [mute](app.md#loud-output) the output. A patch that only has outputs of `cv` is silent by itself, and the page says so.

## Creators

<!-- search: params and memory -->

Names that start with `create` stand for what happens once, when the patch starts, and not on every sample. They can only be the whole value of a `const` or `let`, not a part of an expression. What they create cannot be assigned again, not even if it is declared with `let`.

### `createParam`

<!-- search: parameter, slider, control, dropdown, choices, options, mid, step, toggle, switch, on, off, randomize -->

`createParam(minimum, maximum, default, { mid, step, randomize })` or `createParam({ choices, default, randomize })`

Creates a [param](language.md#params), a value with a knob or a menu. It can be changed from outside while the patch plays.

```c
const gain = createParam(0, 1, 0.5);
out[0] = in[0] * gain;
```

- The param takes the name of the variable. It reads as a number, unless it has `choices`.
- It has to be created outside of [functions](language.md#what-a-function-can-use), [loops](language.md#loops) and the branches of an [`if`](#if), which can all read it.
- It starts at the default and never leaves its range: a value below the minimum becomes the minimum, and one above the maximum becomes the maximum.
- All values have to be finite [constant expressions](language.md#constant-expressions). The minimum has to be less than the maximum, and the default has to lie within the range.
- What is in braces after the numbers are [options](language.md#options), which can be left out:
  - `mid` is the value in the [middle of the knob's travel](language.md#the-travel-of-a-knob). It has to lie between the minimum and the maximum, and be neither of them. Without it, the knob is linear.
  - `step` is the distance between the values that the param can have, counted from the minimum: with a minimum of 1 and a step of 2 they are 1, 3, 5 and so on. Any other value becomes [the nearest of them](language.md#steps). It has to be above 0, and the maximum and the default have to fall on a step. A range from 0 to 1 with a step of 1 makes a [toggle](language.md#toggles).
- Without the numbers, the braces contain the names that the param [chooses from](language.md#choices):
  - `choices` is a [list](language.md#lists) of at least two different [symbols](language.md#symbols), such as `['sine', 'saw']`.
  - `default` is the one that it starts with. Without it, that is the first one.
- `randomize` goes with both. With 0, [Randomize](language.md#params-that-randomize-leaves-alone) leaves the param alone until its toggle on the module is turned on. With 1, the toggle is on from the start, as without this option. It changes nothing in the sound of the patch.

### `createButton`

<!-- search: push, press, hold, momentary, trigger, gate, play, control -->

`createButton()`

Creates a [button](language.md#buttons), which gives 1 while it is held. Otherwise, it gives 0.

```c
const play = createButton();
out[0] = in[0] * smooth(play, msToSamples(10));
```

- The button takes the name of the variable. It reads as a number, and cannot be assigned.
- Like a [param](#createparam), it has to be created outside of [functions](language.md#what-a-function-can-use), [loops](language.md#loops) and the branches of an [`if`](#if), which can all read it.
- A press is never missed: the button gives 1 for at least 128 samples, however short the press is, and 0 for at least as many before the next one.
- It is released when the patch starts, also if it was held in the version before.

### `createZbuf`

<!-- search: read, write, unit delay, z-1, history, state, feedback, static -->

`createZbuf()` or `createZbuf(initial)`

Creates a [zbuf](language.md#zbufs), one sample of memory. It keeps a value from each sample to the next.

```c
// Delays the input by one sample.
const z = createZbuf();
out[0] = z.read();
z.write(in[0]);
```

- `z.read()` is a value. It gives what was written on the previous sample, even after a `write`. It can be used as often as needed.
- `z.write(value);` is a statement. It stores a value for the next sample. Only one statement can write a zbuf in the same sample. So different branches of the same [`if`](#if) can each have one, but not [several passes](language.md#memory-of-a-pass) of a loop. If none runs, the zbuf [keeps its value](language.md#memory-and-branches).
- The initial value is what `read` gives until the first written one arrives. It is 0 if left out, and has to be a finite [constant expression](language.md#constant-expressions).
- The zbuf goes back to its initial value when a changed patch is compiled, except in a [machine that plays on](app.md#memory-after-a-change), and when the [sound comes back](app.md#loud-output) with the Unmute button.
- It is not a number itself, so `z` without `.read()` is an error, except to [pass it to a function](language.md#memory-as-an-argument).
- `read` and `write` are not taken by the language and can still be names of variables.
- Any value between `-1e-30` and `1e-30` is stored as 0, which also goes for the initial value. That is far too quiet to hear, but [matters for speed](language.md#tiny-values). Infinities and NaN are stored as they are.

### `createZbufs`

<!-- search: read, write, list, array, several, length -->

`createZbufs(count)` or `createZbufs(initials)`

Creates a [list of zbufs](language.md#lists-of-zbufs-and-delays). It is for loops whose passes need each other's memory.

```c
// Delays the input by four samples, from one zbuf to the next.
const zs = createZbufs(4);
zs[0].write(in[0]);
for (let i = 1; i < zs.length; i++) zs[i].write(zs[i - 1].read());
out[0] = zs[3].read();
```

- `count` is a whole number from 1 to 1000, and a [constant expression](language.md#constant-expressions). All of the zbufs start at 0 then.
- `initials` is a [list](language.md#lists) of at least one initial value, such as `[1, 0, 0]`. There is one zbuf for each.
- `zs[0]` is the first zbuf, and works like one from [`createZbuf`](#createzbuf). Only one statement can write each of them in the same sample. The index is a [constant expression](language.md#constant-expressions).
- `zs.length` is the number of zbufs.
- `for (const z of zs)` goes through them in a [loop](#for).
- The list and its zbufs can be [passed to a function](language.md#memory-as-an-argument). They are not values, so they cannot be returned by one, be a member of an object or get another name with `const`.

### `createDelay`

<!-- search: read, write, delay line, buffer, echo, ring buffer, tap -->

`createDelay(maximum)`

Creates a [delay](language.md#delays), a memory of many samples. It keeps the latest values.

```c
// Plays the input on the left, and 500 samples later on the right.
const late = createDelay(500);
late.write(in[0]);
out[0] = in[0];
out[1] = late.read(500);
```

- `late.read(time)` is a value. It gives what was written `time` samples ago, or 0 if that was before the patch started or if nothing was written then. It can be used as often as needed, with the same or with different times.
- The time can be different for every sample. It is limited to the range from 1 to the maximum. If it is NaN, so is the result.
- A time between two samples gives a value between theirs, on a straight line as with [`lerp`](#lerp): `late.read(1.5)` is the average of `late.read(1)` and `late.read(2)`. At a whole number, the result is exactly what was written.
- `late.write(value);` is a statement. It stores the value of the current sample, which no `read` gives before the next sample. Only one statement can write a delay in the same sample, as with a [zbuf](#createzbuf). Created in a branch of an [`if`](#if), it [counts only the samples](language.md#memory-and-branches) in which that runs.
- `late.length` is the maximum, in samples, so `late.read(late.length)` gives the oldest value that the delay keeps. Like the maximum, it is a [constant expression](language.md#constant-expressions) or [fixed](language.md#fixed-values). A zbuf or a timer has no `length`.
- The maximum has to be [fixed](language.md#fixed-values) once the patch starts. It can be a fraction, and goes from 1 to 10000000, which is about 3.5 minutes at 48000 Hz. That is also the limit for all delays of a patch together. In the function of a [`spectral`](#spectral), a delay counts once for each bin.
- The delay is emptied whenever a [zbuf](#createzbuf) goes back to its initial value. What is said there about names and about tiny values, infinities and NaN goes for delays as well.
- It is not a number itself, so `late` without `.read(time)` or `.length` is an error, except to [pass it to a function](language.md#memory-as-an-argument).

### `createDelays`

<!-- search: read, write, list, array, several, length, network -->

`createDelays(maximums)`

Creates a [list of delays](language.md#lists-of-zbufs-and-delays). It is for loops whose passes need each other's memory.

```c
// Plays the input after three different times.
const lines = createDelays([3000, 7000, 12000]);
for (const line of lines) {
  line.write(in[0]);
  out[0] += line.read(line.length) / lines.length;
}
```

- `maximums` is a [list](language.md#lists) with at least one item. There is one delay for each, with that maximum, for which the rules of [`createDelay`](#createdelay) apply.
- `lines[0]` is the first delay. Everything that [`createZbufs`](#createzbufs) says about its zbufs and their list goes for delays as well.
- `lines.length` is the number of delays, and `lines[0].length` the maximum of the first one, in samples.

### `createTimer`

<!-- search: read, restart, trigger, clock, counter, time -->

`createTimer()`

Creates a [timer](language.md#timers), the time since a trigger. It counts the samples since its last [trigger](language.md#triggers).

```c
// Lets the input through for 100 ms, once per second.
const timer = createTimer();
timer.restart(timer.read() >= secToSamples(1) - 1);
out[0] = in[0] * (timer.read() < msToSamples(100));
```

- `timer.read()` is a value. It gives 0 on the sample after a trigger, 1 on the next one, and so on. It can be used as often as needed.
- Before the first trigger, it gives an infinity, which stands for "never". `timer.read() < 100` therefore does not hold yet, while `timer.read() >= 100` does.
- `timer.restart(condition);` is a statement. It triggers on a sample where the condition holds, if it did not hold on the one before. Each timer can have one such statement in the same sample only, as with the `write` of a [zbuf](#createzbuf).
- Before the first sample, the condition counts as not holding. One that holds from the start triggers at once.
- The condition is computed where the statement stands, but `read` gives the same value before and after it.
- The timer waits for its first trigger again whenever a [zbuf](#createzbuf) goes back to its initial value.
- It is not a number itself, so `timer` without `.read()` is an error, except to [pass it to a function](language.md#memory-as-an-argument). `restart` is not taken by the language either, like [`read` and `write`](#createzbuf).

### `createTable`

<!-- search: read, write, array, buffer, looper, sampler, record, sequencer, wavetable, granular, lookup, length, ends, wrap, clamp -->

`createTable(count, fill, { ends })` or `createTable(items, { ends })`

Creates a [table](language.md#tables), a row of values to read and write. Its positions can change while the patch plays.

```c
// Records the last second of the input, and plays it backwards on the right.
const tape = createTable(secToSamples(1));
const time = createZbuf();
time.write(time.read() + 1);
tape.write(time.read(), in[0]);
out[0] = in[0];
out[1] = tape.read(-time.read());
```

- `tape.read(position)` is a value. It gives the item at that position, with 0 for the first one. Between two items it gives a value between theirs, on a straight line as with [`lerp`](#lerp). At a whole number, it is exactly that of the item.
- `tape.write(position, value);` is a statement. It stores the value in the item at the position, or at the next whole number below. This takes effect [at once](language.md#writing-at-once), so a `read` further down already gives it. Unlike with a [zbuf](#createzbuf), there can be any number of such statements.
- `tape.length` is the number of items. It is a [constant expression](language.md#constant-expressions) or [fixed](language.md#fixed-values), like `count`.
- `count` is the number of items, which has to be [fixed](language.md#fixed-values) once the patch starts. A fraction is rounded up. It goes from 1 to 10000000, about 3.5 minutes at 48000 Hz, which is also the limit for all tables of a patch together. [Delays](#createdelay) have a limit of their own.
- `fill` is a function that [computes each item](language.md#computed-tables) from its position. Without it, all items start at 0. With it, `count` has to be a constant expression, and so does what the function gives for each position, apart from the `let` variables in it. The compiler reports an error if there is too much to compute. A wave of 2048 items with 16 harmonics is still fine.
- `items` is a [list](language.md#lists) with at least one value, in the place of both. Each has to be a finite constant expression.
- `ends` is an [option](language.md#options), which tells what a position [past the ends](language.md#positions) stands for:
  - `'wrap'` goes on at the other end. For a table of 8 items, 8 stands for 0 and -1 for 7, and 7.5 lies between the last and the first item. This is the default.
  - `'clamp'` stops at the first or the last item.
- NaN as a position stands for 0. So does an infinity if the ends wrap.
- The table goes back to what it started with whenever a [zbuf](#createzbuf) goes back to its initial value. Nothing that was written is saved with the patch.
- What is said about [zbufs](#createzbuf) and tiny values, infinities and NaN goes for tables as well. So does what is said there about names.
- It is not a [list](language.md#lists): an item is read with `tape.read(3)`, not with `tape[3]`. [`makeList`](#makelist) makes a list of its items. Like a zbuf, it can be [passed to a function](language.md#memory-as-an-argument).

### `createTables`

<!-- search: read, write, list, array, several, wavetable, bank, morph, pattern, switch, pick, index, length, ends, wrap, clamp -->

`createTables(count, length, fill, { ends })`, `createTables(names, length, fill, { ends })` or `createTables(lists, { ends })`

Creates a [list of tables](language.md#lists-of-tables). An index can pick another one while the patch plays.

```c
// Two patterns of four levels. The second one plays every other time.
const patterns = createTables([[1, 0.2, 0.5, 0.2], [1, 0.6, 0, 0.8]]);
const time = createZbuf();
time.write(time.read() + hzToPhase(8));
const step = floor(time.read());
out[0] = in[0] * patterns[step / 4].read(step);
```

- `count` is the number of tables, a whole number from 1 to 1000 and a [constant expression](language.md#constant-expressions).
- `names` is a [list](language.md#lists) of names in quotes in the place of the number, as in `['soft', 'hard']`. They have to be different.
- `length` is the number of items in each table, with the same rules as the `count` of [`createTable`](#createtable). The limit for all tables of a patch together counts the items of each.
- `fill` is a function that [computes each item](language.md#computed-tables) from the number of the table and the position, both counted from 0. With names, it gets the name instead of the number. Without it, all items start at 0. How much the compiler can compute is limited for the whole patch, so eight waves can have fewer harmonics or items than a single one.
- `lists` is a [list](language.md#lists) in the place of all three, with a list of items for each table. These all need the same number of items, at least one.
- `ends` is the same [option](language.md#options) as for a [table](#createtable), and goes for all of them.
- `patterns[0]` is the first table, and works like one from [`createTable`](#createtable), with `read`, `write` and `length`.
- The index can change while the patch plays, with the same rules as for a [list of values](language.md#picking-by-number): it rounds down, goes round past the ends, and NaN or an infinity stands for the first table. A param as the index has to stay within the list.
- With names, the index is one of them, as in `waves['soft']`, a param with [choices](language.md#choices) or another [symbol that changes](language.md#symbols-that-change). All that it can be have to be names of tables. A number is an error then.
- It switches at once, which can click. To blend two tables, [read both](language.md#lists-of-tables).
- `patterns.length` is the number of tables, and `for (const pattern of patterns)` goes through them in a [loop](#for).
- The list and its tables can be [passed to a function](language.md#memory-as-an-argument). They are not values, so they cannot be returned by one, be a member of an object or get another name with `const`.

### `createAudioFile`

<!-- search: sample, sampler, sound file, wav, mp3, flac, load, import, one-shot, loop, break, player, read, length, ends, wrap, clamp, buffer -->

`createAudioFile({ ends })`

Creates two tables with an [audio file](language.md#audio-files). They are its left and right side, and the file is picked on the page.

```c
// Repeats the file, at the speed of the knob.
const loop = createAudioFile();
const speed = createParam(-2, 2, 1);
const position = createZbuf();
position.write(wrap(position.read() + speed, 0, loop[0].length));
out[0] = loop[0].read(position.read());
out[1] = loop[1].read(position.read());
```

- `loop[0]` is the left side and `loop[1]` the right one. Both have the same length, and are the same for a mono file. Of a file with more channels, only the first two count. The index can change while the patch plays, as with [`createTables`](#createtables).
- `loop[0].read(position)` is a value. It does the same as for a [table](#createtable), also between two samples. The file is converted to the [sample rate](#samplerate) first, so it has one item for each sample.
- `loop[0].length` is the number of samples of a side. It is [fixed](language.md#fixed-values), and at least 1.
- There is no `write`. A function that writes to its argument cannot be given one of the tables either.
- `loop.show(position)` is a statement that marks a position, in samples, with a line in the waveform on the page. It has no effect on the sound. Outside of the file, as at -1, there is no line. Only one statement can do this, and not in a function.
- `ends` is an [option](language.md#options), and tells what a position [past the ends](language.md#positions) stands for, as for a [table](#createtable): `'wrap'`, which is the default, or `'clamp'`.
- Without a file, each side has a single item, which is 0.
- The files of a patch can have 60000000 samples together, both sides counted, which is about 10 minutes at 48000 Hz. The same file counts only once. They do not count towards the limit for tables.
- With another file, the patch starts over, but its [machines](language.md#machines) play on.
- It takes the name of the variable, and has to be created where a [param](#createparam) can be: outside of functions, loops and branches, and not in a [lib](language.md#libs). A function only reads it as an [argument](language.md#memory-as-an-argument), either both sides or one of them. In a machine, only the page can pick the file, not the call.

### `createAudioFiles`

<!-- search: samples, sample bank, kit, drum kit, sampler, multisample, several files, list of files, pick, switch, playlist, load, read, length, show, playhead, ends, wrap, clamp -->

`createAudioFiles(count, { ends })`

Creates a list of [audio files](#createaudiofile). They are picked in a single control on the page, in any order.

```c
// Plays another file on each beat.
const kit = createAudioFiles(16);
const timer = createTimer();
timer.restart(fract(beats) < 0.5);
const which = floor(beats);
const position = timer.read();
const isOver = position >= kit[which][0].length;
kit.show(which, isOver ? -1 : position);
for (const side of [0, 1]) out[side] = isOver ? 0 : kit[which][side].read(position);
```

- `count` is how many files there can be, from 1 to 64. It has to be known while compiling.
- `kit[which]` is one of the files, and `kit[which][0]` and `kit[which][1]` are its sides, with `read` and `length` as for [`createAudioFile`](#createaudiofile). The index can change at any time, also in the middle of a sound.
- `kit.length` is the number of files that are picked, and at least 1. It is [fixed](language.md#fixed-values). An index goes round within these, so after the last file comes the first one again. One that is missing on this computer still counts, and is silent.
- `kit[which][0].length` belongs to that file, so it changes with the index.
- `kit.show(which, position)` is a statement that marks which file plays, and a position in it, in samples. Outside of the file, as at -1, nothing is marked.
- A [loop](#for) can go through the sides of a file, but not through the list, because its length is not known while compiling.
- `ends`, the limit for all files together and where it can be created are as for [`createAudioFile`](#createaudiofile).

### `createParamTable`

<!-- search: sliders, multislider, param, knobs, draw, sequencer, steps, curve, read, show, playhead, current step, length, mid, step, ends, wrap, clamp, toggles, pattern -->

`createParamTable(count, minimum, maximum, default, { mid, step, randomize, ends })`

Creates a [table set by sliders](language.md#sliders). They can be changed while the patch plays, and the patch only reads them.

```c
// A wave to draw with 16 sliders. It is silent at first.
const shape = createParamTable(16, -1, 1, 0);
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(110)));
out[0] = shape.read(phase.read() * shape.length) * 0.3;
```

- `shape.read(position)` is a value. It does the same as for a [table](#createtable), also between two items.
- `shape.show(position)` is a statement that [marks the slider](language.md#sliders) at a position on the page, and changes nothing in the sound. It marks the one that `read` starts from there, also past the ends, and none if the position is infinite or not a number. There can be one for each table. In a [branch](language.md#memory-and-branches) that does not run, the mark stays where it is.
- `shape.length` is the number of sliders, a [constant expression](language.md#constant-expressions).
- There is no `write`. A function that writes to its argument cannot be given a param table either.
- `count` is the number of sliders, a whole number from 1 to 64. There can be any number of such tables.
- `minimum` and `maximum` are the same for all of the sliders. What is said about [params](#createparam) goes for them and the default too.
- `default` is a number for all of the sliders, or a [list](language.md#lists) with one for each. The list has to have as many items as there are sliders.
- `mid`, `step` and `randomize` are [options](language.md#options) that do the same as for a [param](#createparam). `randomize` goes for the whole row.
- `ends` is an option too, and tells what a position [past the ends](language.md#positions) stands for, as for a [table](#createtable): `'wrap'`, which is the default, or `'clamp'`.
- It takes the name of the variable, and has to be created where a [param](#createparam) can be: outside of functions, loops and branches. A function only reads it as an [argument](language.md#memory-as-an-argument).

### `createParamMatrix`

<!-- search: matrix, mixer, routing, route, sends, amounts, modulation matrix, patchbay, params, read, rows, columns, grid, mid, step, toggles, pattern, drums -->

`createParamMatrix(rows, columns, minimum, maximum, default, { mid, step, randomize })`

Creates a [matrix](language.md#matrices) to mix signals. It has an amount for each pair of a signal and a destination. They can be changed while the patch plays, and the patch only reads them.

```c
// The input and a distorted copy of it, each at its own level on both sides.
const amounts = createParamMatrix(['dry', 'drive'], ['left', 'right'], 0, 1, [[0.5, 0], [0, 0.2]]);
const { left, right } = amounts.mix({ dry: in[0], drive: tanh(in[0] * 4) }, msToSamples(20));
out[0] = left;
out[1] = right;
```

- `rows` are the signals, and `columns` are where they go. Each is a [list](language.md#lists) of names in quotes, which have to be different and possible as the names of [members](language.md#objects), or a whole number. There can be from 1 to 16 rows and as many columns.
- `amounts.mix(signals, time)` is a value. It takes an [object](language.md#objects) with a signal for each row, and gives one with a member for each column: the sum of all signals, each times its amount for that column. If the rows are a number, it takes a list instead, and if the columns are one, it gives a list.
- `time` can be left out, and then a changed amount applies at once. With it, each amount follows as with [`smooth(..., time)`](#smooth), while the signals stay as they are. It has to be [fixed](language.md#fixed-values), and each `mix` with a time has memory of its own.
- A signal with an amount of 0 is left out, so there it does not matter if it is NaN or infinite. With a time, this is once the amount has got to 0.
- The signals can be [objects or lists of the same shape](language.md#picking-objects-and-lists), such as stereo signals.
- `amounts.read(row, column)` is a value too. It gives a single amount, as in `amounts.read('dry', 'left')`, or `amounts.read(0, 1)` with numbers, which count from 0. In the place of a name can stand a param with [choices](language.md#choices) or another [symbol that changes](language.md#symbols-that-change), if all of them are names there, and a number that changes follows the rules for the [index of a list](language.md#picking-by-number).
- `minimum` and `maximum` are the same for all of the amounts. What is said about [params](#createparam) goes for them and the default too.
- `default` is a number for all of the amounts, or a list with a list for each row, which has a number for each column.
- `mid`, `step` and `randomize` are [options](language.md#options) that do the same as for a [param](#createparam). `randomize` goes for the whole matrix.
- There is no `write` and no `length`. [`makeList(amounts)`](#makelist) gives all of the amounts as a list of rows, also for a matrix with names.
- It takes the name of the variable, and has to be created where a [param](#createparam) can be: outside of functions, loops and branches. A function only uses it as an [argument](language.md#memory-as-an-argument).

### `createParamCurve`

<!-- search: curve, breakpoints, points, envelope, function, draw, shape, lfo, waveshaper, automation, params, read, show, playhead, marker, bend, jump -->

`createParamCurve(minimum, maximum, points, { marks })`

Creates a [curve](language.md#drawn-curves) to draw. Its points can be [changed on the page](app.md#curves) while the patch plays, and the patch only reads the curve.

```c
// Opens within a fiftieth of a beat and closes until its end, on every beat.
const shape = createParamCurve(0, 1, [[0, 0], [0.02, 1], [1, 0, 4]]);
out[0] = in[0] * shape.read(fract(beats));
```

- `shape.read(position)` is a value: the height of the curve at a position from 0 to 1. Below 0, it is that of the first point, and above 1 that of the last one, also if the position is an infinity. If it is NaN, so is the result, which [mutes the sound](app.md#loud-output) if it reaches an output.
- `shape.show(position)` is a statement that [marks a position](language.md#drawn-curves) on the curve on the page, and changes nothing in the sound. It marks none if the position is below 0, not a number, or 1 and above, where the curve is over. There can be one for each curve. In a [branch](language.md#memory-and-branches) that does not run, the mark stays where it is.
- `minimum` and `maximum` are the range of the heights. The minimum has to be less than the maximum, and both have to be [constant](language.md#constant-expressions), like all numbers of the points.
- `points` is the default, a [list](language.md#lists) with 2 to 16 points. Each is a list with its position and its height, as in `[0.02, 1]`. They have to be in the order of their positions. The first one is always at 0, and the last one at 1.
- A third number bends the segment that leads to the point, from the one before. It is the amount of a [`curve`](#curve), from -700 to 700: with a positive one, the segment is fast at first, with a negative one slow, and without one, it is a straight line. The first point cannot have one, because no segment leads to it.
- Two points at the same position make a jump. At the position itself, the curve already has the height of the second one.
- However many points there are, only the segment at the position is computed. One with a bend takes longer than a straight one.
- `marks` is a list of [params](#createparam) whose values are positions in the curve, such as `[loopStart, loopEnd]`. The page [shows them](app.md#curves) as lines on the curve, and the sound stays the same. They have to be created above the curve, with a range within 0 to 1, and nothing can be computed from them there. It can be left out.
- There is no `write` and no `length`. The points cannot be read either, only the curve.
- It takes the name of the variable, and has to be created where a [param](#createparam) can be: outside of functions, loops and branches. A function only reads it as an [argument](language.md#memory-as-an-argument).

### `createScope`

<!-- search: scope, oscilloscope, display, view, monitor, debug, probe, waveform, signal, show, plot, graph, meter, write, spectrum, spectrogram, FFT, analyzer -->

`createScope({ seconds, min, max, show })`

Creates a [scope](language.md#scopes) on the page. It [shows](app.md#scopes) one or two signals from inside of the patch, and never changes the sound.

```c
// A slow wave and what it does to the input.
const view = createScope({ seconds: 2, min: -1, max: 1 });
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(1)));
const level = phase.read();
view.write(level, in[0] * level);
out[0] = in[0] * level;
```

- `view.write(a)` or `view.write(a, b)` is a statement that shows one signal or two. At fast times, the first one decides where the picture starts. Like a [zbuf](#createzbuf), a scope can only be written by one statement in the same sample.
- `seconds` is the time that it covers at first, from 0.02 to 10. Without it, this is 0.05.
- `min` and `max` are the range at first. They need each other, and the minimum has to be less than the maximum. Without them, the range follows the signals.
- `show` is how the page shows the signals at first: as a `'wave'`, which is the default, a `'spectrum'` or a `'spectrogram'`, as in `createScope({ show: 'spectrum' })`. The range is only for the wave, and the time for the wave and the spectrogram, which covers at least 1 second.
- All of these are [options](language.md#options), and have to be [constant](language.md#constant-expressions). The page can set another view, time and range, which are then saved with the patch.
- In a [branch](language.md#memory-and-branches) that does not run, it goes on with the last value, and before the first one with 0. In [`oversample`](#oversample), it shows the last step of each sample.
- There is no `read` and no `length`, so nothing in the patch can depend on it.
- A patch can have up to 32, those of its machines included.
- It takes the name of the variable, and has to be created where a [param](#createparam) can be: outside of functions, loops and branches, and not in a [lib](language.md#libs). A function can write one that it gets as an [argument](language.md#memory-as-an-argument).

## Keywords

### `let`

<!-- search: var, variable, int, float, double -->

`let name = value;` or `let { member, ... } = object;`

Declares a [variable](language.md#variables) that can be assigned again.

```c
let level = in[0] * 0.5;
level += in[1] * 0.5;
out[0] = level;
```

- The value is required.
- Names in braces stand for [members of an object](language.md#objects).
- It is never a [constant expression](language.md#constant-expressions), not even if it is assigned only once.

### `const`

<!-- search: variable, constant, final, define -->

`const name = value;` or `const { member, ... } = object;`

Declares a [variable](language.md#variables) that cannot be assigned again.

```c
const gain = 0.5;
out[0] = in[0] * gain;
```

- The value is required. It can be different for every sample, as in `const quiet = in[0] * 0.5;`.
- Unlike with `let`, the value can also be an [object](language.md#objects), a [symbol](language.md#symbols), also one that [changes](language.md#symbols-that-change), a [function](language.md#functions-as-values) or a [list](language.md#lists). Names in braces stand for the members of an object.
- It is a [constant expression](language.md#constant-expressions) if its value is one.

### `fn`

<!-- search: function, def, func, method, lambda, arrow, =>, procedure -->

`fn name(argument, ...) { statements }` or `fn name(argument, ..., { option, option = default, ... }) { statements }`

`fn name(argument, ...) => value;`

`fn(argument, ...) { statements }` or `fn(argument, ...) => value`, as a value

Declares a [function](language.md#your-own-functions). It computes a value from its arguments, or writes to memory that it is given.

```c
// Rounds off the peaks of both channels, the right one more.
fn saturate(x, drive) {
  const loud = x * drive;
  return tanh(loud) * 0.5;
}

out[0] = saturate(in[0], 2);
out[1] = saturate(in[1], 8);
```

- It is called like a built-in function, with a value for every argument, and an object for [options](language.md#options) in braces. There can be any number of arguments, also none, as in `fn name() { ... }`.
- The statements in the braces have to end with [`return`](#return) and a value, whatever the conditions in them are. If none of them returns a value, the function gives none, and a call is a statement: `record(tape, in[0]);`.
- A function that gives a value can be called as a statement if it writes to a zbuf, a delay, a timer or a table that it is given.
- It has to be declared above the statements that call it, and only once. No variable of the patch can have the same name.
- `=> value` is short for `{ return value; }`, for functions that need no other statements. A `write`, a `restart` or a call of a function that gives no value can also follow the arrow, and is then a statement: `fn put(t, x) => t.write(0, x);` is short for `fn put(t, x) { t.write(0, x); }`. Braces after the arrow are those of an [object](language.md#objects).
- The arguments are numbers, [objects](language.md#objects-as-arguments), [symbols](language.md#symbols), [functions](language.md#functions-as-values), [lists](language.md#lists), or [zbufs, delays, timers, tables, matrices and curves](language.md#memory-as-an-argument). They can be used like variables declared with [`const`](#const), so they cannot be assigned. Each is computed once per sample, however often the function uses it, and in the order of the call.
- A call with constant or [fixed](language.md#fixed-values) values is constant or fixed itself, unless the result depends on a `let` variable of the function or on what a zbuf, a delay, a timer, a table, a matrix or a curve reads. If it has a `return` in an [`if`](#if), this needs a condition that is constant.
- Without a name, it is a value that can be [passed on](language.md#functions-without-a-name), and the statement that it is a part of ends with a semicolon as usual. Within a function, this is the only kind of `fn` there can be. To give it a name there, use `const`, as in `const double = fn(x) => x * 2;`.

### `return`

`return value;`

`return;`

Ends a [function](#fn), with its value if it gives one. The value goes to where the function was called.

```c
fn middle(a, b) {
  return (a + b) * 0.5;
}

out[0] = middle(in[0], in[1]);
```

- Nothing can follow it in the same braces.
- It can also stand in an [`if`](#if), and then [ends the function early](language.md#returning-early). Every way through a function that gives a value has to end with one.
- If the condition of that `if` is not a [constant expression](language.md#constant-expressions), each `return` of the function can only give a number. To return one of several symbols, choose between them in a single one, as in `return x > 0 ? 'a' : 'b';`.
- A [loop](#for) cannot contain it.
- The value is a number, an [object](language.md#objects) or a [list](language.md#lists) with several values, a [symbol](language.md#symbols) or a [function](language.md#functions-that-make-functions). A function cannot return a zbuf, a delay, a timer, a table, a matrix or a curve, only what it reads.
- Without a value, it ends a function that [gives none](language.md#memory-as-an-argument). The same function cannot have both.

### `if`

<!-- search: condition, branch, switch, case, then, when, bypass -->

`if (condition) { statements }`

Runs statements only if a [condition](language.md#conditions) holds. [`else`](#else) can follow.

```c
// Mutes the input while the knob is at 0.
const isOn = createParam(0, 1, 1, { step: 1 });
if (isOn) out[0] = in[0];
```

- A single statement needs no braces.
- The condition is any number. 0 and `-0` do not hold, and everything else does.
- While the condition does not hold, the statements take no time, and the memory that is created in them [stands still](language.md#memory-and-branches).
- The statements can be any except for the declaration of a named [`fn`](#fn). They also cannot create a [param](#createparam). Within a function, they can end it with [`return`](#return). The variables that they declare exist only there.
- If the condition is a [constant expression](language.md#constant-expressions), only the branch that runs gets into the patch. What the values make impossible in the other one is no error, such as an item that a list does not have.
- It gives no value itself. To choose between two, use [`?` and `:`](language.md#choosing-between-two-values).
- There is no `switch`. Write [`else if`](#else) for each further case.

### `else`

<!-- search: otherwise, elif, elseif, else if, switch, case, default -->

`else { statements }`

`else if (condition) { statements }`

Runs statements if no condition before it holds. It can only follow a branch of an [`if`](#if).

```c
const mode = createParam({ choices: ['clean', 'soft', 'hard'], default: 'soft' });
if (mode == 'soft') {
  out[0] = tanh(in[0] * 4) * 0.5;
} else if (mode == 'hard') {
  out[0] = clamp(in[0] * 4, -0.5, 0.5);
} else {
  out[0] = in[0];
}
```

- With `else if`, the first condition that holds decides. Those after it are not computed, so the memory of a function that one of them calls [stands still](language.md#memory-and-branches).
- The last `else` can be left out.
- Without braces, it belongs to the closest `if` before it.
- What can be in its braces is the same as for `if`.

### `for`

<!-- search: loop, while, repeat, foreach, iterate, of, break, continue -->

`for (let name = start; name < end; name++) { statements }`

`for (const name of list) { statements }`

Repeats statements in a [loop](language.md#loops). It either counts, or goes through the items of a [list](language.md#lists).

```c
// The average of both channels, and then a few harmonics of their peaks.
let mono = 0;
for (const x of [in[0], in[1]]) mono += x / 2;
for (let i = 1; i <= 5; i += 2) out[0] += sin(mono * i * pi) * 0.3 / i;
```

- A single statement needs no braces.
- The counter starts at `start`. Before each pass, it is compared with `end`, and if that does not hold, the loop is over. After each pass, it changes by the step.
- The comparison is `<` or `<=` when counting up with `name++` or `name += step`, and `>` or `>=` when counting down with `name--` or `name -= step`. The counter stands on its left.
- `start` and `step` are whole numbers, and the step is not 0. `end` can have a fraction. All three are [constant expressions](language.md#constant-expressions).
- In the second form, the items can be of any kind, also different for every sample, but the list has to be one whose [length is known](language.md#the-number-of-passes). It can also be a [list of zbufs or delays](language.md#lists-of-zbufs-and-delays).
- The counter and the name of the item exist only inside of the loop, and cannot be assigned there, not even the counter with its `let`. The counter is a [constant expression](language.md#the-counter), and an item is one if its value is.
- The statements can be any except for `return` and the declaration of a named [`fn`](#fn). They also cannot create a [param](#createparam). A function without a name can be the value of a `const`.
- `of` is not taken by the language and can still be the name of a variable.
- A loop always goes through all of its passes. There is no `break` or `continue`, and no `while`.

### `oversample`

<!-- search: oversampling, antialiasing, aliasing, upsample, downsample, sample rate, distortion, filter, latency, delay, phase, linearPhase, lowLatency -->

`oversample (amount, { filter }) { statements }`

Runs statements several times per sample. At this higher sample rate, they [alias less](language.md#oversampling).

```c
// A saturation, and the dry signal with the same delay.
const drive = createParam(1, 20, 5);
const mix = createParam(0, 1, 1);
let y = 0;
oversample (4) {
  const x = in[0];
  y = lerp(x, tanh(x * drive), mix);
}
out[0] = y * 0.5;
```

- A single statement needs no braces.
- The amount is 2, 4 or 8, and has to be a [constant expression](language.md#constant-expressions). With 1, the statements run as if they stood there without it, and nothing is delayed.
- Each time that the statements run is a step. What changes from sample to sample outside is upsampled for the steps, and so arrives 16 samples later with the default filter. What they assign to [`out`](#out), or to a `let` variable from outside, is downsampled, which takes another 16 samples. So a signal that goes through is delayed by 32 samples, whatever the amount is. The filters are flat up to 20 kHz at a sample rate of 48 kHz.
- `filter` is an [option](language.md#options), which tells how the signals are filtered:
  - `'linearPhase'`, the default, delays all frequencies by the same whole number of samples.
  - `'lowLatency'` delays a signal that goes through by only 3 to 4 samples, but high frequencies by more, up to about 11 samples at 20 kHz. This is not a whole number of samples, so mix with the dry signal inside, as above. It takes a little less time to compute, and removes about as much aliasing.
- The filters can take a peak beyond a limit that it had inside, such as that of [`tanh`](#tanh) or [`clamp`](#clamp): by up to about a fifth with `'linearPhase'`, and two thirds with `'lowLatency'`.
- Params, what is computed from them alone, and [conditions](language.md#conditions) are not filtered or delayed. They stay the same for all steps of a sample. A trigger from outside therefore holds for several steps.
- In each step, a variable from outside starts with its value from there.
- [`samplerate`](#samplerate) is the higher rate, also for functions such as [`msToSamples`](#mstosamples) and for libs that are used there. A length in samples that was computed outside is too short. [`beats`](#beats) moves on with each step.
- Zbufs, delays and timers have to be created inside, and go on with each step. Those from outside cannot be used. Tables, matrices and curves from outside can be read, but not written, and a [scope](#createscope) can be written.
- The amounts of one inside of another multiply, also if that is in a function, and can be up to 16 together. With the default filter, the inner one delays by 32 of the steps around it.
- The statements can be any except for [`return`](#return) and the declaration of a named [`fn`](#fn). They also cannot create a [param](#createparam). The variables that they declare exist only there.

## Libs

### `export`

<!-- search: public, expose, private, visible, lib, library, module -->

`export fn name(argument, ...) { statements }` or `export const name = value;`

Lets patches use a function or a constant of a [lib](language.md#libs). Other libs can then use it too. Without `export`, only the lib itself can.

```c lib Waves
fn shape(phase) {
  return abs(phase * 2 - 1);
}

export fn triangle(hz) {
  const phase = createZbuf();
  phase.write(fract(phase.read() + hzToPhase(hz)));
  return shape(phase.read()) * 2 - 1;
}
```

- It can stand in front of any `fn` or `const` of a lib that is not inside of another function.
- `export const { a, b } = object;` exports each of the names.
- What a lib gets from [another lib](language.md#libs-that-use-other-libs) cannot be exported, also not under another name. A function or an object of its own that uses it can, and so can a number, as in `export const TOP = filters.BRIGHT;`.
- A patch cannot export anything.

### `useLib`

<!-- search: import, include, require, library, module, package -->

`useLib('Name')`

Gives an [object](language.md#objects) with what a [lib](language.md#libs) exports. This patch uses the one [above](#export), and the [standard ones](libs.md) work the same way:

```c
const waves = useLib('Waves');
out[0] = waves.triangle(220) * 0.3;
```

- The name of the lib stands in quotes, exactly as it is written in the list of libs. It cannot be a variable.
- It can only be the whole value of a `const`, outside of functions, loops and branches. Those can use the variable.
- `const { triangle } = useLib('Waves');` makes a variable of each member that is named, also with `let` for a number.
- It can be used for any number of libs, also [in a lib](language.md#libs-that-use-other-libs), but not in a circle.
- A standard lib only gets other standard ones, even if you have a lib with the same name as one of them.

## Machines

### `useMachine`

<!-- search: instrument, synth, effect, module, patch, instance -->

`useMachine('Name', { param: value })`

Gives an instance of a [machine](language.md#machines). That is a whole patch, which another one uses as a part of it. Here is one, and a patch that plays it:

```c machine Vibrato
const rate = createParam(1, 9, 5);

const line = createDelay(msToSamples(10));
line.write(in[0]);
out[0] = line.read(msToSamples(5 + 4 * sin(2 * pi * fract(beats * 60 / tempo * rate))));
```

```c
const vibrato = useMachine('Vibrato');
out[0] = vibrato(in[0]);
```

- The name is that of a machine in the [Machines tab](app.md#machines). It stands in quotes, and cannot be a variable.
- It can only be the whole value of a `const`, outside of functions, loops and branches, and not in a lib.
- The braces, which can be left out, tell what the knobs of some [params](#createparam) [start at](language.md#start-values) instead of their defaults, as in `useMachine('Vibrato', { rate: 3 })`. The values have to be [constant](language.md#constant-expressions), and lie within the range and on the steps of the param, or be one of its `choices`. For a [param table](#createparamtable), a [matrix](#createparammatrix) or a [curve](#createparamcurve), they have the form of its default. Buttons, [audio files](#createaudiofile) and params that the call sets cannot have one.
- `vibrato(inputs, { name: value })` takes the inputs: nothing if the machine has none, a number for one, and a [list](language.md#lists) for several. As many as the machine reads have to be there. After them, or alone if there are none, the braces can [set params](language.md#setting-params).
- `vibrato({ name: value })` also sets inputs that have [names](language.md#inputs-with-names). They take any number, or for a [pair](language.md#pairs) also a list of two, and those that are left out are silent. The braces have to stand in the call itself, while an object from elsewhere can only set params.
- The call gives the outputs: a number for one, and a list for several. If they have [names](language.md#outputs-with-names), it gives an [object](language.md#objects) with a member for each, also for a single one. A pair is a list of two there.
- A machine with a [scope](#createscope), its own or that of a machine that it uses, can also be called [as a statement](language.md#machines-as-a-statement), and needs no outputs then.
- Each instance can only be called once, and neither in a function nor in a loop. In a [branch](language.md#memory-and-branches), it stands still while that does not run.
- A value for a param is limited to its range and its steps, and one for a [button](#createbutton) holds it as long as it is not 0. A constant that does not fit is an error. One with `choices` takes a [symbol](language.md#symbols), which [can change](language.md#symbols-that-change). [Param tables](#createparamtable), [matrices](#createparammatrix) and [curves](#createparamcurve) cannot be set, but can have a [start value](language.md#start-values).
- The other [params](#createparam) of the machine are params of the patch, with the name of the variable in front, as in `vibrato.rate`.
- It can be used for any number of machines, also [in a machine](language.md#machines-that-use-other-machines), but not in a circle.
- A machine can use the same [libs](language.md#libs) as the patch. A [standard machine](machines.md) only gets the standard ones, even if you have a lib with the same name.
- An error in a machine is shown at `useMachine`, with its line in the machine.

### `panel`

<!-- search: look, layout, arrange, appearance, theme, color, background, skin, design, big, rows, title, heading, module -->

`panel({ color, background, big, rows });`

Tells how a module shows the controls of a machine. It is a statement, and never changes the [sound](language.md#panels).

```c
const play = createButton();
const wave = createParam({ choices: ['sine', 'noise'] });
const decayMs = createParam(5, 2000, 200, { mid: 200 });
const level = createParam(0, 1, 0.5);

const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(220)));
const envelope = createZbuf();
envelope.write(max(play, envelope.read() * exp(-1 / msToSamples(decayMs))));

const sound = wave == 'sine' ? sin(2 * pi * phase.read()) : noise();
out[0] = sound * envelope.read() * level;

panel({
  color: 'teal',
  background: 'fade',
  big: [decayMs],
  rows: [[play, level], 'sound', [wave, decayMs]],
});
```

- `color` is `'red'`, `'orange'`, `'yellow'`, `'green'`, `'teal'`, `'blue'`, `'violet'` or `'pink'`. Each theme has its own shade of it. The ports and cables keep their colors, which tell what a signal is.
- `background` is `'glow'`, `'fade'` or `'slant'`, in the `color` if there is one.
- `big` is a list of the knobs, buttons and toggles that are shown larger.
- `rows` is a list of rows from top to bottom. A row is a list of variables with a [param](#createparam), a [button](#createbutton) or another control, or a title in quotes.
- A row has four places, and stands in the middle if it is not full. A menu or a big control takes two places, and all others one. A [param table](#createparamtable), a [matrix](#createparammatrix), a [curve](#createparamcurve), a [scope](#createscope) and [audio files](#createaudiofile) are as wide as the panel, so each needs a row of its own.
- Each control can only be there once. Those in none of the rows follow below, in the order of the code. So do those of the [machines](language.md#machines-that-use-other-machines) that it uses, which cannot be in a row.
- All of the options can be left out. What they are given has to be written out in the braces, and cannot come from a variable.
- The params have to be created above it. Being in a panel does not count as a use, so there is still a warning for a param that is never read.
- There can only be one, outside of functions, loops and branches, and not in a [lib](language.md#libs). That of a machine has no effect on the patch that uses it.
- A change to the panel alone does not let the machine [start over](app.md#memory-after-a-change).

## Time

<!-- search: times and frequencies, conversions, units -->

The names with `To` are conversions, which are [functions](language.md#built-in-functions) that convert [times](language.md#times) and [frequencies](language.md#frequencies) to samples and back, at the [`samplerate`](#samplerate) of the patch. They do not round: 1 ms at 44100 Hz is 44.1 samples. Like `samplerate`, they are not [constant expressions](language.md#constant-expressions), but [fixed](language.md#fixed-values), except for [`beatsToSamples`](#beatstosamples).

### `samplerate`

<!-- search: sample rate, sr, fs, Hz, 44100, 48000 -->

The number of samples per second, in Hz. The patch runs once for each of them.

```c
// Fades out at practically the same speed, whatever the sample rate.
const level = createZbuf(1);
out[0] = in[0] * level.read();
level.write(level.read() * (1 - 5 / samplerate));
```

- It is often 44100 or 48000, depending on the audio device, and never changes while a patch runs.
- It is not a [constant expression](language.md#constant-expressions), because it is only known when the patch starts. From then on it is [fixed](language.md#fixed-values), which is enough for the maximum of a delay.
- The conversions below use it to convert times and frequencies.

### `tempo`

<!-- search: bpm, beats per minute, speed, transport, sync -->

The beats per minute, as set on the page.

```c
// Lets the level swing once per beat, also while the beats stand still.
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(tempo / 60)));
out[0] = in[0] * (0.5 + 0.5 * cos(2 * pi * phase.read()));
```

- It can change while the patch runs, so it is neither a [constant expression](language.md#constant-expressions) nor [fixed](language.md#fixed-values).
- It stays the same while the beats are stopped.
- For the length of a beat, use [`beatsToSamples`](#beatstosamples).

### `beats`

<!-- search: position, transport, song position, clock, bar, measure, step, sync, ppq, play, stop -->

The position in [beats](language.md#beats), with fractions. It counts from 0.

```c
// Fades the input in with every beat.
out[0] = in[0] * fract(beats);
```

- `beats * 4` counts sixteenth notes, and `beats / 4` bars of four beats.
- It goes on with every sample, by `tempo / 60 / samplerate`. After a change of the tempo, it goes on from where it is.
- It stands still while [Play](app.md#tempo) is off, and starts from 0 when that is switched on again.
- It belongs to the page and not to the patch, so it goes on when the patch is compiled again.

### `msToSamples`

<!-- search: convert, conversion, time, milliseconds -->

`msToSamples(ms)`

How many samples a time in milliseconds takes. It is the same as `ms * samplerate / 1000`.

```c
// Keeps the input silent for the first 500 ms.
const count = createZbuf();
count.write(count.read() + 1);
out[0] = in[0] * (count.read() >= msToSamples(500));
```

### `secToSamples`

<!-- search: convert, conversion, time, seconds -->

`secToSamples(sec)`

How many samples a time in seconds takes. It is the same as `sec * samplerate`.

```c
// Fades the input out within 3 seconds.
const level = createZbuf(1);
level.write(max(level.read() - 1 / secToSamples(3), 0));
out[0] = in[0] * level.read();
```

### `samplesToMs`

<!-- search: convert, conversion, time, milliseconds -->

`samplesToMs(samples)`

How many milliseconds a number of samples takes. It is the same as `samples * 1000 / samplerate`.

```c
// Switches the input on and off every 250 ms.
const count = createZbuf();
count.write(count.read() + 1);
out[0] = in[0] * (wrap(samplesToMs(count.read()), 0, 500) < 250);
```

### `samplesToSec`

<!-- search: convert, conversion, time, seconds -->

`samplesToSec(samples)`

How many seconds a number of samples takes. It is the same as `samples / samplerate`.

```c
// Gets quieter the longer it plays, with half the level after 1 second.
const count = createZbuf();
count.write(count.read() + 1);
out[0] = in[0] / (1 + samplesToSec(count.read()));
```

### `beatsToSamples`

<!-- search: convert, conversion, time, tempo, bpm, sync, division, note length, quarter, eighth, sixteenth, dotted, triplet -->

`beatsToSamples(count)`

How many samples a number of beats takes. At the current [`tempo`](#tempo), it is the same as `count * 60 * samplerate / tempo`.

```c
// Repeats the input after half a beat.
const echo = createDelay(secToSamples(1));
echo.write(in[0]);
out[0] = in[0] + 0.5 * echo.read(beatsToSamples(0.5));
```

- It takes a [length in beats](language.md#lengths-in-beats), such as 0.5, and not the position, which is [`beats`](#beats).
- It changes with the tempo, so it is not [fixed](language.md#fixed-values), and cannot be the [maximum of a delay](language.md#lengths-in-beats).
- It also works while [Play](app.md#tempo) is off.

## Frequency

<!-- search: times and frequencies, conversions, pitch -->

### `hzToSamples`

<!-- search: convert, conversion, frequency, period, wavelength -->

`hzToSamples(hz)`

How many samples one period of a frequency takes. It is the same as `samplerate / hz`.

```c
// A wave of short pulses, each 20 samples long.
const count = createZbuf();
count.write(wrap(count.read() + 1, 0, hzToSamples(220)));
out[0] = (count.read() < 20) * 0.2;
```

- For 0 Hz, the result is an infinity.

### `hzToPhase`

<!-- search: convert, conversion, frequency, increment, phasor, oscillator -->

`hzToPhase(hz)`

How far a phase moves per sample at a frequency. The phase goes from 0 to 1. It is the same as `hz / samplerate`.

```c
// A square wave.
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(220)));
out[0] = phase.read() < 0.5 ? 0.1 : -0.1;
```

### `hzToRadians`

<!-- search: convert, conversion, frequency, omega, cutoff -->

`hzToRadians(hz)`

How far an angle moves per sample at a frequency. The angle is in radians. It is the same as `2 * pi * hz / samplerate`.

```c
// Turns down the frequencies below 200 Hz.
const z = createZbuf();
const w = hzToRadians(200);
const low = z.read() + w / (1 + w) * (in[0] - z.read());
z.write(low);
out[0] = in[0] - low;
```

### `noteToHz`

<!-- search: convert, conversion, pitch, midi, note number, semitone, octave, tuning, cents, detune -->

`noteToHz(note)`

The frequency of a note, in Hz. 69 is the A at 440 Hz, and each whole number is a semitone, so 12 more are an octave higher.

```c
// A sine at the note of a knob, from C3 to C5.
const note = createParam(48, 72, 60, { step: 1 });
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(noteToHz(note))));
out[0] = sin(2 * pi * phase.read()) * 0.2;
```

- It is `440 * 2^((note - 69) / 12)`. Whole octaves from 69 are exact: 57 gives 220 Hz and 81 gives 880 Hz.
- A fraction lies between semitones, for detuning: 0.01 is a cent.
- The standard lib `std_scales` has [names for the notes](libs.md#notes), such as `NOTES.a3` for 57.
- Unlike the conversions with samples, it gives a [constant expression](language.md#constant-expressions) for one.
- The error is below `5e-16` of the result. Far below the range of hearing it becomes 0, and far above it an infinity. NaN gives NaN.

## Level

<!-- search: conversions, volume, loudness -->

### `dbToGain`

<!-- search: convert, conversion, decibels, dB, level, volume, loudness, amplitude, factor -->

`dbToGain(db)`

The factor for a level in decibels. 0 dB is 1, -6 dB about 0.5, and -20 dB 0.1. Each 20 dB more multiply by 10.

```c
// A volume knob in dB.
const level = createParam(-60, 0, -12);
out[0] = in[0] * dbToGain(level);
```

- It is `10^(db / 20)`, computed with [`exp`](#exp). 0 dB gives exactly 1.
- It gives a [constant expression](language.md#constant-expressions) for one.
- The error is below `1e-14` of the result from -300 to 300 dB. Below about -6470 dB it is 0, also for negative infinity, and above about 6165 dB an infinity. NaN gives NaN.

### `gainToDb`

<!-- search: convert, conversion, decibels, dB, level, meter, amplitude -->

`gainToDb(gain)`

The level of a factor in decibels. It is the opposite of [`dbToGain`](#dbtogain): 1 is 0 dB, and 0.5 about -6 dB.

```c
// Silences each wave of the input where it is below -30 dB.
out[0] = gainToDb(in[0]) > -30 ? in[0] : 0;
```

- It is `20 * log10(abs(gain))`, computed with [`log`](#log). 1 gives exactly 0.
- It gives a [constant expression](language.md#constant-expressions) for one.
- The sign does not matter, so that it can measure a signal: -0.5 gives the same as 0.5.
- 0 gives negative infinity, which is less than every number, so comparisons still work. At an output it [mutes the sound](app.md#loud-output), as an infinity of `gain` and NaN do.

## Waves

### `sin`

<!-- search: sine, oscillator, wave -->

`sin(x)`

The sine of `x`, an angle in radians. It goes from -1 to 1 and back once every `2 * pi`, and starts at 0.

```c
// Folds the peaks of the input back, more often with more drive.
const drive = createParam(1, 10, 2);
out[0] = sin(in[0] * drive) * 0.5;
```

- A phase from 0 to 1 becomes an angle with `2 * pi * phase`, as in a [sine oscillator](recipes.md#sine).
- The result is never beyond -1 or 1. It is exact at 0, and `sin(-x)` is the same as `-sin(x)`, except that the last digits can differ for an extremely large `x`.
- The error is below `2.5e-16`, about as small as 64-bit numbers allow, as long as `x` is between `-1e8` and `1e8`. That is about 16 million periods. Further out the error grows along with the distance between neighboring numbers, which is about `1e-7` at `1e9`. From about `1e16` on, the result is arbitrary.
- If `x` is an infinity or NaN, the result is NaN, which [mutes the sound](app.md#loud-output) if it reaches an output.

### `cos`

<!-- search: cosine, oscillator, wave -->

`cos(x)`

The cosine of `x`, an angle in radians. It is the same wave as [`sin`](#sin), a quarter of a period ahead, so it starts at its peak.

```c
// A tremolo that starts at full level.
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(4)));
out[0] = in[0] * (0.5 + 0.5 * cos(2 * pi * phase.read()));
```

- `cos(0)` is exactly 1, and `cos(-x)` is the same as `cos(x)`.
- The range of the result, its accuracy and what infinities and NaN give are as for [`sin`](#sin).

### `pi`

<!-- search: π, tau, 3.14 -->

The number π, about 3.14159.

```c
// The input at about a third of its level.
out[0] = in[0] / pi;
```

- It is a [constant expression](language.md#constant-expressions).

### `noise`

<!-- search: random, rand, white noise, hiss, seed -->

`noise()`

White noise, from -1 to 1. It is a new number on every sample, and all values between are equally likely, so that all frequencies are equally loud.

```c
// Quiet noise, different on each side.
out[0] = noise() * 0.05;
out[1] = noise() * 0.05;
```

- Each call has memory of its own, like a [zbuf](#createzbuf). So each gives other numbers, also every call of a [function](language.md#memory-of-a-function) and every [pass](language.md#memory-of-a-pass) of a loop. In a branch that does not run, it [stands still](language.md#memory-and-branches).
- The numbers are not really random, but [the same every time](language.md#reproducible-noise): they start over when a changed patch is compiled, except in a [machine that plays on](app.md#memory-after-a-change), and when the [sound comes back](app.md#loud-output) with the Unmute button. They repeat after 2147483646 samples, which is more than 6 hours at 96000 Hz.
- In the function of a [`spectral`](#spectral), each bin has noise of its own, with a new number for each frame.
- Where a call starts depends on what its statement declares or changes, such as `x` in `const x = ...` or `out` in `out[0] = ...`, and on how many calls of `noise` and of functions come before it in statements with the same name. Within a function, the call of the function counts too. So noise that is added under another name does not change it.
- The generator is the one called `minstd_rand` in C++: each whole number is the one before times 48271, modulo `2^31 - 1`. If it is `n`, the result is `(2 * n - m) / m`, with `m` for the modulus. Its RMS level is about -4.8 dB.
- It is never [constant](language.md#constant-expressions) or [fixed](language.md#fixed-values), so it cannot be a value for a `create` function.

## Transitions

<!-- search: mixing and envelopes -->

### `lerp`

<!-- search: mix, interpolate, crossfade, blend -->

`lerp(a, b, t)`

Linear interpolation between `a` and `b`. The result is the value at the position `t`. It is `a` if `t` is 0, `b` if `t` is 1, and their average if `t` is 0.5.

```c
// Fades between the input and a distorted version of it.
const mix = createParam(0, 1, 0.5);
const distorted = clamp(in[0] * 4, -0.5, 0.5);
out[0] = lerp(in[0], distorted, mix);
```

- It is the same as `a * (1 - t) + b * t`, which is exact at both ends.
- `t` is not limited. Below 0 or above 1, the result goes on past `a` or `b` along the same line.

### `mapRange`

<!-- search: remap, scale, rescale, normalize, convert, linear -->

`mapRange(x, fromStart, fromEnd, toStart, toEnd)`

Maps `x` from one range to another. The result is `toStart` if `x` is `fromStart`, `toEnd` if `x` is `fromEnd`, and lies on a straight line between them.

```c
// A slow sine from -1 to 1 becomes a delay time from 5 to 20 ms.
const echo = createDelay(msToSamples(20));
echo.write(in[0]);
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(0.3)));
const ms = mapRange(sin(2 * pi * phase.read()), -1, 1, 5, 20);
out[0] = (in[0] + echo.read(msToSamples(ms))) * 0.5;
```

- It is the same as [`lerp(toStart, toEnd, t)`](#lerp) with `(x - fromStart) / (fromEnd - fromStart)` for `t`, which is exact at both ends.
- `x` is not limited. Outside the first range, the result goes on past the second one along the same line. For a limit, [clamp](#clamp) `x` first: `mapRange(clamp(x, 0, 1), 0, 1, 5, 20)`.
- Either range can go down: `mapRange(x, 0, 1, 1, 0)` turns `x` around.
- The ranges can be different for every sample. If `fromStart` and `fromEnd` are equal, the result is NaN or an infinity, which [mutes the sound](app.md#loud-output) if it reaches an output.

### `segments`

<!-- search: envelope, adsr, attack, decay, release, breakpoints, line, ramp, fade -->

`segments(t, level, length, level, ...)`

The value of an [envelope](recipes.md#envelopes) at the time `t`. The shape can be any that is made of straight lines and [curves](#curve). It starts at the first level. After that come pairs of a length and a level: how many samples the next segment takes, and where it leads.

```c
// Opens quickly and closes slowly, a single time.
const timer = createTimer();
timer.restart(1);
out[0] = in[0] * segments(timer.read(), 0, msToSamples(10), 1, secToSamples(2), 0);
```

- There has to be at least one pair. More can follow.
- Below 0, `t` gives the first level. After the last segment, the result stays at the last level, also if `t` is an infinity.
- `t` and the lengths can be fractions. Each level is reached exactly at the end of its segment, when `t` is the sum of the lengths up to there.
- A length of 0 jumps to the next level at once. A negative length counts as 0.
- The levels and the lengths can be different for every sample. Nothing is kept from one sample to the next, so the result always lies on the shape that they give at that moment.
- If `t` is NaN, so is the result, which [mutes the sound](app.md#loud-output) if it reaches an output.

### `curve`

<!-- search: bend, exponential, shape, envelope -->

`curve(level, amount)`

Bends one of the [`segments`](#segments). It takes the place of the level that the segment leads to. The greater the amount, the stronger the bend.

```c
// Fades the input out a single time, along a curve that the param bends both ways.
const amount = createParam(-10, 10, 5);
const timer = createTimer();
timer.restart(1);
out[0] = in[0] * segments(timer.read(), 1, secToSamples(2), curve(0, amount));
```

- With a positive amount, the segment is fast at first and then slows down, whether it rises or falls. With a negative amount, it is slow at first. An amount of 0 gives a straight line, the same as without `curve`.
- The curve is a part of an exponential one. At the position `x` of the segment, from 0 to 1, it has covered `(1 - exp(-amount * x)) / (1 - exp(-amount))` of the way. With an amount of 5, that is 92% in the first half.
- The level is still reached exactly at the end of the segment, and on the way there the result stays between the two levels, apart from rounding in the last digits.
- The amount can be different for every sample, and passes smoothly through 0.
- Beyond 700 or -700, the amount counts as that, also if it is an infinity. This is almost a jump, at the start of the segment or at its end. If the amount is NaN, so is the result during the segment.
- It is not a value, so it cannot stand anywhere else, not even as the first level, which no segment leads to.

### `smooth`

<!-- search: glide, slew, lag, portamento, one-pole, lowpass, follow, zipper, dezipper, ramp, crackle -->

`smooth(value, time)`

Follows a value gradually. A jump then takes about `time` samples, so that a param does not crackle while its knob turns.

```c
const gain = createParam(0, 1, 0.5);
out[0] = in[0] * smooth(gain, msToSamples(20));
```

- After `time` samples, 99% of a jump is done, and after twice that 99.99%. On each sample it goes the same fraction of the way that is left, as a lowpass with one pole does.
- `time` has to be [fixed](language.md#fixed-values), so it can depend on the sample rate, as with [`msToSamples`](#mstosamples), but not on a param. With 0 or less, the result is the value itself.
- It starts at the first value that it is given, not at 0. It does so again when a changed patch is compiled, except in a [machine that plays on](app.md#memory-after-a-change), and when the [sound comes back](app.md#loud-output) with the Unmute button.
- Once it is close enough, it gets to the value exactly: when the rest is below `1e-30`, or a step would not change it any more. So a gain of 1 leaves a signal as it is, and tiny values [do not slow it down](language.md#tiny-values).
- Each call has memory of its own, like a [zbuf](#createzbuf), also every call of a [function](language.md#memory-of-a-function) and every [pass](language.md#memory-of-a-pass) of a loop. In a branch that does not run, it [stands still](language.md#memory-and-branches).
- A value that never changes, such as a constant, is the result as it is.
- After a value of NaN or an infinity, the result is NaN until the patch starts over, which the [output protection](app.md#loud-output) needs anyway.

### `crossfade`

<!-- search: fade, switch, select, selector, source, route, routing, blend, mix, click, equal gain -->

`crossfade(signals, source, time)`

Picks one of several signals, with a fade. It takes an object with a param with choices or another [symbol that changes](language.md#symbols-that-change), or a list with a number, and picks as `signals[source]` does [by name](language.md#picking-by-name) or [by number](language.md#picking-by-number), with the same rules for the index.

```c
const source = createParam({ choices: ['input', 'drive'] });
const signals = { input: in[0], drive: tanh(in[0] * 8) * 0.3 };
out[0] = crossfade(signals, source, msToSamples(20));
```

- Each signal has an amount, which is 1 for the one that is picked and 0 for the others, and follows as with [`smooth(..., time)`](#smooth). So after `time` samples, 99% of a fade is done. The result is the sum of the signals, each times its amount.
- The amounts always add up to 1, also if the pick changes again during a fade. So similar signals keep their level, and a value such as a cutoff never goes past the ones that it fades between. The level of very different signals dips a little in the middle.
- It starts at the picked signal, without a fade. After about 15 times `time`, a fade is over, and the result is exactly the picked signal.
- `time` has to be [fixed](language.md#fixed-values). With 0 or less, it switches at once.
- The signals can be [objects or lists of the same shape](language.md#picking-objects-and-lists), such as stereo signals. All of their numbers fade together. There can be no symbols in them.
- A signal with an amount of 0 is left out, so one that is NaN or infinite only matters while it is picked, and until the fade away from it is over.
- Each call has memory of its own, which works as that of [`smooth`](#smooth).
- If the pick never changes, as with a [symbol](language.md#symbols) or a constant index, the result is the signal as it is, and there is no memory.

## Lists

### `makeList`

<!-- search: array, generate, compute, map, fill, repeat, weights, table to list, matrix to list, grid, sliders, length, item -->

`makeList(count, item)`, `makeList(table)` or `makeList(matrix)`

Makes a [list](language.md#computed-lists) from a function, a table or a matrix.

```c
// Four sine waves, each quieter than the one before.
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(110)));
const p = phase.read();
const waves = makeList(4, fn(i) => sin(2 * pi * p * (i + 1)) / (i + 1));
out[0] = (waves[0] + waves[1] + waves[2] + waves[3]) * 0.2;
```

- `item` is a [function](language.md#functions-as-values) that takes the position, from 0 up to `count - 1`, and gives the item there. That can be anything that a list in brackets can hold.
- `count` has to be a [constant expression](language.md#constant-expressions) and a whole number. With 0, the list is empty.
- The result is the same as with all calls written out in brackets. So each item has [memory of its own](language.md#memory-of-a-function), and counts towards the [size of a patch](language.md#functions-that-call-others).
- `table` is a [table](#createtable), also [one with sliders](#createparamtable). The list has the values that its items have at this point of the code. All of them are read on every sample, whether they are used or not. The length of the table has to be constant, so it cannot depend on the sample rate.
- `matrix` is a [matrix](#createparammatrix). The list has a list for each row, with the amount for each column, so `makeList(amounts)[0][1]` is the one in the first row and the second column. The rows and columns are counted from 0, also if they have names. As with a table, all amounts are read on every sample.
- Unlike what the [creators](#creators) make, a list is a value. So the call can stand anywhere, such as after `return` or as an argument.

## Spectrum

### `spectral`

<!-- search: FFT, fourier, frequency domain, spectrum, STFT, transform, bin, bins, window, overlap, gate, denoise, noise reduction, vocoder, brickwall, latency, size, neighbors, shift, blur, read, cross synthesis, sidechain, several inputs, morph -->

`spectral(x, change, { size })` or `spectral([x, y, ...], change, { size })`

Changes each frequency of a signal by itself. It takes the signal apart, lets a function change each part, and puts them together again. The page about the language [explains how](language.md#spectrum).

```c
// A spectral gate: only the frequencies above a level get through. Each fades in and out.
const threshold = createParam(0, 0.05, 0.005);
out[0] = spectral(in[0], fn(bin) => smooth(bin.level > threshold, msToSamples(100)), { size: 2048 });
```

- The result comes exactly `size` samples later. To mix it with the dry signal, send that through a [delay](#createdelay) of the same length.
- `change` is a [function](language.md#functions-as-values) that gets a bin, which stands for a narrow range of frequencies. It is called for each of them, from 0 Hz to half the sample rate. A bin is an [object](language.md#objects) with these members:
  - `index` is its number, from 0 up to `size / 2`.
  - `frequency` is the middle of its range, in Hz.
  - `level` is how loud it is. A sine at full scale gives 1 if it lies on the middle of a bin, and a little less in between. Each sine also shows in the bins next to it.
  - `re` and `im` are the real and the imaginary part, which contain the phase. `level` is `sqrt(re * re + im * im)`.
  - `read(index)` gives [another bin](language.md#other-bins) of the same frame, as an object with its `re`, `im` and `level`. It is always what came in, never what the function gave for that bin. A fraction is rounded down. Below 0, above `size / 2` and for NaN, all three are 0.
- The function gives the gain of the bin, where 1 leaves it as it is, or an object with a new `re` and `im`, as in `{ re: bin.re * 0.5, im: bin.im * 0.5 }`. That can also have a `level`, which is ignored, so what `bin.read` gives can be returned as it is. Other members are an error. The first and the last bin have no imaginary part, so there `im` is ignored.
- Instead of one signal, it takes a [list](language.md#lists) of up to 4, so that one can [shape another](language.md#several-signals). `change` then gets as many bins, one of each signal, in the same order. They have the same `index` and come from the same frame. A gain is for the bin of the first signal, and an object with `re` and `im` is the result itself, whichever bins it was made of.
- `size` is an [option](language.md#options): how many samples are taken apart at once. It is a power of two from 256 to 4096, 1024 by default, and has to be a [constant expression](language.md#constant-expressions). With more, the bins are narrower and lows are told apart better, but the result comes later, and short sounds such as drums smear.
- The signal is cut into frames of this size, which overlap: a new one starts every `size / 4` samples. They fade in and out with a Hann window, before the function and once more after it. Calls with different functions start their frames at different moments, which spreads the work. Those with the same function and size start them together, so an effect treats both channels alike. Each [machine](language.md#machines) has moments of its own, also a second one with the same code.
- The function runs once per frame for each bin, not in every sample. In it, [`samplerate`](#samplerate) is therefore the number of frames per second. Variables from outside, and [`beats`](#beats), have the value of the sample that completes the frame.
- [Zbufs](#createzbuf), [timers](#createtimer) and [delays](#createdelay) that are created in the function belong to the bin, so [each bin has its own](language.md#memory-of-a-bin). They move on once per frame: the `read` of a zbuf gives what was written for the same bin in the frame before. The same goes for [`smooth`](#smooth), [`crossfade`](#crossfade) and [`noise`](#noise), and for the functions of libs. Their times count frames, so convert them inside, as in `smooth(gain, msToSamples(50))`.
- A delay in the function counts once for each bin, `size / 2 + 1` times, towards the [limit for all delays](#createdelay) of a patch. Whatever the size is, a second of it takes about as much as 2 seconds of a usual delay, or 4 if `re` and `im` have one each. Its maximum can be up to 19493 frames with the default size.
- A delay blends two frames for a time between them. For `re` and `im`, use whole times, as with [`floor`](#floor), because the phases of the two differ, and their blend can be silent.
- The function cannot write to tables, or use [`oversample`](#oversample) or another `spectral`. It can read a table that it creates.

## Limits

### `min`

<!-- search: minimum, smaller, lower, limit -->

`min(a, b)`

The lesser of `a` and `b`. As an upper limit, it keeps a value from getting greater.

```c
// Cuts off the upper peaks of the input.
out[0] = min(in[0], 0.5);
```

- If `a` or `b` is NaN, so is the result. A limit therefore does not hide a mistake, which still [mutes the sound](app.md#loud-output).

### `max`

<!-- search: maximum, larger, higher, limit -->

`max(a, b)`

The greater of `a` and `b`. As a lower limit, it keeps a value from getting less.

```c
// Cuts off the lower peaks of the input.
out[0] = max(in[0], -0.5);
```

- NaN is passed on as by [`min`](#min).

### `clamp`

<!-- search: clip, limit, constrain, saturate -->

`clamp(x, minimum, maximum)`

Limits `x` to the range from `minimum` to `maximum`. It is the same as `min(max(x, minimum), maximum)`.

```c
// Cuts off the peaks of the input on both sides.
const limit = createParam(0, 1, 0.5);
out[0] = clamp(in[0], -limit, limit);
```

- The limits can be different for every sample.
- If `minimum` is above `maximum`, the result is `maximum`.
- NaN is passed on as by [`min`](#min), also from the limits.

### `tanh`

<!-- search: saturation, saturate, distortion, overdrive, soft clip, waveshaper -->

`tanh(x)`

The hyperbolic tangent of `x`, a soft limit. It is a curve in the shape of an S: around 0 the result is almost `x` itself, and further out it gets closer and closer to -1 or 1. This suits [saturation](recipes.md#saturation), best with [`oversample`](#oversample) around it.

```c
// Rounds off the peaks of the input.
const drive = createParam(1, 20, 4);
out[0] = tanh(in[0] * drive) * 0.5;
```

- The result is never beyond -1 or 1. It is exactly 1 from about 19.1 on, also for an infinity.
- `tanh(0)` is exactly 0, and `tanh(-x)` is the same as `-tanh(x)`.
- The result is off by less than `5e-16` of its size, even for the quietest signals.
- If `x` is NaN, so is the result, which [mutes the sound](app.md#loud-output) if it reaches an output.

### `wrap`

<!-- search: mod, modulo, %, fmod, remainder -->

`wrap(x, minimum, maximum)`

Wraps `x` around at the ends of a range. What leaves the range from `minimum` up to `maximum` at one end comes back in at the other, because its length is added or subtracted as often as needed.

```c
// Peaks that go beyond the range continue from its other end.
const drive = createParam(1, 10, 2);
out[0] = wrap(in[0] * drive, -0.5, 0.5);
```

- `maximum` itself becomes `minimum`: `wrap(4, 1, 4)` is `1`.
- A value within the range stays as it is. One that is moved can end up past an end of the range by a rounding error.
- `wrap(x, 0, 1)` is the same as [`fract(x)`](#fract).
- `wrap(x, 0, n)` is the modulo, for which there is no `%`. Unlike `%` in C, it also brings negative values into the range: `wrap(-1, 0, 4)` is `3`.
- The limits can be different for every sample. If they are equal, the result is NaN, which [mutes the sound](app.md#loud-output) if it reaches an output.

### `abs`

<!-- search: absolute, fabs, rectify, rectifier, magnitude -->

`abs(x)`

The absolute value of `x`. This is `x` without its sign.

```c
// Folds the lower half of the wave up.
out[0] = abs(in[0]);
```

## Rounding

<!-- search: rounding and signs -->

### `floor`

<!-- search: round, int, truncate, ceil, whole, quantize -->

`floor(x)`

Rounds `x` down to a whole number. This is the greatest one that is not above `x`.

```c
// Rounds the input down to steps of 0.1.
out[0] = floor(in[0] * 10) / 10;
```

- Negative numbers are rounded down as well, away from 0: `floor(-1.5)` is `-2`.
- What is left above it is [`fract(x)`](#fract).

### `fract`

<!-- search: fraction, frac, modulo, phase, decimal -->

`fract(x)`

The fraction of `x`, from 0 up to 1. It is the same as `x - floor(x)`.

```c
// A sawtooth wave.
const phase = createZbuf();
phase.write(fract(phase.read() + hzToPhase(220)));
out[0] = (phase.read() - 0.5) * 0.3;
```

- It counts up from the next lower whole number, also for negative numbers: `fract(-0.25)` is `0.75`. The phase of an [oscillator](recipes.md#sine) therefore stays in its range even with a negative frequency.
- The result is below 1, except that rounding makes it exactly 1 if `x` is negative and extremely close to 0.

## Powers

<!-- search: powers and logarithms -->

### `pow`

<!-- search: ^, **, exponent, square, dB, decibels, semitones, MIDI -->

`pow(x, y)`

`x` to the power of `y`. There is no `^` or `**` for this. A recipe shows how to convert [decibels and notes](recipes.md#decibels-and-notes) with it.

```c
// A fade whose curve can be bent.
const bend = createParam(0.2, 5, 2);
const timer = createTimer();
timer.restart(1);
out[0] = in[0] * pow(min(timer.read() / secToSamples(2), 1), bend);
```

- `pow(x, 0)` is exactly 1 and `pow(x, 1)` exactly `x`, whatever `x` is. Whole powers of 2 are exact too, so `pow(2, 3)` is `8`. Others can be off in the last digit, even if they are whole numbers. To square a value, `x * x` is more precise, and faster.
- A negative `x` needs a whole `y`: `pow(-2, 3)` is `-8`, while `pow(-2, 0.5)` is NaN, which [mutes the sound](app.md#loud-output) if it reaches an output.
- If `x` is 0, the result is 0 for a positive `y` and an infinity for a negative one. A result that is too large is an infinity as well.
- The result is off by less than `5e-15` of its size if that is from `1e-6` to `1e6`, or from -120 to 120 dB. Beyond, the error grows along with the number of digits before or after the decimal point, up to `2e-13` for the largest and the smallest results.
- If `x` or `y` is NaN, so is the result, unless `y` is 0.

### `sqrt`

<!-- search: root -->

`sqrt(x)`

The square root of `x`.

```c
// Moves the input between left and right, with the same total power everywhere.
const position = createParam(0, 1, 0.5);
out[0] = in[0] * sqrt(1 - position);
out[1] = in[0] * sqrt(position);
```

- If `x` is less than 0, the result is NaN, which [mutes the sound](app.md#loud-output) if it reaches an output.

### `exp`

<!-- search: e, decay -->

`exp(x)`

The exponential function, e to the power of `x`. The number e is about 2.71828.

```c
// Fades the input out, always losing the same part of what is left.
const timer = createTimer();
timer.restart(1);
out[0] = in[0] * exp(-timer.read() / secToSamples(1));
```

- With `-t / length`, it falls from 1 at the time 0 to about 0.37 after the `length`, 0.14 after twice that and 0.05 after three times. An [envelope](recipes.md#exponential-decay) can use this.
- `exp(0)` is exactly 1, and the result is never negative. Above about 709.78, `x` gives an infinity, and below about -745.13 it gives 0.
- The result is off by less than `2e-16` of its size, about as little as 64-bit numbers allow. Only results below about `1e-308`, which have fewer digits, can be off by more.
- If `x` is NaN, so is the result, which [mutes the sound](app.md#loud-output) if it reaches an output.

### `log`

<!-- search: ln, log10, log2, decibels, dB -->

`log(x)`

The natural logarithm of `x`. It is the inverse of [`exp`](#exp): `log(exp(x))` is `x`, except for rounding.

```c
// Evens out the level: quiet parts are raised more than loud ones.
const amount = createParam(1, 100, 20);
const level = log(1 + amount * abs(in[0])) / log(1 + amount);
out[0] = (in[0] < 0 ? -level : level) * 0.3;
```

- For another base, divide by its logarithm: `log(x) / log(2)` tells how many octaves `x` is above 1.
- `log(1)` is exactly 0, and values below 1 give negative results. 0 gives a negative infinity.
- The result is off by less than `2e-16` of its size, even close to 1, where it is tiny.
- If `x` is less than 0 or NaN, the result is NaN, which [mutes the sound](app.md#loud-output) if it reaches an output.
