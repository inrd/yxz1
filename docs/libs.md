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
