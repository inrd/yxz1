# The language

A patch is a list of statements that compute its outputs from its inputs. The whole list runs once for every sample, from top to bottom.

```c
// Plays the left channel of the input at half its level.
out[0] = in[0] * 0.5;
```

## Statements

A statement gives a value to an output channel, to a [variable](#variables) or to a [zbuf](#zbufs). It ends with a semicolon, which is required:

```c
out[0] = in[0];
out[1] = 0.25;
```

`=` takes effect immediately. If an output is assigned more than once, the last value is the one you hear. This patch plays the right channel only:

```c
out[0] = in[0];
out[0] = in[1];
```

An output can only be assigned, and an input can only be read. An empty patch is valid, and silent.

## Channels

`in[0]` is the left channel of the input and `in[1]` the right one. Likewise, `out[0]` is the left channel of the output and `out[1]` the right one. This patch swaps them:

```c
out[0] = in[1];
out[1] = in[0];
```

Channels are whole numbers from 0 to 31. Instead of a number, a [constant expression](#constant-expressions) can select one, for example to give the channels names. A patch has as many channels as the highest one it uses requires:

- A patch with one output, `out[0]`, plays on both sides.
- With two or more outputs, `out[0]` plays on the left and `out[1]` on the right. The others are not heard.
- An output that is never assigned is silent. This patch has two outputs, because it uses `out[1]`, and plays on the right only:

  ```c
  out[1] = in[0];
  ```

- Inputs from `in[2]` on are silent, because the input is stereo. The built-in test source plays the same signal on `in[0]` and `in[1]`.

## Values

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

A statement can have up to 1000 operators, counting minus signs and pairs of parentheses or brackets.

## Variables

`let` declares a variable, which holds a value under a name. The value is required. Further statements can read the variable and assign it again:

```c
let mono = (in[0] + in[1]) * 0.5;
let side = in[0] - mono;
side = side * 2;

// Twice the stereo width.
out[0] = mono + side;
out[1] = mono - side;
```

`const` declares a variable that cannot be assigned again:

```c
const gain = 0.5;
const quiet = in[0] * gain;
out[0] = quiet;
```

Only the name is fixed, not the value: `quiet` is different for every sample. Use `const` for everything that is assigned once, so that a later statement cannot change it by mistake, and `let` for what is computed in several steps.

Variables are computed anew for every sample and keep nothing from one sample to the next. To keep a value, write it to a [zbuf](#zbufs).

A variable has to be declared before the statements that use it, and only once. Names consist of letters, digits and underscores, and cannot start with a digit. Upper and lower case differ. `in`, `out`, `pi`, `samplerate`, `createParam`, `createZbuf`, `let` and `const` are taken by the language. A patch can have up to 10000 variables, whichever way they are declared.

## Params

A param is a number that can be changed from outside while the patch plays. `createParam` takes its minimum, its maximum and its default:

```c
const gain = createParam(0, 1, 0.5);
out[0] = in[0] * gain;
```

The param takes the name of the variable, `gain` here, and reads as a number in the statements after it. It starts at the default and never leaves its range: a value below the minimum becomes the minimum, and one above the maximum becomes the maximum.

Names that start with `create` stand for what happens once, when the patch starts, and not on every sample. Therefore:

- `createParam` can only be the whole value of a `const` or `let`, not a part of an expression.
- The minimum, the maximum and the default have to be finite [constant expressions](#constant-expressions). The minimum has to be less than the maximum, and the default has to lie within the range.
- A param cannot be assigned, not even if it is declared with `let`. To compute something from it, declare another variable:

  ```c
  const LIMIT = 2;
  const width = createParam(0, LIMIT, LIMIT / 2);

  const mono = (in[0] + in[1]) * 0.5;
  const side = (in[0] - in[1]) * 0.5 * width;
  out[0] = mono + side;
  out[1] = mono - side;
  ```

The page shows a slider and a number field for each param. A number typed into the field applies with Enter or when leaving the field. Outside the range, it becomes the nearest end of it.

When the patch is compiled again, a param keeps its value if there was one with the same name before. The value is limited to the new range. A new default therefore only shows with the Reset button, which sets all params to their defaults.

A change applies at once, without smoothing. Such a jump can be heard: changing a gain while a sound plays may crackle.

## Pi and the sample rate

`pi` is the number π. `samplerate` is the number of samples per second, in Hz, at which the patch runs. Together they convert a frequency to radians per sample:

```c
// How far a 1 kHz sine turns from one sample to the next.
const step = 2 * pi * 1000 / samplerate;
out[0] = in[0] * step;
```

The sample rate is often 44100 or 48000, depending on the audio device. It never changes while a patch runs.

## Zbufs

A zbuf keeps one value from each sample to the next. This makes it a delay of one sample, the building block of filters:

```c
const z = createZbuf();

// The difference to the previous sample, which removes low frequencies.
out[0] = in[0] - z.read();
z.write(in[0]);
```

- `z.read()` is a value. It gives what was written on the previous sample, and the [initial value](#the-initial-value) on the first one, which is 0 here.
- `z.write(x);` is a statement. It stores a value for the next sample.

`read` always gives the value of the previous sample, even after a `write`. This patch therefore does the same as the one above:

```c
const z = createZbuf();
z.write(in[0]);
out[0] = in[0] - z.read();
```

This is why a zbuf is not a variable. `=` takes effect immediately, so the order of assignments matters. `write` takes effect on the next sample, so it can be placed wherever the value is ready, and zbufs can feed each other without one of them being a sample late. Only the value that is written depends on the place: it is computed there, from what the variables hold at that point.

Like [`createParam`](#params), `createZbuf` can only be the whole value of a `const` or `let`, and the name cannot be assigned again. A zbuf can be read as often as needed, but written by one statement only. It is not a number itself, so `z` without `.read()` is an error. `read` and `write` are not taken by the language and can still be names of variables.

### The initial value

`createZbuf` can take the value that `read` gives until the first written one arrives. Without it, that is 0. Some patches only work with another one:

```c
// Fades the input out, from full level to silence.
const level = createZbuf(1);
out[0] = in[0] * level.read();
level.write(level.read() * 0.9999);
```

Started at 0, `level` would stay there, because 0 times anything is 0.

Like the values of a param, the initial value has to be a finite [constant expression](#constant-expressions). Every zbuf goes back to it when a [changed patch](#compiling) is compiled, and when the [sound comes back](#loud-output) with the Unmute button.

### Feedback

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

After the input falls silent, feedback goes on with smaller and smaller values. Processors compute very slowly with the tiniest of them, called denormals, which can cause dropouts. `write` therefore stores 0 in place of any value between `-1e-30` and `1e-30`, which is far too quiet to hear. The same goes for the initial value. Infinities and NaN are stored as they are.

### A one-pole lowpass

This filter lets low frequencies pass and turns down those above the cutoff:

```c
const cutoff = createParam(20, 20000, 1000);
const z = createZbuf();

const w = 2 * pi * cutoff / samplerate;
const g = w / (1 + w);

const y = z.read() + g * (in[0] - z.read());
z.write(y);
out[0] = y;
```

- `z` holds the previous output. Each sample, the output moves from there towards the input, by the fraction `g` of the distance. Slow changes of the input are followed, while fast ones are over before the output gets far.
- `w` is the cutoff in radians per sample. From it, `g` becomes a fraction between 0 and 1: close to 0 for a low cutoff, where the output moves slowly, and larger for a higher one.
- Because `g` is always below 1, the output never moves past the input, so this feedback cannot grow.

At the cutoff, the output is about 3 dB quieter than the input, and above it the level falls by about 6 dB per octave. Close to half the sample rate the curve deviates from this: with the cutoff at 20000 and a sample rate of 48000, the output is 4.7 dB quieter there, and higher frequencies fall off less.

## Constant expressions

A constant expression consists only of numbers, `pi`, operators, parentheses and names declared with `const` whose own value is a constant expression. The compiler computes it once, with the same result as if the patch did.

Channels have to be constant expressions, and the result has to be a whole number from 0 to 31:

```c
const LEFT = 0;
const RIGHT = LEFT + 1;

// Plays the right channel of the input on both sides.
out[LEFT] = in[RIGHT];
out[LEFT + 1] = in[RIGHT];
```

A name declared with `let` is never constant, not even if it is assigned only once. Neither is `samplerate`, because it is only known when the patch starts. The same goes for a [param](#params), for what a [zbuf](#zbufs) reads, and for a `const` that depends on an input, a param, a zbuf, `samplerate` or on a `let` variable, like `quiet` [above](#variables).

## Loud output

Full scale is the range from `-1` to `1`. Up to there, what you hear is exactly what the patch computes. Beyond it, the output is protected, because a small typo can make a patch dangerously loud:

- Up to 12 dB above full scale, which is a factor of about 4, the output is clipped to full scale and the page says so.
- Above that, or if an output is an infinity or NaN, both sides are muted before any of it is played. The page shows the reason.

The sound comes back with the next [changed patch](#compiling) that compiles, or with the Unmute button. If the output is still too loud, it is muted again.

Unmute also sets every [zbuf](#zbufs) of the patch back to its [initial value](#the-initial-value), and leaves the params as they are. A patch with [feedback](#feedback) that blew up can therefore be saved without compiling it again: turn down the param that caused it, then unmute.

The main volume comes after this protection. It never raises the level, and changes neither when the output clips nor when it is muted.

## Comments

Everything from `//` to the end of the line is ignored:

```c
// On a line of its own,
out[0] = in[0]; // or after a statement.
```

## Compiling

The code is compiled when you pause while typing, and the new patch takes over from the old one with a short crossfade. A pause in the middle of a number can therefore be heard: on the way to `0.25`, `0.2` is a patch too. Turn off "Compile while typing" to decide yourself when to compile, with the button or Ctrl+Enter (Cmd+Enter on a Mac). These compile at once in either case.

If a change makes no difference to the patch, such as one in a comment or in the name of a variable, the patch keeps playing as it is. Its [zbufs](#zbufs) start over only when a different patch takes over.

The browser remembers the code and this setting when you close or reload the page.

## Errors and warnings

The editor marks errors and warnings in the code while you type. Point at one to read it, or press F8 to go to the next one. Ctrl+Shift+M (Cmd+Shift+M on a Mac) lists them all.

Compiling also lists them below the code, with their line and column. If a patch has errors, the previous patch keeps playing. More can appear once the first ones are fixed.

Warnings point out what is probably a mistake: a variable that is never read, or a zbuf that is never read or never written. They are shown once there are no errors, and the patch plays all the same.
