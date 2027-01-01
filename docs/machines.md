# Machines

The standard [machines](language.md#machines), which every graph in the [patcher](app.md#patcher) and every patch can use, with [`useMachine`](reference.md#usemachine). Their code can be [read in the app](app.md#machines), and duplicated to make a machine of your own from it.

Sound goes into a machine as `signal` and comes out of it under the same name, so they all fit together, as in `echo({ signal: fm({ gate }).signal }).signal`. The effects are in stereo, except for the `Lowpass Gate`, so theirs is a [pair](language.md#pairs) of the left side and the right one. A sound with a single channel goes to both sides. Only `Math`, the `Filter`, the `Mixer` and a few others have more names, because they have several inputs or outputs.

No machine has an input to move one of its knobs, because each knob takes a cable itself. In code, the call can set each param to a signal.

## Sources

<!-- search: instrument, voice, synth, synthesizer, oscillator, VCO, sound source, wave, waveform, sine, triangle, saw, square, pulse, PWM, hard sync, linear FM, Chip, wavetable, 8-bit, chiptune, lo-fi, retro, FM, frequency modulation, bell, electric piano, bass, Strike, percussion, mallet, marimba, glass, wood, metal, skin, plucked string, physical model, Complex, complex oscillator, wavefolder, fold, drone, sync, vibrato, Sampler, sample, audio file, timestretch, break, slice, Grain Cloud, granular, texture, Noise, white noise, pink noise, brown noise, hiss, crackle, wind, rain, Arpeggio, Beat, Pad, drums, chords, player -->

These make a sound by themselves, without an input for one. The `Sampler` and the `Grain Cloud` need [audio files](app.md#audio-files-of-a-patch) for that. `Arpeggio`, `Beat` and `Pad` are those of the [test source](app.md#test-source) with all of their params. They play along with [Play and the tempo](app.md#tempo), and start with values that were picked for them, not with the defaults.

### `Arpeggio`

<!-- code -->

`arpeggio({ ... })`

Plays the notes of four chords one after the other, again and again.

Outputs:

- `signal`: The melody, in mono.

Params:

- `stepsPerBeat`: How many notes there are per beat. *2 to 4, default 4, in steps of 1.*
- `root`: The note number on which the scale starts. Turn it to move everything up or down. *43 to 54, default 48, in steps of 1.*
- `scale`: The notes that the chords are made of. *`major`, `minor`, `dorian`, `lydian`, `mixolydian`, `harmonicMinor`, `majorPentatonic`, `minorPentatonic`, `hiraJoshi`, default `major`.*
- `chords`: The four chords, each by the step of the scale on which it starts. *4 values, 0 to 5, step 1.*
- `beatsPerChord`: How many beats a chord lasts. *2 to 4, default 4, in steps of 2.*
- `direction`: The way through the notes of a chord: up, down, up and down again, or mixed up. *`up`, `down`, `upDown`, `mixed`, default `up`.*
- `size`: How many notes of a chord it goes through. More of them reach higher. *3 to 6, default 4, in steps of 1.*
- `mixed`: Which note each step plays while the `direction` is `mixed`. *16 values, 0 to 1.*
- `density`: How many of the steps have a note. Turn it down for more rests. *0.6 to 1, default 0.8.*
- `rests`: Decides for each step how soon it becomes a rest as the `density` goes down. *16 values, 0 to 1.*
- `accents`: How loud each step is. *16 values, 0.5 to 1.*
- `wave`: The sound: a bright saw, a hollow pulse, or FM, which can sound like a bell. *`saw`, `pulse`, `fm`, default `saw`.*
- `detune`: How far the two waves of a note are apart. Turn it up for a thicker sound. *0 to 0.12, default 0.05.*
- `width`: How narrow the pulse is: hollow at 0.5, and thin and nasal below. Only for `pulse`. *0.2 to 0.5, default 0.3.*
- `ratio`: The character of the FM. Each number is another set of overtones. Only for `fm`. *1 to 4, default 2, in steps of 1.*
- `depth`: How bright and metallic the FM is. Only for `fm`. *0.5 to 3, default 1.5.*
- `brightness`: How bright the notes are once they have settled. *1.5 to 6, default 3.*
- `sweep`: How much brighter each note starts, for a sharper pluck. *0 to 10, default 4.*
- `resonance`: How much the filter rings as each note gets darker. *0.7 to 3, default 1.5.*
- `decayMs`: How long a note rings, in ms. *150 to 700, default 300.*

<!-- /code -->

### `Beat`

<!-- code -->

`beat({ ... })`

Plays a loop of four bars on four FM drums: a kick, a snare, a metal and a blip.

Outputs:

- `signal`: The drums, in mono.

Params:

- `swing`: How much later every other step comes. Turn it up for a groove that leans back. *0 to 0.3, default 0.1.*
- `beat`: Where the main snares are: on the second and the fourth beat with `straight`, on the third with `half`, which feels half as fast, or just after it with `broken`. *`straight`, `half`, `broken`, default `straight`.*
- `kickDensity`: How many hits the kick has. *0.3 to 0.9, default 0.6.*
- `snareDensity`: How many hits the snare has, besides the main ones. *0.2 to 0.9, default 0.5.*
- `metalDensity`: How many hits the metal has, which is the hi-hat of the kit. *0.4 to 1, default 0.7.*
- `blipDensity`: How many hits the blip has, a short note on top. *0.15 to 0.6, default 0.35.*
- `metalLength`: After how many steps the metal repeats. With anything but 16, it shifts against the beat. *5 to 16, default 16, in steps of 1.*
- `blipLength`: After how many steps the blip repeats. An odd number keeps the loop moving. *5 to 32, default 13, in steps of 1.*
- `rollDensity`: How often a hit turns into a quick roll. *0.03 to 0.25, default 0.12.*
- `rollSlope`: Whether rolls get louder, above 0, or quieter, below. *-0.8 to 0.8, default 0.4.*
- `kicks`: A number for each step. The lower it is, the sooner the step gets a kick as the `kickDensity` goes up. *32 values, 0 to 1.*
- `snares`: A number for each step. The lower it is, the sooner the step gets a snare as the `snareDensity` goes up. *32 values, 0 to 1.*
- `metals`: A number for each step. The lower it is, the sooner the step gets a metal as the `metalDensity` goes up. *16 values, 0 to 1.*
- `blips`: A number for each step. The lower it is, the sooner the step gets a blip as the `blipDensity` goes up. *32 values, 0 to 1.*
- `rolls`: A number for each step. The lower it is, the sooner the step gets a roll as the `rollDensity` goes up. *32 values, 0 to 1.*
- `rollSizes`: How quick the roll of each step is: 2 hits at 0, then 3, 4 and 6, up to 8 hits at 4. *32 values, 0 to 4, step 1.*
- `accents`: How loud each step is. *32 values, 0.45 to 1.*
- `kickHz`: The pitch of the kick in Hz. *38 to 60, default 48.*
- `kickBend`: How far the pitch of the kick falls at the start, in octaves. More of it gives a harder click. *1.5 to 4.5, default 3.*
- `kickBendMs`: How long the pitch of the kick takes to fall, in ms. Short is a click, long is a thump. *4 to 14, default 8.*
- `kickRatio`: The overtones of the kick. *0.5 to 4, default 1.5.*
- `kickDepth`: How strong the overtones of the kick are. At 0, it is a clean, round kick. *0 to 3, default 1.*
- `kickDecayMs`: How long the kick rings, in ms. *60 to 260, default 130.*
- `snareHz`: The pitch of the snare in Hz. *130 to 340, default 200.*
- `snareBend`: How far the pitch of the snare falls at the start, in octaves. *0 to 2, default 0.7.*
- `snareRatio`: The overtones of the snare, from woody to metallic. *1.3 to 5, default 2.3.*
- `snareDepth`: How strong the overtones of the snare are. *1.5 to 6, default 3.*
- `snareHiss`: How much noise is in the snare. *0.3 to 1, default 0.6.*
- `snareDecayMs`: How long the snare rings, in ms. *25 to 110, default 60.*
- `metalHz`: The pitch of the metal in Hz. *2200 to 6500, default 4000.*
- `metalRatio`: The overtones of the metal. *1.15 to 2.9, default 1.6.*
- `metalDepth`: How strong the overtones of the metal are. More of it sounds rougher. *1 to 5, default 2.5.*
- `metalHiss`: How much noise is in the metal. *0 to 0.6, default 0.2.*
- `metalDecayMs`: How long a closed hit of the metal rings, in ms. *6 to 30, default 14.*
- `metalOpen`: How many times longer the open hits ring. *2 to 8, default 4.*
- `blipHz`: The pitch of the blip in Hz, before its notes. *140 to 1100, default 400.*
- `blipNotes`: The notes of the blip, in semitones up or down. *16 values, -12 to 19, step 1.*
- `blipBend`: How far the pitch of the blip falls at the start, in octaves. *0 to 3.5, default 1.5.*
- `blipBendMs`: How long the pitch of the blip takes to fall, in ms. It is never longer than a click. *1.5 to 7, default 3.*
- `blipRatio`: The overtones of the blip, from a dull knock to a bell. *0.3 to 7, default 1.4.*
- `blipDepth`: How strong the overtones of the blip are. *0.5 to 7, default 2.5.*
- `blipDecayMs`: How long the blip rings, in ms. *8 to 70, default 25.*
- `drive`: How hard the whole kit is pushed. Turn it up to glue the drums together and make them dirtier. *1 to 2.5, default 1.5.*

<!-- /code -->

### `Chip`

<!-- code -->

`chip({ sync, ... })`

An oscillator from the time of small sound chips: draw its waves with sliders, and play them back in coarse steps.

Inputs:

- `sync`: Restarts the wave each time this rises through 0. Connect the sound of an Oscillator, which then sets the pitch.

Outputs:

- `signal`: The sound, in mono. It goes on all the time, so send it through a Lowpass Gate for notes.

Params:

- `note`: The note number of the pitch, which glides without steps. 45 is a low A, and 12 more is an octave up. *24 to 96, default 45.*
- `tune`: How far the pitch is from the `note`, in semitones. A little sets two oscillators apart for a thicker sound, and -12 makes one the sub of the other. With a cable at `sync`, it changes the timbre and not the pitch, so sweep it. *-36 to 36, default 0.*
- `waveA`: The first wave, drawn from left to right. Big jumps between the sliders sound bright, and gentle slopes warm. *32 values, -1 to 1.*
- `waveB`: The second wave, which is only heard with `morph`. Draw one that differs a lot from the first for a wide sweep. *32 values, -1 to 1.*
- `morph`: Turns the first wave into the second. Move it slowly to keep the sound alive. With few `bits`, it goes in steps. *0 to 1, default 0.*
- `soft`: On, the wave goes in straight lines from slider to slider and not in steps, which is rounder and duller. *Off or on, default off.*
- `bits`: How finely the height of the wave is stored. At 2, only the coarsest shape is left, harsh and buzzing. At 8, it is nearly as you drew it. *2 to 8, default 4, in steps of 1.*
- `rateHz`: The sample rate, in Hz. Turn it down for a rough, clanging sound with tones that are out of tune with the note, and sweep it for a digital howl. High notes get rough first. *500 to 48000, default 16000.*
- `level`: The level. Above 0.5, an uneven wave can go beyond full scale. *0 to 1, default 0.3.*

<!-- /code -->

- It has no gate and no envelope. To get notes in a patch, send it through a [`Lowpass Gate`](#lowpass-gate), or multiply it with an [`Envelope`](#envelope).
- One wave alone stands still. Connect a slow [`LFO`](#lfo) or an [`Envelope`](#envelope) to `morph`, or a [`Shift Register`](#shift-register) for another timbre with each step.
- For a cleaner tone, turn `bits` and `rateHz` all the way up and `soft` on. High notes still get a little rough. To take the edge off, put a [`Filter`](#filter) behind it.
- For glitches, move `rateHz` with a random signal, such as that of [`Sample and Smooth`](#sample-and-smooth).
- A drawing that repeats itself, such as the same 16 sliders twice, sounds an octave higher.
- For a plain wave without the roughness, use the [`Oscillator`](#oscillator).

### `Complex`

<!-- code -->

`complex({ ... })`

Sounds all the time: a sine is folded, while a second oscillator moves its pitch, its level and how far it folds.

Outputs:

- `signal`: The sound, in mono. It goes on all the time, so send it through a Lowpass Gate for notes.

Params:

- `note`: The note number of the pitch, which glides without steps. 45 is a low A, and 12 more is an octave up. *24 to 96, default 45.*
- `tuning`: What the second oscillator follows, which is only heard through what it does. With `ratio`, it follows the note, and the timbre stays the same. With `hz`, it stays at `modHz`. *`ratio`, `hz`, default `ratio`.*
- `ratio`: How many times faster than the note the second oscillator runs. Whole numbers are in tune, a little beside one keeps the sound moving, and others sound like metal. *0.25 to 12, default 2.005.*
- `modHz`: The frequency of the second oscillator while the `tuning` is `hz`. Below 20, it is a vibrato or a slow swing. *0.05 to 5000, default 3.*
- `wave`: The shape of the second oscillator. `sine` is the softest, and `pulse` jumps between two sounds. *`sine`, `triangle`, `pulse`, default `sine`.*
- `sync`: On, the second oscillator restarts the first one and sets the pitch. `note` then only changes the timbre. *Off or on, default off.*
- `pitchMod`: How far the second oscillator bends the pitch. A little is a vibrato or a growl, and a lot is noisy and metallic. *0 to 8, default 0.5.*
- `levelMod`: How far it lowers the level, for a tremolo or a rough edge. At 1, down to silence. *0 to 1, default 0.*
- `foldMod`: How far it moves the `fold`, in dB, for a timbre that never stands still. *0 to 12, default 4.*
- `fold`: How often the wave is folded back, in dB. This is the main knob for the brightness: at 0, it is nearly a sine. *0 to 24, default 10.*
- `bias`: How uneven the folding is. Turn it up for a fuller sound with even overtones. *0 to 1, default 0.2.*
- `level`: The level. Above the default, much `bias` can go beyond full scale. *0 to 1, default 0.3.*

<!-- /code -->

- It has no gate and no envelope. To get notes in a patch, send it through a [`Lowpass Gate`](#lowpass-gate), or multiply it with an [`Envelope`](#envelope).
- A cable from the same envelope to `fold` makes each note start bright.
- It is mostly shaped by its `fold`, so it is bright even with all three modulations at 0. They can be used together. For a softer tone, turn the `fold` down first.
- With `sync` on and the `tuning` at `ratio`, the pitch still follows the note, `ratio` times higher.
- The sine is folded as with [`wavefold`](libs.md#wavefold).

### `FM`

<!-- code -->

`fm({ gate, ... })`

Plays a note each time its gate opens, with a sine that a second one modulates: bells, electric pianos, basses.

Inputs:

- `gate`: Plays a note each time it opens. How long it stays open makes no difference.

Outputs:

- `signal`: The notes, in mono.

Params:

- `play`: Plays the note by hand. *Button.*
- `note`: The note number of the pitch. 48 is a low C, and 12 more is an octave up. *24 to 96, default 48.*
- `ratio`: The character of the sound. Whole numbers are in tune, and others sound like bells and metal. *0.25 to 12, default 2.*
- `depth`: How bright a note starts. At 0, it is a plain sine. *0 to 12, default 3.*
- `feedback`: Makes the sound rougher, up to noise. *0 to 2, default 0.*
- `attackMs`: How long a note takes to rise, in ms. Turn it up for a soft start. *1 to 500, default 2.*
- `decayMs`: How long a note rings, in ms. *50 to 8000, default 1500.*
- `depthMs`: How fast a note gets darker, in ms. Short is a pluck, long stays bright. *10 to 8000, default 600.*
- `level`: The level. *0 to 1, default 0.4.*

<!-- /code -->

- Connect the `gate` of a [`Clock`](#clock) or a [`Shift Register`](#shift-register) to play it, and a [`Quantizer`](#quantizer) to its `note`.
- Its notes always fade out. For a tone that goes on, use the [`Oscillator`](#oscillator) or [`Complex`](#complex).
- For a bell, try a `ratio` such as 3.5 with a long `decayMs`. For a bass, a `ratio` of 1 and a short `depthMs`.
- The sound is that of [`fm`](libs.md#fm).

### `Grain Cloud`

<!-- code -->

`grainCloud({ clock, reset, ... })`

Turns your audio files into a cloud of short, overlapping pieces.

Inputs:

- `clock`: Starts a grain each time it opens, on top of those of `rateHz`. Turn that down to 0 to play every grain from here.
- `reset`: Jumps back to `position` each time it opens, from wherever `speed` has moved to.

Outputs:

- `signal`: The sound, in stereo. It goes on all the time, so send it through a Lowpass Gate or a Mixer to shape it. *Stereo.*
- `gate`: Opens for a moment with each grain. Connect it to something else that should play along.
- `end`: Opens for a moment when `speed` has moved past an end of the file, and starts from the other one.

Params:

- `samples`: The files to play. Drop several at once. *Up to 16 audio files.*
- `pick`: Which of the files the grains come from, from the first one at 0 to the last one at 1. *0 to 1, default 0.*
- `pickSpread`: How far a grain can stray from there to other files, at random. Turn it up to melt several files into one cloud. *0 to 1, default 0.*
- `position`: Where in the file the grains start, from its beginning at 0 to its end at 1. Connect a slow LFO to wander through it. *0 to 1, default 0.*
- `speed`: How fast it moves on from there: 1 is as fast as the file, 0.1 stretches it to ten times its length, and 0 stands still. Below 0, it moves backwards. The pitch stays the same. *-2 to 2, default 0.25.*
- `scatterMs`: How far from there a grain can start at random, in ms. A little hides that the sound is stretched, and a lot smears it. *0 to 5000, default 30.*
- `rateHz`: How many grains start per second. Few are single drops, and many a dense cloud. At 0, only the `clock` starts them. *0 to 200, default 25.*
- `jitter`: How random the starts of the grains are. At 0, they are even, which can sound like a tone. *0 to 1, default 0.5.*
- `lengthMs`: How long a grain plays, in ms. Short ones sound rough, and long ones keep more of the sound. *5 to 1000, default 150.*
- `window`: How a grain fades in and out. `tukey` keeps the most of the sound, and `blackmanHarris` is the softest. *`hann`, `sine`, `triangle`, `tukey`, `blackman`, `blackmanHarris`, `gaussian`, default `hann`.*
- `reverse`: The chance that a grain plays backwards, from none of them at 0 to all at 1. *0 to 1, default 0.*
- `note`: The pitch as a note number, which each grain keeps. 60 plays the file as it is, and 12 more is an octave up. *24 to 96, default 60.*
- `tune`: How far the pitch is from the `note`, in semitones. *-36 to 36, default 0.*
- `detune`: How far off each grain can be at random, in semitones. A little is lush, and a lot scatters notes. *0 to 12, default 0.*
- `width`: From both sides as they are in the file at 0 to grains anywhere between them at 1. *0 to 1, default 0.5.*
- `level`: The level. *0 to 1, default 0.7.*

<!-- /code -->

### `Noise`

<!-- code -->

`noise1({ ... })`

A steady hiss, rush or rumble, or single clicks at random times: for drums, wind and rain, and to make a Resonator ring.

Outputs:

- `signal`: The sound, in mono. It goes on all the time, so send it through a Lowpass Gate for single hits.

Params:

- `color`: The sound: `white` is a bright hiss, `pink` a softer rush like a waterfall, and `brown` a deep rumble like far thunder. `crackle` is single clicks at random times, some loud and some quiet, like dust on a record. *`white`, `pink`, `brown`, `crackle`, default `white`.*
- `density`: How many clicks the `crackle` has per second, on average. A few make a Resonator ring in single notes, hundreds are rain, and thousands run together into noise. The other sounds ignore it. *0.5 to 5000, default 20.*
- `level`: The level. All colors are about equally strong, but `white` sounds the loudest and `brown` the softest. *0 to 1, default 0.7.*

<!-- /code -->

- It has no gate and no envelope. For a snare or a hi-hat, send it through a [`Lowpass Gate`](#lowpass-gate) with a short `decayMs`, and open that with a [`Clock`](#clock) or a sequencer.
- For wind, take `pink` or `brown`, send it through a [`Filter`](#filter) with some resonance, and move its `cutoffHz` slowly with an [`LFO`](#lfo).
- A [`Resonator`](#resonator) behind it turns steady noise into a drone with a pitch, as if someone blew on it. With `crackle` and a low `density`, it plays single notes at random times, each as loud as its click.
- Connect something slow to `density`, so that the clicks come in showers.
- Single clicks are quiet, because each is so short. They get louder as the `density` goes up.
- For a wide sound, take two of them, and pan one to the left and one to the right in a [`Mixer`](#mixer). Each plays a noise of its own.
- To take the noise out of a sound, use the [`Noise Gate`](#noise-gate) instead.
- `pink` and `brown` are those of [`std_noise`](libs.md#std_noise), and `white` is [`noise`](reference.md#noise), at the same level.

### `Oscillator`

<!-- code -->

`oscillator({ sync, fm, ... })`

A plain, steady tone with one of the basic waves, as the start of a sound for filters, folders and gates to shape.

Inputs:

- `sync`: Restarts the wave each time this rises through 0. Connect the sound of a second Oscillator, which then sets the pitch.
- `fm`: Bends the pitch as fast as you like, for FM. Connect the sound of a second Oscillator, best a sine, and set the depth with `pitchMod`.

Outputs:

- `signal`: The sound, in mono. It goes on all the time, so send it through a Lowpass Gate for notes.

Params:

- `note`: The note number of the pitch, which glides without steps. 45 is a low A, and 12 more is an octave up. *24 to 96, default 45.*
- `tune`: How far the pitch is from the `note`, in semitones. A little sets two oscillators apart for a thicker sound, and -12 makes one the sub of the other. With a cable at `sync`, it changes the timbre and not the pitch, so sweep it. *-36 to 36, default 0.*
- `wave`: The sound: `sine` is pure, `triangle` soft and a little hollow, `saw` bright and full, and `pulse` hollow or nasal. *`sine`, `triangle`, `saw`, `pulse`, default `saw`.*
- `width`: How uneven the wave is. At 0.5, the pulse is a square, and it gets thin and nasal towards both ends. The triangle gets brighter there, nearly a saw. Move it slowly for a wide, lively sound. The other waves ignore it. *0.05 to 0.95, default 0.5.*
- `pitchMod`: How far the sound at `fm` bends the pitch. A little adds a few overtones, and a lot is noisy and metallic. Move it with an envelope for a bright start. Without a cable at `fm`, it does nothing. *0 to 8, default 1.*
- `level`: The level. Above 0.5, a narrow pulse can go beyond full scale. *0 to 1, default 0.3.*

<!-- /code -->

- It has no gate and no envelope. To get notes in a patch, send it through a [`Lowpass Gate`](#lowpass-gate), or multiply it with an [`Envelope`](#envelope).
- For a thicker sound, connect the same [`Quantizer`](#quantizer) to the `note` of two of them, set the `tune` of one to about 0.1, and put them together with a [`Mixer`](#mixer). For a sub, set it to -12 instead, with the `sine`.
- For hard sync, connect the `signal` of one to the `sync` of another, give both the same `note`, and move the `tune` of the second one with an [`Envelope`](#envelope) or an [`LFO`](#lfo). Its own pitch should be the higher one.
- For FM, connect the `signal` of one to the `fm` of another, and only listen to the second one. Give both the same `note`, so that the timbre stays the same for each pitch, and choose it with the `tune` of the first: 0, 12, 19.02 and 24 are 1, 2, 3 and 4 times the frequency, and most others sound like metal. The depth is the `level` of the first times `pitchMod`, so an [`Envelope`](#envelope) at `pitchMod` makes the start of a note bright.
- `fm` bends the pitch by a number of Hz, up and down alike, so it stays in tune. A cable into `tune` bends it in semitones instead, which sounds higher the deeper it goes. What does not swing around 0, such as an envelope at `fm`, moves the pitch itself.
- The first one sounds best at the `sync` as a `sine`, `triangle` or `saw`. A `pulse` adds a little roughness to high notes, and a gate more of it, but a slow gate is good to start each note in the same way.
- For a brighter tone that moves by itself, use [`Complex`](#complex). The waves are those of [`std_osc`](libs.md#std_osc).

### `Pad`

<!-- code -->

`pad({ ... })`

Holds four chords one after the other, again and again, with notes that swell and fade.

Outputs:

- `signal`: The chords, in mono.

Params:

- `barsPerChord`: How many bars a chord lasts. *2 to 4, default 2, in steps of 2.*
- `root`: The note number on which the scale starts. Turn it to move everything up or down. *36 to 47, default 41, in steps of 1.*
- `scale`: The notes that the chords are made of. *`major`, `minor`, `dorian`, `lydian`, `mixolydian`, `majorPentatonic`, `minorPentatonic`, default `major`.*
- `chords`: The four chords, each by the step of the scale on which it starts. *4 values, 0 to 5, step 1.*
- `voicing`: How the notes of a chord are spread: close together, open, in fourths, or wide. *`open`, `close`, `fourths`, `wide`, default `open`.*
- `tops`: Moves the highest note of each chord, for a slow melody. *4 values, 0 to 2, step 1.*
- `spread`: How far apart the notes of a chord come in. Turn it up for chords that build up note by note. *0.3 to 0.8, default 0.5.*
- `attack`: Which part of its time a note takes to swell. *0.15 to 0.4, default 0.3.*
- `release`: Which part of its time a note takes to fade. *0.2 to 0.5, default 0.4.*
- `wave`: The sound: a rich saw, a hollow pulse, or the soft bells of FM. *`saw`, `pulse`, `fm`, default `saw`.*
- `detune`: How far the waves of a note are apart. More of it is thicker and moves more. *0.04 to 0.18, default 0.1.*
- `ratio`: The character of the FM. Each number is another set of overtones. Only for `fm`. *1 to 4, default 2, in steps of 1.*
- `depth`: How bright the FM is. Only for `fm`. *0.3 to 1.8, default 0.9.*
- `brightness`: How much of the highs gets through. Turn it down for a pad in the background. *1.5 to 7, default 3.*
- `resonance`: How much the filter rings, which makes its movement easier to hear. *0.6 to 1.8, default 0.9.*
- `motionHz`: How fast the sound opens and closes, in swings per second. *0.04 to 0.3, default 0.1.*
- `motion`: How far it opens and closes. *0.1 to 0.6, default 0.3.*

<!-- /code -->

### `Sampler`

<!-- code -->

`sampler({ gate, ... })`

Plays your audio files: one-shots, loops, breaks and slices of them, at any pitch, with the rough timestretch of old samplers.

Inputs:

- `gate`: Starts the sound each time it opens. With `hold`, it also stops when the gate closes.

Outputs:

- `signal`: The sound, in stereo. A new start replaces the last one, without a click. *Stereo.*
- `end`: Opens for a moment when the sound has reached its end, and after each round of a loop. Connect it to what should happen next.

Params:

- `play`: Starts the sound by hand. *Button.*
- `samples`: The files to play. Drop several at once. *Up to 16 audio files.*
- `pick`: Which of the files plays, from the first one at 0 to the last one at 1. Connect something random or a sequencer. *0 to 1, default 0.*
- `live`: Off, `pick`, `slice` and all else about the place wait for the next start. On, they cut into the sound while it plays, which goes on at the same point of the other file or slice. *Off or on, default off.*
- `start`: Where in the file it starts, from its beginning at 0 to its end at 1. *0 to 1, default 0.*
- `length`: How much of the file plays, where 1 is all that is left of it after `start`. *0.001 to 1, default 1.*
- `slices`: Into how many slices of the same length this part is cut, of which only one plays. 16 fits a break of one bar. *1 to 64, default 1, in steps of 1.*
- `slice`: Which of the slices plays, from the first one at 0 to the last one at 1. Without slices, it does nothing. *0 to 1, default 0.*
- `reverse`: Plays it backwards. *Off or on, default off.*
- `note`: The pitch as a note number. 60 plays the file as it is, and 12 more is an octave up and twice as fast. *24 to 96, default 60.*
- `tune`: How far the pitch is from the `note`, in semitones. *-36 to 36, default 0.*
- `stretch`: How much longer it gets without a change of the pitch: 1 leaves it as it is, 2 takes twice as long, and 0.5 half as long. *0.25 to 20, default 1.*
- `cycleMs`: The length of the pieces that the stretch repeats or leaves out, in ms. Short ones buzz with a note of their own, and long ones stutter. Sweep it while a stretched sound plays. *5 to 200, default 40.*
- `crude`: How rough the seams between these pieces are, from a soft crossfade at 0 to hard cuts at 1. *0 to 1, default 0.7.*
- `sync`: On, the part or the slice takes as long as `syncBeats` at the tempo, whatever its pitch is, and `stretch` does nothing. *Off or on, default off.*
- `syncBeats`: How many beats it takes while `sync` is on. A bar has four. *0.25 to 32, default 4, in steps of 0.25.*
- `loop`: What happens at the end: 0 stops, 1 starts over, and 2 goes back and forth. *0 to 2, default 0, in steps of 1.*
- `loopMs`: How much of the sound loops, in ms at its own pitch. Turn it down for a stutter, and to a few ms for a tone. At its highest, all of it does. *2 to 10000, default 10000.*
- `hold`: Off, the sound plays to its end or loops on, however short the gate is. On, it stops when the gate closes. *Off or on, default off.*
- `attackMs`: How long it takes to fade in, in ms. *0 to 2000, default 0.*
- `releaseMs`: How long it takes to fade out, in ms: after the gate with `hold`, and towards the end if it does not loop. *0 to 5000, default 5.*
- `level`: The level. *0 to 1, default 0.7.*

<!-- /code -->

### `Strike`

<!-- code -->

`strike({ gate, ... })`

Strikes wood, metal, glass, a bell or a drum, or plucks a string, each time its gate opens.

Inputs:

- `gate`: Plays a note each time it opens. How long it stays open makes no difference.

Outputs:

- `signal`: The notes, in mono. Up to four of them ring at the same time, and one more stops the oldest.

Params:

- `play`: Plays the note by hand. *Button.*
- `note`: The note number of the pitch, which a note keeps until it has faded out. 57 is an A, and 12 more is an octave up. *24 to 96, default 57.*
- `tune`: How far the pitch is from the `note`, in semitones. Turn it down for a skin or a deep bell, while a cable plays the notes. *-36 to 36, default 0.*
- `material`: What is played: `wood` is a marimba, `metal` a glockenspiel, `glass` a bowl, `bell` a church bell and `skin` a drum. They are struck, and the `string` is plucked. *`wood`, `metal`, `glass`, `bell`, `skin`, `string`, default `wood`.*
- `strength`: How hard each note is played. A softer one is quieter and darker too, so connect something random for a livelier rhythm. At 0, there is no note. *0 to 1, default 0.7.*
- `hardness`: What strikes it, from soft felt at 0 to metal at 1. Turn it up for a brighter note with a click. The `string` ignores it. *0 to 1, default 0.5.*
- `position`: Where it is played, from the edge to the middle at 0.5. Near the edge, it is thin and bright, and in the middle hollow. *0.01 to 0.5, default 0.15.*
- `decay`: How long a note rings, compared to what is natural for the material, which is 1. Turn it down for short, dry notes. *0.05 to 4, default 1.*
- `damping`: How fast a note gets dark. Below 0, it stays bright for longer than is natural, like metal, and above 0 it soon sounds dull, as with a hand on it. *-1 to 1, default 0.*
- `level`: The level. Above the default, long notes that ring together can go beyond full scale. *0 to 1, default 0.4.*

<!-- /code -->

- It needs only a gate and a note, such as those of a [`Shift Register`](#shift-register) with a [`Quantizer`](#quantizer), or of a [`Step Sequencer`](#step-sequencer).
- `strength` and `hardness` are what makes a pattern sound played. Connect something that changes with each note to them, such as the `value` of the [`Shift Register`](#shift-register) or a random one from [`Sample and Smooth`](#sample-and-smooth).
- A note takes its pitch, its `material` and all other knobs except the `level` with it when the gate opens. Turning them only changes the next one.
- The `bell` hums an octave below its note, for a long time. For a church bell, turn the `tune` down.
- For percussion, take the `skin` or the `wood` with a low `decay`. For a bright wire, take the `string` with the `damping` below 0 and a small `position`.
- To let any other sound ring like these materials, take the [`Resonator`](#resonator).
- The sounds are those of [`strike`](libs.md#strike) and [`pluck`](libs.md#pluck).

## Sequencing

<!-- search: control, voltage, cv, modular, generative, sequence, sequencer, Clock, metronome, gate, trigger, reset, step, tempo, sync, note length, swing, shuffle, pulse width, duty cycle, rate, Hz, play, stop, Divider, clock divider, divide, division, multiply, multiplier, ratchet, polyrhythm, polymeter, Chance, probability, Bernoulli, coin toss, skip, burst, roll, repeat, glitch, accelerate, fill, Euclidean, bjorklund, even, spread, hits, pulses, rotate, tresillo, Shift Register, random, loop, bits, seed, melody, rhythm, lock, mutate, evolving, Step Sequencer, sliders, pattern, Gate Sequencer, toggles, drums, drum machine, direction, backward, reverse, Gate Shaper, threshold, comparator, hysteresis, delay, echo, length, duration, hold, one-shot, invert, Quantizer, scale, key, root, note, pitch -->

These make no sound by themselves. They give the signals that decide what others play, and when:

```c
// A melody that changes slowly, in a scale of your choice.
const clock = useMachine('Clock');
const shiftRegister = useMachine('Shift Register');
const quantizer = useMachine('Quantizer');
const fm = useMachine('FM');
const { gate, reset } = clock();
const loop = shiftRegister({ clock: gate, reset });
const { note } = quantizer({ value: loop.value, gate: loop.gate });
out = fm({ note, gate: loop.gate }).signal;
```

Their outputs are those of [`cv`](reference.md#cv), so they are silent when you open them by themselves. A [scope](app.md#scopes) then shows what they do. A gate is 1 while it is open, and 0 otherwise. At the inputs `clock`, `gate` and `reset`, everything above 0 counts as open, so an LFO or a sound works there too.

All that has a `reset` starts over with the next gate, or with the current one if both open at once. With the `reset` of the `Clock`, this happens each time Play is switched on. Any slower gate works too, for example one of a `Divider`.

### `Chance`

<!-- code -->

`chance({ clock, reset, ... })`

Sends each gate of a clock to one of two sides by chance, and turns some of them into bursts of quick ones.

Inputs:

- `clock`: The gates to decide about. Anything above 0 is open.
- `reset`: Starts the loop over with the next gate. Without a `loop`, it does nothing.

Outputs:

- `gateA`: The gates that chance sends to this side.
- `gateB`: All other gates. Leave it without a cable to skip them.

Params:

- `chance`: How often a gate goes to `gateA`. At 0.5, both sides get about as many. *0 to 1, default 0.7.*
- `burst`: How often a gate turns into a burst of quick ones. *0 to 1, default 0.15.*
- `maxTimes`: The most gates that a burst has. Each has a random number of them, from 2 on. *2 to 8, default 4, in steps of 1.*
- `bend`: Whether a burst speeds up, above 0, or slows down, below. At 0, it is even. *-1 to 1, default 0.*
- `loop`: How many of the latest steps repeat. At 0, all are new. Turn it up when you hear something that you want to keep. *0 to 32, default 0, in steps of 1.*
- `seed`: Another number gives other decisions, and the same one always gives the same ones. *0 to 100, default 0, in steps of 1.*

<!-- /code -->

- For a low and a high part that share the steps, connect `gateA` and `gateB` to two instruments. If only one of them has a cable, `chance` is how often there is a gate at all.
- Turning `burst` up while a `loop` is on adds bursts to those that are there, because the knobs do not change the random numbers.
- The steps that a loop has caught are lost when you load the patch again, or change the code of the machine. For a loop that always comes back, set its length first, and then turn the `seed` until you like it.
- What is decided for a step stays until the next gate. A burst stays on the side of its gate, and takes as long as its step. All other gates are as long as those of the clock.
- A burst goes by the length of the steps before, so the first step has none, and with a very fast clock, a burst has fewer gates. For bursts with a fixed number, use the `gateFast` of a [`Divider`](#divider).
- Its scope shows `gateA` above `gateB`.

### `Clock`

<!-- code -->

`clock({ ... })`

A steady gate, for sequencers and envelopes to move on with.

Outputs:

- `gate`: Opens at the start of each step, and closes before the next one.
- `reset`: Opens for a moment with the first step after Play is switched on. Connect it to the reset of others, so that they start together.

Params:

- `sync`: On, a step takes the `noteLength` and follows the tempo. Off, the steps have a `rateHz` of their own. *Off or on, default on.*
- `noteLength`: How long a step takes while `sync` is on. A bar has four beats. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, `1 bar`, `2 bars`, `4 bars`, `8 bars`, default `1/16`.*
- `rateHz`: How many steps there are per second while `sync` is off. Fast ones become a tone. *0.1 to 1000, default 8.*
- `swing`: How much later every other step comes, for a groove. At 0, the steps are even. *0 to 0.5, default 0.*
- `width`: For which part of a step the gate is open. Turn it down for short plucks, and up for notes that are held. *0.05 to 0.95, default 0.5.*

<!-- /code -->

- It follows [Play and the tempo](app.md#tempo), so that what moves on with it need not do that by itself. While Play is off, both outputs stay closed.
- With `sync` off, the steps are counted from the start of Play. A sequence of 8 steps at 880 Hz is a tone of 110 Hz.
- For a second speed, use a second one, or a [`Divider`](#divider). Two clocks stay in time with each other, since they follow the same beats.
- Its scope shows the reset on top of the gate.

### `Divider`

<!-- code -->

`divider({ clock, reset, ... })`

Opens with every few gates of a clock, in four ways at the same time, and several times per gate.

Inputs:

- `clock`: The gates to count. Anything above 0 is open, so an LFO or a sound works too.
- `reset`: Starts the count over, so that all four open together with the next gate.

Outputs:

- `gateA`: Opens with every `a` gates of the clock.
- `gateB`: Opens with every `b` gates of the clock.
- `gateC`: Opens with every `c` gates of the clock.
- `gateD`: Opens with every `d` gates of the clock.
- `gateFast`: Opens `multiply` times per gate of the clock, at even distances.

Params:

- `a`: After how many gates of the clock `gateA` opens again. Numbers such as 3, 5 and 7 shift against each other. *1 to 32, default 2, in steps of 1.*
- `b`: After how many gates `gateB` opens again. *1 to 32, default 3, in steps of 1.*
- `c`: After how many gates `gateC` opens again. *1 to 32, default 4, in steps of 1.*
- `d`: After how many gates `gateD` opens again. *1 to 32, default 8, in steps of 1.*
- `multiply`: How many times `gateFast` opens per gate of the clock, for rolls. *2 to 8, default 2, in steps of 1.*

<!-- /code -->

- Divisions such as 3, 5 and 7 only meet again after 105 gates, so a few simple parts give a long pattern. Connect each gate to an [`FM`](#fm) with a note of its own.
- The gates stay open for as long as those of the clock, so the `width` of the [`Clock`](#clock) sets the length of all of them.
- With `d` at 16, `gateD` is a good `reset` for a sequence that should start over every 16 steps.
- All divisions count from the last reset, so turning a knob back also brings the old pattern back. A change counts from the next gate on.
- `gateFast` goes by the length of the steps before. In the first step, it only opens once, and after a change of the tempo or the swing, it needs up to two steps to be even again. With a very fast clock, it opens less often.
- With a sound as the clock, the outputs are square waves at a fraction of its frequency.
- Its scopes show `a` above `b`, and `c` above `d`. To see `gateFast`, connect it to a [`Scope`](#scope).

### `Euclidean`

<!-- code -->

`euclidean({ clock, reset, ... })`

Four rhythms that a clock plays as gates, each with a number of hits spread evenly over a length.

Inputs:

- `clock`: Moves all rows on by a step each time it opens. Anything above 0 is open.
- `reset`: Starts all rows over, so that the next gate plays the first step of each.

Outputs:

- `gateA`: Opens with each hit of the first row, for as long as the clock.
- `gateB`: Opens with each hit of the second row.
- `gateC`: Opens with each hit of the third row.
- `gateD`: Opens with each hit of the fourth row.

Params:

- `hitsA`: How many steps of `gateA` have a hit. Turn it up for a busier rhythm. At 0 it is silent, and from `lengthA` on, every step has one. *0 to 16, default 3, in steps of 1.*
- `lengthA`: After how many steps the rhythm of `gateA` repeats. Rows with different lengths shift against each other. *1 to 16, default 8, in steps of 1.*
- `shiftA`: How many steps later the rhythm of `gateA` comes. At 0, the first step has a hit. *0 to 15, default 0, in steps of 1.*
- `hitsB`: How many steps of `gateB` have a hit. *0 to 16, default 2, in steps of 1.*
- `lengthB`: After how many steps the rhythm of `gateB` repeats. *1 to 16, default 16, in steps of 1.*
- `shiftB`: How many steps later the rhythm of `gateB` comes. *0 to 15, default 4, in steps of 1.*
- `hitsC`: How many steps of `gateC` have a hit. *0 to 16, default 7, in steps of 1.*
- `lengthC`: After how many steps the rhythm of `gateC` repeats. *1 to 16, default 16, in steps of 1.*
- `shiftC`: How many steps later the rhythm of `gateC` comes. *0 to 15, default 0, in steps of 1.*
- `hitsD`: How many steps of `gateD` have a hit. *0 to 16, default 5, in steps of 1.*
- `lengthD`: After how many steps the rhythm of `gateD` repeats. *1 to 16, default 12, in steps of 1.*
- `shiftD`: How many steps later the rhythm of `gateD` comes. *0 to 15, default 0, in steps of 1.*

<!-- /code -->

- Some well-known rhythms, for a clock with sixteenth notes:
  - 4 hits in 16 are a steady kick, and with a shift of 2, the hi-hat between its hits.
  - 2 in 16 with a shift of 4 are a snare on the second and the fourth beat.
  - 3 in 8 are the tresillo of Latin music, `x..x..x.`, and 5 in 8 with a shift of 6 the cinquillo, `x.xx.xx.`.
  - 5 in 16 with a shift of 6 are the clave of the bossa nova, `x..x..x...x..x..`.
  - 7 in 12 with a shift of 5 are a bell pattern of West Africa, `x.x.xx.x.x.x`.
- Hits that divide the length evenly give a steady pulse. Numbers such as 5 in 16 or 7 in 12 give a rhythm with a groove.
- Connect a slow [`LFO`](#lfo) or a [`Sample and Smooth`](#sample-and-smooth) to `hitsA` for a rhythm that gets busier and calmer, and to `shiftA` for one that moves around. What changes counts from the next gate on.
- All rows count from the last reset. A row that you turn back is therefore in step with the others again, and rows with different lengths drift apart. For a pattern that comes back in time, connect a gate of a [`Divider`](#divider) to `reset`.
- Take a [`Gate Sequencer`](#gate-sequencer) for a rhythm that is not even, or to place each hit by hand. With the same clock and reset, both play the same steps, so they go well together. A cable cannot switch its toggles, but it can move the knobs here.
- For hits that come and go by chance, send a gate through [`Chance`](#chance). For longer or shorter gates, turn the `width` of the [`Clock`](#clock).
- Its scopes show `gateA` above `gateB`, and `gateC` above `gateD`.

### `Gate Sequencer`

<!-- code -->

`gateSequencer({ clock, reset, ... })`

Four rows of toggles that a clock plays as gates, each with a length and a direction of its own.

Inputs:

- `clock`: Moves all rows on by a step each time it opens. Anything above 0 is open.
- `reset`: Starts all rows over, so that the next gate plays the first step of each.

Outputs:

- `gateA`: Opens with each step that is on in `rowA`, for as long as the clock.
- `gateB`: Opens with each step that is on in `rowB`.
- `gateC`: Opens with each step that is on in `rowC`.
- `gateD`: Opens with each step that is on in `rowD`.

Params:

- `rowA`: The steps of `gateA`. Two in a row give two gates, not a long one. *16 values, 0 to 1, step 1.*
- `rowB`: The steps of `gateB`. *16 values, 0 to 1, step 1.*
- `rowC`: The steps of `gateC`. *16 values, 0 to 1, step 1.*
- `rowD`: The steps of `gateD`. *16 values, 0 to 1, step 1.*
- `lengthA`: How many steps of `rowA` play, from the left. Rows with different lengths shift against each other. *1 to 16, default 16, in steps of 1.*
- `lengthB`: How many steps of `rowB` play. *1 to 16, default 16, in steps of 1.*
- `lengthC`: How many steps of `rowC` play. *1 to 16, default 16, in steps of 1.*
- `lengthD`: How many steps of `rowD` play. *1 to 16, default 16, in steps of 1.*
- `orderA`: The order of the steps in `rowA`: 0 is forward, 1 backward, 2 back and forth, and 3 random. All of them begin with the first step. Move it with a cable to turn the row around now and then. *0 to 3, default 0, in steps of 1.*
- `orderB`: The order of the steps in `rowB`, with the same numbers. *0 to 3, default 0, in steps of 1.*
- `orderC`: The order of the steps in `rowC`, with the same numbers. *0 to 3, default 0, in steps of 1.*
- `orderD`: The order of the steps in `rowD`, with the same numbers. *0 to 3, default 0, in steps of 1.*

<!-- /code -->

- Drag across the [toggles](app.md#toggles) to switch several at once. Each row can play a drum, start an [`Envelope`](#envelope) or pluck a [`Lowpass Gate`](#lowpass-gate).
- Rows of 16, 12, 7 and 5 steps only meet again after 1680 gates. For a pattern that shifts but comes back in time, connect a gate of a [`Divider`](#divider) to `reset`.
- All rows count from the last reset, so a row whose length you turn back is in step with the others again.
- With the same clock, reset, length and order, a [`Step Sequencer`](#step-sequencer) plays the same steps as a row, also at random. A reset starts the random order over.
- For a rhythm that varies, connect a slow [`LFO`](#lfo) or a [`Sample and Smooth`](#sample-and-smooth) to an order or a length. It counts from the next gate on.
- For longer or shorter gates, turn the `width` of the [`Clock`](#clock). What you turn or switch counts from the next gate on.
- For hits that come and go by chance, send a gate through [`Chance`](#chance). For hits that are spread evenly, with knobs that a cable can move, take [`Euclidean`](#euclidean).
- It has no scope, because the toggles show the rhythm. To see a gate, connect it to a [`Scope`](#scope).

### `Gate Shaper`

<!-- code -->

`gateShaper({ signal, ... })`

Turns any signal into a gate while it is above a threshold, and sets how late the gate opens and for how long.

Inputs:

- `signal`: What opens the gate when it gets above the `threshold`: a gate, an LFO, an envelope or a sound.

Outputs:

- `gate`: Open while the signal is above the `threshold`, or for the `lengthMs`, and later by the delay.
- `gateOff`: Open while `gate` is closed, and closed while it is open. It starts things at the end of a gate.

Params:

- `threshold`: How high the signal has to get to open the gate. Leave it at 0 for gates, which then pass as they are. *-1 to 1, default 0.*
- `hysteresis`: How far below the `threshold` the signal has to fall to close the gate. Turn it up if a rough signal opens it several times. For gates, leave it at 0, or raise the `threshold` too, or they never close. *0 to 1, default 0.*
- `sync`: On, the delay is the `noteLength`, which follows the tempo. Off, it is `delayMs`. *Off or on, default off.*
- `noteLength`: How much later the gate opens while `sync` is on. A `1/4` is one beat. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, default `1/8`.*
- `delayMs`: How much later the gate opens while `sync` is off, in ms. At 0, it opens at once. *0 to 5000, default 0.*
- `lengthMs`: How long the gate stays open, in ms, however long the signal is above the `threshold`. At 0, it is as long as that. *0 to 10000, default 0.*

<!-- /code -->

- For echoes of a hit, connect the same gate to one instrument directly and to another one through this, with `sync` on. For a second echo, put another one behind it.
- To hold a note for as long as an envelope needs, such as the [`Curve Envelope`](#curve-envelope), set the `lengthMs`. Even a gate that is open for a moment only, such as the `end` of an [`Envelope`](#envelope), then lasts that long.
- With an [`LFO`](#lfo) as the signal, the `threshold` sets for how much of each round the gate is open. A cable can move it.
- To play drums along with a sound, put a [`Sample and Smooth`](#sample-and-smooth) in front of it, with the `source` at `signal`, the `mode` at `follow`, `upMs` at 0 and `downMs` at about 200. It follows the level of the sound. Then raise the `threshold` until only the loud hits open the gate, and turn the `hysteresis` up to about half of that. The sound alone would open it with each of its waves.
- A gate that comes while the last one is still open closes it for a single sample, so that it counts as a new one. During the delay, any number of them can be on their way.
- What you turn at the delay counts for the gates that go in from then on, and a new `lengthMs` for those that open from then on.
- `gateOff` is also open before the first gate, so what is connected to it starts once with the patch.
- Its scope shows the gate on top of the signal.

### `Quantizer`

<!-- code -->

`quantizer({ value, gate, ... })`

Turns a value into a note of a scale, and keeps the note until a gate opens again.

Inputs:

- `value`: Picks the note: 0 is the root, 1 the top of the range, and below 0 it goes down from the root.
- `gate`: Takes a new note each time it opens. Without a cable, the note follows the value.

Outputs:

- `note`: The note number, for the `note` of an oscillator or an instrument.

Params:

- `scale`: The notes that it can pick. Those with five notes, such as the pentatonic ones, hardly ever sound wrong. *`chromatic`, `major`, `minor`, `harmonicMajor`, `harmonicMinor`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `locrian`, `majorPentatonic`, `minorPentatonic`, `blues`, `wholeTone`, `pyramidHexatonic`, `kung`, `hiraJoshi`, `ritsu`, `melaCitrambari`, `ragaBilwadala`, `maqamHijaz`, `gnossiennes`, default `minorPentatonic`.*
- `root`: The note number on which the scale starts. Turn it to move the whole melody. *24 to 72, default 45, in steps of 1.*
- `range`: How many notes of the scale a value from 0 to 1 is spread over. Low for a melody that stays close to the root, high for wide jumps. *1 to 21, default 14, in steps of 1.*

<!-- /code -->

- Put the `value` and the `gate` of a [`Shift Register`](#shift-register) into it, and its `note` into an [`FM`](#fm), for a melody that changes slowly.
- An LFO can be the `value` as it is. The melody then moves around the root, up and down.
- The pitch does not move while a note rings out, because a turned knob also waits for the next gate.
- The same `range` goes further up in a scale with few notes than in one with many.
- The scales are those of [`SCALES`](libs.md#scales). Its scope shows the note number.

### `Shift Register`

<!-- code -->

`shiftRegister({ clock, reset, ... })`

A loop of random bits that moves on with a clock, as a value for a melody and a gate for its rhythm.

Inputs:

- `clock`: Moves on by a step each time it opens. Anything above 0 is open.
- `reset`: Starts the loop over with the next step.

Outputs:

- `value`: A new value from 0 to 1 with each step, for a melody or a knob. Connect it to a Quantizer for notes.
- `gate`: Opens in about half of the steps, as the rhythm of the melody.

Params:

- `length`: How many steps the loop has. *1 to 32, default 16, in steps of 1.*
- `chance`: How much the loop changes. At 0, it repeats exactly, a little changes a note now and then, and at 0.5, all is random. *0 to 1, default 0.1.*
- `seed`: Another number starts with another loop, and the same one always with the same. *0 to 100, default 0, in steps of 1.*

<!-- /code -->

- Connect `value` and `gate` to a [`Quantizer`](#quantizer), and `gate` to an instrument too, for a melody with a rhythm.
- When you hear a loop that you like, turn `chance` down to 0 to keep it. It is still there after you switch Play off and on, but it starts from its `seed` again when you change the code.
- At a `chance` of 1, every step is turned over each time, so the loop takes twice as long to repeat.
- `value` also moves on in the steps without a gate. If a note still rings there, the `Quantizer` keeps its pitch.
- For something else to move along, such as a filter, use a second one with another `seed`.
- It is made of [`shiftReg`](libs.md#shiftreg). Its scope shows the value on top of the gate.

### `Step Sequencer`

<!-- code -->

`stepSequencer({ clock, reset, ... })`

Up to 16 sliders that a clock plays one after the other, as a melody or a movement that you draw.

Inputs:

- `clock`: Moves on by a step each time it opens. Anything above 0 is open.
- `reset`: Starts over, so that the next gate plays the first step.

Outputs:

- `value`: The height of the current slider, from 0 to 1, for a knob. Connect it to a Quantizer for notes.

Params:

- `steps`: A slider for each step, from left to right. A change is heard at once if its step is playing. *16 values, 0 to 1.*
- `length`: How many of the sliders play, from the left. One that differs from the length of the rhythm keeps the two shifting. *1 to 16, default 16, in steps of 1.*
- `order`: The order of the steps: 0 is forward, 1 backward, 2 back and forth, and 3 random. All of them begin with the first step. Move it with a cable to turn the melody around now and then. *0 to 3, default 0, in steps of 1.*

<!-- /code -->

- For a melody, connect `value` to a [`Quantizer`](#quantizer), and a gate of a [`Gate Sequencer`](#gate-sequencer) to the `gate` of the `Quantizer` and of the instrument. Each hit then takes the note of its step, and keeps it while it rings.
- Give the two different lengths, such as 7 steps here and 16 there, and the same few notes fall on other beats each time.
- The value jumps from step to step. To let it glide, send it through [`Sample and Smooth`](#sample-and-smooth).
- With a clock at audio rate, it is an oscillator with the sliders as its wave.
- What you turn at `length` and `order` counts from the next gate on. All steps count from the last reset, so turning a knob back also brings the old place back.
- A reset also starts the random order over, so a regular one repeats the same few random steps.
- Its scope shows the value.

## Movement

<!-- search: control, voltage, cv, modular, generative, automation, modulation, modulate, Envelope, Curve Envelope, attack, decay, sustain, release, ADSR, hold, draw, breakpoints, multi-segment, MSEG, bend, cycle, function generator, end of cycle, loop, LFO, low frequency oscillator, sine, triangle, saw, ramp, square, pulse, random, smooth random, wander, phase, rate, Hz, clock sync, note division, Sample and Smooth, sample and hold, S&H, track and hold, T&H, noise, random voltage, glide, portamento, slew, slew limiter, lag, smooth, envelope follower, sample rate reduction, downsample -->

These move the knobs of others, or shape a sound:

```c
// Each note starts bright and gets darker, while a slow loop bends the timbre.
const clock = useMachine('Clock');
const hit = useMachine('Envelope');
const drift = useMachine('Envelope');
const complex = useMachine('Complex');
const { gate } = clock({ noteLength: '1/8 dotted' });
const { level } = hit({ gate, decayMs: 600 });
const slow = drift({ loop: 1, attackMs: 7000, decayMs: 4000, decayBend: 0 });
out = complex({ note: 38, fold: 22 * level, bias: slow.level, foldMod: 8 * slow.level }).signal * level;
```

Their outputs are those of [`cv`](reference.md#cv), so they are silent when you open them by themselves. A [scope](app.md#scopes) then shows what they do. A knob that one of them moves stays the center of the movement: the amount of the cable in the [patcher](app.md#patcher) says how far it goes, and in code, [`modulate`](libs.md#modulate) does the same. This works for the knobs of all machines.

### `Curve Envelope`

<!-- code -->

`curveEnvelope({ gate, ... })`

Follows a curve that you draw once a gate opens, and can hold or repeat a part of it until the gate closes.

Inputs:

- `gate`: Starts the curve each time it opens, and holds it while it stays open. For a plain rise and fall, however long the gate is, use the Envelope.

Outputs:

- `level`: The height of the curve, from 0 to 1, for a level or any knob.
- `end`: Opens for a moment when the curve is over. Connect it to the gate of another one to start that.

Params:

- `mode`: What happens while the gate is open. `hold` waits at the position `hold`, and `loop` repeats the part from `loopStart` to there. `cycle` repeats the whole curve, also without a gate, as an LFO that you draw. *`hold`, `loop`, `cycle`, default `hold`.*
- `loopStart`: Where the part begins that `loop` repeats. For a loop without a click, the curve needs the same height here and at `hold`. *0 to 1, default 0.005.*
- `hold`: Where the curve waits or goes back until the gate closes. The rest of it is the release. At 1, it always plays to its end. *0 to 1, default 0.3.*
- `shape`: The curve. Leave its last point at 0, or the level never falls to 0. *Curve.*
- `sync`: On, the whole curve takes the `noteLength`, which follows the tempo. Off, it takes `lengthMs`. *Off or on, default off.*
- `noteLength`: How long the whole curve takes while `sync` is on, without the time that it holds. A bar has four beats. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, `1 bar`, `2 bars`, `4 bars`, `8 bars`, default `1/4`.*
- `lengthMs`: How long the whole curve takes while `sync` is off, in ms, without the time that it holds. *1 to 20000, default 500.*

<!-- /code -->

- [Draw the curve](app.md#curves) with its points. The two lines on it are `loopStart` and `hold`, and `hold` is where the release begins.
- The yellow line on the curve shows where it is: it waits at the `hold`, goes round in the `loop`, and is gone once the curve is over.
- It is for shapes with more than a rise and a fall, and for levels that last as long as a gate. For a quick hit with two knobs, take the [`Envelope`](#envelope).
- A gate that closes before the `hold`, such as a short trigger, plays the whole curve without a stop. For gates that are long enough to hold it, turn up the `width` of the [`Clock`](#clock), or put a [`Gate Shaper`](#gate-shaper) in between and set its `lengthMs`.
- With `sync` on and the `hold` at 1, the curve takes a note length however long the gate is, which suits patterns. Draw several peaks for a rhythm within the note.
- A gate that comes before the end does not click: the level stays about where it is, and sinks slowly, until the new round gets above it. Low parts at the start of the curve are therefore covered in such a round.
- The `loop` repeats a part of the attack by default, so a long gate sounds like a hit that is struck again and again. The closer `loopStart` and `hold` are, the faster it gets.
- As a `cycle`, it is an [`LFO`](#lfo) with a shape of its own, from 0 to 1. It runs whether [Play](app.md#tempo) is on or not. Connect a slow gate, such as one of a [`Divider`](#divider), to keep it in time.
- A cable to `hold` moves the level through the curve while the gate is open, and one to `lengthMs` makes it go on faster or slower from where it is.
- For a pitch or a filter that follows the same shape, connect `level` to several knobs. For another shape at the same time, give the same gate to a second one.
- It is made of [`curvePosition`](libs.md#curveposition).

### `Envelope`

<!-- code -->

`envelope({ gate, ... })`

Rises and falls when a gate opens, or again and again by itself, to shape a sound or to move a knob.

Inputs:

- `gate`: Starts the rise each time it opens. How long it stays open makes no difference. To hold the level while it is open, use the Curve Envelope.

Outputs:

- `level`: Rises from 0 to 1 and falls back to 0, for a level or any knob.
- `end`: Opens for a moment when the fall is over. Connect it to the gate of another one to start that.

Params:

- `attackMs`: How long the rise takes, in ms. Short for a hit, long for a swell. *0.1 to 10000, default 5.*
- `decayMs`: How long the fall takes, in ms. *0.1 to 10000, default 500.*
- `attackBend`: The shape of the rise. At 0, it is a straight line, above, it is quick at first, and below, slow at first. *-10 to 10, default 0.*
- `decayBend`: The shape of the fall. Above 0, it drops quickly and rings on, as most sounds do, and below, it holds and then drops. *-10 to 10, default 4.*
- `loop`: On, it starts again after each end, also without a gate, as a slow movement or a rhythm. Very short times become a tone. *Off or on, default off.*

<!-- /code -->

- For the level of a sound, multiply the two with [`Math`](#math). To let the sound get darker as well, connect it to the `fold` of a [`Complex`](#complex) or the `cutoffHz` of a [`Filter`](#filter) too.
- For a level that holds while the gate is open, or a shape that you draw, take the [`Curve Envelope`](#curve-envelope).
- A gate that comes before the end goes on from the current level, so it does not click.
- A `loop` runs whether [Play](app.md#tempo) is on or not. A gate starts the round again, which keeps the loop in time with a clock. When you switch it off, the last round still ends.
- A negative `attackBend` with a positive `decayBend` makes a sharp peak, and the opposite a round hill.
- The `end` of one can be the `gate` of another. If the last one starts the first one again, they run in a circle without a clock.
- A round that is started again before its end gives no `end`.
- With the shortest times, a loop is a tone of up to 5000 Hz with a shape to turn. High ones get harsh, because of [aliasing](language.md#oversampling).
- It is made of [`adWithEnd`](libs.md#adwithend). Its scope shows the end on top of the level.

### `LFO`

<!-- code -->

`lfo({ clock, reset, ... })`

Swings up and down to move the knobs of others, by itself or in time with the beats or a clock.

Inputs:

- `clock`: The gates to follow while `sync` is `clock`.
- `reset`: Starts the wave over at once.

Outputs:

- `value`: The wave, from -1 to 1.

Params:

- `shape`: The way up and down. The last two go to a new random value with each cycle, at once with `random`, or gradually with `smooth random`. *`sine`, `triangle`, `saw up`, `saw down`, `pulse`, `random`, `smooth random`, default `sine`.*
- `width`: For which part of a cycle the pulse is high, or how much of it the triangle takes to rise. The other shapes ignore it. *0 to 1, default 0.5.*
- `phase`: How far ahead the wave is, as a part of a cycle. Use it to set two of them apart. *0 to 1, default 0.*
- `sync`: What sets the speed: `rateHz` with `free`, the `noteLength` with `beats`, or the gates at the input with `clock`. *`free`, `beats`, `clock`, default `free`.*
- `rateHz`: How many cycles there are per second while `sync` is `free`. Low for a slow drift, high for a buzz. *0.005 to 200, default 1.*
- `noteLength`: How long a cycle takes while `sync` is `beats`. A bar has four beats. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, `1 bar`, `2 bars`, `4 bars`, `8 bars`, default `1 bar`.*
- `cycles`: With `clock`, this many cycles take the time of `steps`. *1 to 16, default 1, in steps of 1.*
- `steps`: With `clock`, this many gates pass in the time of `cycles`. 3 cycles in 4 steps go across the rhythm. *1 to 64, default 16, in steps of 1.*
- `seed`: Another number gives other random values. Two with the same one move alike. *0 to 100, default 0, in steps of 1.*

<!-- /code -->

- With `free`, it runs whether [Play](app.md#tempo) is on or not. With `beats`, it starts over with Play, and stands still without.
- With `clock`, it needs a cable at `clock`. 1 cycle in 16 steps is slow, and 4 in 1 is fast.
- The pulse can be a gate, for example as the `clock` of a [`Shift Register`](#shift-register).
- The saws, the pulse and `random` jump, which clicks on a level. Use one of the smooth shapes there.
- A slow gate at `reset` makes a loop of the random values.
- With a clock, it goes by the length of the steps before, so it stands still in the first step and whenever a gate comes late. After a change, it runs a little faster or waits until it is back in step.
- If it follows a clock and the reset comes between two gates, it waits at the start for the next one.

### `Sample and Smooth`

<!-- code -->

`sampleAndSmooth({ signal, gate, reset, ... })`

Takes a value when a gate opens, or for as long as it is open, and glides to it.

Inputs:

- `signal`: What it takes its values from while the `source` is `signal`: a wave, a note, or a sound.
- `gate`: Takes a value when it opens, or for as long as it is open, as the `mode` says.
- `reset`: Starts the random numbers over. A slow gate here makes a loop of them.

Outputs:

- `value`: The value that it has taken, or is gliding to.

Params:

- `source`: What it takes its values from: random numbers from 0 to 1 with `noise`, or its input with `signal`. *`noise`, `signal`, default `noise`.*
- `mode`: When it takes a value: once as the gate opens with `sample`, all the time while it is open with `track`, or always with `follow`. *`sample`, `track`, `follow`, default `sample`.*
- `upMs`: How long a glide to a higher value takes, in ms. At 0, it jumps. *0 to 5000, default 0.*
- `downMs`: How long a glide to a lower value takes, in ms. At 0, it jumps. *0 to 5000, default 0.*
- `seed`: Another number gives other random values, and the same one always gives the same ones. *0 to 100, default 0, in steps of 1.*

<!-- /code -->

- Random steps: connect a clock to `gate`, and `value` to a knob. For steps to both sides of the knob, use the shape `random` of an [`LFO`](#lfo) instead.
- Sample and hold: choose `signal`, and put a fast LFO into `signal`. Turn up the times for steps with round edges, or one of them for a sharp and a soft side.
- Track and hold: choose `track`, and connect a gate with some length. The signal moves while the gate is open, and freezes in between.
- Portamento: put a note into `signal` and its gate into `gate`, choose `sample`, and set both times. The first note does not glide.
- Soft edges: with `follow`, a gate rises over `upMs` and falls over `downMs`.
- Level of a sound: put it into `signal`, choose `follow`, and set `upMs` to 0 and `downMs` to 200 or more. Drums can then move a knob.
- Lower sample rate: put a sound into `signal`, choose `sample`, and connect a [`Clock`](#clock) with `sync` off and a `rateHz` of 1000. The sound gets rough and metallic, and changes with the rate.

A cable to `signal` does nothing until the `source` is `signal`. With both times at 0, a value passes exactly, so a note stays the same note. The machine has a single channel, so a sound in stereo needs two of them. Its scope shows the value on top of what goes in.

## Shaping

<!-- search: effect, sound design, timbre, brightness, filter, lowpass, Lowpass Gate, low-pass gate, LPG, vactrol, VCA, VCF, pluck, plucked, strike, struck, percussion, wood, drum, string, note, gate, trigger, accent, decay, resonance, mode, envelope, generative, modular, Filter, cutoff, frequency, resonant, highpass, bandpass, low-pass, high-pass, band-pass, LPF, HPF, BPF, state variable, SVF, transistor ladder, diode ladder, Sallen-Key, circuit, topology, drive, saturation, self-oscillation, sweep, wah, squelch, acid, EQ, equalizer, equaliser, parametric, tone, bass, treble, presence, mud, shelf, bell, low cut, rumble, Distortion, distort, overdrive, fuzz, soft clip, hard clip, clipping, clipper, saturator, tape, tube, wavefolder, fold, waveshaper, bias, even harmonics, bitcrusher, crush, bits, sample rate reduction, lo-fi, Resonator, resonate, ring, modal, physical model, sympathetic, metal, glass, bell, skin, drone, amplifier, voltage controlled amplifier, volume, gain, amplitude modulation, AM, ducking, declick -->

These change the sound of what goes through them, for example right after an oscillator:

```c
// A plucked melody that slowly changes. High values of the loop are high notes, and louder and brighter ones.
const clock = useMachine('Clock');
const shiftRegister = useMachine('Shift Register');
const quantizer = useMachine('Quantizer');
const complex = useMachine('Complex');
const lpg = useMachine('Lowpass Gate');
const { gate, reset } = clock({ noteLength: '1/8', width: 0.1 });
const loop = shiftRegister({ clock: gate, reset, chance: 0.1 });
const { note } = quantizer({ value: loop.value, gate: loop.gate });
out = lpg({ signal: complex({ note }).signal, level: loop.gate * (0.3 + 0.7 * loop.value) }).signal;
```

### `Distortion`

<!-- code -->

`distortion({ signal, ... })`

Makes a sound rougher and fuller: it clips it, saturates it or folds it back, and can crush the result.

Inputs:

- `signal`: The sound to distort, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `kind`: What happens to loud sounds: `soft clip` rounds off the peaks, `hard clip` cuts them off, and `saturation` presses them together, like a tape. `sine fold` and `triangle fold` turn them around, which is bright and metallic. *`soft clip`, `hard clip`, `saturation`, `sine fold`, `triangle fold`, default `soft clip`.*
- `drive`: How hard the sound is pushed into it, in dB. This is the knob for more overtones. The level stays about the same. *0 to 36, default 18.*
- `bias`: Bends one side of the wave more than the other. Turn it up for a fuller, less hollow sound. It makes quiet sounds quieter, above all with a low `drive`. *0 to 1, default 0.*
- `bits`: Rounds the distorted sound to fewer steps, for the noise and the buzz of old samplers. At 16, it is off. *1 to 16, default 16, in steps of 1.*
- `rateHz`: Lowers the sample rate of the distorted sound, in Hz, which adds harsh, false tones. At the top, it is off. *500 to 48000, default 48000.*
- `toneHz`: Takes highs away from the distorted sound, above this many Hz. Turn it down if it is too sharp. At the top, it is off. *200 to 20000, default 20000.*
- `mix`: How much of the distortion is heard. Below 1, some of the sound as it is comes back, which keeps its bass and its attacks. *0 to 1, default 1.*

<!-- /code -->

- What a `drive` does depends on how loud the sound is. The clips and `saturation` start to work close to full scale, and the folds turn around for the first time there. A quiet sound needs more of it, so if nothing seems to happen, turn it up.
- With the folds, the `drive` works like a knob for the brightness, best with a simple sound such as a sine or a triangle. Move it with an [`Envelope`](#envelope) or an [`LFO`](#lfo).
- The level only follows the `drive`, not the sound, so loud parts stay louder than quiet ones. Drums still get louder with much of it, because it brings up what is between the hits.
- With a `bias` of 1, `sine fold` turns a tone into one an octave higher, and leaves almost nothing of a quiet one.
- `bits` and `rateHz` come after the `kind`. To use them alone, take `hard clip` with a `drive` of 0, which changes nothing up to full scale. More `drive` makes `bits` finer for a quiet sound, which can otherwise become silent at 1 or 2.
- For one distortion per note, let a [`Switch`](#switch) go between two of these. A change of the `kind` fades over in 20 ms, and only the chosen one takes time.
- It delays the sound by 32 samples, less than a millisecond, whatever the `mix` is. To mix it with the sound from before it, use the `mix`, because in a [`Mixer`](#mixer) the two cancel parts of each other.
- The kinds are [`softClip`](libs.md#softclip), [`hardClip`](libs.md#hardclip), [`saturate`](libs.md#saturate) and both types of [`wavefold`](libs.md#wavefold), and behind them comes [`bitcrush`](libs.md#bitcrush).

### `EQ`

<!-- code -->

`eq({ signal, ... })`

Corrects the balance of a sound: turns its lows, its highs and two ranges in the middle up or down.

Inputs:

- `signal`: The sound to correct, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `lowCutHz`: Takes away what is below this many Hz, such as rumble, or the bass of a sound that gets in the way of a kick. At 0, it is off. *0 to 500, default 0.*
- `lowHz`: Where the lows end, in Hz. *20 to 500, default 100.*
- `lowGain`: Turns the lows up or down, in dB. Turn it up for more weight, and down if the sound booms. *-12 to 12, default 0.*
- `lowMidHz`: The middle of the lower range, in Hz. *50 to 2000, default 400.*
- `lowMidGain`: Turns this range up or down, in dB. Turn it down if the sound is muddy or boxy, and up if it is thin. *-12 to 12, default 0.*
- `lowMidWidth`: How wide this range is, in octaves. A narrow one can take a single ringing tone away, and a wide one sounds more natural. *0.2 to 4, default 1.5.*
- `highMidHz`: The middle of the upper range, in Hz. *500 to 10000, default 3000.*
- `highMidGain`: Turns this range up or down, in dB. Turn it up to bring a sound to the front, and down if it is harsh. *-12 to 12, default 0.*
- `highMidWidth`: How wide this range is, in octaves. *0.2 to 4, default 1.5.*
- `highHz`: Where the highs start, in Hz. *2000 to 16000, default 8000.*
- `highGain`: Turns the highs up or down, in dB. Turn it up for more air, and down if the sound is sharp or hisses. *-12 to 12, default 0.*
- `output`: The level of the result, in dB. Turn it down if the sound got louder, to hear what the EQ really does. *-24 to 24, default 0.*

<!-- /code -->

- The [`Filter`](#filter) shapes a sound: it takes whole parts of it away, rings, and is made to be swept. The EQ corrects one that is already there, by a few dB, and changes nothing until you turn up a gain.
- To find what is wrong, turn a gain in the middle all the way up, move its frequency until the bad part sticks out, and then turn the gain below 0. For a tone that rings, do this with a narrow width.
- Its scope shows the spectrum of the sound after and before it, the average of both sides. Something that sticks out there is a good place to start.
- At `lowHz` and `highHz`, the lows and the highs have half of their gain, and an octave or two further out nearly all of it. A band in the middle has half of its gain at the two ends of its width.
- `lowCutHz` takes 12 dB per octave away. Use it for what should be gone, and `lowGain` for what should only be weaker.
- The two bands in the middle can overlap, and their gains then add up. For more than 12 dB or more bands, put two EQs in a row.
- A cable can move any of its knobs without a click. Each change takes about 20 ms, so an [`Envelope`](#envelope) or an [`LFO`](#lfo) works well, but a sound does not. Move a band in the middle with much gain for a gentle wah.
- It does not delay the sound, but turns its phase where it changes something, so parts of it can cancel out if you mix the result with the sound from before it. For less of it, use smaller gains.
- It is made of [`biquad`](libs.md#biquad).

### `Filter`

<!-- code -->

`filter({ signal, ... })`

Takes away the highs, the lows or both, with the circuit of your choice, and can ring where it does so.

Inputs:

- `signal`: The sound to filter, in mono or stereo. *Stereo.*

Outputs:

- `low`: What is below the cutoff: the lowpass. *Stereo.*
- `band`: What is around the cutoff: the bandpass. *Stereo.*
- `high`: What is above the cutoff: the highpass. *Stereo.*

Params:

- `circuit`: The character: `state variable` is clean, `transistor ladder` warm and round, `diode ladder` squelches, and `Sallen-Key` is dirty and screams. *`state variable`, `transistor ladder`, `diode ladder`, `Sallen-Key`, default `state variable`.*
- `cutoffHz`: Where it splits the sound, in Hz. This is the knob to sweep, and to move with an envelope or an LFO. *20 to 20000, default 800.*
- `resonance`: How much it rings at the cutoff. Turn it up for a sweep that is easy to hear, and close to 1 for a whistle. *0 to 1, default 0.4.*
- `drive`: How hard the sound is pushed into the filter, in dB. More of it is rougher, and holds the resonance back. *0 to 24, default 6.*

<!-- /code -->

- For a sweep, connect an [`Envelope`](#envelope) or an [`LFO`](#lfo) to `cutoffHz`. An amount of 0.1 is one octave up and down. Even a sound can move it, for rough and metallic tones.
- All three outputs work at the same time. For example, `low` can stay as it is while only `high` gets an echo.
- At a `resonance` of 1, all circuits but `state variable` go on ringing by themselves, as a tone at the cutoff. They need some sound to start.
- With a loud sound and much resonance, the outputs can get beyond full scale, above all at a low `drive`. Turn down what comes in then, or what comes out.
- `transistor ladder` takes the most away, by 24 dB per octave on both sides. `diode ladder` does so for `low`, and is the darkest one. `state variable` and the `low` of `Sallen-Key` take 12 dB per octave away.
- A change of the circuit fades over in 20 ms, so you can try them while the sound plays. Only the chosen one takes time: `state variable` the least, and `diode ladder` more than four times as much.
- The circuits are [`svf`](libs.md#svf), [`ladder`](libs.md#ladder), [`diodeLadder`](libs.md#diodeladder), and [`sallenKeyLow`](libs.md#sallenkeylow) with [`sallenKeyHigh`](libs.md#sallenkeyhigh). The two that have no bandpass get one from their lowpass and a gentle highpass.

### `Lowpass Gate`

<!-- code -->

`lowpassGate({ signal, level, ... })`

Plucks a sound: its level and its brightness open fast and close slowly, together.

Inputs:

- `signal`: The sound to pluck, in mono, such as a tone that goes on all the time.
- `level`: Opens it, from closed at 0 to open at 1. A short gate plucks, and a lower value is a softer and darker note.

Outputs:

- `signal`: The plucked sound, in mono.
- `open`: How far it is open, from 0 to 1, to move something else along with the sound.

Params:

- `pluck`: Opens it by hand, for as long as it is held. *Button.*
- `decayMs`: How long it takes to close, in ms. Most of the sound is gone after a tenth of this. *10 to 10000, default 1000.*
- `resonance`: How much it rings while it closes. Turn it up to hear a sweep in each note. *0 to 0.9, default 0.2.*
- `mode`: What closes: the brightness and the level with `both`, or only one of them. With `lowpass`, the bass stays for longest. *`both`, `lowpass`, `level`, default `both`.*

<!-- /code -->

- For a pluck, the gate has to be short, because it stays open for as long as the gate does: turn down the `width` of the [`Clock`](#clock), which also makes the gates of a [`Shift Register`](#shift-register) shorter.
- An envelope or an LFO works at `level` too. What is below 0 is closed.
- With `lowpass` as the `mode`, a high `resonance` can make the sound louder by more than 10 dB. Turn down what goes in then.
- For stereo, use two of them with the same `level`.
- When you open it by itself, only the button opens it, so press `pluck` to hear the [test source](app.md#test-source).
- It is made of [`lowpassGate`](libs.md#lowpassgate), whose entry explains how it moves. Its scope shows how far it is open.

### `Resonator`

<!-- code -->

`resonator({ signal, ... })`

Lets any sound ring like wood, metal, glass, a bell, a drum or a string.

Inputs:

- `signal`: The sound that makes it ring, in mono or stereo. Each side rings by itself. *Stereo.*

Outputs:

- `signal`: What rings, and with a lower `mix`, the sound as it is too. *Stereo.*

Params:

- `note`: The note number at which it rings. 57 is an A, and 12 more is an octave up. What still rings slides along to a new note. *24 to 96, default 57.*
- `tune`: How far the pitch is from the `note`, in semitones. Turn it down for a skin or a deep bell, while a cable plays the notes. *-36 to 36, default 0.*
- `material`: What rings: `wood` is a marimba, `metal` a glockenspiel, `glass` a bowl, `bell` a church bell, `skin` a drum and `string` a guitar string. *`wood`, `metal`, `glass`, `bell`, `skin`, `string`, default `metal`.*
- `position`: Where the sound goes in, from the edge to the middle at 0.5. Near the edge, it is thin and bright, and in the middle hollow. *0.01 to 0.5, default 0.15.*
- `decay`: How long it rings, compared to what is natural for the material, which is 1. Turn it down for a short, dry sound that follows the drums, and up for a drone. *0.05 to 4, default 1.*
- `damping`: How fast it gets dark. Below 0, it stays bright for longer than is natural, like metal, and above 0 it soon sounds dull, as with a hand on it. *-1 to 1, default 0.*
- `mix`: How much of the ringing is heard. Turn it down to bring back the sound as it is. *0 to 1, default 1.*
- `level`: The level of the ringing. *0 to 1, default 0.7.*

<!-- /code -->

- [`Strike`](#strike) has the same materials, but it plays notes from a gate. Here, a sound takes the place of the mallet, so its rhythm and its color are what you hear in the material. Take `Strike` for a melody, and this for drums, noise, crackles or a whole mix.
- It rings most with sounds that have all frequencies in them, such as noise, drums and clicks. A tone only makes it ring if it is close to one of the resonances.
- The louder it already rings, the less of the sound gets in, so a drone or a chord cannot pile up. Single hits keep their dynamics. With a long `decay`, the ringing covers the differences between them, so turn it down for a rhythm.
- It has a single note. To play it, connect the `note` of a [`Quantizer`](#quantizer): each change bends what still rings. For a chord, send the sound to several of them with different notes, and put these together with a [`Mixer`](#mixer).
- With the `mix` at about a half, it adds a tuned ring to drums. With a low `decay` too, it is like the body of an instrument around them.
- When you open it by itself, the [test source](app.md#test-source) makes it ring.
- The sounds are those of [`modes`](libs.md#modes) and [`string`](libs.md#string).

### `VCA`

<!-- code -->

`vca({ signal, level, ... })`

Sets the level of a sound by another signal, such as an envelope or a gate.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*
- `level`: Opens it, from closed at 0 to open at 1. It takes an envelope, a gate, an LFO, or a sound for amplitude modulation.

Outputs:

- `signal`: The sound at that level. *Stereo.*

Params:

- `bias`: How far it is open without the `level`, which is added to this. At 0, only the `level` opens it. *0 to 1, default 0.*
- `amount`: How much the `level` moves it. Below 0, it closes it instead. With the `bias` at 1, a kick can then duck another sound. *-1 to 1, default 1.*
- `shape`: How the loudness follows. At 0, the gain is as high as the `level`. Turn it up for shorter and more plucked notes from the same envelope. *0 to 1, default 0.*
- `declick`: On, a gate or another jump opens and closes it within 3 ms, so that it does not click. Turn it off for amplitude modulation by a sound. *Off or on, default on.*

<!-- /code -->

- Connect an [`Envelope`](#envelope) or a [`Curve Envelope`](#curve-envelope) to `level` for notes. A gate alone works too: the sound is then as long as the gate.
- For ducking, turn the `bias` up to 1 and the `amount` below 0, and connect an envelope that opens with the kick. The sound then makes room for each hit.
- An [`LFO`](#lfo) goes from -1 to 1, so with a `bias` and an `amount` of 0.5, it moves the level between silent and unchanged.
- For amplitude modulation, connect a sound to `level`, set the `bias` and the `amount` to 0.5, and turn `declick` off, which would dull it. High notes can cause [aliasing](language.md#oversampling).
- The `level` arrives without delay, but the knobs follow a cable within 20 ms. It never opens further than 1, so the sound gets no louder than it came in.
- The [`Lowpass Gate`](#lowpass-gate) also closes the brightness, as a plucked string does. To multiply signals that are no sound, take the `product` of [`Math`](#math).
- When you open it by itself, turn up the `bias` to hear the [test source](app.md#test-source).

## Modulation

<!-- search: effect, modulation, LFO, sweep, phaser, phasing, stages, notch, flanger, flanging, jet, comb, chorus, ensemble, detune, vibrato, tremolo, auto-pan, autopan, panning, side to side, spread, stereo, rate, sync, tempo, note length, bar, feedback, mix, dry, wet -->

These are moved by a slow swing, an LFO. While `sync` is on, they follow the position of the beats, so a swing starts at the same place each time.

### `Chorus`

<!-- code -->

`chorus({ signal, ... })`

Adds a copy that is slightly out of tune, which makes a sound wider and softer.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `sync`: On, a swing takes the `noteLength`, in time with the beats, and stands still while Play is off. Off, it has a `rateHz` of its own. *Off or on, default off.*
- `noteLength`: How long a swing takes while `sync` is on. A bar has four beats. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, `1 bar`, `2 bars`, `4 bars`, `8 bars`, default `1/2`.*
- `rateHz`: How many swings there are per second while `sync` is off. Low for a slow drift, high for a wobble. *0.01 to 10, default 0.5.*
- `spread`: How far the right side is ahead of the left one. At 0 both move together, and at 0.5 in opposite directions, which is widest. *0 to 0.5, default 0.5.*
- `timeMs`: How late the copy is on average, in ms. Short is subtle, and long sounds like a second player. *1 to 50, default 7.*
- `depth`: How far out of tune the copy goes. Turn it up for a seasick one. *0 to 1, default 0.3.*
- `mix`: How much of the copy is heard. At 1, with a `spread` of 0, it is a vibrato. *0 to 1, default 0.5.*

<!-- /code -->

It is made of [`chorus`](libs.md#chorus).

### `Flanger`

<!-- code -->

`flanger({ signal, ... })`

Mixes a sound with a copy that is barely late, so that gaps move through it, as with two tapes.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `sync`: On, a swing takes the `noteLength`, in time with the beats, and stands still while Play is off. Off, it has a `rateHz` of its own. *Off or on, default off.*
- `noteLength`: How long a swing takes while `sync` is on. A bar has four beats. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, `1 bar`, `2 bars`, `4 bars`, `8 bars`, default `2 bars`.*
- `rateHz`: How many swings there are per second while `sync` is off. Low for a slow drift, high for a wobble. *0.01 to 10, default 0.2.*
- `spread`: How far the right side is ahead of the left one. At 0 both move together, and at 0.5 in opposite directions, which is widest. *0 to 0.5, default 0.25.*
- `lowHz`: The lower end of the sweep, in Hz. Lower ones sound more like a comb in the bass. *20 to 1000, default 150.*
- `highHz`: The upper end of the sweep, in Hz, where it is thinnest. *200 to 10000, default 2500.*
- `feedback`: How much it rings. Turn it up for a metallic, jet-like sweep. Below 0, the gaps get narrower. *-0.95 to 0.95, default 0.4.*
- `mix`: How much of the effect is heard. It is strongest in the middle, at 0.5. *0 to 1, default 0.5.*

<!-- /code -->

It is made of [`flanger`](libs.md#flanger).

### `Phaser`

<!-- code -->

`phaser({ signal, ... })`

Moves notches up and down through a sound.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `sync`: On, a swing takes the `noteLength`, in time with the beats, and stands still while Play is off. Off, it has a `rateHz` of its own. *Off or on, default off.*
- `noteLength`: How long a swing takes while `sync` is on. A bar has four beats. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, `1 bar`, `2 bars`, `4 bars`, `8 bars`, default `1 bar`.*
- `rateHz`: How many swings there are per second while `sync` is off. Low for a slow drift, high for a wobble. *0.01 to 10, default 0.3.*
- `spread`: How far the right side is ahead of the left one. At 0 both move together, and at 0.5 in opposite directions, which is widest. *0 to 0.5, default 0.25.*
- `lowHz`: The lower end of the sweep, in Hz. *20 to 2000, default 200.*
- `highHz`: The upper end of the sweep, in Hz. *200 to 15000, default 2000.*
- `stages`: How many notches there are: one for every two stages. More of them sound thicker. *`2`, `4`, `6`, `8`, `12`, default `4`.*
- `feedback`: How sharp the sweep is. Turn it up for a voice-like, ringing one. Below 0, the notches get narrower. *-0.95 to 0.95, default 0.4.*
- `mix`: How much of the effect is heard. It is strongest in the middle, at 0.5. *0 to 1, default 0.5.*

<!-- /code -->

When the number of `stages` changes, the effect fades out and in again within 20 ms. It is made of [`phaser`](libs.md#phaser).

### `Tremolo`

<!-- code -->

`tremolo({ signal, ... })`

Lets the level swing, or with more spread moves a sound from side to side.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `sync`: On, a swing takes the `noteLength`, in time with the beats, and stands still while Play is off. Off, it has a `rateHz` of its own. *Off or on, default off.*
- `noteLength`: How long a swing takes while `sync` is on. A bar has four beats. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, `1 bar`, `2 bars`, `4 bars`, `8 bars`, default `1/8`.*
- `rateHz`: How many swings there are per second while `sync` is off. Low for a slow pulse, high for a flutter. *0.01 to 20, default 5.*
- `spread`: How far the right side is ahead of the left one. At 0 both get quieter together, and at 0.5 the sound moves from side to side. *0 to 0.5, default 0.*
- `depth`: How far the level goes down. At 1, down to silence. *0 to 1, default 0.5.*

<!-- /code -->

For an auto-pan, set `spread` to 0.5 and `depth` to 1. It is made of [`tremolo`](libs.md#tremolo).

## Delays

<!-- search: effect, echo, delay, repeats, stereo, sync, tempo, note length, dotted, triplet, sixteenth, eighth, quarter, half, ms, milliseconds, feedback, low cut, high cut, highpass, lowpass, mix, dry, wet, ping-pong, ping pong, width, crossfade, glide, tape, tape echo, dub, saturation, drive, wow, flutter, self-oscillation, warble, analog, analog delay, bucket brigade, BBD, chip, clock, compander, noise, hiss, lo-fi, dark, aliasing -->

These repeat a sound as an echo. In all of them, a dotted note is half as long again, and three triplets take as long as two plain notes of their kind. The echo also follows the [tempo](app.md#tempo) while Play is off. With a short time and a lot of `feedback`, the repeats can add up to more than the input.

### `Bucket Brigade`

<!-- code -->

`bucketBrigade({ signal, ... })`

An echo of analog delay chips: the longer the time, the darker and grainier the repeats, with a hiss that breathes.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `sync`: On, the time between the repeats is the `noteLength`, which follows the tempo. Off, it is `timeMs`. *Off or on, default on.*
- `noteLength`: The time between the repeats while `sync` is on. A `1/4` is one beat. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, default `1/8`.*
- `timeMs`: The time between the repeats in ms while `sync` is off. The longer it is, the darker and grainier they get. *1 to 3000, default 250.*
- `feedback`: How much of each repeat is left in the next one. Above about 1, the echo swells and goes on by itself, until you turn it down. *0 to 1.2, default 0.5.*
- `lowCut`: Takes away what is below this many Hz, a bit more with each repeat. Turn it up if the echo gets muddy. At 0, it is off. *0 to 2000, default 150.*
- `hiss`: The noise of the chips. It comes and goes with the sound, and at 0, it is off. *0 to 1, default 0.5.*
- `mix`: How much of the echo is heard: only the sound as it is at 0, and only the repeats at 1. *0 to 1, default 0.5.*

<!-- /code -->

- Up to about 100 ms, the repeats are clear. At 250 ms, they lose what is above about 4 kHz, at 600 ms what is above about 1.5 kHz, and with several seconds, only the lows are left. That is why there is no `highCut`.
- High tones that the chips are too slow for come back as other, lower ones. These are the grain.
- A new time bends what is already in the chips by up to three octaves, until it is through.
- Longer times need more `feedback` to go on by themselves.
- A stereo sound keeps its image, because the chips of both sides have the same clock.

### `Ping-Pong Delay`

<!-- code -->

`pingPongDelay({ signal, ... })`

An echo that alternates between left and right, in time with the tempo or in ms.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `sync`: On, the time between the repeats is the `noteLength`, which follows the tempo. Off, it is `timeMs`. *Off or on, default on.*
- `noteLength`: The time between the repeats while `sync` is on. A `1/4` is one beat. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, default `1/8`.*
- `timeMs`: The time between the repeats in ms while `sync` is off. Short ones melt together into a tone or a small space. *1 to 3000, default 250.*
- `timeChange`: What you hear when the time changes: a short fade with `crossfade`, or a bend of the pitch with `glide`. *`crossfade`, `glide`, default `crossfade`.*
- `feedback`: How much of each repeat is left in the next one. Turn it up for a longer echo. *0 to 0.95, default 0.5.*
- `lowCut`: Takes away what is below this many Hz, a bit more with each repeat. Turn it up if the echo gets muddy. At 0, it is off. *0 to 2000, default 150.*
- `highCut`: Takes away what is above this many Hz, a bit more with each repeat. Turn it down for an echo that sinks into the background. *500 to 20000, default 6000.*
- `width`: From repeats in the middle at 0 to each on one side only at 1. *0 to 1, default 1.*
- `mix`: How much of the echo is heard: only the sound as it is at 0, and only the repeats at 1. *0 to 1, default 0.5.*

<!-- /code -->

It is made of [`pingPong`](libs.md#pingpong).

### `Tape Delay`

<!-- code -->

`tapeDelay({ signal, ... })`

A dubby echo: repeats that get darker, dirtier and slightly out of tune, up to an oscillation by themselves.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `sync`: On, the time between the repeats is the `noteLength`, which follows the tempo. Off, it is `timeMs`. *Off or on, default on.*
- `noteLength`: The time between the repeats while `sync` is on. A `1/4` is one beat. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, default `1/8`.*
- `timeMs`: The time between the repeats in ms while `sync` is off. Short ones melt together into a tone or a small space. *1 to 3000, default 250.*
- `feedback`: How much of each repeat is left in the next one. Above about 1, the echo swells and goes on by itself, until you turn it down. *0 to 1.2, default 0.6.*
- `drive`: How hard the tape is pushed, in dB. More of it is dirtier and denser, but hardly louder. *0 to 24, default 15.*
- `lowCut`: Takes away what is below this many Hz, a bit more with each repeat. Turn it up if the echo gets muddy. At 0, it is off. *0 to 2000, default 150.*
- `highCut`: Takes away what is above this many Hz, a bit more with each repeat. Turn it down for an echo that sinks into the background. *500 to 20000, default 4000.*
- `wow`: How unevenly the tape runs, slowly, so that the pitch drifts. At 0, it is off. *0 to 1, default 0.3.*
- `flutter`: How unevenly the tape runs, fast, so that the pitch trembles. At 0, it is off. *0 to 1, default 0.3.*
- `mix`: How much of the echo is heard: only the sound as it is at 0, and only the repeats at 1. *0 to 1, default 0.5.*

<!-- /code -->

- A new time always glides, which bends the pitch by up to an octave, like a tape that changes its speed. Turn `timeMs` while it plays.
- The closer `lowCut` and `highCut` are to each other, the more `feedback` it takes for the echo to go on by itself. A higher `drive` makes such an echo quieter.
- Each repeat goes through `wow` and `flutter` again, so later ones are further off.
- A stereo sound keeps its image, because both sides are on the same tape.

## Reverbs

<!-- search: effect, reverb, reverberation, room, plate, spring, shimmer, octave, pitch, semitones, rising, ambient, tank, boing, dub, amp, tension, chirp, metal, hall, chamber, space, ambience, tail, stereo, decay, RT60, size, damping, low cut, highpass, diffusion, modulation, chorus, drive, saturation, predelay, pre-delay, width, freeze, hold, infinite, drone, pad, mix, dry, wet, send, Freeverb, Dattorro -->

These put a sound into a space. To share one between several sounds, add them up as its input, for example with the `send` of a [`Mixer`](#mixer), and set its `mix` to 1. The times of the tails are those in which they fade by 60 dB, whatever the size is. While `freeze` is on, the input is still heard, as far as the `mix` lets it through.

### `Plate Reverb`

<!-- code -->

`plateReverb({ signal, ... })`

The reverb of a large metal plate, smooth and dense.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `decay`: How long the tail takes to fade, in seconds. *0.1 to 20, default 1.8.*
- `size`: How large the plate is: small ones sound like metal, large ones smooth. Turning it bends the pitch of the tail. *0.25 to 2, default 1.*
- `damping`: How much faster the highs fade than the rest. Turn it up for a darker, softer tail. *0 to 1, default 0.2.*
- `lowCut`: Keeps what is below this many Hz out of the reverb. Turn it up if the bass gets muddy. At 0, it is off. *0 to 2000, default 150.*
- `diffusion`: How much the echoes are blurred. Turn it down to hear them one by one. *0 to 1, default 0.9.*
- `modulation`: How far the tail drifts in pitch. Some of it keeps the tail from ringing on fixed notes. *0 to 1, default 0.25.*
- `predelayMs`: The time in ms before the reverb starts. Some of it keeps the attack of a sound clear. *0 to 250, default 0.*
- `freeze`: On, it holds the tail forever and lets nothing new in, as a pad to play on top of. *Off or on, default off.*
- `width`: From a reverb in the middle at 0 to one on both sides at 1. *0 to 1, default 1.*
- `mix`: How much of the reverb is heard: only the sound as it is at 0, and only the reverb at 1. *0 to 1, default 0.3.*

<!-- /code -->

It suits a voice or a snare. It is made of [`plate`](libs.md#plate).

### `Room Reverb`

<!-- code -->

`roomReverb({ signal, ... })`

The reverb of a room, or of a hall with a longer decay.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `decay`: How long the tail takes to fade, in seconds. Around 1 is a room, and from 3 on a hall. *0.1 to 20, default 1.5.*
- `size`: How large the room is, from a box to a hall. Turning it bends the pitch of the tail. *0.25 to 2, default 1.*
- `damping`: How much faster the highs fade than the rest. Turn it up for a darker, softer tail. *0 to 1, default 0.3.*
- `lowCut`: Keeps what is below this many Hz out of the reverb. Turn it up if the bass gets muddy. At 0, it is off. *0 to 2000, default 150.*
- `diffusion`: How much the echoes are blurred. Turn it down to hear them one by one. *0 to 1, default 0.7.*
- `modulation`: How far the tail drifts in pitch. Turn it up if it sounds metallic. *0 to 1, default 0.*
- `predelayMs`: The time in ms before the reverb starts. Some of it keeps the attack of a sound clear. *0 to 250, default 0.*
- `freeze`: On, it holds the tail forever and lets nothing new in, as a pad to play on top of. *Off or on, default off.*
- `width`: From a reverb in the middle at 0 to one on both sides at 1. *0 to 1, default 1.*
- `mix`: How much of the reverb is heard: only the sound as it is at 0, and only the reverb at 1. *0 to 1, default 0.3.*

<!-- /code -->

It is made of [`room`](libs.md#room).

### `Shimmer Reverb`

<!-- code -->

`shimmerReverb({ signal, ... })`

A plate reverb whose tail rises, or falls, by an octave or any other interval on each round.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `semitones`: How far the tail is shifted on each round: 12 is an octave up, and below 0 it falls. *-24 to 24, default 12, in steps of 1.*
- `cents`: Fine tuning of the shift, in hundredths of a semitone. *-100 to 100, default 0.*
- `feedback`: How much of the shifted sound goes round again. Turn it up for a longer tail that rises further. At 0, it is a plain plate. *0 to 1, default 0.7.*
- `decay`: How long each pitch of the tail takes to fade, in seconds. *0.1 to 20, default 4.*
- `size`: How large the plate is: small ones sound like metal, large ones smooth. Turning it bends the pitch of the tail. *0.25 to 2, default 1.*
- `damping`: How much faster the highs fade than the rest. Turn it up for a darker, softer tail. *0 to 1, default 0.3.*
- `lowCut`: Keeps what is below this many Hz out of the reverb. Turn it up if the bass gets muddy. At 0, it is off. *0 to 2000, default 150.*
- `diffusion`: How much the echoes are blurred. Turn it down to hear them one by one. *0 to 1, default 0.9.*
- `modulation`: How far the tail drifts in pitch. Some of it keeps the tail from ringing on fixed notes. *0 to 1, default 0.25.*
- `predelayMs`: The time in ms before the reverb starts. Some of it keeps the attack of a sound clear. *0 to 250, default 0.*
- `freeze`: On, it holds the tail forever and lets nothing new in, as a pad to play on top of. *Off or on, default off.*
- `width`: From a reverb in the middle at 0 to one on both sides at 1. *0 to 1, default 1.*
- `mix`: How much of the reverb is heard: only the sound as it is at 0, and only the reverb at 1. *0 to 1, default 0.3.*

<!-- /code -->

It suits pads and slow chords. It is made of [`shimmer`](libs.md#shimmer).

### `Spring Reverb`

<!-- code -->

`springReverb({ signal, ... })`

The springs of a guitar amplifier or of a dub mix, which turn each sound into chirps.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `tank`: Which springs there are: `dub` has long, clear chirps, and `amp` is the darker one of a guitar amplifier, which drips. *`dub`, `amp`, default `dub`.*
- `decay`: How long the tail takes to fade, in seconds. *0.1 to 20, default 2.5.*
- `tension`: From loose springs with slow echoes to tight ones that flutter. Turning it bends the pitch of the tail. *0 to 1, default 0.5.*
- `damping`: How much faster the highs fade than the rest. Turn it up for a darker, softer tail. *0 to 1, default 0.3.*
- `lowCut`: Keeps what is below this many Hz out of the reverb. Turn it up if the bass gets muddy. At 0, it is off. *0 to 2000, default 150.*
- `chirp`: From plain echoes to a long boing. *0 to 1, default 0.8.*
- `drive`: How hard the springs are hit, in dB. More of it is dirtier, but hardly louder. *0 to 30, default 18.*
- `predelayMs`: The time in ms before the reverb starts. Some of it keeps the attack of a sound clear. *0 to 250, default 0.*
- `freeze`: On, it holds the tail forever and lets nothing new in, as a pad to play on top of. *Off or on, default off.*
- `width`: From a reverb in the middle at 0 to one on both sides at 1. *0 to 1, default 1.*
- `mix`: How much of the reverb is heard: only the sound as it is at 0, and only the reverb at 1. *0 to 1, default 0.3.*

<!-- /code -->

It is made of [`spring`](libs.md#spring).

## Glitch

<!-- search: effect, sound design, beat repeat, stutter, glitch, roll, fill, loop, buffer, slice, reverse, backwards, button, chance, decay, granular, granulator, grain, cloud, texture, freeze, hold, scatter, spray, density, overlap, jitter, random, sync, tempo, note length, feedback, width, stereo, pad, drone, ambient, pitch, pitch shifter, transpose, semitones, cents, octave, harmony, harmonizer, detune, window, climbing, rising, falling, spiral, shimmer, mix, dry, wet -->

These take a sound apart, and put it together in another way.

### `Beat Repeat`

<!-- code -->

`beatRepeat({ signal, gate, ... })`

Catches a piece of the input and repeats it in time with the tempo, while a gate is open or by itself.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*
- `gate`: Repeats for as long as it is open.

Outputs:

- `signal`: The sound with the repeats. *Stereo.*

Params:

- `repeat`: Repeats by hand, for as long as it is held. *Button.*
- `every`: After how many beats it can start to repeat by itself, while Play is on. *1 to 16, default 2, in steps of 1.*
- `chance`: How likely that is each time. At 0, only the gate and the button count, and at 1, it always happens. *0 to 1, default 0.5.*
- `duration`: For how many beats it then repeats. The first time, the piece is heard as it is. *0.25 to 8, default 1, in steps of 0.25.*
- `noteLength`: How long the piece is that repeats. Turn it during the repeats for rolls. *`1/32`, `1/16 triplet`, `1/16`, `1/8 triplet`, `1/8`, `1/4 triplet`, `1/4`, default `1/16`.*
- `decay`: By how many dB each repeat is quieter than the one before. *0 to 12, default 0.*
- `reverse`: On, the repeats play backwards. *Off or on, default off.*
- `replace`: On, the repeats take the place of the sound. Off, they play on top of it. *Off or on, default on.*

<!-- /code -->

- For stutters at places of your own, connect a gate to it, such as one of a [`Chance`](#chance) or a [`Divider`](#divider), and set its `chance` to 0.
- While Play is on, the pieces are on the grid of `noteLength`, so a gate or a press can be a bit early or late. While Play is off, the piece begins with the gate.
- The piece is heard as it comes the first time, so nothing is late, and then repeats. A gate or a `duration` that is not longer than the piece changes nothing.
- When the gate closes, the sound is back at once. While nothing repeats, it comes through unchanged.
- With `replace` off, the sum can be louder than the sound that goes in.
- What `chance` decides is the same each time that you start Play.

### `Granular`

<!-- code -->

`granular({ signal, ... })`

Turns a sound into a cloud of short pieces, or holds a moment of it for as long as you like.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `sync`: On, a grain starts with each `noteLength`, and none while Play is off. Off, they have a `rateHz` of their own. *Off or on, default off.*
- `noteLength`: The time between two grains while `sync` is on. A bar has four beats. *`1/64`, `1/32`, `1/16 triplet`, `1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2`, `1 bar`, default `1/16`.*
- `rateHz`: How many grains there are per second while `sync` is off. Few are single drops, and many a dense cloud. *0.5 to 200, default 20.*
- `jitter`: How random the starts of the grains are, while `sync` is off. At 0, they are even, which can sound like a tone. *0 to 1, default 1.*
- `timeMs`: How long ago the sound of a grain was, in ms. With `freeze`, this moves through what is held. *0 to 3000, default 200.*
- `scatterMs`: How much further back a grain can be at random, in ms. Turn it up to smear the sound. *0 to 2000, default 100.*
- `lengthMs`: How long a grain plays, in ms. Short ones sound rough, and long ones keep more of the sound. *5 to 1000, default 100.*
- `window`: How a grain fades in and out. `tukey` keeps the most of the sound, and `blackmanHarris` is the softest. *`hann`, `sine`, `triangle`, `tukey`, `blackman`, `blackmanHarris`, `gaussian`, default `hann`.*
- `semitones`: How far the grains are shifted up or down, in semitones. *-24 to 24, default 0, in steps of 1.*
- `cents`: Fine tuning of the shift, in hundredths of a semitone. *-100 to 100, default 0.*
- `detune`: How far off each grain can be at random, in semitones. A little is lush, and a lot scatters notes. *0 to 12, default 0.*
- `freeze`: On, it holds the last 6 seconds, and the grains go on with these. *Off or on, default off.*
- `feedback`: How much of the grains goes in again, for clouds that take long to fade. If they are shifted, they climb or fall. *0 to 0.95, default 0.*
- `width`: From both sides as they are at 0 to grains anywhere between them at 1. *0 to 1, default 1.*
- `mix`: How much of the grains is heard: only the sound as it is at 0, and only the grains at 1. *0 to 1, default 0.5.*

<!-- /code -->

- For a cloud to play on top of, turn on `freeze`, and move `timeMs` slowly through what is held. The input is still heard, as far as the `mix` lets it through.
- To hold a single moment as a steady chord, there is [`Freeze`](#freeze).
- With `freeze`, the `feedback` does nothing. It is limited, so it does not grow without end.
- It is made of [`grains`](libs.md#grains).

### `Pitch Shifter`

<!-- code -->

`pitchShifter({ signal, ... })`

Makes a sound higher or lower, and with some feedback higher and higher, or lower and lower.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `semitones`: How far the sound is shifted up or down, in semitones. 12 is an octave. *-24 to 24, default 12, in steps of 1.*
- `cents`: Fine tuning of the shift, in hundredths of a semitone. A few of them thicken the sound. *-100 to 100, default 0.*
- `window`: How long the pieces are that it works with, in ms. Short ones sound rough, and long ones blur attacks. *10 to 200, default 50.*
- `feedback`: How much of the shifted sound is shifted again, for a shimmer that climbs or falls. *0 to 0.95, default 0.*
- `mix`: How much of the shifted sound is heard: only the sound as it is at 0, and only the shifted one at 1. *0 to 1, default 0.5.*

<!-- /code -->

- The shifted sound is late by half of the `window`, 25 ms at the default.
- With some `feedback`, each round comes only half a `window` later, so they melt into a shimmer. A longer `window` spreads it out.
- With a shift of 0, `feedback` gives a hollow, ringing sound, which can get much louder than the input.
- A stereo sound keeps its image. For echoes that climb or fall, there is the recipe [Climbing echo](recipes.md#climbing-echo).
- It is made of [`pitchShift`](libs.md#pitchshift).

## Spectral

<!-- search: effect, sound design, spectral, spectrum, FFT, fourier, frequency domain, phase vocoder, freeze, hold, sustain, infinite, drone, pad, chord, blur, smear, wash, whisper, drift, gate, latch, fade, ambient, generative, latency, delay, echo, sweep, chirp, dispersion, scatter, cloud, vocoder, voice, speech, robot, talkbox, carrier, modulator, formant, cross synthesis, shift, frequency shifter, inharmonic, metallic, stretch, scramble, shuffle, denoise, residual -->

These take a sound apart into its frequencies, and change each of them by itself. Here, random gates turn drums into chords, each of which goes on until the next one:

```c
const beat = useMachine('Beat');
const chance = useMachine('Chance');
const clock = useMachine('Clock');
const freeze = useMachine('Freeze');

const { gate, reset } = clock({ noteLength: '1/8' });
const { gateA } = chance({ clock: gate, reset });
out = freeze({ signal: beat().signal, gate: gateA, latch: 1, thru: 0, fadeMs: 300 }).signal;
```

### `Freeze`

<!-- code -->

`freeze({ signal, gate, ... })`

Holds the sound of a moment, which goes on steadily as a chord or a drone, for as long as a gate is open or longer.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*
- `gate`: Catches the sound of the moment at which it opens, and holds it for as long as it is open. A short one is enough with `latch`.

Outputs:

- `signal`: The sound, or the moment of it that is held. *Stereo.*

Params:

- `freeze`: Freezes by hand, for as long as it is held. *Button.*
- `latch`: On, the frozen sound goes on after the gate, until the next one catches another moment. This makes a drone that never ends out of short gates. *Off or on, default off.*
- `fadeMs`: How long it takes from one frozen sound to the next, and back to the sound at the end, in ms. Turn it up to let chords melt into each other. *0 to 10000, default 100.*
- `blur`: Turns the clear, steady tones of the frozen sound into a soft wash. Turn it up if they sound too much like an organ. *0 to 1, default 0.*
- `drift`: Lets the single tones in the frozen sound come and go at random, over a few seconds, so that it never stands still. *0 to 1, default 0.*
- `thru`: On, the sound passes while nothing is frozen. Off, it is silent then, so that only the frozen sounds are heard. *Off or on, default on.*
- `mix`: How much of the effect is heard. Below 1, the sound as it is goes on below the frozen one. *0 to 1, default 1.*

<!-- /code -->

- To turn anything into a drone, turn on `latch`, turn off `thru`, and connect a [`Clock`](#clock) or a [`Chance`](#chance) to the `gate`. With a long `fadeMs`, one chord melts into the next.
- Chords and other sounds with a pitch become clear, steady tones. A drum becomes a chord out of what rings in it, and noise or a voice gets a metallic ring, which `blur` takes away.
- With `latch` off, a short gate gives a short piece that fades out over `fadeMs`.
- Unlike the `freeze` of [`Granular`](#granular), which goes on repeating grains of the last seconds, this holds a single moment, and nothing in it repeats.
- The sound comes 4096 samples late, 85 ms at 48 kHz, also while it passes and whatever the `mix` is. To mix it with the sound from before it, use the `mix`, because in a [`Mixer`](#mixer) the two come one after the other.
- For another pitch, put a [`Pitch Shifter`](#pitch-shifter) behind it.
- The scope shows the output on top, and the sound that goes in below. A frozen sound is a set of level lines.
- It is made of [`spectral`](reference.md#spectral). The recipe [Freeze](recipes.md#freeze) shows the idea in a few lines.

### `Spectral Delay`

<!-- code -->

`spectralDelay({ signal, ... })`

An echo with one time for the lows and another for the highs, so that each repeat is a sweep, or a cloud.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `sync`: On, the times are `lowLength` and `highLength`, which follow the tempo. Off, they are `lowMs` and `highMs`. *Off or on, default on.*
- `lowLength`: The time between the repeats of the lows, up to 100 Hz, while `sync` is on. From there up to the highs, it goes evenly from one time to the other. A `1/4` is one beat. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, default `1/8`.*
- `highLength`: The time between the repeats of the highs, from 10000 Hz on, while `sync` is on. Longer than that of the lows, each repeat sweeps up. Shorter, it sweeps down. *`1/16`, `1/8 triplet`, `1/16 dotted`, `1/8`, `1/4 triplet`, `1/8 dotted`, `1/4`, `1/2 triplet`, `1/4 dotted`, `1/2`, default `1/4`.*
- `lowMs`: The time between the repeats of the lows in ms while `sync` is off. *10 to 3000, default 100.*
- `highMs`: The time between the repeats of the highs in ms while `sync` is off. *10 to 3000, default 500.*
- `scatter`: Gives each narrow range of frequencies a time of its own, at random around the one that is set. A little blurs the repeats, and a lot tears them apart into a cloud, more with each repeat. *0 to 1, default 0.*
- `feedback`: How much of each repeat is left in the next one. Turn it up for a longer echo. *0 to 0.95, default 0.5.*
- `mix`: How much of the echo is heard: only the sound as it is at 0, and only the repeats at 1. *0 to 1, default 0.5.*

<!-- /code -->

- With both times alike, it is a usual echo. The further they are apart, the longer the sweep, and it gets longer with each repeat, because the lows and the highs go on in their own time. Hits and other short sounds show it best.
- With `sync` on, the two times can make a rhythm of their own, such as the lows of a drum on each beat and its highs in triplets.
- A little `scatter`, such as 0.1, softens the repeats. A high one with a lot of `feedback` turns drums into a cloud of single tones, much like a reverb. It takes each time from between nothing and twice the one that is set, up to 3 seconds.
- A steady tone can come back quieter than it was, by a different amount for each pitch, because its parts come at different times and cancel each other. This only happens with two different times or with `scatter`.
- Cables can move `lowMs` and `highMs` while `sync` is off. The sound then jumps from one time to the next without a bend of the pitch.
- The sound comes 2048 samples late, 43 ms at 48 kHz, whatever the `mix` is. The repeats keep their time after it, to within 5 ms for each one. To mix it with the sound from before it, use the `mix`, because in a [`Mixer`](#mixer) the two come one after the other.
- It takes a lot of memory: at 48 kHz about an eighth of what [all delays of a patch](reference.md#createdelay) can have together. At 192 kHz, it is nearly half, so a patch can only have two of them.
- The scope shows the output on top, and the sound that goes in below. A hit comes back as a slanted line, and with `scatter` as a cloud.
- It is made of [`spectral`](reference.md#spectral). The recipe [Spectral delay](recipes.md#spectral-delay) shows the idea in a few lines.

### `Spectral Shaper`

<!-- code -->

`spectralShaper({ signal, ... })`

Takes a sound apart into its frequencies, and picks, moves or shuffles them, for metallic, hollow or broken sounds.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `kind`: What happens to the frequencies. `tones` tells clear tones from the noise between them. `shift` moves all by the same number of Hz, which makes chords sound like bells. `stretch` moves the highs further than the lows. `scramble` lets narrow ranges swap their places. *`tones`, `shift`, `stretch`, `scramble`, default `tones`.*
- `amount`: How far it goes, in two directions. At 0, nothing changes. To the right, `tones` keeps only the clear tones, and `shift` and `stretch` move up. To the left, only breath, hiss and hits are kept, or it moves down. `scramble` has other patterns on each side. *-1 to 1, default 0.5.*
- `blurMs`: Lets each frequency fade slowly as a soft wash, in ms. Turn it up to let hits ring on, or to melt notes together. *0 to 5000, default 0.*
- `mix`: How much of the effect is heard: only the sound as it is at 0, and only the changed one at 1. *0 to 1, default 1.*

<!-- /code -->

- It moves on its own as soon as `amount` does: connect an [`LFO`](#lfo), or [`Sample and Smooth`](#sample-and-smooth) for a new place with each gate. Since 0 changes nothing, the sound passes through itself on the way from one side to the other.
- `tones` compares each frequency with those around it, not with the whole sound. So it works in the same way for loud and quiet sounds, and does not lose the highs. To the left, the rest is made louder, because there is little of it. Noise alone gets thinner on both sides.
- `shift` goes up to 2000 Hz, in finer steps near 0. Below 0.1, it is less than 20 Hz: with a `mix` of 0.5, the sound then beats against itself, slower the closer to 0. Downwards, what would get below 0 Hz is gone, so a bass can disappear.
- `stretch` leaves everything up to 100 Hz as it is. From there on it goes further and further, up to an octave at 10000 Hz, so the bass of a loop stays while its highs drift away. To move all of a sound by the same interval, take the [`Pitch Shifter`](#pitch-shifter).
- `scramble` is always the same for the same `amount`, and another one gives another pattern. Each range of about 90 Hz takes its sound from somewhere else, up to two octaves away. A sound with few tones can get much louder or quieter, as some of them end up in several places and some in none.
- `blurMs` works for each of them. With an `amount` of 0, it is the only effect. It is the time in which a frequency fades to about a third. On drums, one of several seconds makes the sound about 6 dB louder.
- The sound comes 2048 samples late, 43 ms at 48 kHz, whatever the `mix` is.
- The scope shows the output on top, and the sound that goes in below.
- It is made of [`spectral`](reference.md#spectral). The recipes [Spectral gate](recipes.md#spectral-gate) and [Spectral shift](recipes.md#spectral-shift) show two of its ideas in a few lines.

### `Vocoder`

<!-- code -->

`vocoder({ signal, shape, ... })`

Gives one sound the spectrum of another, so that a voice makes a chord speak, or drums play on a drone.

Inputs:

- `signal`: The sound that is heard, in mono or stereo. Bright ones with many overtones or with noise work best. *Stereo.*
- `shape`: The sound whose spectrum it gets, such as drums or a voice. It is not heard itself. In stereo, each side shapes its own. *Stereo.*

Outputs:

- `signal`: The sound with the spectrum of the other one, and about as loud as that. *Stereo.*

Params:

- `width`: How smooth the spectrum of the shaping sound is, in Hz. Wide, only its color is left, as in the vowels of a voice. Narrow, its own pitches show through as well. *0 to 1000, default 300.*
- `shift`: Moves the spectrum of the shaping sound up or down in semitones, while the pitch of what is heard stays. It makes a voice small or huge, and drums lighter or heavier. *-24 to 24, default 0.*
- `releaseMs`: How slowly each frequency fades once the shaping sound gets quieter, in ms. Turn it up to let hits ring on, or to blur words into a pad. *0 to 3000, default 30.*
- `mix`: How much of the effect is heard: only the sound as it is at 0, and only the shaped one at 1. *0 to 1, default 1.*

<!-- /code -->

- Connect what you want to hear to `signal`, such as `Chip`, `Complex` or a chord, and what should shape it to `shape`, such as drums or a voice. It is silent until both play.
- The level follows the `shape`, however loud the `signal` is. So a quiet `shape` gives a quiet result, and a rest is silent. What is nearly silent in the `signal` is not lifted all the way, or its hiss would get loud.
- The spectrum of the `signal` is evened out first, so a dull sound gets brighter. It can only play what it has, though: a sine stays a sine, and the hiss of a hi-hat or an "s" needs highs. If these are missing, mix some [`Noise`](#noise) into it with a [`Mixer`](#mixer).
- A `releaseMs` of 1000 or more turns drums into swelling drones, each with the color of the last hit. It is the time in which a frequency fades to about a third, so all of it takes several times as long. Rises are always fast.
- With a `width` of 0, single tones of the `shape` show in the `signal`, most clearly if that is noise or a dense chord.
- A clean saw with a noisy `shape` can get sharp peaks, because all of its overtones become equally loud. A [`Limiter`](#limiter) behind it catches them.
- The sound comes 1024 samples late, 21 ms at 48 kHz, whatever the `mix` is. To hear the `shape` as well, mix it in with a [`Mixer`](#mixer): it then comes that much earlier than the result.
- The scope shows the output on top, and the `shape` below.
- It is made of [`spectral`](reference.md#spectral). The recipe [Vocoder](recipes.md#vocoder) shows the idea in a few lines.

## Dynamics

<!-- search: effect, dynamics, level, loudness, stereo, mono, sidechain, compressor, compression, threshold, ratio, knee, attack, release, makeup, parallel, punch, limiter, ceiling, brickwall, maximizer, loudness, lookahead, latency, gate, noise gate, hysteresis, hold, range, bus compressor, glue, mix bus, master, auto release, saturation, drive, warmth, transient shaper, transients, sustain, snap, multiband, bands, crossover, mastering -->

These change how loud a sound is from moment to moment. In all of them, both sides share one gain, so a stereo image does not move.

- The defaults fit the level that the [test source](app.md#test-source) starts with. Where a sound is louder, raise the `threshold`, or in the `Limiter` lower the `gain`.
- None of them can listen to another sound, as for ducking. In code, the functions of [`std_dynamics`](libs.md#std_dynamics) can, with a `key`.
- For a sound with a single channel, both sides of the result are the same. In code, take one of them, as in `comp({ signal: x }).signal[0]`.

### `Bus Compressor`

<!-- code -->

`busCompressor({ signal, ... })`

Holds a whole mix or a group of sounds together, and adds a little warmth.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `threshold`: The level in dB above which it turns the sound down. Turn it down for more compression. *-60 to 0, default -32.*
- `ratio`: How strongly it turns down what is above the threshold. 2 is glue, and 10 is close to a limiter. *`2`, `4`, `10`, default `4`.*
- `attackMs`: How long it takes to turn a loud sound down, in ms. A longer one keeps more punch. *`0.1`, `0.3`, `1`, `3`, `10`, `30`, default `10`.*
- `releaseMs`: How long it takes to let go again, in ms. `auto` takes longer the longer the compression goes on. *`auto`, `100`, `300`, `600`, `1200`, default `auto`.*
- `lowCut`: Keeps what is below this many Hz, such as a kick, from turning the rest down. It is still heard. At 0, it is off. *0 to 500, default 60.*
- `makeup`: Makes up for the level that the compression takes away, in dB. *0 to 24, default 4.*
- `drive`: Some warmth after the compression, in dB. It rounds off the peaks, but does not make the sound louder. At 0, it is off. *0 to 18, default 6.*
- `mix`: How much of the compression is heard. Below 1, some of the sound as it is comes back, which keeps more of its attacks. *0 to 1, default 1.*

<!-- /code -->

- The `drive` is only heard with loud signals at its default.
- The result is always 32 samples late, whether the `drive` is on or not.
- It is made of [`compressBus`](libs.md#compressbus).

### `Compressor`

<!-- code -->

`compressor({ signal, ... })`

Turns down what is too loud, for a single sound: drums, a bass, a voice.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `threshold`: The level in dB above which it turns the sound down. Turn it down for more compression. *-60 to 0, default -32.*
- `ratio`: How strongly it turns down what is above the threshold. 2 is gentle, and 10 and more flattens the peaks. *1 to 20, default 4.*
- `knee`: How gradually it sets in around the threshold, in dB. At 0, it is sudden. *0 to 24, default 6.*
- `attackMs`: How long it takes to turn a loud sound down, in ms. A longer one keeps more punch. *0.1 to 100, default 10.*
- `releaseMs`: How long it takes to let go again, in ms. A short one pumps, and a long one is smoother. *10 to 1000, default 100.*
- `lowCut`: Keeps what is below this many Hz, such as a kick, from turning the rest down. It is still heard. At 0, it is off. *0 to 500, default 0.*
- `makeup`: Makes up for the level that the compression takes away, in dB. *0 to 24, default 4.*
- `mix`: How much of the compression is heard. Below 1, some of the sound as it is comes back, which keeps more of its attacks. *0 to 1, default 1.*

<!-- /code -->

It does not delay the sound. It is made of [`compress`](libs.md#compress).

### `Limiter`

<!-- code -->

`limiter({ signal, ... })`

Makes a sound louder without letting a single sample go beyond the ceiling.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `gain`: How much louder the sound gets before the limit, in dB. The more, the denser it is. *0 to 36, default 12.*
- `ceiling`: The level in dB that no peak goes beyond. For the end of a patch, set it to about -1. *-24 to 0, default -15.*
- `releaseMs`: How long it takes to let go after a peak, in ms. Short is louder, but can distort a bass. *10 to 1000, default 100.*

<!-- /code -->

- Put it at the end of a patch. Nothing in it comes after the limit, so the `ceiling` holds whatever the knobs do.
- The result is 5 ms late, which is `floor(msToSamples(5))` samples.
- It is made of [`limit`](libs.md#limit).

### `Multiband Compressor`

<!-- code -->

`multibandCompressor({ signal, ... })`

Compresses the lows, the mids and the highs by themselves, for a mix or a sound that is uneven.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `lowHz`: Where the lows end, in Hz. *40 to 500, default 200.*
- `highHz`: Where the highs start, in Hz. *600 to 12000, default 2000.*
- `lowThreshold`: The level in dB above which the lows are turned down. *-60 to 0, default -32.*
- `lowRatio`: How strongly the lows are turned down. At 1, they stay as they are. *1 to 20, default 3.*
- `lowMakeup`: The level of the lows after that, in dB. *-12 to 12, default 0.*
- `midThreshold`: The level in dB above which the mids are turned down. *-60 to 0, default -35.*
- `midRatio`: How strongly the mids are turned down. At 1, they stay as they are. *1 to 20, default 3.*
- `midMakeup`: The level of the mids after that, in dB. *-12 to 12, default 0.*
- `highThreshold`: The level in dB above which the highs are turned down. *-60 to 0, default -38.*
- `highRatio`: How strongly the highs are turned down. At 1, they stay as they are. *1 to 20, default 3.*
- `highMakeup`: The level of the highs after that, in dB. *-12 to 12, default 0.*
- `attackMs`: How long it takes to turn the mids down, in ms. The lows take twice as long, and the highs half as long. *0.1 to 100, default 10.*
- `releaseMs`: How long it takes to let go of the mids, in ms, with the same factors for the lows and the highs. *10 to 1000, default 100.*
- `makeup`: The level of all bands together after the compression, in dB. *0 to 24, default 4.*
- `mix`: How much of the compression is heard. Below 1, some of the sound as it is comes back, which keeps more of its attacks. *0 to 1, default 1.*

<!-- /code -->

- For a mix in which one part is too loud, set the `ratio` of the other bands to 1.
- It does not delay the sound, but turns its phase around the two frequencies, so use its `mix` instead of adding the input to the result.
- It is made of [`compressBands`](libs.md#compressbands).

### `Noise Gate`

<!-- code -->

`noiseGate({ signal, ... })`

Turns down what is too quiet: noise between sounds, or the tails of drums.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `threshold`: The level in dB at which it opens. Turn it up until only what you want gets through. *-80 to 0, default -30.*
- `hysteresis`: How far below the threshold it closes again, in dB. Turn it up if it flutters. *0 to 24, default 6.*
- `attackMs`: How long it takes to open, in ms. Longer ones take the click off a sound. *0.1 to 100, default 1.*
- `holdMs`: How long it stays open after the last loud peak, in ms. *10 to 500, default 20.*
- `releaseMs`: How long it takes to close, in ms. Short ones cut the tails off. *5 to 1000, default 40.*
- `range`: By how many dB it turns down what is too quiet. Low ones only push it back. *0 to 80, default 40.*

<!-- /code -->

It does not delay the sound. It is made of [`noiseGate`](libs.md#noisegate).

### `Transient Shaper`

<!-- code -->

`transientShaper({ signal, ... })`

Makes the attacks and the tails of sounds louder or softer, above all for drums.

Inputs:

- `signal`: The sound that goes in, in mono or stereo. *Stereo.*

Outputs:

- `signal`: The sound with the effect. *Stereo.*

Params:

- `attack`: How much louder the start of each sound gets, in dB. Below 0, it gets softer. *-24 to 24, default 6.*
- `sustain`: How much louder what comes after the start gets, in dB. Turn it down for dry, short drums. *-24 to 24, default -6.*
- `output`: The level of the result, in dB. Turn it down if much `attack` makes high peaks. *-24 to 24, default 0.*

<!-- /code -->

It does not delay the sound. It is made of [`transients`](libs.md#transients).

## Tools

<!-- search: Math, maths, scale, attenuate, attenuverter, invert, offset, shift, add, sum, mix, subtract, difference, multiply, product, VCA, level, amplitude modulation, ring modulation, ring modulator, transpose, minimum, maximum, lower, higher, rectify, rectifier, logic, and, or, unipolar, bipolar, mixer, Mixer, combine, voices, channels, channel strip, stereo, mono, volume, gain, fader, pan, panning, balance, left, right, position, send, aux, bus, return, shared effect, solo, mute channel, output, soft clip, saturation, limiter, Scope, oscilloscope, display, Switch, select, selector, sequential switch, multiplexer, route, router, crossfade, chain patterns, song, arrangement, Crossfader, fade, blend, morph, dry wet, equal power, transition, Merger, merge, average, mean, join, adder, clip, several cables, Stereo, split, width, widen, narrow, mid side, M/S, sides, spread, imager -->

These are for what is needed between the others:

```c
// Two voices on different sides. The high one gets much more of the reverb.
const { stepTrig } = useLib('std_seq');
const high = useMachine('FM');
const low = useMachine('FM');
const voices = useMachine('Mixer');
const plate = useMachine('Plate Reverb');
const all = useMachine('Mixer');

const { signal, send } = voices({
  a: high({ note: [69, 72, 76][floor(beats * 1.5)], gate: stepTrig(beats * 1.5) }).signal,
  b: low({ note: 45, gate: stepTrig(beats / 2) }).signal,
  panA: 0.5, sendA: 0.6,
  panB: -0.3, sendB: 0.1,
});
out = all({ a: signal, b: plate({ signal: send, mix: 1 }).signal }).signal;
```

### `Crossfader`

<!-- code -->

`crossfader({ a, b, ... })`

Fades from one sound to another with a single knob, which a cable can move.

Inputs:

- `a`: The sound that is heard with `fade` at 0, in mono or stereo. *Stereo.*
- `b`: The sound that is heard with `fade` at 1. *Stereo.*

Outputs:

- `signal`: The mix of both. *Stereo.*

Params:

- `fade`: Where it is, from only `a` at 0 to only `b` at 1. Connect a slow LFO to let one sound turn into the other and back. *0 to 1, default 0.5.*
- `mode`: How loud both are on the way. `power` keeps the loudness of two different sounds the same. `linear` is for two versions of the same sound, which would get louder in the middle with `power`. *`power`, `linear`, default `power`.*

<!-- /code -->

- For two different sounds, such as a drone and a noise, stay with `power`. For a sound and the same one behind a filter or a distortion, choose `linear`.
- An effect without a `mix` gets one this way: connect the sound to `a` and also to the effect, and the effect to `b`.
- At both ends, one sound passes unchanged and the other one is silent.
- The `fade` follows a cable within 20 ms, so that it does not click. To cut between sounds in time with a clock, use a [`Switch`](#switch), and to set the level of each on its own, a [`Mixer`](#mixer).

### `Math`

<!-- code -->

`math({ a, b, ... })`

Scales, shifts, adds and multiplies two signals, for sound as well as for control.

Inputs:

- `a`: The first signal: a sound, a note or anything else that moves. *Stereo.*
- `b`: The second signal, such as an envelope for the level of the first one. *Stereo.*

Outputs:

- `sum`: Both signals added up, with the offset. *Stereo.*
- `product`: The first signal times the second one, whose offset is added before. Put an envelope into `b` for a level, or two sounds for ring modulation. *Stereo.*
- `lower`: Whichever of the two is lower at the moment. With two gates, it is open while both are. *Stereo.*
- `higher`: Whichever of the two is higher at the moment. With two gates, it is open while at least one is. *Stereo.*

Params:

- `amountA`: How much of `a` there is. At 1, it stays as it is, and below 0, it is upside down. *-1 to 1, default 1.*
- `amountB`: How much of `b` there is. At 1, it stays as it is, and below 0, it is upside down. *-1 to 1, default 1.*
- `offset`: Moves the result up or down. In the `product`, it keeps `a` from going all the way to silence. *-1 to 1, default 0.*
- `offsetRange`: How far the `offset` goes. Choose `12` to move a note by up to an octave. *`1`, `12`, `100`, default `1`.*

<!-- /code -->

Each signal is first multiplied with its amount. `sum` is `a * amountA + b * amountB + offset`, and `product` is `a * amountA * (b * amountB + offset)`. The `offset` counts `offsetRange` times. An input without a cable is 0. This is what the machine is good for:

- Level by a signal: put a sound into `a` and an envelope into `b`, and take the `product`. With an `offset` of 0.3 and an `amountB` of 0.7, the sound never fades completely.
- Ring modulation: put a sound into each input and take the `product`. Two quiet sounds give a much quieter one. With an `offset` of 1, `a` is still in there, which is amplitude modulation. High notes can cause [aliasing](language.md#oversampling).
- Another range: an LFO goes from -1 to 1. With an `amountA` and an `offset` of 0.5, its `sum` goes from 0 to 1. With an `amountA` of -1 and an `offset` of 1, an envelope falls from 1 to 0.
- Transpose: put a note into `a`, set the `offsetRange` to `12` and take the `sum`. A semitone is 0.0833, and a fifth 0.5833. A second note in `b` is added as well.
- Mix: take the `sum` of two signals that should move the same knob, which takes a single cable. With an `amountB` of -1, it is the difference.
- Octave: with the same sound in both inputs and an `amountB` of -1, `higher` sounds an octave higher.

The signals pass without any delay, and a note stays exactly the same. The knobs follow within 20 ms, so put what has to arrive at once into `a` or `b`, and not into a knob.

The outputs are those of [`cv`](reference.md#cv), as they are often no sound, so opened by itself, the machine is silent. In code, take one side of the result for an input with a single channel, as in `math({ a: note, offset: 1 }).sum[0]`. Its scope shows the left side of the `sum` on top of that of the `product`. Nothing is limited, so the sum of two loud sounds can go beyond full scale.

### `Merger`

<!-- code -->

`merger({ a, b, c, d, e, f, g, h, ... })`

Merges up to eight signals into one, for an input or a knob that takes a single cable.

Inputs:

- `a`: The first signal: a sound, a gate, an envelope or anything else. *Stereo.*
- `b`: The second signal. *Stereo.*
- `c`: The third signal. *Stereo.*
- `d`: The fourth signal. *Stereo.*
- `e`: The fifth signal. *Stereo.*
- `f`: The sixth signal. *Stereo.*
- `g`: The seventh signal. *Stereo.*
- `h`: The eighth signal. *Stereo.*

Outputs:

- `signal`: All of them in one. *Stereo.*

Params:

- `mode`: How they are merged. `sum` adds them up, however high that gets. `clip` does so too, but cuts off what is beyond -1 and 1, which suits gates. `average` divides the sum by the `count`, so it stays in the range of the signals. *`sum`, `clip`, `average`, default `sum`.*
- `count`: By how much `average` divides. Set it to how many inputs have a cable. *1 to 8, default 2, in steps of 1.*

<!-- /code -->

- An input takes a single cable, so this is where several of them meet: three sequencers that play the same drum, or two envelopes that move the same knob.
- For gates, choose `clip`, so that two at once are not higher than one. A gate that opens while another one is still open does not start a new note, so keep them short, for example with a [`Gate Shaper`](#gate-shaper).
- For envelopes and LFOs, `average` keeps the range, and with `sum`, each has its full effect. Two notes added up are far too high, but their `average` lies between them.
- For sounds, choose `sum`, or `average` if they get too loud together. `clip` cuts them off hard, which distorts and can cause [aliasing](language.md#oversampling). For a softer limit, or for levels and pans, take a [`Mixer`](#mixer).
- The signals pass without any delay. The `count` only matters for `average`, and an input without a cable is 0.
- Its output is one of [`cv`](reference.md#cv), as it is often no sound, so opened by itself, the machine is silent. In code, take one side for an input with a single channel, as in `merger({ a: kicks, b: fills }).signal[0]`.

### `Mixer`

<!-- code -->

`mixer({ a, b, c, d, ... })`

Mixes up to four sounds, mono or stereo, into a stereo one, with a send for an effect that they share.

Inputs:

- `a`: The first sound, in mono or stereo. *Stereo.*
- `b`: The second sound. *Stereo.*
- `c`: The third sound. *Stereo.*
- `d`: The fourth sound. *Stereo.*

Outputs:

- `signal`: The mix. *Stereo.*
- `send`: What goes to an effect that the sounds share, such as a reverb with its `mix` at 1. *Stereo.*

Params:

- `levelA`: The level of `a`, from silent at 0 to unchanged at 1. *0 to 1, default 1.*
- `panA`: Moves `a` to the left below 0, and to the right above. *-1 to 1, default 0.*
- `sendA`: How much of `a` goes to the `send`, after its level. *0 to 1, default 0.*
- `muteA`: Silences `a`, and keeps its level for later. *Off or on, default off.*
- `levelB`: The level of `b`, from silent at 0 to unchanged at 1. *0 to 1, default 1.*
- `panB`: Moves `b` to the left below 0, and to the right above. *-1 to 1, default 0.*
- `sendB`: How much of `b` goes to the `send`, after its level. *0 to 1, default 0.*
- `muteB`: Silences `b`, and keeps its level for later. *Off or on, default off.*
- `levelC`: The level of `c`, from silent at 0 to unchanged at 1. *0 to 1, default 1.*
- `panC`: Moves `c` to the left below 0, and to the right above. *-1 to 1, default 0.*
- `sendC`: How much of `c` goes to the `send`, after its level. *0 to 1, default 0.*
- `muteC`: Silences `c`, and keeps its level for later. *Off or on, default off.*
- `levelD`: The level of `d`, from silent at 0 to unchanged at 1. *0 to 1, default 1.*
- `panD`: Moves `d` to the left below 0, and to the right above. *-1 to 1, default 0.*
- `sendD`: How much of `d` goes to the `send`, after its level. *0 to 1, default 0.*
- `muteD`: Silences `d`, and keeps its level for later. *Off or on, default off.*
- `output`: The level of the mix in dB. Turn it down if several loud sounds add up. *-24 to 24, default 0.*
- `softClip`: On, it rounds off the peaks, so that the mix never goes beyond full scale. A loud mix gets warmer. *Off or on, default off.*

<!-- /code -->

- For a shared reverb, connect `send` to it, set its `mix` to 1, and bring it back in a second `Mixer`, where its level can be turned.
- The level and the pan of a sound also count for its `send`, but `output` and `softClip` do not.
- A pan turns down the other side, as with [`balanceStereo`](libs.md#balancestereo), so at an end, a stereo sound keeps only that side.
- The knobs follow a cable within 20 ms, so that nothing clicks. That is too slow for a sharp pluck, so put a [`Lowpass Gate`](#lowpass-gate) before the mixer for that.
- For a limit without the overtones of `softClip`, or for one that also counts for a reverb behind the mixer, put a [`Limiter`](#limiter) at the end.

### `Scope`

<!-- code -->

`scope({ a, b })`

Shows one or two signals, and passes them on unchanged.

Inputs:

- `a`: The first signal to show.
- `b`: The second signal to show, in another color.

Outputs:

- `a`: The first signal, unchanged.
- `b`: The second signal, unchanged.

<!-- /code -->

- To only look at a signal, call it [as a statement](language.md#machines-as-a-statement), as in `scope({ a: gate });`.
- It can stand between two others, and works with sound as well as with envelopes, gates and note numbers. Its [scope](app.md#scopes) has menus for the time and the range, and can show the spectrum too: with the sound before an effect at `b` and the one after it at `a`, you see what the effect does.
- Its outputs are those of [`cv`](reference.md#cv), so when you open it by itself, it shows the test source but is silent.

### `Stereo`

<!-- code -->

`stereo({ signal, left, right, side, ... })`

Splits a stereo sound into its sides, joins two sounds into a stereo one, and makes it wider or narrower.

Inputs:

- `signal`: A sound to split or to widen, in mono or stereo. *Stereo.*
- `left`: A sound for the left side only, added to that of the `signal`.
- `right`: A sound for the right side only, added to that of the `signal`.
- `side`: What is different between the sides: it is added on the left and subtracted on the right. It is for the `side` of another one of these machines.

Outputs:

- `signal`: All of it in stereo, with the `width`. *Stereo.*
- `left`: The left side of the `signal`, in mono.
- `right`: The right side of the `signal`, in mono.
- `mono`: The average of both sides, which the `width` does not change.
- `side`: Half the difference between the sides, before the `width`. It is silent if both are the same.

Params:

- `width`: How far apart the sides are. At 0 both are the same, 1 leaves them as they are, and above that they get wider. *0 to 2, default 1.*

<!-- /code -->

- A stereo sound that goes into an input with a single channel, such as that of the [`Lowpass Gate`](#lowpass-gate), only brings its left side. Take the `mono` for both sides together, or the `left` and the `right` for each on its own, and join them behind it.
- For another effect on each side, connect `left` and `right` to one each, and their outputs to the `left` and the `right` of a second one of these.
- To treat the middle and the sides differently, connect `mono` and `side` to an effect each, and their outputs to the `signal` and the `side` of a second one. A reverb or a highpass only for the `side` leaves the middle clear. Of an effect in stereo, the `side` only takes the left side. Without effects, the sound comes back as it was.
- With a `width` below 1, a wide sound takes less room in a mix. Above 1, it can get louder, and what is only different between the sides disappears where both are played as one. A mono sound stays the same at any `width`.
- To place a mono sound somewhere between the sides, use the pan of a [`Mixer`](#mixer).

### `Switch`

<!-- code -->

`switch({ a, b, c, d, clock, reset, ... })`

Lets one of four signals through.

Inputs:

- `a`: The first signal: a note, a gate, a sound or anything else. *Stereo.*
- `b`: The second signal. *Stereo.*
- `c`: The third signal. *Stereo.*
- `d`: The fourth signal. *Stereo.*
- `clock`: Moves on to the next input each time it opens. Anything above 0 is open. Without it, only `pick` decides.
- `reset`: Starts over, so that the next gate of the clock gives the input of `pick` again.

Outputs:

- `signal`: The input that is on, exactly as it comes in, or a mix of two during a fade. *Stereo.*

Params:

- `pick`: Which input is on: 1 is `a`, and 4 is `d`. A clock starts from this one, and a change is heard at once. *1 to 4, default 1, in steps of 1.*
- `length`: How many of the inputs the clock goes through, from the one of `pick` on. After `d` comes `a`. One without a cable is a pause. *1 to 4, default 4, in steps of 1.*
- `order`: The order of the inputs: 0 is forward, 1 backward, 2 back and forth, and 3 random. All of them begin with that of `pick`. *0 to 3, default 0, in steps of 1.*
- `fadeMs`: How long it fades from one input to the next, in ms. Turn it up for sounds, which can click without it. Leave it at 0 for notes and gates, which then change at once. *0 to 5000, default 0.*

<!-- /code -->

- To make a longer piece out of short patterns, connect two of them to `a` and `b`, set the `length` to 2, and move it on with a [`Divider`](#divider) at 16, which gets the same clock and reset as the patterns of 16 steps. It then changes on the first step of the next round, so no gate is lost.
- The same signal can go into several inputs. With a pattern in `a`, `b` and `c` and another one in `d`, three rounds of the first are followed by one of the second.
- For a melody and a rhythm that change together, use a second one with the same clock, reset, `length` and `order`. Both then go the same way, also at random. A reset starts the random order over.
- Without a clock, a cable into `pick` chooses the input, such as a slow [`LFO`](#lfo), or a [`Sample and Smooth`](#sample-and-smooth) for a random one.
- With a clock at audio rate, it cuts between the inputs so fast that a new sound comes out of it.
- During a fade, the amounts of the inputs add up to 1. A note then glides to the next one, and two very different sounds get a little quieter in the middle. Two gates overlap, because anything above 0 is open.
- A gate that is open on both inputs while it switches stays open, so what follows hears no new one. If only the new input is open, its gate begins right there.
- Its output is one of [`cv`](reference.md#cv), as it is often no sound, so opened by itself, the machine is silent. In code, take one side for an input with a single channel, as in `switch({ a: low, b: high }).signal[0]`.
- Its scope shows the number of the input that is on.
