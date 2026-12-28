# App

There are two ways to make sound here, and they go together:

- In the [patcher](#patcher), you connect finished [machines](#machines) with cables: oscillators, filters, sequencers, effects. This takes no code, so it is a good place to start.
- In the editor, you write a patch in the yxz1 language. It can use the same machines, or compute every sample itself. The [recipes](recipes.md) are patches to start from, and the page about the [language](language.md) explains it from the first line on.

A patch can become a [machine](#machines) of your own, which then appears in the patcher too. This page describes everything around the code.

## Turning the audio on

<!-- search: DSP, sound, silent, silence, no sound, start, stop, play, power -->

The DSP button at the top turns the audio on and off. In the [patcher](#patcher), the "Output" module has the same button. It is off whenever the page is opened, because a browser only lets a page play sound after a click. Until then, a patch is compiled, but nothing computes or plays it. While the audio is on, the light on the button is green, or red if the output is [muted](#loud-output).

If you still hear nothing with DSP on:

- The [test source](#test-source) can be "Off", or its level or the main volume too low.
- [Play](#tempo) can be off, so that the arpeggio, the beat, the pad or a [file in time](#files-in-time) is silent.
- The patch can have [errors](#errors-and-warnings), which are listed below the code.
- The audio can be impossible on this page, because of how its server is set up. Then the button is disabled, and the reason stands next to it.

## Tempo

<!-- search: bpm, beats, transport, play, stop, position, knob, sync, sequencer -->

The Tempo knob at the top goes from 40 to 240 beats per minute. A patch that uses [beats](language.md#beats) follows it, and so do the arpeggio, the beat and the pad of the [test source](#test-source), and an audio file with [Sync](#files-in-time) on. Nothing else does: patches with a tempo or a rate of their own keep that.

- Play starts the beats from the beginning, or stops them where they are. The audio goes on either way, so an effect still works, while a sequencer that follows the beats [starts no more notes](language.md#steps-in-time). The same goes for the arpeggio, the beat and the pad, which fade out. A file in time stops at once, and starts over with Play. Play is on when the page is opened.
- The beats go on while you change the patch, so that a new version of it continues at the same place in the bar.
- While DSP is off, the beats stand still too, and go on from there.
- The browser remembers the tempo when you reload the page. It belongs to the page and not to a patch, so opening another patch leaves it as it is. Only a [link](#links) can bring another one.

## Recording

<!-- search: record, WAV, export audio, save the sound, take, performance, bounce, capture, 24 bit, 16 bit, float, download -->

Record at the top saves what you hear as a WAV file. It takes the sound itself, with all that you do meanwhile: turning knobs, changing cables or code, and opening another patch or graph. DSP has to be on.

- While the beats run, recording starts at once. With [Play](#tempo) off, the button says "Waiting for Play", and the recording starts exactly with the first beat. For a drone or anything else without beats, "Record now", next to the message, starts it without them. A second click on the button cancels the wait.
- While it records, the button shows the time. Another click stops it, and so does turning DSP off. The browser then downloads the file, which is named after what was playing at the start, with the date and the time.
- The main volume makes no difference to the file. Everything else is as you hear it, so an output that is [clipped or muted](#loud-output) is clipped or silent in the file too. Gaps from [dropouts](#dropouts) are not in it.
- The file is in stereo, at the sample rate of the audio output, with 24 bits. In the [settings](#settings), "Recordings" changes that to 16 bits, for programs that need them, or to 32 bit floats, which keep every sample exactly as it was computed.

A recording is written to the disk while it runs, so it can be long. It ends by itself and is saved when the disk is full, or when the file reaches 4 GB, the most that a WAV can have. With 24 bits at 48 kHz, that is about 4 hours. The page asks before you close it during a recording, because that loses it. It also says so if the computer was too busy to save every sample. What is missing is silent in the file then, so that the rest stays in time.

## Compiling

<!-- search: run, build, shortcut, Ctrl+Enter, Cmd+Enter -->

The code is compiled when you pause while typing, and the new patch takes over from the old one with a short crossfade. A pause in the middle of a number can therefore be heard: on the way to `0.25`, `0.2` is a patch too. Turn off "Compile while typing" to decide yourself when to compile, with the button or Ctrl+Enter (Cmd+Enter on a Mac). These compile at once in either case.

If a change makes no difference to the patch, such as one in a comment or in the name of a variable, the patch keeps playing as it is.

The browser remembers this setting when you close or reload the page.

### Memory after a change

<!-- search: restart, start over, reset, clear, keep, state, loop, echo tail, Ctrl+Shift+Enter, Cmd+Shift+Enter -->

When a changed patch takes over, its [machines](language.md#machines) play on. A loop, an echo, an envelope or a random pattern goes on where it was, while you edit the code around it or connect cables in the [patcher](#patcher).

- What stands in the patch itself starts over: its [zbufs](language.md#zbufs), [delays](language.md#delays), [timers](language.md#timers), [tables](language.md#tables) and [`noise`](reference.md#noise). To let something play on, make it a machine.
- A machine is recognized by its name in the patch, which is that of the variable. With another name, it also plays on if no other one with the same code comes or goes in the same change.
- A machine whose own code has changed, or that of a [lib](language.md#libs) it uses, starts over. The others play on.
- A machine that keeps an infinity or NaN starts over too, and so does everything after the output was [muted](#loud-output).
- Another patch or graph always starts from the beginning, also if its machines have the same names.

Restart, next to Play, lets everything start over, including the machines. So does Ctrl+Shift+Enter (Cmd+Shift+Enter on a Mac), in the editor and in the patcher. The knobs stay as they are, and the [beats](#tempo) go on.

## Errors and warnings

<!-- search: diagnostics, problems, F8 -->

The editor marks errors and warnings in the code while you type. Point at one to read it, or press F8 to go to the next one. Ctrl+Shift+M (Cmd+Shift+M on a Mac) lists them all.

An error inside of a function is marked there, once, however often the function is called. Some things depend on what a call passes in, such as whether the maximum of a delay is [fixed](language.md#fixed-values), whether an [object](language.md#objects-as-arguments) has the members that the function reads, whether a [function](language.md#functions-as-values) takes as many values as it is called with, or whether an argument is a [zbuf, a delay, a timer, a table, a matrix or a curve](language.md#memory-as-an-argument) that the function can use. If that is wrong, the call is marked, and the message names the function and what does not work in it. If functions call each other, the mark is at the outermost call that could be the reason.

An error inside of a [loop](language.md#loops) is marked there as well, once for all passes. If it does not happen in the first pass, the message tells in which one, as in "This happens at i = 3".

Compiling also lists them below the code, with their line and column. If a patch has errors, its previous version keeps playing. After [opening](#saved-patches) a patch with errors, there is none, so nothing plays until they are fixed. More can appear once the first ones are fixed.

A patch without errors can still be unable to start, if its [delays](language.md#delays) or [tables](language.md#tables) are too long for the sample rate or for the memory of the device. This is shown in the same place, and what plays then is the same as with errors. It is only known while DSP is on, or once it is switched on.

Warnings point out what is probably a mistake: a variable or an argument that is never read, a function that is never called, a zbuf, delay or table that is never read or never written, a timer that is never read or never restarted, a curve that is never read, or a matrix that is never used. An argument is fine without being read if its function is used [as a value](language.md#functions-as-values), because what calls it decides what it is given. They are shown once there are no errors, and the patch plays all the same.

## Knobs and menus

<!-- search: params, sliders, controls, number field, reset, shift -->

The page shows a knob and a number field for each [param](language.md#params) that is a number, and a menu for each one with [choices](language.md#choices). Drag the knob up or down to turn it, with Shift held for small changes. If the param has [steps](language.md#steps), the knob goes from one to the next, and the arrow keys move it by one.

A number typed into the field applies with Enter or when leaving the field. Outside the range, it becomes the nearest end of it, and between two steps the nearest one.

When the patch is compiled again, a param keeps its value if there was one with the same name before. The value is limited to the new range, and goes to the nearest step. A new default therefore only shows with the Reset button, which sets all params to their defaults. In a [standard machine](#machines), it sets them to the values that it starts with, and so it does for the [machines in a patch](#params-of-machines). A param with choices keeps its choice, even if others were added or the order is different. If that name is gone, it goes back to the default.

### Params of machines

<!-- search: group, collapse, instance, start values, nested -->

If a patch uses [machines](language.md#machines), the params that its code does not set stand in a group for each of them, below those of the patch itself. The title has the name of the variable and that of the machine, and opens and closes the group. A machine that another one uses has a group in the group of that one, as in `drums.kick`. All of them start closed. The ones that you open stay open while you change the code and after reloading the page, but only in this tab of the browser.

A machine starts with the values that are saved with it in the [Machines tab](#machines). From then on, the patch keeps its own values: turning a knob in the machine does not change the patch. Reset takes over what the machine has now.

- If the variable gets another name, it is a new machine for the patch, which starts with the saved values again.
- The same goes for a single param that is new in the code of the machine, or that the patch does not set any more.
- For a machine in a machine, the values that are saved with the outer one count. For those that it has none for, it is the values of the inner one.

### Buttons

<!-- search: push, press, hold, trigger, gate, space, enter -->

A [button](language.md#buttons) is pressed for as long as you hold it, wherever the pointer goes meanwhile. With the keyboard, go to it with Tab and hold Space or Enter.

A button has no value that could be saved. It is released when the patch is compiled again, and by Reset if there are other params. While DSP is off, it does nothing.

### Toggles

<!-- search: switch, on, off, light, checkbox, step sequencer, drum grid, pattern, paint, space, enter -->

A param that can only be 0 or 1 is a [toggle](language.md#toggles). A single one is a button with a light, which stays on until you press it again. Those of a table are a row, and those of a matrix a grid, in which the ones that are on are lit.

Click a toggle in a row or a grid to switch it. Drag across several to give all of them the same value as the first. With the keyboard, Tab goes to the row or the grid, the arrow keys go from toggle to toggle, and Space or Enter switches one.

In a row, and in a grid whose columns have numbers, every other group of four is lighter. The values are kept and saved like those of [sliders](#sliders) and [matrices](#matrices).

### Sliders

<!-- search: draw, param table, multislider, sequencer, steps, arrow keys -->

A [table of params](language.md#sliders) is a row of sliders. Drag across them to draw a shape: each slider that the pointer passes takes the value at its height. With Shift held, only one slider moves, for small changes. Next to the name stands the position in the table of the slider under the pointer, counted from 0, and its value.

Tab goes to the row, and the left and right arrow keys from slider to slider. The up and down arrow keys change the value.

When the patch is compiled again, each slider keeps its value like any other param. If the number of sliders is different, those that were there before stay as they are, and new ones start at their default. The values of sliders that go away are kept, also when the patch is saved, and come back with them. Reset forgets them.

### Matrices

<!-- search: matrix, mixer, routing, amounts, grid, cells, rows, columns, arrow keys, page up, shift -->

A [matrix](language.md#matrices) is a grid with a cell for each amount. The signals are the rows, and where they go are the columns. If the amounts can only be 0 or 1, the cells are [toggles](#toggles). Otherwise, a cell is filled up to its amount. If the amounts can be below 0, it is filled from where 0 is, upwards or downwards.

Drag a cell up or down to change it, with Shift held for small changes, as with a knob. Only the cell where you started changes, wherever the pointer goes. Next to the name of the matrix stands the pair that the pointer is on, with its amount, as in "drive → left: 0.5".

Tab goes to the grid, or to the cell that was used last, and the arrow keys from cell to cell. Other keys change the amount:

- A typed number replaces it. Enter applies the number, and so does going to another cell with the up or down arrow key. Escape drops it. Enter on a cell opens its amount for editing.
- Page Up and Page Down change it by a tenth of the way, or with Shift by a hundredth. If the amounts have [steps](language.md#steps), Shift goes to the next one.
- Home and End set it to the minimum and the maximum.

When the patch is compiled again, each amount stays with its two names. A signal or a destination can therefore be added, removed or moved, and all of the other amounts stay as they are. If a matrix has numbers instead of names, the amounts stay with these. Those that go away are kept like the values of sliders, and come back with their names, but a new name starts at the default.

### Curves

<!-- search: curve, breakpoints, points, envelope, draw, bend, segment, jump, add, delete, double click, alt, shift, arrow keys, marks, lines, loop -->

A [curve](language.md#drawn-curves) is a plot with its points. The one that is selected is yellow, and so is the segment that leads to it. The fields below have its position, its height and the bend of that segment, and take [typed numbers](#knobs-and-menus) as well. The sound follows while you drag.

- Press on a free place to add a point there, and go on dragging to move it. Close to the curve, it is put on it, so that the shape stays the same.
- Drag a point to move it, with Shift held for small changes. It stops at the points next to it. Two at the same position make a jump. The first and the last one only move up and down.
- Drag up or down with Alt held to bend the segment above or below the pointer. Shift makes this finer too.
- Double-click a point to remove it. The first and the last one always stay.

Next to the name stands how many points there are, and how many there can be. Once it says "full", one has to go before another can be added.

If the code [marks positions](language.md#drawn-curves), such as the ends of a loop, each is a dashed line with the name of its param. Several are shortened to a letter each where that is clear: `loopStart` and `loopEnd` only differ in one word, so they are S and E. Point at a letter to see the whole name. The line follows the knob of that param, and stays where it is when you move a point. In the [patcher](#patcher), it does not show what a cable adds to the knob.

Tab goes to the selected point, then to the fields. On a point, these keys work:

- The left and right arrow keys go from point to point.
- The up and down arrow keys change the height by a hundredth of the range, Page Up and Page Down by a tenth, and Home and End set it to the minimum and the maximum. A typed number replaces it, and Enter opens it for editing. Enter then applies the number, and Escape drops it.
- With Alt held, the left and right arrow keys move the point sideways, and the up and down arrow keys, Page Up and Page Down bend the segment.
- Shift makes all of these steps ten times smaller.
- `+` or Insert adds a point halfway to the next one, and Delete or Backspace removes the selected one.

When the patch is compiled again, a curve keeps all of its points, even if those in the code are different. Only the heights are limited to the new range. Reset brings back the points in the code.

### Scopes

<!-- search: scope, oscilloscope, display, monitor, signal, waveform, time, rate, range, scale, trigger, gate, envelope, red -->

A [scope](language.md#scopes) shows the signals that the code writes to it while the audio is on. The first one has the color of the left channel in the oscilloscope and is on top, and the second one has that of the right channel.

- The first menu is the time that it covers, from 20 ms to 10 s. Up to 100 ms, each picture starts a little before the first signal rises through its middle, so a tone stands still. With longer times, the picture moves to the left, and the latest is on the right.
- The second menu is the range. With "auto", it follows the signals: it grows at once and shrinks slowly, and starts at 0 if none of them goes below. The others stay as they are, and what is beyond them is drawn at the edge.

Each point of the picture shows the lowest and the highest value of its time, so a [trigger](language.md#triggers) of a single sample is visible with every time. Where a signal is NaN or infinite, the scope is red over its whole height.

The time and the range are saved with the patch, and Reset goes back to those in the code. What is not set here follows the code. The picture itself is not saved, and starts anew when the patch is compiled again. It goes on while the output is [muted](#loud-output), which helps to find the reason.

## Test source

<!-- search: input, signal, sine, saw, square, white noise, oscillator, arpeggio, beat, drums, rhythm, pad, ambient, chords, drone, machine, melody, randomize, generative, random, level, frequency -->

What feeds the [input](language.md#channels) of the patch: a generated signal, or an [audio file](#audio-files). The level goes for both.

In the Synthesis tab, "Signal" chooses between an arpeggio, a beat, a pad, steady waves and white noise, and "Off" is silence. Each time the page is loaded, it starts with the arpeggio, the beat or the pad, at random. They play on both channels alike. The level is that of the peaks, below full scale.

The arpeggio, the beat and the pad are little machines that play by themselves. They are among the [standard machines](#machines) too, where their params can be seen and turned. The arpeggio plays melodies, the beat a loop of four bars on FM drums, and the pad slow chords whose notes swell and fade. The hits of the beat show what steady tones cannot, such as how a compressor, a delay or a reverb reacts, while the pad suits what changes a sound slowly or adds to it, such as a filter, a chorus or a distortion. The machines have no frequency, but follow the [tempo](#tempo), and have a button:

- Randomize generates both another sound and another pattern, and fades over to them. The arpeggio gets other chords, notes and rests in another scale, the beat other drums, hits and rolls, and the pad other chords in another scale. The tempo stays as it is.
- The browser remembers the last result of each machine, so it is still the same one when you choose it after reloading the page. The results before it do not come back. A [link](#links) with a machine replaces its result too.
- They have no echo or reverb, so any that you hear comes from your patch. A [recipe](recipes.md#arpeggio) has the same arpeggio as a patch to change, with an echo.
- A chord of the arpeggio lasts two or four beats, and one of the pad two or four bars.
- A machine plays on while you change the patch. To compare two versions of a patch with the same melody, beat or chords, switch [Play](#tempo) off and on again, which starts the machine from its beginning.

### Audio files

<!-- search: file, drop, drag, open, sample, sampler, loop, stereo, wav, mp3, flac, ogg, time stretch, stretch, grain, duration, slower, faster -->

Drop an audio file anywhere on the page, or choose one with Open in the "Audio file" tab, and it plays into the patch in a loop.

- The waveform of the whole file stands next to the level, and a line in it shows where it plays, unless it is shorter than a second. The waveform is always as high as its peak allows, whatever the level.
- A stereo file keeps its two channels, as `in[0]` and `in[1]`. A mono file plays on both alike.
- At a level of 0 dB, the file plays as it is. Lower levels make it quieter by that amount.
- It plays on while you change the patch, and starts from its beginning when you come back from the Synthesis tab, unless it is [in time](#files-in-time).
- It can have any format that the browser can read, such as WAV, MP3 or FLAC, and is converted to the sample rate of the audio output.
- The file stays on your computer, and the page forgets it when it is reloaded.

Two knobs appear with the file, which make it longer or shorter without changing its pitch, in the manner of old samplers. It is cut into short grains, which are repeated or left out. This is not meant to be clean: held notes buzz, and beats stutter.

- Stretch goes from 25% to 400% of the duration, and shows the resulting one in seconds. At 100%, the file plays as it is.
- Grain is the length of the grains, from 10 to 200 ms, and decides the sound: short ones buzz, and long ones stutter. It makes no difference at 100%.
- After a change, the file goes on at the same place in it. The waveform shows the stretched file.
- The result can last 10 minutes at most, so a long file cannot be stretched as far. A file that is longer than that can only be made shorter.

### Files in time

<!-- search: sync, length, beats, bars, tempo, break, drum loop, bpm, match, transport, 32nd -->

The Sync button next to Stretch makes the file last a number of beats at the global [tempo](#tempo), so that a drum loop fits a patch that follows the beats. It is off at first.

- Length is the number of beats, as in [lengths in beats](language.md#lengths-in-beats), from 1 to 128. It starts with the one that changes the duration of the file the least, also when you open another file. If a loop then plays at half or twice its speed, choose the next one.
- Stretch follows from the length and the tempo, so its knob rests, and the field next to it shows the result. It can go beyond what the knob allows.
- The grains are a 32nd note long, which is 62.5 ms at 120 beats per minute. The Grain knob only counts without Sync.
- The file plays along with the beats: its beginning falls on the first one, and on every multiple of its length after that. With Play off, it is silent.
- After a change of the tempo, the file goes on as it was until you stop turning, and is then stretched again and back in time.

Without Sync, the knobs are where you left them.

## Saved patches

<!-- search: save, open, rename, delete, undo, presets, filter, find a patch -->

The browser keeps every patch under a name, with its code and the values of its [params](#knobs-and-menus). What a patch has recorded into a [table](language.md#tables) is not saved. It saves each change at once, so there is no button for it. The name of the current patch stands above the code, and the Patches button next to it shows or hides the list of all of them.

- Click a patch to open it. It is compiled at once, even if "Compile while typing" is off, and its params take the values that were saved with it, or else their defaults.
- New adds a patch that plays its input as it is, and opens it. To start from a patch that is there, choose Duplicate in its menu instead.
- "Open as new patch" above the code of a [recipe](recipes.md) adds that recipe under its title, and opens it. The patch that was open before is still in the list.
- Double-click the name above the code to change it. This works for whatever is open: a patch, a [machine](#machines), a [lib](#libs) or a [graph](#patcher), but not for what comes with the app.
- The menu next to each name renames, duplicates, [exports](#files) or deletes the patch, copies a [link](#links) to it, or moves it to the [machines](#machines). After deleting one, Undo brings it back as long as the button is shown.
- No two patches can have the same name, even if upper and lower case differ. What gets a taken name, such as a copy, gets a number after it.

The field above the list only leaves the patches whose names contain what you type, or each word of it, in any order. Enter opens the first one, and Escape shows all of them again. So does everything that opens or adds a patch that would be hidden, such as New. The [machines](#machines) and the [libs](#libs) have such a field too, which also filters the standard ones. That of the machines [finds other words](#machines) as well.

In the list, the up and down arrow keys go from patch to patch, and Tab reaches the menu of each. The up arrow key goes from the first patch to the field, and the down arrow key back. The left and right arrow keys switch between the tabs above it.

The undo history of the editor belongs to a patch too. It is kept until the page is closed.

If several tabs are open, the list is the same in all of them. If two show the same patch, each follows what is typed and turned in the other, and the last change counts.

### Machines

<!-- search: instrument, voice, synth, effect, module, standard machines, built-in, arpeggio, beat, pad, FM, bell, electric piano, Complex, complex oscillator, drone, wavefolder, Clock, sequencer, Divider, clock divider, Chance, probability, Shift Register, Quantizer, Sample and Smooth, sample and hold, Envelope, LFO, Math, VCA, attenuverter, ring modulation, Lowpass Gate, LPG, pluck, Filter, Mixer, Scope, oscilloscope, move to machines, move to patches, useMachine, Machines tab, group, groups, category, tag, search words, fold -->

The list has a second tab for [machines](language.md#machines), which are patches that others can use as a part. Only what is in this tab can be used with [`useMachine`](reference.md#usemachine). A machine is written, played and saved like a patch, with the values of its params. A new one starts with a short example.

While a machine is open, its name has "Machine" in front of it, and it plays by itself. It gets the [test source](#test-source) as its input, so an effect can be heard too. If its inputs have [names](language.md#inputs-with-names), only the first one in the code gets it, and none if that is a gate, such as `gate` or `clock`, which any sound would open with every wave. To hear a machine as a part of a patch while you change it, open the patch in another tab of the browser and turn the audio on there. It follows each change, also to machines that other machines use.

"Move to machines" in the menu of a patch turns it into a machine, and "Move to patches" does the opposite. The code, the values of the params and the undo history go along. What is open stays open and plays on. If the name is taken there, it gets a number after it, and a message says so.

- The name of a machine cannot contain quotes or backslashes, because it stands in quotes in `useMachine`. "Move to machines" leaves them out. A patch, a machine and a lib can have the same name.
- All patches use the current version of a machine. To keep a version for some patches, duplicate the machine and let them use the copy.
- Patches, other machines and [graphs](#patcher) find a machine by its name. If you rename it, they all follow: the graphs use the new name, and so does each `useMachine` in your code, where only the text in the quotes changes. What plays goes on without a break. To take that back, rename the machine again. After it is deleted or moved to the patches, `useMachine` with its name is an error.
- In a patch, a machine starts with the values that are saved with it here, and the patch then [keeps its own](#params-of-machines).

The list has a group for each purpose, with your own machines in another color among the standard ones. A click on the title of a group folds it. To put a machine of yours into one, name the group in a comment at the top of its code, and add other words by which you want to find it:

```c machine Dust
// An echo that crumbles.
// Group: Delays
// Search: lo-fi, dub, broken
const line = createDelay(msToSamples(300));
const echo = floor(line.read(msToSamples(300)) * 8) / 8;
line.write(in.signal + 0.6 * echo);
out.signal = in.signal + echo;
```

Any other name makes a new group, below the standard ones, and machines without one stand at the top, under "No group". The standard machines have such comments too, so a duplicate stays in the group of the original. The group is only for finding a machine: patches and graphs go by its name, so you can change the group at any time.

The field above the list also finds the group and the search words of a machine, by how a word starts, as in "echo" or "vca". What fits best comes first. While it filters, all groups are unfolded.

These are the standard machines:

- [Sources](#machines-sources) make a sound: `Arpeggio`, `Beat`, `Complex`, `FM` and `Pad`.
- [Sequencing](#machines-sequencing) decides what others play, and when: `Chance`, `Clock`, `Divider`, `Quantizer` and `Shift Register`.
- [Movement](#machines-movement) shapes a sound or moves knobs: `Envelope`, `LFO` and `Sample and Smooth`.
- [Shaping](#machines-shaping) changes the timbre: `Filter` and `Lowpass Gate`.
- [Modulation](#machines-modulation) goes through a sound with a slow swing: `Chorus`, `Flanger`, `Phaser` and `Tremolo`.
- [Delays](#machines-delays) are echoes: `Bucket Brigade`, `Ping-Pong Delay` and `Tape Delay`.
- [Reverbs](#machines-reverbs) put a sound into a space: `Plate Reverb`, `Room Reverb`, `Shimmer Reverb` and `Spring Reverb`.
- [Glitch](#machines-glitch) takes a sound apart: `Beat Repeat`, `Granular` and `Pitch Shifter`.
- [Dynamics](#machines-dynamics) changes how loud a sound is from moment to moment: `Bus Compressor`, `Compressor`, `Limiter`, `Multiband Compressor`, `Noise Gate` and `Transient Shaper`.
- [Tools](#machines-tools) are for what is needed in between: `Math`, `Mixer` and `Scope`.

Sound goes into a machine as `signal` and comes out of it under the same name, so they all fit together, as in `echo({ signal: fm({ gate }).signal }).signal`. The effects are in stereo, except for the `Lowpass Gate`, so theirs is a [pair](language.md#pairs) of the left side and the right one. It also takes a sound with a single channel, which goes to both sides. Only the `Mixer` has other names for its inputs, as it takes several sounds, the `Filter` for its outputs, as it gives three, and `Math` for both, as it is not only for sound.

They can be opened like the others, but they are read-only. Their params can be changed, but that is not saved, and Reset brings back the values that they started with. To keep a change, choose Duplicate in the menu, which makes a machine of your own with the same code and the current values.

A machine of your own cannot get the name of a standard one. If you had one with exactly this name before, your patches still use yours. The standard ones themselves only use standard libs and machines.

### Machines: Sources

<!-- search: instrument, voice, synth, synthesizer, oscillator, VCO, sound source, FM, frequency modulation, bell, electric piano, bass, Complex, complex oscillator, wavefolder, fold, drone, sync, vibrato, Arpeggio, Beat, Pad, drums, chords, player -->

These [standard machines](#machines) make a sound by themselves, without an input for one:

- `Arpeggio`, `Beat` and `Pad` are those of the [test source](#test-source) with all of their params. They play by themselves, and start with values that were picked for them.
- `Complex` is an oscillator that sounds all the time, for drones and for tones that a patch shapes. A second oscillator moves the pitch, the level and the timbre of a sine, which is then [folded](libs.md#wavefold).
- `FM` is an instrument for bells, electric pianos and basses, with the sound of [`fm`](libs.md#fm) and an envelope. It plays a note each time its input `gate` opens, as in `fm({ note: 57, gate: stepTrig(beats) })`, or when you press its button `play`.

`FM` plays notes that fade out, and its sound comes from the modulation alone. `Complex` has no `gate` and no envelope, and is mostly shaped by its `fold`, so it is bright even without any modulation. To get notes in a patch, send it through a [`Lowpass Gate`](#machines-shaping), or multiply it with an [envelope](libs.md#std_env). If that opens `fold` too, each note starts bright, as in `complex({ note: 45, fold: 18 * env }).signal * env`. These are the params of `Complex`:

- `tuning` decides what the second oscillator follows. With `ratio` it runs at that many times the frequency of the note, so the timbre stays the same for all notes. With `hz` it stays at `modHz`, which can also be slow, for a vibrato or a sound that opens and closes.
- `pitchMod` moves the frequency up and down, by up to that many times the frequency of the note, `levelMod` lowers the level down to silence, and `foldMod` moves `fold` up and down, in dB. All of them can be used together, and at 0 they do nothing.
- `sync` restarts the sine with each period of the second oscillator. The pitch is then that of the second one. So with `hz`, `modHz` sets the pitch, and `note` only changes the timbre. With `ratio`, the pitch follows the note, `ratio` times higher.
- It stays within full scale as long as `level` is not above its default. With a high `bias`, the peaks get to more than twice the `level`.

### Machines: Sequencing

<!-- search: control, voltage, cv, modular, generative, sequence, sequencer, Clock, metronome, gate, trigger, reset, step, tempo, sync, note length, swing, shuffle, pulse width, duty cycle, rate, Hz, play, stop, Divider, clock divider, divide, division, multiply, multiplier, ratchet, polyrhythm, polymeter, Chance, probability, Bernoulli, coin toss, skip, burst, roll, repeat, glitch, accelerate, fill, Shift Register, random, loop, bits, seed, melody, rhythm, lock, mutate, evolving, Quantizer, scale, key, root, note, pitch -->

These [standard machines](#machines) make no sound by themselves. They give the signals that decide what others play, and when:

```c
// Four notes in a circle, which start over with Play.
const { advance, gateTrig } = useLib('std_seq');
const clock = useMachine('Clock');
const fm = useMachine('FM');
const { gate, reset } = clock({ noteLength: '1/8', swing: 0.2 });
const step = advance(4, gateTrig(gate), { reset });
out = fm({ note: [45, 57, 60, 52][step], gate }).signal;
```

- `Clock` opens a gate with each step. It follows [Play and the tempo](#tempo), so that what moves on with it need not do that by itself.
- `Divider` opens with every few gates of a clock, in four ways at once, and also several times per gate.
- `Chance` sends each gate of a clock to one of two sides, and turns some of them into bursts of quick ones.
- `Shift Register` is a random loop, for a melody and its rhythm. It repeats, drifts or never repeats, as its `chance` decides.
- `Quantizer` turns a value into a note of a scale, and keeps it until the next gate.

Their outputs are those of [`cv`](reference.md#cv), so they are silent when you open them by themselves. A [scope](#scopes) then shows what they do. A gate is 1 while it is open, and 0 otherwise.

`Clock` has two outputs. `gate` opens at the start of each step, and always closes before the next one. `reset` opens for a single sample, together with the first gate after Play is switched on, so that sequences start with their first step. While Play is off, both stay closed. Its scope shows the reset on top of the gate. These are its params:

- `sync` decides how long a step takes. While it is on, that is the `noteLength`, up to 8 bars of four beats. While it is off, there are `rateHz` steps per second, counted from the start of Play. Fast ones are a tone of their own: a sequence of 8 steps at 880 Hz repeats 110 times per second.
- `swing` is how much later every other step comes, as in [`swing`](libs.md#swing). A change counts from the next pair of steps on.
- `width` is the part of a step for which the gate is open.

For a second speed, use a second clock, or a `Divider`. Two clocks stay in time with each other, since they follow the same beats.

`Divider` makes slower rhythms and a faster one from the gates at its input `clock`. Divisions such as 3, 5 and 7 only meet again after 105 gates, so a few simple parts give a long pattern:

```c
// Three plucked notes, each in a time of its own, and a fast one that keeps the beat.
const clock = useMachine('Clock');
const divider = useMachine('Divider');
const low = useMachine('FM');
const middle = useMachine('FM');
const high = useMachine('FM');
const tick = useMachine('FM');
const { gate, reset } = clock({ swing: 0.2 });
const { gateA, gateB, gateC, gateFast } = divider({ clock: gate, reset, a: 7, b: 5, c: 3, multiply: 3 });
out = 0.7 * low({ note: 33, gate: gateA }).signal
  + 0.7 * middle({ note: 57, gate: gateB }).signal
  + 0.7 * high({ note: 64, gate: gateC }).signal
  + 0.07 * tick({ note: 93, gate: gateFast }).signal;
```

Everything above 0 counts as open at the input, so an LFO or a sound can be the clock too. With a sound, the outputs are square waves at a fraction of its frequency. These are the params:

- `a`, `b`, `c` and `d` belong to the outputs `gateA` to `gateD`. Each opens with the first gate of the clock, and then with every so many of them, up to 32. It stays open for as long as the gate of the clock does, so the `width` of the `Clock` sets the length of all of them. At 1, it is the same as the clock.
- `multiply` is how many times `gateFast` opens per gate of the clock, from 2 to 8. The first time is together with that gate, and the others follow at equal distances. Each is open for half of the time until the next one.

When its input `reset` opens, the next gate counts as the first one, or the current one if both open at once. All four divisions then open together. With the `reset` of the `Clock`, this happens each time Play is switched on. One of the outputs can be the `reset` of another machine: with `gateD` at 16, a sequence starts over every 16 steps. All divisions count from the last reset, so turning a knob back also brings the old pattern back. A change counts from the next gate on.

`gateFast` cannot know when the next gate will come, so it goes by the length of the steps before, and measures every other step apart, because of swing. In the first step, it only opens once, and after a change of the tempo or the swing, it needs up to two steps to be even again. If the clock stops, it stops at the end of the step, and if a gate comes early, the rest of the step is left out. With a clock that is very fast, it opens less often, so that each of its gates still takes at least four samples.

Its two scopes show the four divisions: `a` above `b`, and `c` above `d`. To see `gateFast`, connect it to a `Scope`.

`Chance` decides anew for each gate at its input `clock` whether it goes to `gateA` or to `gateB`, and whether it becomes a burst of quick gates:

```c
// A low note and a high one that share the steps, with bursts that speed up. Turn the loop up to keep the latest steps.
const loop = createParam(0, 32, 0, { step: 1 });
const clock = useMachine('Clock');
const chance = useMachine('Chance');
const low = useMachine('FM');
const high = useMachine('FM');
const { gate, reset } = clock();
const { gateA, gateB } = chance({ clock: gate, reset, burst: 0.25, maxTimes: 6, bend: 0.4, loop });
out = 0.7 * low({ note: 45, gate: gateA }).signal + 0.4 * high({ note: 69, gate: gateB }).signal;
```

Each gate goes to exactly one side. If only one of the two is connected, the gates of the other are skipped, so `chance` is then how often there is one at all. Everything above 0 counts as open at the input. These are the params:

- `chance` is how often a gate goes to `gateA`. At 1, all of them do, and at 0, all go to `gateB`.
- `burst` is how often a gate becomes a burst. A burst stays on the side of its gate. All other gates are as long as those of the clock.
- `maxTimes` is the most gates that a burst has. Each burst picks a number from 2 up to that, all equally often. For bursts with a fixed number, use the `gateFast` of a `Divider`.
- `bend` makes a burst speed up, above 0, or slow down, below 0. At 0, its gates are even. Each is open for about half of the time until the next one.
- `loop` is how many steps repeat. At 0, each step is new. If you turn it up while it plays, the latest steps are the ones that repeat, so an accident that you like can stay. Back at 0, new ones follow.
- `seed` picks the random numbers behind all of this. They are the same each time, so two of these machines need different seeds to differ.

What is decided for a step stays until the next gate, and so do the knobs. With a signal on `chance` or `burst`, only its value at the start of the step counts. The knobs do not change the random numbers, so with a loop, turning `burst` up adds bursts to the ones that are there.

When its input `reset` opens, the loop starts over with the next gate, or with the current one if both open at once. Without a loop, a reset changes nothing, and the steps go on being new. The steps that a loop has caught are lost when you load the patch again, or change the code of the machine. To have a loop that always comes back, set its length first, and then turn the `seed` until you like it: a patch that starts with a loop always has the same one for the same seed and length.

A burst takes as long as its step. Like `gateFast` of the `Divider`, it goes by the length of the steps before, so the first step has none, and after a change of the tempo or the swing, a burst can be a little too short or too long for its step. If a gate comes early, the rest of the burst is left out. With a very fast clock, a burst has fewer gates, at most one for every 16 samples of the step.

Its scope shows `gateA` above `gateB`.

`Shift Register` moves on by a step whenever its input `clock` opens. Everything above 0 counts as open, so an LFO or a sound can be the clock too:

```c
// A melody that changes slowly. Turn the chance down to 0 to keep it.
const { SCALES, stepToNote } = useLib('std_scales');
const { gateTrig, hold } = useLib('std_seq');
const clock = useMachine('Clock');
const shiftRegister = useMachine('Shift Register');
const fm = useMachine('FM');
const { gate, reset } = clock();
const loop = shiftRegister({ clock: gate, reset });
const note = stepToNote(loop.value * 14, { root: 45, scale: SCALES.minorPentatonic });
out = fm({ note: hold(note, gateTrig(loop.gate)), gate: loop.gate }).signal;
```

It is made of [`shiftReg`](libs.md#shiftreg), a row of bits of which the oldest one always comes back as the newest. `value` goes from 0 to 1 and stays the same until the next step. `gate` is open in about half of the steps, for as long as the clock is, so that two of them in a row are two notes. It is the oldest bit of the loop, which hardly counts in `value`, so the notes can be low or high. `value` also moves on in the steps without a gate. If a note still rings there, keep its pitch with [`hold`](libs.md#hold), as above, or with the `Quantizer`. Its scope shows the value on top of the gate. These are its params:

- `length` is the number of steps in the loop.
- `chance` is how often a bit is flipped when it comes back. At 0, the loop repeats exactly, and small values change a note now and then. At 0.5, everything is random. At 1, every bit is flipped, so the loop takes twice as long to repeat.
- `seed` picks the loop that it starts with. A new seed counts from the next step on. What chance has changed is lost when you change the code, but the loop of a seed comes back.

When its input `reset` opens, the next step is the first one of the loop again, or the current one if both open at once. The loop stays as chance has made it, so a melody that you found is still there after you switch Play off and on. For something else to move along, such as a filter, use a second one with another `seed`.

`Quantizer` turns its input `value` into a `note`, for machines such as `FM`. With it, a melody only takes machines and what connects them:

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

It takes a new note on the sample in which its input `gate` opens, and keeps it until the next time, so the pitch does not move while a note rings out. Changes of the params wait for that too. Until a gate opens for the first time, the note follows the value, so without a gate, it does so all the time. Its scope shows the note number. These are its params:

- `scale` is one of [`SCALES`](libs.md#scales), under the same name.
- `root` is the note number that a `value` of 0 gives, and on which the scale starts.
- `range` is how many notes of the scale there are for values from 0 to 1, from the root upwards. Each has an equal share, as with [`stepToNote`](libs.md#steptonote). The same number goes further up in a scale with few notes than in one with many.

Values from 0 down to -1 are spread over as many notes below the root. So an LFO can be the `value` as it is, and the melody then moves around the root. Beyond -1 and 1, the note stays at the end of the range.

None of these machines has an input to move its params, because the call can set each of them to a signal. With [`modulate`](libs.md#modulate), a knob of the patch then stays the center of the movement.

### Machines: Movement

<!-- search: control, voltage, cv, modular, generative, automation, modulation, modulate, Envelope, attack, decay, bend, cycle, function generator, end of cycle, loop, LFO, low frequency oscillator, sine, triangle, saw, ramp, square, pulse, random, smooth random, wander, phase, rate, Hz, clock sync, note division, Sample and Smooth, sample and hold, S&H, track and hold, T&H, noise, random voltage, glide, portamento, slew, slew limiter, lag, smooth, envelope follower, sample rate reduction, downsample -->

These [standard machines](#machines) make no sound by themselves either. They move the knobs of others, or shape a sound:

- `Envelope` rises and falls, once for each gate or in a loop.
- `LFO` swings up and down all the time, at a rate of its own or in time with the beats or a clock.
- `Sample and Smooth` takes a random value or that of a signal with each gate, and glides to it if you like.

Their outputs are those of [`cv`](reference.md#cv), so they are silent when you open them by themselves. A [scope](#scopes) then shows what they do.

`Envelope` gives a `level` that rises from 0 to 1 and falls back to 0 when its input `gate` opens. It opens and closes a sound, and can move any number of its params along:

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

It is made of [`adWithEnd`](libs.md#adwithend). A gate counts once, when it opens, however long it stays open. If that is before the end, the level goes on from where it is, so it does not click. The second output, `end`, opens for a single sample when a round gets to its end. A round that is started again before that gives none. The scope shows the end on top of the level. When you open the machine by itself, turn on `loop` to see its shape. These are its params:

- `attackMs` and `decayMs` are the times of the rise and of the fall. Both can change while it runs, which goes on from the same place in its shape.
- `attackBend` and `decayBend` are the shapes of the two: at 0, a straight line, above, quick at first, and below, slow at first. A negative `attackBend` with a positive `decayBend` makes a sharp peak, and the opposite a round hill.
- `loop` starts it again after each end, and needs no gate to begin. It runs whether [Play](#tempo) is on or not. A gate starts the round again, which keeps the loop in time with a clock. When you switch it off, the last round still ends.

With the shortest times, a loop is an oscillator of up to 5000 Hz with a shape to turn, and its pitch does not drift. For a note, both parts together take `1000 / noteToHz(note)` ms. It has no protection against [aliasing](language.md#oversampling), so high notes and shapes with a steep side get harsh. A slow one is no problem.

The `end` of one envelope can be the `gate` of another. If the last one starts the first one again, they run in a circle without a clock. This takes a [zbuf](language.md#zbufs), whose start value of 1 starts the first round:

```c
// Two envelopes in a circle: a slow swell, and then a short note, an octave higher.
const swell = useMachine('Envelope');
const short = useMachine('Envelope');
const complex = useMachine('Complex');
const back = createZbuf(1);
const a = swell({ gate: back.read(), attackMs: 900, decayMs: 300 });
const b = short({ gate: a.end, decayMs: 700 });
back.write(b.end);
const level = max(a.level, b.level);
out = complex({ note: b.level > 0 ? 57 : 45, fold: 20 * level }).signal * level;
```

`LFO` gives a `value` that goes from -1 to 1 and back, again and again. A knob that it moves stays the center of the movement:

```c
// A melody that goes up and down twice in seven steps, while a slow random wave moves the timbre.
const { modulate } = useLib('std_utils');
const clock = useMachine('Clock');
const lfo = useMachine('LFO');
const drift = useMachine('LFO');
const quantizer = useMachine('Quantizer');
const fm = useMachine('FM');
const amount = createParam(-1, 1, 0.3);
const { gate, reset } = clock({ noteLength: '1/8' });
const wave = lfo({ shape: 'triangle', sync: 'clock', cycles: 2, steps: 7, clock: gate, reset });
const slow = drift({ shape: 'smooth random', rateHz: 0.3 });
const { note } = quantizer({ value: wave.value, gate });
out = fm({ note, gate, depth: modulate(3, amount * slow.value, { min: 0, max: 12, mid: 3 }) }).signal;
```

These are its params:

- `shape` is one of `sine`, `triangle`, `saw up`, `saw down`, `pulse`, `random`, which jumps to a new value with each cycle and stays there, and `smooth random`, which moves from one such value to the next.
- `width` is the part of a cycle for which the pulse is high. For the triangle, it is the part in which it rises, so it bends from a falling saw at 0 to a rising one at 1. The other shapes ignore it.
- `phase` moves the wave ahead by a part of a cycle, at once, so that two of them on the same clock can be apart. A signal there bends the wave.
- `sync` decides what the wave follows:
  - With `free`, there are `rateHz` cycles per second, whether [Play](#tempo) is on or not. The slowest one takes more than three minutes, and the fastest ones are a rough tone.
  - With `beats`, a cycle takes the `noteLength`. It starts over with Play, and stands still without.
  - With `clock`, it moves on with the gates at its input `clock`: `cycles` in the time of `steps`. 1 in 16 is slow, 4 in 1 is fast, and 3 in 4 goes across the rhythm. Without a cable there, it stands still.
- `seed` picks the random values. They are the same each time, so two of them with the same settings move alike.

When its input `reset` opens, the wave starts over in the same moment, and so do the random values. With the `reset` of the `Clock`, it starts together with a sequence. A slower gate there makes a loop of the random values. If it follows a clock and the reset comes between two gates, it waits at the start for the next one.

The LFO cannot know when the next gate of a clock will come, so it goes by the length of the steps before. Swing is no problem, because it measures every other step apart. It stands still in the first step, whose length it does not know yet, and whenever a gate comes later than expected, so also when the clock stops. If one comes earlier, the wave does not jump, but runs up to half as fast again until it is back in step. This is also how it gets to its place after a change of the `noteLength`, the `cycles` or the `steps`, within a cycle. Only the saws, the pulse and `random` start each cycle exactly in time, because they jump there anyway.

These jumps are sharp, so that the pulse can be a gate, for example as the `clock` of a `Shift Register`. On a level they click. Use one of the smooth shapes there, or send the value through [`smooth`](reference.md#smooth), as in `smooth(value, msToSamples(5))`.

`Sample and Smooth` takes a value when its input `gate` opens, keeps it until the next time, and can glide from one to the next. With only a clock, it gives a new random `value` with each step:

```c
// A melody whose notes glide into each other, with another timbre for each step.
const clock = useMachine('Clock');
const shiftRegister = useMachine('Shift Register');
const quantizer = useMachine('Quantizer');
const random = useMachine('Sample and Smooth');
const glide = useMachine('Sample and Smooth');
const complex = useMachine('Complex');
const lpg = useMachine('Lowpass Gate');
const { gate, reset } = clock({ width: 0.2 });
const loop = shiftRegister({ clock: gate, reset });
const { note } = quantizer({ value: loop.value, gate: loop.gate });
const timbre = random({ gate, reset, downMs: 300 }).value;
const pitch = glide({ source: 'signal', signal: note, gate: loop.gate, upMs: 150, downMs: 150 }).value;
out = lpg({ signal: complex({ note: pitch, fold: 20 * timbre }).signal, level: loop.gate }).signal;
```

These are its params:

- `source` is what it takes its values from. `noise` gives random numbers from 0 to 1, and `signal` is the input of this name. A cable there does nothing until you choose `signal`.
- `mode` decides when it takes them:
  - With `sample`, it takes a single one, on the sample in which the gate opens.
  - With `track`, it follows the source for as long as the gate is open, and keeps the last value after that.
  - With `follow`, it follows the source all the time, and needs no gate.
- `upMs` and `downMs` are the times of a glide to a higher value and to a lower one. After the time, 99% of the way is done, whether it is long or short, as with [`smooth`](reference.md#smooth), and it then gets to the value exactly. At 0, it is there at once. A new value in the middle of a glide turns it around from where it is.
- `seed` picks the random numbers. They are the same each time, so two of these machines need different seeds to differ.

When its input `reset` opens, the random numbers start over with the next gate, or with the current one if both open at once. With the `reset` of the `Clock`, they are the same each time Play is switched on. A slower gate there, such as one of a `Divider`, makes a loop of them. This is what the machine is good for:

- Sample and hold: connect a clock to `gate`, and `value` to a knob. The random numbers only move it to one side. For steps to both sides, connect a fast LFO to `signal`, or use its shape `random` with a clock. Turn up the times for steps with round edges, or one of them for a sharp and a soft side.
- Track and hold: choose `track`, and connect a gate with some length. The signal moves while the gate is open, and freezes in between.
- Portamento: put a note into `signal` and its gate into `gate`, choose `sample`, and set both times. The first note does not glide. With `follow`, it works without a gate.
- Lag: with `follow`, a gate or a pulse gets soft edges. `upMs` is then the rise, and `downMs` the fall.
- Level of a sound: put it into `signal`, choose `follow`, and set `upMs` to 0 and `downMs` to 200 or more. The value then roughly follows the peaks of the sound, so drums can move a knob.
- Lower sample rate: put a sound into `signal`, choose `sample`, and connect a `Clock` with `sync` off and a `rateHz` of 1000. Any sound can be the gate too, as it opens with each wave, so a higher note of an oscillator gives a higher rate. The sound gets rough and metallic, and changes with the rate.

With both times at 0, a value passes exactly, and in the same sample as its gate, so a note stays the same note. Until something is taken for the first time, the value is 0. Everything above 0 counts as open at the inputs `gate` and `reset`. The machine has a single channel, so a sound in stereo needs two of them. Its scope shows the value on top of the `signal`, or with `noise`, of the number that it glides to.

As with the machines for [sequencing](#machines-sequencing), none of them has an input to move its params, because the call can set each of them to a signal. With [`modulate`](libs.md#modulate), a knob of the patch then stays the center of the movement.

### Machines: Shaping

<!-- search: effect, sound design, timbre, brightness, filter, lowpass, Lowpass Gate, low-pass gate, LPG, vactrol, VCA, VCF, pluck, plucked, strike, struck, percussion, wood, drum, string, note, gate, trigger, accent, decay, resonance, mode, envelope, generative, modular, Filter, cutoff, frequency, resonant, highpass, bandpass, low-pass, high-pass, band-pass, LPF, HPF, BPF, state variable, SVF, transistor ladder, diode ladder, Sallen-Key, circuit, topology, drive, saturation, self-oscillation, sweep, wah, squelch, acid -->

These [standard machines](#machines) change the sound of what goes through them, for example right after an oscillator:

- `Lowpass Gate` opens fast and closes slowly, so a sound that goes on all the time turns into notes that start bright and fade dark.
- `Filter` takes away the highs, the lows or both, and can ring where it does so.

A melody with the `Lowpass Gate`:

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

The `Lowpass Gate` is made of [`lowpassGate`](libs.md#lowpassgate), whose entry explains how it moves. It has two inputs and two outputs:

- `signal` is the sound, as an input and as an output, with a single channel. For stereo, use two machines with the same `level`.
- `level` opens it, from 0 for closed to 1 for open. A gate holds it open for as long as it lasts, with the full sound, and only then does it fade. So for a pluck, the gate has to be short: turn down the `width` of the `Clock`, which also makes the gates of a `Shift Register` shorter. A [trigger](language.md#triggers) works too, and so does an envelope or an LFO, which is closed below 0. A lower level is a softer and darker note.
- `open` is how far it is open, from 0 to 1. It is one of [`cv`](reference.md#cv), to move something else along with the sound.

These are its params:

- `pluck` is a button that opens it by hand, for as long as it is held. When you open the machine by itself, nothing else does, so press it to hear the [test source](#test-source).
- `decayMs` is the time in which it closes by 60 dB. It is quick at first, so most of the sound is gone after a tenth of that.
- `resonance` lets the lowpass ring, so the closing is heard as a sweep.
- `mode` is what opens and closes: the lowpass and the level with `both`, or only one of them. With `lowpass`, the bass stays for longest, and a high `resonance` can make the sound louder by more than 10 dB. Turn down what goes in then, such as the `level` of `Complex`.

To let `open` move the sound that goes in, take its last value from a [zbuf](language.md#zbufs):

```c
// The fold closes along with the gate, for a harder pluck.
const clock = useMachine('Clock');
const complex = useMachine('Complex');
const lpg = useMachine('Lowpass Gate');
const last = createZbuf();
const { gate } = clock({ noteLength: '1/8 dotted', width: 0.05 });
const { signal, open } = lpg({ signal: complex({ note: 38, fold: 24 * last.read() }).signal, level: gate });
last.write(open);
out = signal;
```

`Filter` has the circuits of four classic filters, and gives three sounds at the same time: `low` is what is below the cutoff, `high` what is above, and `band` what is around it. Its input `signal` and all three are [pairs](language.md#pairs):

```c
// A slow random wave moves the cutoff of a drone. The lows stay in the middle, and an echo gets only the highs.
const { modulate } = useLib('std_utils');
const complex = useMachine('Complex');
const lfo = useMachine('LFO');
const filter = useMachine('Filter');
const echo = useMachine('Ping-Pong Delay');
const cutoff = createParam(20, 20000, 500, { mid: 632 });
const amount = createParam(-1, 1, 0.2);
const { value } = lfo({ shape: 'smooth random', rateHz: 0.5 });
const cutoffHz = modulate(cutoff, amount * value, { min: 20, max: 20000, mid: 632 });
const { low, high } = filter({ signal: complex({ note: 33 }).signal, circuit: 'transistor ladder', cutoffHz, resonance: 0.7 });
const far = echo({ signal: high }).signal;
out = [low[0] + 0.4 * far[0], low[1] + 0.4 * far[1]];
```

These are its params:

- `circuit` decides on the character:
  - `state variable` is the clean one, made of [`svf`](libs.md#svf). `low` and `high` fall by 12 dB per octave.
  - `transistor ladder` is round and warm, made of [`ladder`](libs.md#ladder). `low` and `high` fall by 24 dB per octave.
  - `diode ladder` is the squelching one of acid basses, made of [`diodeLadder`](libs.md#diodeladder). `low` falls by 24 dB per octave, and starts to do so far below the cutoff if there is little resonance, so it is the darkest one.
  - `Sallen-Key` is dirty and screams, made of [`sallenKeyLow`](libs.md#sallenkeylow) and [`sallenKeyHigh`](libs.md#sallenkeyhigh). `low` falls by 12 dB per octave, and `high` by only 6.
- `cutoffHz` is where it splits the sound, and where it rings. The knob moves by the same number of octaves everywhere. A cable in the [patcher](#patcher) moves it by a part of its travel, which is 10 octaves, so an amount of 0.1 is one octave up and down. For the same in code, give [`modulate`](libs.md#modulate) the range as above. It follows within 1 ms, so an LFO at its fastest rate can move it, and even a sound, for rough and metallic tones.
- `resonance` makes the sound louder around the cutoff, in about the same way for all circuits: at 0.5, `low` is about as loud there as the input, and at 0.95 about ten times as loud, as long as the `drive` does not hold it back. At 1, all but the state variable one go on ringing by themselves, as a tone at the cutoff. They need some sound to start.
- `drive` is how far the sound goes into the saturation, in dB. It makes the filter rougher, and holds back the resonance. At 0, a sound at its normal level stays clean, but the resonance is still kept from getting far too loud.

The diode ladder and the Sallen-Key circuit have no bandpass, and the first no highpass either. Their `band` is the lowpass with a gentle highpass behind it, and the `high` of the diode ladder is what its lowpass leaves of the sound. The circuits of the ladders lose most of the bass with a high resonance. Here, enough of it is brought back that it gets at most 5 dB quieter.

The levels of the circuits are close to each other, and a change fades over in 20 ms, so you can try them while the sound plays. With a loud input and much resonance, the outputs can get beyond full scale, by more than 10 dB at a `resonance` of 1 and a low `drive`. Turn down what comes in then, or what comes out.

Only the chosen circuit takes time. The state variable one takes the least, and the diode ladder more than four times as much.

The params of both machines can be moved by signals in the same way as those of the machines for [movement](#machines-movement).

### Machines: Modulation

<!-- search: effect, modulation, LFO, sweep, phaser, phasing, stages, notch, flanger, flanging, jet, comb, chorus, ensemble, detune, vibrato, tremolo, auto-pan, autopan, panning, side to side, spread, stereo, rate, sync, tempo, note length, bar, feedback, mix, dry, wet -->

These [standard machines](#machines) are moved by a slow swing, an LFO. Each is made of a function of [`std_modulation`](libs.md#std_modulation), whose entry explains the settings, and has knobs for them:

```c
// Moves the input from side to side, once per bar.
const pan = useMachine('Tremolo');
out = pan({ signal: [in[0], in[1]], sync: 1, noteLength: '1 bar', spread: 0.5, depth: 1 }).signal;
```

- `Phaser` moves a few notches up and down, with [`phaser`](libs.md#phaser). `lowHz` and `highHz` are the ends of the sweep. Every two of the `stages` make a notch. When their number changes, the effect fades out and in again within 20 ms.
- `Flanger` has many gaps at even distances, as with two tapes that run almost together, with [`flanger`](libs.md#flanger). `lowHz` and `highHz` are the ends of the sweep here too.
- `Chorus` makes a sound wider and softer with a copy that is slightly out of tune, with [`chorus`](libs.md#chorus). `timeMs` is how late the copy is on average, and `depth` how far that swings. For a vibrato, turn `mix` to 1 and `spread` to 0.
- `Tremolo` lets the level swing, with [`tremolo`](libs.md#tremolo). `depth` is how much is taken away. With a `spread` of 0.5, it is an auto-pan.

These params mean the same in each of them:

- `sync` decides how long a swing takes. While it is off, there are `rateHz` swings per second. While it is on, one takes the `noteLength`, up to 8 bars of four beats. It then follows the position, so it starts at the same place each time, and stands still while Play is off.
- `spread` is how far the right side is ahead of the left one. At 0, both move together, and at 0.5 in opposite directions.
- `feedback`, in the `Phaser` and the `Flanger`, sharpens the sound above 0, and makes the gaps narrower below.
- `mix` goes from the sound as it is at 0 to the effect alone at 1. The effect is strongest in the middle. The `Tremolo` has none, as its `depth` does the same.

### Machines: Delays

<!-- search: effect, echo, delay, repeats, stereo, sync, tempo, note length, dotted, triplet, sixteenth, eighth, quarter, half, ms, milliseconds, feedback, low cut, high cut, highpass, lowpass, mix, dry, wet, ping-pong, ping pong, width, crossfade, glide, tape, tape echo, dub, saturation, drive, wow, flutter, self-oscillation, warble, analog, analog delay, bucket brigade, BBD, chip, clock, compander, noise, hiss, lo-fi, dark, aliasing -->

These [standard machines](#machines) repeat a sound as an echo:

```c
// Adds an echo to the input, in dotted eighth notes.
const echo = useMachine('Ping-Pong Delay');
out = echo({ signal: [in[0], in[1]], noteLength: '1/8 dotted' }).signal;
```

- `Ping-Pong Delay` has repeats that alternate between left and right, with [`pingPong`](libs.md#pingpong). `timeChange` is what happens when the time changes: a [crossfade](libs.md#std_delays), or a glide that bends the pitch. `width` goes from repeats in the middle at 0 to each on one side only at 1.
- `Tape Delay` is a dub echo, whose repeats get darker, dirtier and slightly out of tune:
  - A new time always glides, which bends the pitch by up to an octave, like a tape that changes its speed.
  - `feedback` goes up to 1.2. Above about 1, the echo swells and goes on by itself, at a level that it does not go beyond, until you turn it down. The cuts take a bit away with each repeat, so the closer they are to each other, the more `feedback` this needs.
  - `drive` is the saturation of the tape, in dB. It adds overtones and presses loud sounds together, with little change to the level. A higher one also makes an echo that goes on by itself quieter.
  - `wow` and `flutter` are how unevenly the tape runs, slowly and fast. Each repeat goes through this again, so later ones are further off. At 0, they are off.
  - Both sides are on the same tape, so a stereo sound keeps its image.
- `Bucket Brigade` has the sound of analog delay chips, whose repeats get darker and grainier the longer the time is:
  - The chips hold a fixed number of samples, so the time sets the clock at which they take them. Up to about 100 ms, the repeats are clear. At 250 ms, they lose what is above about 4 kHz, at 600 ms what is above about 1.5 kHz, and with several seconds, only the lows are left. That is why there is no `highCut`.
  - High tones that the clock is too slow for come back as other, lower ones. These are the grain.
  - A new time changes the clock almost at once. What is already in the chips then comes out higher or lower, by up to three octaves, until it is through.
  - `feedback` goes up to 1.2, as in the `Tape Delay`. Longer times need more of it to go on by themselves.
  - `hiss` is the noise of the chips. It comes and goes with the sound, so silence stays silent. At 0, it is off.
  - The chips bend loud sounds a little, and round off their attacks. Each side has chips of its own with the same clock, so a stereo sound keeps its image.

These params mean the same in each of them:

- `sync` decides where the time comes from. While it is on, that is `noteLength`, which follows the [tempo](#tempo), also while Play is off. While it is off, it is `timeMs`, in ms. The other one does nothing then, so a patch can [move either of them](language.md#symbols-that-change), and the menu has no entry that turns the sync off.
- The entries of `noteLength` go from short to long. A `1/4` takes one beat, a dotted note is half as long again, and three triplets take as long as two plain notes of their kind.
- `feedback` is how much of each repeat is left in the next one. With a lot of it, the repeats go on for a long time, and with a short time they can add up to more than the input.
- `lowCut` and, where there is one, `highCut` take away what is below and above them, in Hz, a bit more with each repeat. Unlike in the machines for [dynamics](#machines-dynamics), this is heard. With 0, the `lowCut` is off.
- `mix` goes from the sound as it is at 0 to the repeats alone at 1.

Here, the patch goes through three note lengths, one for each beat:

```c
const LENGTHS = ['1/8', '1/16', '1/8 dotted'];

const echo = useMachine('Ping-Pong Delay');
out = echo({ signal: [in[0], in[1]], noteLength: LENGTHS[floor(beats)] }).signal;
```

### Machines: Reverbs

<!-- search: effect, reverb, reverberation, room, plate, spring, shimmer, octave, pitch, semitones, rising, ambient, tank, boing, dub, amp, tension, chirp, metal, hall, chamber, space, ambience, tail, stereo, decay, RT60, size, damping, low cut, highpass, diffusion, modulation, chorus, drive, saturation, predelay, pre-delay, width, freeze, hold, infinite, drone, pad, mix, dry, wet, send, Freeverb, Dattorro -->

These [standard machines](#machines) put a sound into a space. Each is made of a function of [`std_reverbs`](libs.md#std_reverbs), whose entry explains the settings, and has knobs for them:

```c
// Freezes the reverb of the input for every other bar.
const reverb = useMachine('Room Reverb');
out = reverb({ signal: [in[0], in[1]], decay: 4, freeze: fract(beats / 8) >= 0.5 }).signal;
```

- `Room Reverb` goes from a small box to a hall, with [`room`](libs.md#room). `size` is that of the room, and turning it bends the pitch of the tail. `diffusion` is how much the echoes are blurred. `modulation` lets the delays drift, which detunes the tail a little and makes it less metallic.
- `Plate Reverb` is smoother and denser, as for a voice or a snare, with [`plate`](libs.md#plate). It has the same knobs. `size` is that of the plate, and turning it bends the pitch of the tail for longer. `diffusion` blurs the tail as well, and `modulation` is on from the start, which keeps the tail from ringing on fixed notes.
- `Spring Reverb` turns each sound into chirps, with [`spring`](libs.md#spring). `tank` chooses between the long, clear ones of a `dub` effect and the darker, dripping `amp` of a guitar. `tension` takes the place of the `size`: loose springs have slow echoes, and tight ones flutter. `chirp` goes from plain echoes to a long boing, and `drive` is how hard the springs are hit, in dB.
- `Shimmer Reverb` is a plate whose tail rises, for pads and slow chords, with [`shimmer`](libs.md#shimmer). `semitones` and `cents` are how far it is shifted on each round, both together: an octave up from the start, and down below 0. `feedback` is how much of the shifted sound goes back into the plate, and makes the whole tail longer. At 0, it is a plain plate. The other knobs are those of the `Plate Reverb`.

These params mean the same in each of them:

- `decay` is the time in seconds in which the tail fades by 60 dB, or in the `Shimmer Reverb` each pitch of it. It does not depend on the `size` or the `tension`.
- `damping` is how much faster the highs fade, and `lowCut` takes away what is below it, in Hz, before it gets into the reverb.
- `predelayMs` is the time in ms before the reverb starts.
- `freeze` holds the tail while it is on, and lets nothing new in. The input is still heard, as far as the `mix` lets it through.
- `width` goes from a reverb in the middle at 0 to one on both sides at 1.
- `mix` goes from the sound as it is at 0 to the reverb alone at 1. To share a reverb between several sounds, add them up as its input, set `mix` to 1, and add the result to them.

### Machines: Glitch

<!-- search: effect, sound design, beat repeat, stutter, glitch, roll, fill, loop, buffer, slice, reverse, backwards, button, chance, decay, granular, granulator, grain, cloud, texture, freeze, hold, scatter, spray, density, overlap, jitter, random, sync, tempo, note length, feedback, width, stereo, pad, drone, ambient, pitch, pitch shifter, transpose, semitones, cents, octave, harmony, harmonizer, detune, window, climbing, rising, falling, spiral, shimmer, mix, dry, wet -->

These [standard machines](#machines) take a sound apart, and put it together in another way:

- `Granular` turns a sound into a cloud of short pieces, or holds a moment of it.
- `Pitch Shifter` makes a sound higher or lower with [`pitchShift`](libs.md#pitchshift):
  - `semitones` and `cents` are how far, both together, up to two octaves.
  - `window` is in ms. Short ones sound rough, and long ones blur attacks. The shifted sound is late by half of it, 25 ms at the default.
  - `feedback` sends the shifted sound straight back into the shifter, which shifts it once more. Each round comes only half a `window` later, so they melt into a shimmer that climbs or falls, and a longer `window` spreads it out. At 0, it is off. With a shift of 0, the rounds add up to a hollow, ringing sound, which can get much louder than the input.
  - Both sides move together, so a stereo sound keeps its image.
  - For echoes that climb or fall, use `pitchShift` in the loop of a delay, as in the [climbing echo](recipes.md#climbing-echo).
  - `mix` goes from the sound as it is at 0 to the shifted sound alone at 1.
- `Beat Repeat` catches a piece of the sound and repeats it in time, for stutters, rolls and fills:
  - It repeats while its input `gate` is open or you hold the button `repeat`, and by itself every so many beats. `every` is how many, `chance` how likely it is each time, and `duration` for how many beats. With a `chance` of 0, only the gate and the button count, and with 1 it happens every time. The random choices are the same each time that you start Play.
  - The piece is heard as it comes the first time, so nothing is late, and then repeats. So a gate or a `duration` that is not longer than the piece changes nothing. A `duration` longer than `every` ends when the next one may start.
  - While Play is on, the pieces are on the grid of `noteLength`. A gate counts for the line of the grid that is closest to where it opens, so it can be a bit early or late. While Play is off, the piece begins with the gate, and there are no repeats without one. The button does the same.
  - `noteLength` is the length of the piece, from short to long. It follows the [tempo](#tempo), and can change during the repeats, for rolls. All lengths begin at the same place in the sound.
  - `decay` is by how many dB each repeat is quieter than the one before. With `reverse`, the repeats play backwards.
  - `replace` decides whether the repeats take the place of the input, or play on top of it while it is off. On top of it, the sum can be louder than the input.
  - When the gate closes, the input is back at once, also in the middle of a piece. While nothing repeats, it comes through unchanged.

Any condition can be the gate, such as for the last beat of each bar:

```c
const beat = useMachine('Beat');
const stutter = useMachine('Beat Repeat');
out = stutter({ signal: beat().signal, gate: fract(beats / 4) >= 0.75, chance: 0 }).signal;
```

`Granular` plays many short pieces of its input, which overlap. It is made of [`grains`](libs.md#grains), whose entry explains the settings, and has knobs for them:

```c
// Holds the input for every other bar, as a cloud an octave up.
const cloud = useMachine('Granular');
const isHeld = fract(beats / 8) >= 0.5;
out = cloud({ signal: [in[0], in[1]], freeze: isHeld, semitones: isHeld ? 12 : 0, rateHz: 40, lengthMs: 200 }).signal;
```

These are its params:

- `sync` decides when grains start. While it is off, there are `rateHz` per second, and `jitter` goes from even starts to random ones. While it is on, one starts with each `noteLength`, so none do while Play is off.
- `timeMs` is how long ago the sound of a grain was, and `scatterMs` how much further back it can be at random. `lengthMs` is how long it plays, and `window` how it fades in and out.
- `semitones` and `cents` are the pitch, both together, and `detune` is how many semitones each grain can be off that at random.
- `freeze` holds the last 6 seconds while it is on. The grains go on, and `timeMs` moves through what is held. The input is still heard, as far as the `mix` lets it through.
- `feedback` is how much of the grains is recorded again, for clouds that take long to fade, and that rise or fall if the pitch is shifted. It is limited, so it does not grow without end. With `freeze`, it does nothing.
- `width` goes from both sides as they are at 0 to grains anywhere between them at 1.
- `mix` goes from the sound as it is at 0 to the grains alone at 1.

### Machines: Dynamics

<!-- search: effect, dynamics, level, loudness, stereo, mono, sidechain, compressor, compression, threshold, ratio, knee, attack, release, makeup, parallel, punch, limiter, ceiling, brickwall, maximizer, loudness, lookahead, latency, gate, noise gate, hysteresis, hold, range, bus compressor, glue, mix bus, master, auto release, saturation, drive, warmth, transient shaper, transients, sustain, snap, multiband, bands, crossover, mastering -->

These [standard machines](#machines) change how loud a sound is from moment to moment. Each is made of a function of [`std_dynamics`](libs.md#std_dynamics), whose entry explains the settings, and has knobs for them:

```c
// Compresses the input.
const comp = useMachine('Compressor');
out = comp({ signal: [in[0], in[1]] }).signal;
```

- `Compressor` turns down what is louder than its `threshold`, for a single sound such as drums, a bass or a voice, with [`compress`](libs.md#compress). It does not delay the sound.
- `Limiter` makes a sound louder by its `gain`, but never lets a sample go beyond its `ceiling`, with [`limit`](libs.md#limit). Nothing in it comes after that, so the `ceiling` holds whatever the knobs do. For the end of a patch, set it to about -1. The result is 5 ms late, which is `floor(msToSamples(5))` samples.
- `Noise Gate` turns down what is quieter than its `threshold`, by the `range`, with [`noiseGate`](libs.md#noisegate). It removes noise between sounds, or makes the tails of drums short. `attackMs` is the time in which it opens, and `holdMs` how long it stays open after the last loud peak. It does not delay the sound.
- `Bus Compressor` holds a whole mix or a group of sounds together, with [`compressBus`](libs.md#compressbus). It has the same fixed steps as menus, and `auto` as one of the releases. `drive` is a saturation after the compression, which adds overtones and rounds off the peaks, but does not make it louder. At its default, it is only heard with loud signals, and with 0 it is off. The result is always 32 samples late, whether the `drive` is on or not.
- `Transient Shaper` makes the start of each sound louder or softer with `attack`, and what comes after it with `sustain`, using [`transients`](libs.md#transients). Both are amounts in dB, not times. A lot of `attack` makes high peaks, for which there is `output`. It does not delay the sound.
- `Multiband Compressor` compresses the lows, the mids and the highs by themselves, with [`compressBands`](libs.md#compressbands), for a mix or a sound in which one part of the spectrum is too loud. `lowHz` and `highHz` are where it splits them, and each band has a `threshold`, a `ratio` and a `makeup` of its own. A `ratio` of 1 leaves a band as it is. `attackMs` and `releaseMs` are the times of the mids. Those of the lows are twice as long, and those of the highs half as long. It does not delay the sound, but turns its phase around the two frequencies, so use its `mix` instead of adding the input to the result.

In all of them, both sides share one gain, so a stereo image does not move. For a sound with a single channel, both sides of the result are the same, so take one of them, as in `comp({ signal: x }).signal[0]`.

- Levels are in dB and times in ms. A knob with the same name does the same in each of them.
- The defaults fit the level that the [test source](#test-source) starts with. Where a sound is louder, raise the `threshold`, or in the `Limiter` lower the `gain`.
- `makeup` is a gain for the compressed sound, and `mix` goes from the sound without any compression at 0 to the compressed one at 1.
- `lowCut` keeps what is below this frequency in Hz from turning the rest down, such as the kick of a beat. It is still heard. With 0 it is off.
- None of them can listen to another sound, as for ducking. For that, give the function a [`key`](libs.md#std_dynamics).

### Machines: Tools

<!-- search: Math, maths, scale, attenuate, attenuverter, invert, offset, shift, add, sum, mix, subtract, difference, multiply, product, VCA, level, amplitude modulation, ring modulation, ring modulator, transpose, minimum, maximum, lower, higher, rectify, rectifier, logic, and, or, unipolar, bipolar, mixer, Mixer, combine, voices, channels, channel strip, stereo, mono, volume, gain, fader, pan, panning, balance, left, right, position, send, aux, bus, return, shared effect, solo, mute channel, output, soft clip, saturation, limiter, Scope, oscilloscope, display -->

These [standard machines](#machines) are for what is needed between the others:

- `Math` scales, shifts, adds and multiplies two signals, for control as well as for sound.
- `Mixer` puts up to four sounds together, each with a level and a place between left and right.
- `Scope` shows two signals, and passes them on.

`Math` puts two signals together, `a` and `b`, in four ways at the same time. One use is a level that a signal controls:

```c
// A melody whose high notes are louder, and a second voice that follows it a fifth above.
const clock = useMachine('Clock');
const shiftRegister = useMachine('Shift Register');
const quantizer = useMachine('Quantizer');
const accent = useMachine('Math');
const fifth = useMachine('Math');
const low = useMachine('Complex');
const high = useMachine('Complex');
const voices = useMachine('Math');
const lpg = useMachine('Lowpass Gate');
const { gate, reset } = clock({ width: 0.1 });
const loop = shiftRegister({ clock: gate, reset });
const { note } = quantizer({ value: loop.value, gate: loop.gate });
// The gate times a value from 0.3 to 1.
const level = accent({ a: loop.gate, b: loop.value, amountB: 0.7, offset: 0.3 }).product[0];
const above = fifth({ a: note, offset: 7 / 12, offsetRange: '12' }).sum[0];
const both = voices({ a: low({ note }).signal, b: high({ note: above }).signal, amountB: 0.4 }).sum[0];
out = lpg({ signal: both, level }).signal;
```

Each signal is first multiplied with its amount. These are the outputs:

- `sum` is `a * amountA + b * amountB + offset`.
- `product` is `a * amountA * (b * amountB + offset)`.
- `lower` is the lower one of `a * amountA` and `b * amountB`, and `higher` the higher one, both without the offset.

And these are the params:

- `amountA` and `amountB` go from -1 to 1. At 1, a signal stays as it is, at 0, it is silent, and below 0, it is upside down.
- `offset` goes from -1 to 1 too, and is multiplied by the `offsetRange`, which is `1`, `12` or `100`. With `12`, it moves a note by up to an octave, and with `100`, it shifts large values.

An input without a cable is 0. With the defaults, `sum` is then just `a`, and `product` is silent until something is in `b` or the `offset` is up. This is what the machine is good for:

- Level by a signal: put a sound into `a` and an envelope into `b`, and take the `product`. With an `offset` of 0.3 and an `amountB` of 0.7, the level goes from 0.3 to 1, so the sound never fades completely.
- Ring modulation: put a sound into each input and take the `product`. It has the sums and the differences of their frequencies, and neither of the sounds themselves. Two quiet sounds give a much quieter one: with peaks at 0.1 in both, it only gets to 0.01. With an `offset` of 1, `a` is still in there, which is amplitude modulation. Bright sounds with high notes can cause [aliasing](language.md#oversampling), because there is no protection against it.
- Scale and invert: put a signal into `a`, turn `amountA`, and take the `sum`. At -1, an envelope goes down where it went up. With an `offset` of 1, it then falls from 1 to 0.
- Another range: an LFO goes from -1 to 1. With an `amountA` of 0.5 and an `offset` of 0.5, its `sum` goes from 0 to 1.
- Transpose: put a note into `a`, set the `offsetRange` to `12` and take the `sum`. A semitone is 1/12, so type 0.0833 for it, and 0.5833 for a fifth. A second note in `b` is added as well, for example a sequence that moves another one.
- Mix: take the `sum` of two sounds, or of two control signals that should move the same knob, which takes a single cable. With an `amountB` of -1, it is the difference.
- Compare: with two gates, `lower` is open while both are, and `higher` while at least one is. With two envelopes, `higher` follows the one that is further up. With the same sound in both inputs and an `amountB` of -1, `higher` folds its lower half up, which sounds an octave higher.

Both inputs and all outputs are [pairs](language.md#pairs), and a signal with a single channel goes to both sides. In code, take one side of the result for an input with a single channel, as above. The [patcher](#patcher) takes the average of both, which is the same.

The signals pass without any delay, so a gate opens in the same sample, and a note stays exactly the same. The three knobs follow within 20 ms, so that they do not crackle, also where a signal moves them. That rounds off a fast envelope, and a note glides. So put what has to arrive at once into `a` or `b`, and not into a knob.

The outputs are those of [`cv`](reference.md#cv), as they are often no sound. This makes no difference to a sound that passes through, but opened by itself, the machine is silent, and its cables in the patcher are blue. Its scope shows the left side of the `sum` on top of that of the `product`. Nothing is limited, so the sum of two loud sounds can go beyond full scale. For more sounds, or for knobs for their places, use the `Mixer`.

`Mixer` puts up to four sounds together into a stereo one. It can also send a part of each to an effect that they share:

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

Its inputs are `a`, `b`, `c` and `d`. Each takes a sound with a single channel as well as a stereo one, and is silent if the call does not set it. Its outputs are both [pairs](language.md#pairs):

- `signal` is the mix.
- `send` is what goes to a shared effect, such as a reverb, whose `mix` is then at 1. The effect comes back in another `Mixer`, as above, where its level can be turned. There is no input for it in the same one, because that would be a loop.

Each input has params of its own, which end with its letter:

- `levelA` is a factor for the sound, from 0 for silent to 1, which leaves it as it is.
- `panA` moves it to the left below 0 and to the right above, by turning down the other side, as with [`balanceStereo`](libs.md#balancestereo). In the middle, a sound stays as it is. At an end, a stereo sound keeps only that side.
- `sendA` is how much of it goes to `send`, after the level and the pan. So a sound that is turned down is also turned down in the effect.
- `muteA` silences it, also in `send`, and keeps the level for later.

Two more are for the mix, and do not change `send`:

- `output` is its level in dB. The sum of several loud sounds can go beyond full scale, so turn it down for these.
- `softClip` rounds off the peaks after that, so that the mix never goes beyond full scale, with [`softClip`](libs.md#softclip). It adds overtones to a loud mix, and hardly changes a quiet one. While it is off, nothing is limited. For a limit without overtones, or for one that also counts for a reverb behind the mixer, put a [`Limiter`](#machines-dynamics) at the end.

The params can be set by signals too, as in `mixer({ a: drone, levelA: swell.level })` with an [`Envelope`](#machines-movement). They follow within 20 ms, so that nothing clicks, which is too slow for a sharp pluck. For that, put a [`Lowpass Gate`](#machines-shaping) before the mixer.

`Scope` has two inputs, `a` and `b`, and shows them in a [scope](#scopes) with its menus for the time and the range. It gives both unchanged under the same names, so it can stand between two parts of a patch, and works with sound as well as with envelopes, gates and note numbers:

```c
const scope = useMachine('Scope');
const { a, b } = scope({ a: in[0], b: exp(-3 * fract(beats)) });
out[0] = a * b;
```

A second one shows two more, in a group of its own. Its outputs are those of [`cv`](reference.md#cv), so when you open it by itself, it shows the test source but is silent.

### Libs

<!-- search: library, module, share, reuse, functions, useLib, Libs tab -->

The list has a third tab for [libs](language.md#libs), whose functions several patches and machines can use. They are saved, renamed, duplicated and deleted like patches. A new one starts with a short example.

While a lib is open, its name has "Lib" in front of it, and the patch or the machine that was open before plays on. If that uses the lib, directly or through another lib, you hear each change to it, by the same rules as for [changes to a patch](#compiling). So open the patch first, and then the lib. Next to the title of the [params](#knobs-and-menus) stands the name of the patch. They work as usual, and their values are saved with it.

The lib is checked together with the [libs that it uses](language.md#libs-that-use-other-libs), whether a patch uses it or not, with its [errors and warnings](#errors-and-warnings) in the same places as those of a patch. If the lib has no errors, but the patch does not work with it any more, for example because a function is gone, the errors of the patch are listed below the code with its name. In both cases, the last version that worked plays on.

Below your own libs stand the [standard ones](libs.md). They can be opened like the others, but they are read-only. To change one, choose Duplicate in its menu, which makes a lib of your own with the same code.

- What decides that something is a lib is the tab in which it was created. A patch and a lib can have the same name.
- The name of a lib cannot contain quotes or backslashes, because it stands in quotes in [`useLib`](reference.md#uselib). It cannot be that of a standard lib either. If you had one with exactly this name before, your patches still use yours.
- All patches use the current version of a lib, and the one that plays follows its changes, also those made in another tab of the browser. With "Compile while typing" off, it does so when it is compiled the next time. To keep a version for some patches, duplicate the lib and let them use the copy. The copy still uses the current version of the libs that it gets functions from.
- Patches, machines and other libs find a lib by its name. If you rename it, each `useLib` in your code follows, as with [machines](#machines). After the lib is deleted, `useLib` with its name is an error.

### Files

<!-- search: import, export, backup, download -->

The patches, [machines](#machines), [libs](#libs) and [graphs](#patcher) are only in this browser, on this device, and are lost if its data for this page is deleted. After your first change, the app asks the browser not to do that by itself when space runs low, which some browsers ask you about. They also stay behind if the app moves to another domain. Export them to keep them elsewhere:

- Export in the menu of a patch saves it as a text file. The values of its params follow the code as comments, those of sliders in brackets and those of a [matrix](#matrices) in braces with their names, so the file is a valid patch as it is:

  ```c
  const gain = createParam(0, 1, 0.5);
  const wave = createParam({ choices: ['soft', 'hard'] });
  const loud = in[0] * gain * 4;
  out[0] = (wave == 'soft' ? tanh(loud) : clamp(loud, -1, 1)) * 0.5;

  // Param values:
  // gain = 0.25
  // wave = 'hard'
  ```

  The amounts of a matrix look like this: `// amounts = { dry left: 0.5, dry right: 0 }`, and the points of a [curve](language.md#drawn-curves) like this: `// shape = [[0, 0], [0.02, 1], [1, 0, 4]]`. What was set for a [scope](#scopes) looks like this: `// view = { seconds: 2, range: auto }`. The range is `auto`, `unipolar` for 0 to 1, or `bipolar` for −1 to 1.

  If the patch uses libs of your own, the file contains what it needs of them in the place of `useLib`, between comments with the name of the lib, so that it works by itself. That includes the [libs that these use](language.md#libs-that-use-other-libs), and each stands there once, in front of what uses it. Most of their names get a prefix there, as in `osc_phasor`, so that none is the same as one of the patch. [Standard libs](libs.md) stay as `useLib`. If the patch or a lib has an error, the file contains the patch as it is, and a message says why.

  If the patch uses [machines](#machines) of your own, they follow it in the file, with the values of their params. So do the machines that these use, and your own libs that any of them needs, which then stay as `useLib` in the code. Each starts with a heading, `// ===== Machine: Drum =====` or `// ===== Lib: Filters =====`. Such a file only works after an import, which puts each part into its own tab again.

- Export in the menu of a [graph](#patcher) saves it as a JSON file, with the machines and libs of your own that it needs. It is a backup with only this graph in it, so it is more for the import than for reading.

- Export all saves all patches and graphs and all of your own machines and libs in a single file, as a backup. The standard [machines](#machines) and [libs](libs.md) are not in it, because they are always there. The file also says which [version](#version) wrote it.

Import takes all of these, also several files at once, and adds what they contain. The button is in the tab of the patches and in that of the graphs, and does the same in both. It never replaces anything. If you already have a lib with the same name and the same code, that one is used. If the code is different, the imported lib gets a number after its name, and all that uses it in the same file does so under the new name.

The same goes for machines, which graphs in the file then use under the new name too, but the values of their params have to be the same as well. If you only turned a knob in your machine since the export, the import therefore adds a second one with the same code. In return, an exported patch or graph is a copy that always sounds as it did, whatever you change in your machines and libs later.

A file from a later [version](#version) can have graphs with something that this one does not know, or with a standard machine that is not there. The graph is added without what cannot be read, and a message says so. A machine that is missing [stays as a module](#patcher), and works once it is there.

The comments with the values can be edited, and lines among them that make no sense are ignored. They have to be the last lines of the text file, or of their section, to be taken out of the code again.

### Links

<!-- search: share, send, URL, address, copy link, hash, play link, share a graph -->

"Copy link" in the menu of a patch or a [graph](#patcher) copies an address that opens the app with it. The link contains the patch itself, so it works for anyone, and later changes to your patch do not change it. It has the same content as an exported [file](#files): the code, the values of the params, and what the patch needs of your own machines and libs. For a graph, it has the modules with their places and values, the cables, and the machines and libs too. All that follows goes for both.

The current [test source](#test-source) goes along, with its level and frequency, and an arpeggio, a beat or a pad with its sound and pattern. An audio file does not, because it is only on your computer. The page says so to whoever opens the link, and keeps the test source that was there. The current [tempo](#tempo) goes along too, but not whether Play is on.

- Following a link adds the patch to the list and opens it. It never replaces another one. If you already have a patch with the same code and the same values, that one is opened instead.
- The machines and libs in the link are added to their tabs, by the same rules as those of a file, and the page says how many.
- The sound starts once you [turn the audio on](#turning-the-audio-on).
- What is in the link is not sent to the server of the app, because it stands behind the `#`.
- A long patch makes a long link, and so do machines. "Copy link" warns from 2000 characters on, because some chat and mail programs cut such links off. If a part is missing, the page says so instead of opening the patch. If the patch does not fit into a link at all, export it as a file. A graph with a dozen standard machines is still below that, but one of your own often takes it beyond.
- As long as the [version](#version) starts with 0, a patch from an old link may have to be adapted.
- If a graph comes from a later version, it opens without what this one cannot read, as from a [file](#files), and the page says so.

Other pages can make such links too, as the address of the app with a `#` and these fields behind it, like `#name=Half&source=noise&code=out%5B0%5D%20%3D%20in%5B0%5D%20*%200.5%3B`. Only `code` has to be there, or `graph` in its place. Each value is encoded as by `encodeURIComponent` in JavaScript, and the fields are separated by `&`.

- `code` is the text of the patch, which can end with the values of its params, and go on with sections for machines and libs, as in a [file](#files).
- `graph` is the text of a graph, which can go on with the same sections. It is described below.
- `name` is the name of the patch or the graph. If it is taken, the patch gets a number after it.
- `source` is the test source: `arpeggio`, `beat`, `pad`, `sine`, `sawtooth`, `square`, `noise` or `off`. With `file`, the page says that an audio file is missing. Without this field, the test source stays as it is.
- `level` is the level of the source in dB, from -60 to 0.
- `frequency` is that of the sine, the saw and the square in Hz, from 20 to 20000. It becomes the nearest one that the knob has.
- `seed` is the number that an arpeggio, a beat or a pad is generated from, a whole number from 0 to 4294967295.
- `tempo` is the tempo in beats per minute, from 40 to 240. It becomes the nearest whole number in this range. Without this field, the tempo stays as it is.
- `length` is the length of `code` or `graph` before it is encoded, as `length` of a string in JavaScript. With it in front of that, the page can tell when the end of the link is missing.

The text of a graph has a line for each module, for the places of "Input" and "Output", and for each cable:

```text
clock Clock 0 0 noteLength="1/8" swing=0.15
pluck "Lowpass Gate" 34 0
in 0 66
out 68 0
clock.gate > pluck.level
in.signal > pluck.signal
pluck.signal > out.signal
```

- A module has its name, its machine, its place from the left and from the top in steps of 8 pixels, and the values of its params, as in JSON but without spaces outside of quotes. Params that are not there have the values from the code of the machine.
- `in` and `out` have the places of the two modules that every graph has. Without their lines, these are in the top left corner.
- A cable goes from an output to an input or a param. The number behind one to a param is its amount, from -1 to 1.
- Names with anything but letters from a to z, digits and `_` stand in double quotes, also those of machines. The dots in the names of the params of [nested machines](#machines), as in `kit.kick.decay`, need none.

## Patcher

<!-- search: graph, graphs, modular, modules, cables, patch cords, wires, connect, canvas, nodes, visual, rename a module, undo, redo, opacity, transparent cables, hide the cables, Copy as patch, Graphs tab, share a graph, export a graph, missing machine, edit a machine, Edit, Use a copy, own module -->

Above the code, you can switch between Code and Patcher. The patcher is a canvas on which [machines](#machines) are connected by cables instead of code. What is on it is a graph. It plays in the same way as a patch, with the knobs of its machines on the canvas. Patcher opens the last graph again, and Code what was in the editor before. The first visit starts in the patcher, with a small example that plays once DSP is on, and every later one with what was open last.

- Double-click the canvas and type a part of a name to add a machine, a standard one or one of your own. The list there has the same [groups](#machines) as the Machines tab, and finds the same words, such as "echo". It starts with the values that are saved with it. "Input" is the [test source](#test-source), and only what leads to "Output" is heard, once the DSP button there or at the top is on. The other machines run too, so that their scopes show something.
- Or drag a machine from the [Machines tab](#machines) to its place on the canvas. Outlines show where it lands and what makes room for it, as when you move a module. Escape, or letting go outside of the canvas, adds nothing. This needs a mouse or a pen, because a finger scrolls the list.
- Drag from an output to an input or a knob to connect them, or the other way round. Or click the one and then the other. An output can have any number of cables, but an input or a knob only takes one, and a new cable replaces it.
- A cable to a knob adds a small second one for its amount, from -1 to 1. It starts at 0, where the cable does nothing and is thin and pale. A cable to a `note` has none, because it sets the note itself. A button or a toggle takes a cable too, and is on while the signal is above 0.
- Drag the end of a cable to another place to move it there, or to an empty place to delete it. Or click the cable and press Delete.
- The slider above the canvas sets the opacity of the cables, so that you can see the knobs below them. A selected cable is always fully visible. The browser remembers this for all graphs, and it is no part of a graph. A double-click on the slider sets it back.
- Drag the title of a module to move it. An outline shows where it lands: where you drop it, in line with its neighbors if it almost is. What is in its way moves down, which further outlines show, and one undo takes all of that back. If it only just touches a neighbor, it goes next to that instead. It never goes back to its old place by itself, unless you hardly moved it. A machine that you add makes room in the same way, and one undo takes both back.
- Double-click the name of a module to change it, or select the module and press F2. The name is that of the variable in the code. The button in the title deletes the module with its cables, and so does Delete.
- The two arrows above the canvas undo the last step and bring it back. So do Ctrl+Z (Cmd+Z on a Mac) and the same with Shift. All that you turn on one knob in a row is a single step. This history is kept until you open something else.

The machines play on while you change the modules and the cables, with a short crossfade each time. Restart lets them [start over](#memory-after-a-change). If cables form a loop, the newest one in it passes its signal on one sample later, like a [zbuf](language.md#zbufs).

If a machine is missing, or has errors, its module says so. The module and its cables stay, but neither is in the sound until the machine is back under the same name. If a cable does not fit any more, for example because the machine has lost that input, it is dotted, and has a mark in its middle. Point at that, or click the cable, to see the reason. The reasons are listed below the canvas too.

"Show code" shows the patch that the graph stands for, which cannot be changed there, and "Show canvas" leads back. "Copy as patch" makes a [patch](#saved-patches) of it with the values of all knobs, to go on with in the editor. From then on, the two have nothing to do with each other. Code never turns back into a graph.

Graphs are saved like patches, in the fourth tab of the list, with their names, the places of the modules and the values of the knobs. They are renamed, duplicated and deleted there, and [Export all](#files) includes them. Export in the menu of a graph saves only that one as a [file](#files), and "Copy link" makes a [link](#links) that opens it. Both contain the machines and libs of your own that it needs. A graph uses the current version of a machine, like a patch, and finds it by its name. If you [rename the machine](#machines), all graphs follow. That is no step for the undo on the canvas: the earlier steps get the new name too.

### Edit the machine of a module

<!-- search: edit a copy, Edit, Use a copy, own module, change a machine, Show canvas, live coding -->

"Edit" in the title of a module opens the code of its machine in the place of the canvas. So does E while the module is selected. The graph plays on, so each change is heard in its place.

- A standard [machine](#machines) cannot be changed, so the module gets a copy, such as "Filter copy". The module keeps its name, its cables and its knobs, and other modules stay with the original. The copy is one of your own machines from then on, in the same group, and starts with the knobs as they are on the module.
- One of your own machines opens itself, so a change goes to all modules, graphs and patches that use it. To change only this module, press "Use a copy" above the code.
- The knobs of the module are under Params meanwhile. Reset sets only those of this module.
- While the code has [errors](#errors-and-warnings), the graph goes on with the last version that worked. If you go back with errors in it, the module is left out until they are repaired.
- To give the machine a proper name, double-click the one above the code. The module goes on with it, as does all else that uses the machine.
- With each change that makes a difference, this machine [starts over](#memory-after-a-change), such as an echo or a sequence in it. All others play on.
- If you remove or rename an input, an output or a param, the cables there do not fit any more, and the reasons are listed below the code.

"Show canvas" leads back to the module. An undo on the canvas gives it its original machine again. The copy always stays in the [Machines tab](#machines), also if you delete the module, until you delete it there.

## Loud output

<!-- search: clipping, mute, unmute, limiter, protection, NaN -->

Full scale is the range from `-1` to `1`. Up to there, what you hear is exactly what the patch computes. Beyond it, the output is protected, because a small typo can make a patch dangerously loud:

- Up to 12 dB above full scale, which is a factor of about 4, the output is clipped to full scale and the page says so.
- Above that, or if an output is an infinity or NaN, both sides are muted before any of it is played. The page shows the reason.

The sound comes back with the next [changed patch](#compiling) that compiles, or with the Unmute button. If the output is still too loud, it is muted again.

Unmute also sets every [zbuf](language.md#zbufs) of the patch back to its [initial value](language.md#the-initial-value), empties every [delay](language.md#delays), makes every [timer](language.md#timers) wait for its first trigger again, puts back what every [table](language.md#tables) started with, and leaves the params as they are. A patch with [feedback](language.md#feedback) that blew up can therefore be saved without compiling it again: turn down the param that caused it, then unmute.

The main volume comes after this protection. It never raises the level, and changes neither when the output clips nor when it is muted.

This is a protection against mistakes, not an effect. To make a patch loud without clipping, end it with a limiter, such as [`limit`](libs.md#limit).

## Dropouts

<!-- search: CPU, performance, crackle, glitch, speed -->

The sound is computed in short blocks, and each one has to be ready when it is due. A patch that takes longer than that leaves gaps, which are heard as crackling or as a broken, stuttering sound. The page says so from the first gap until a few seconds after the last one, if the browser reports them.

What helps is a patch with less to compute for each sample. Functions such as [`sin`](reference.md#sin), [`exp`](reference.md#exp), [`pow`](reference.md#pow) and [`tanh`](reference.md#tanh) take much longer than `+` and `*`, so look for results that can be computed once and used several times. If a light patch drops out too, another program may be keeping the computer busy.

## Room for the code

<!-- search: layout, side pane, right column, sidebar, collapse, hide, wide, full width, Ctrl+B, Cmd+B, shortcut -->

The last button above the code hides the docs, the output and the params next to it, so that the code or the [patcher](#patcher) gets the whole width. The same button, or Ctrl+B (Cmd+B on a Mac), shows them again. The browser remembers it. [Looking up a name](#looking-up-a-name) in the docs shows them too. In a narrow window, they are below the code and always there.

## Suggestions

<!-- search: autocomplete, completion, popup, Ctrl+Space, Tab, Enter -->

While you type a name, a list below it suggests those that start the same and can stand there: names of the language, what the patch declares above, and what a [lib](language.md#libs) exports. It opens from the second letter on, and right after the dot of a lib, a [zbuf](language.md#zbufs), a [delay](language.md#delays), a [timer](language.md#timers), a [table](language.md#tables), a [matrix](language.md#matrices), a [curve](language.md#drawn-curves), an [object](language.md#objects), a bin of [`spectral`](reference.md#spectral), an item of a [list of zbufs or delays](language.md#lists-of-zbufs-and-delays) or of [tables](language.md#lists-of-tables), or an argument that can be [one of these](language.md#memory-as-an-argument). It also opens right away in the quotes of [`useLib`](reference.md#uselib) and [`useMachine`](reference.md#usemachine), with the names of the libs or machines. Ctrl+Space opens it anywhere.

- Tab takes the first name. While there is no list, it moves on to the next control as usual, or [indents the line](#settings).
- The up and down arrow keys select a name, which also shows how it is written, and then Enter takes it. Without a selection, Enter starts a new line.
- A click or a tap takes a name too, and Escape closes the list.

Where a new name is declared, nothing is suggested, except between the braces of a declaration like `const { sine } = useLib('std_osc');`. Once the part behind the braces is written, the list opens right away there, with the names that are still missing. The members of an object are only known if it is written in braces, or comes from a function that returns one like that.

In the braces of a call of a [machine](language.md#machines), as in `kick({ })`, the list opens right away too. It has the [inputs with names](language.md#inputs-with-names), the params and the buttons that the call does not set yet, with the range or the choices of the params. Param tables, matrices and curves are missing, because a call cannot set them. If the machine has errors, nothing is suggested there.

## Find and replace

<!-- search: search, Ctrl+F, Cmd+F, F3, regexp, regular expression -->

Ctrl+F (Cmd+F on a Mac) in the editor opens a bar above the code, which marks everything that matches. If text is selected, it looks for that. The search of the browser can miss a part of the code, because only the lines around the visible ones are on the page.

- Enter in the field goes to the next match, and Shift+Enter to the previous one. F3 and Shift+F3 do the same, also while the cursor is in the code.
- Enter in the second field replaces the match, and goes to the next one. "Replace all" replaces every match at once, and a single undo takes that back.
- With "Regexp", the text is a regular expression as in JavaScript, and `$1` in the replacement stands for what its first group matched.
- Escape closes the bar.

Each patch, machine and lib has a search of its own. A [standard machine](#machines) or [lib](libs.md) is read-only, so there is nothing to replace with.

## Settings

<!-- search: theme, themes, colors, dark, light, Carbon, Porcelain, Ink, editor settings, Tab, indentation, auto close, brackets, quotes, line wrapping, word wrap, long lines, font size, text size, zoom, preferences, options -->

The button with the two sliders, in the bar above the code or the canvas, opens the settings:

- "Theme" sets the colors of the whole page. "Carbon" is nearly black, "Porcelain" a cool light grey, and "Ink" has dark lines on warm paper.
- "Text wrap" is for the editor, like those below, up to the text size. It continues a line that is too long in the next row. Otherwise, the code scrolls sideways.
- "Close brackets" adds the closing bracket or quote when you type an opening one. Typing the closing one yourself moves past it, and Backspace between the two deletes both.
- "Indent with Tab" lets Tab indent the line, or all selected ones, and Shift+Tab does the opposite. While there is a list of [suggestions](#suggestions), Tab still takes a name. To leave the editor with the keyboard, press Escape and then Tab. Without this setting, Tab moves on to the next control.
- "Text size" is that of the code. To make everything on the page larger or smaller, use the zoom of the browser.

- "Recordings" is the format of the files that [Record](#recording) saves.

They count for everything that you open, and the browser remembers them when you close or reload the page.

## Looking up a name

<!-- search: help, docs, index, F1, Shift+F1, shortcut, hover, tooltip -->

Point at a name of the language in the code, or tap it, to see how it is written and what it is. This also works for the members of a bin of [`spectral`](reference.md#spectral), and for what a [lib](language.md#libs) exports. For libs of your own, it shows the comment right above the function or constant.

For a [machine](language.md#machines), point at its name in quotes, or at its variable where that is used. This shows how to call it, how many inputs and outputs it has, and the first sentence of the comment at the top of its code. A param in the braces of the call shows its range or choices, and the comment right above it in the machine.

To open the entry of a name in the docs from the editor, press F1 with the cursor on it, or click it with Ctrl held (Cmd on a Mac). Shift+F1 leads to the index of all names, and to the field that filters them.

## Offline and as an app

<!-- search: install, installed, PWA, connection, internet, update, new version, home screen -->

After the first visit, the app also opens without a connection, with everything that is in it: the docs, the standard libs and the machines. It needs HTTPS for that, and a browser that keeps data for the page, which private windows often do not.

Browsers that can install web apps offer that in their address bar or menu. The app then has an icon and a window of its own. It is still the same one, with the same [saved patches](#saved-patches) as in the browser where you installed it.

A new version is loaded in the background while you work, and never interrupts what plays. It takes over the next time you open the app, after all of its tabs and windows were closed. Reloading the page is not enough. The [version](#version) next to the logo tells which one you have.

## Version

<!-- search: release, commit, build, bug report, about, license, author, source -->

The number next to the logo is the version of the app. The language and the [standard libs](libs.md) share it.

Click the logo or the number for a box with the exact commit that the app was built from. "Copy version" copies both, which helps when you report a problem. The box also has links to the source of the app and to the licenses, its own and those of the packages and the font in it. The licenses are there without a connection too. What plays goes on while the box is open.

As long as the version starts with 0, a new one can change the language so that a patch has to be adapted.
