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
- A machine whose own code has changed, apart from its [panel](language.md#panels), or that of a [lib](language.md#libs) it uses, starts over. The others play on.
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

- A [start value](language.md#start-values) in the code of the patch counts more than the value that is saved with the machine.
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

Click a toggle in a row or a grid to switch it. Drag across several to give all of them the same value as the first. With the keyboard, Tab goes to the row or the grid, the arrow keys go from toggle to toggle, and Space or Enter switches one. The button with the three dots above a row [changes all of it](#change-a-whole-row).

In a row, and in a grid whose columns have numbers, every other group of four is lighter. The values are kept and saved like those of [sliders](#sliders) and [matrices](#matrices).

### Sliders

<!-- search: draw, param table, multislider, sequencer, steps, playhead, current step, arrow keys -->

A [table of params](language.md#sliders) is a row of sliders. Drag across them to draw a shape: each slider that the pointer passes takes the value at its height. With Shift held, only one slider moves, for small changes. Next to the name stands the position in the table of the slider under the pointer, counted from 0, and its value.

If the patch [shows which one plays](language.md#sliders), that slider or [toggle](#toggles) is yellow while DSP is on.

Tab goes to the row, and the left and right arrow keys from slider to slider. The up and down arrow keys change the value. The button with the three dots [changes the whole row](#change-a-whole-row).

When the patch is compiled again, each slider keeps its value like any other param. If the number of sliders is different, those that were there before stay as they are, and new ones start at their default. The values of sliders that go away are kept, also when the patch is saved, and come back with them. Reset forgets them.

### Change a whole row

<!-- search: fill, shape, ramp, triangle, sine, saw, maximum, center, minimum, random, shift, rotate, reverse, invert, flip, mirror, shuffle, sort, smooth, vary, mutate, variation, nudge, repeat, palindrome, euclidean, all on, all off, clear, three dots, table, sequence, pattern -->

The button with the three dots above a row of [sliders](#sliders) or [toggles](#toggles) opens a menu that changes all of them at once. It stays open, so that you can try several in a row. Click next to it or press Escape to close it.

On the left is what replaces the values:

- Ramp up and Ramp down go from one end of the range to the other.
- Triangle and Sine draw one period, which goes on smoothly when the row starts again.
- Maximum, Center and Minimum set all sliders to the same place. For toggles, there are All on and All off.
- Random gives each slider or toggle a new value.

On the right is what starts from the values that are there:

- Shift left and Shift right move all of them by one place. What falls out at one end comes in at the other.
- Reverse plays them backward, and Invert turns them upside down, so toggles that are on go off and the other way round.
- Repeat half plays the first half twice, and Palindrome plays it forward and then backward. The second half is lost.
- Shuffle puts them into a random order.
- Sort, only for sliders, goes from the lowest to the highest.
- Smooth, only for sliders, moves each one toward those next to it. Press it again for more.
- Euclidean, only for toggles, spreads those that are on as evenly as possible. It keeps their number, so switch on as many as you want first.
- Vary changes a little at random: each slider moves by up to a tenth of its travel, or to the next step if that is further, and about one in eight toggles switches. Press it again to get further away.

This is always about the whole row, also if a sequencer only plays a part of it. On the [canvas](#patcher), each press is a step of its own for the undo.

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

<!-- search: curve, breakpoints, points, envelope, draw, bend, segment, jump, add, delete, double click, alt, shift, arrow keys, marks, lines, loop, playhead, marker, position -->

A [curve](language.md#drawn-curves) is a plot with its points. The one that is selected is yellow, and so is the segment that leads to it. The fields below have its position, its height and the bend of that segment, and take [typed numbers](#knobs-and-menus) as well. The sound follows while you drag.

- Press on a free place to add a point there, and go on dragging to move it. Close to the curve, it is put on it, so that the shape stays the same.
- Drag a point to move it, with Shift held for small changes. It stops at the points next to it. Two at the same position make a jump. The first and the last one only move up and down.
- Drag up or down with Alt held to bend the segment above or below the pointer. Shift makes this finer too.
- Double-click a point to remove it. The first and the last one always stay.

Next to the name stands how many points there are, and how many there can be. Once it says "full", one has to go before another can be added.

If the code [marks positions](language.md#drawn-curves), such as the ends of a loop, each is a dashed line with the name of its param. Several are shortened to a letter each where that is clear: `loopStart` and `loopEnd` only differ in one word, so they are S and E. Point at a letter to see the whole name. The line follows the knob of that param, and stays where it is when you move a point. In the [patcher](#patcher), it does not show what a cable adds to the knob.

If the patch [shows where it reads the curve](language.md#drawn-curves), a yellow line with a dot on the curve marks that place while DSP is on. Once an envelope is over, the line is gone until the next start. It cannot be dragged, and does not get in the way of the points.

Tab goes to the selected point, then to the fields. On a point, these keys work:

- The left and right arrow keys go from point to point.
- The up and down arrow keys change the height by a hundredth of the range, Page Up and Page Down by a tenth, and Home and End set it to the minimum and the maximum. A typed number replaces it, and Enter opens it for editing. Enter then applies the number, and Escape drops it.
- With Alt held, the left and right arrow keys move the point sideways, and the up and down arrow keys, Page Up and Page Down bend the segment.
- Shift makes all of these steps ten times smaller.
- `+` or Insert adds a point halfway to the next one, and Delete or Backspace removes the selected one.

When the patch is compiled again, a curve keeps all of its points, even if those in the code are different. Only the heights are limited to the new range. Reset brings back the points in the code.

### Audio files of a patch

<!-- search: sample, sampler, createAudioFile, createAudioFiles, list, kit, order, playhead, pick a file, load, drop, wav, mp3, missing file, waveform -->

An [audio file](language.md#audio-files) has a menu with all files that the browser [keeps](#kept-audio-files), and the waveform of the one that was picked. On a module of the [patcher](#patcher), it is the same.

- To add a file, drop it on the waveform, or press Open. It is kept in the [Audio tab](#kept-audio-files) from then on. A file that you drop elsewhere on the page becomes the [test source](#test-source) instead.
- Or drag a file there from the [Audio tab](#kept-audio-files). Escape, or letting go anywhere else, changes nothing. This needs a mouse or a pen, because a finger scrolls the list.
- Another file fades in within a moment. What stands in the patch itself then starts over, and its machines play on.
- The patch only remembers which file it is, not the sound. You can rename the file in the Audio tab. If you delete it, the patch is silent there and says which one is missing. It plays again once you add the same file anywhere on the page, under any name.
- "No file" makes it silent. Reset leaves the file as it is.
- [Links](#links) and plain [exports](#files) do not contain the sound, only the name of the file, and a message says so. Whoever opens one has to add the same file. "Export with audio" makes a [zip](#exports-with-audio) that has it.
- A line in the waveform shows where the file plays, if the patch [marks the place](reference.md#createaudiofile), as the [`Sampler`](machines.md#sampler) does.
- A patch can have about 10 minutes of audio in total. A file that is used several times counts once. If there is more, all of its files are silent and a message says why.

A [list of files](reference.md#createaudiofiles) has a single control with a row for each file, and one waveform. It belongs to the file that plays, or else to the one that you select:

- Drop several files at once, or add them one after the other: with Open, from the menu, or by dragging them from the Audio tab. They go to the end of the list, up to as many as the code allows.
- Drag a row up or down to change the order, or hold Alt and press the up or down arrow key.
- The cross next to a row removes it, and so do Delete and Backspace. The file stays in the Audio tab.

### Scopes

<!-- search: scope, oscilloscope, display, monitor, signal, waveform, time, rate, range, scale, trigger, gate, envelope, red, spectrum, spectrogram, frequency, FFT, analyzer, before and after -->

A [scope](language.md#scopes) shows the signals that the code writes to it while the audio is on. The first one has the color of the left channel in the oscilloscope and is on top, and the second one has that of the right channel.

The first menu is the view:

- "wave" shows the signals themselves, over some time.
- "spectrum" shows the level of each frequency, with the same scales as the spectrum of the output, from 20 Hz to 20 kHz and from −96 to 12 dB. With a sound before and after an effect, you see what the effect adds and takes away. It cannot tell apart frequencies that are less than about 20 Hz from each other, and is for sound, not for gates or envelopes.
- "spectrogram" shows how the spectrum changes, for sounds that move, such as echoes or a filter that opens. The time goes to the right, with the latest on the right, and the frequency goes up. The stronger the color, the higher the level, and what is above full scale is red. A second signal stands below the first one.

The other menus are there for the views that have a use for them:

- The time that it covers is from 20 ms to 10 s for a wave. Up to 100 ms, each picture starts a little before the first signal rises through its middle, so a tone stands still. With longer times, the picture moves to the left, and the latest is on the right. A spectrogram always moves, and covers at least 1 s.
- The range is only for a wave. With "auto", it follows the signals: it grows at once and shrinks slowly, and starts at 0 if none of them goes below. The others stay as they are, and what is beyond them is drawn at the edge.

Each point of a wave shows the lowest and the highest value of its time, so a [trigger](language.md#triggers) of a single sample is visible with every time. Where a signal is NaN or infinite, the scope is red over its whole height, and in a spectrum over its whole width too.

The view, the time and the range are saved with the patch, and Reset goes back to those in the code. What is not set here follows the code. The picture itself is not saved, and starts anew when the patch is compiled again. It goes on while the output is [muted](#loud-output), which helps to find the reason.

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
- The file stays on your computer, and the browser keeps it in the [list of audio files](#kept-audio-files), so that you can play it again later.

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

The browser keeps every patch under a name, with its code and the values of its [params](#knobs-and-menus). What a patch has recorded into a [table](language.md#tables) is not saved. It saves each change at once, so there is no button for it. The name of the current patch stands above the code.

The tabs at the left edge open the lists of all that is saved, and a click on the open one closes its list. They depend on what you work on: with Code, they are Patches, [Machines](#machines), [Libs](#libs) and [Audio](#kept-audio-files), and with [Patcher](#patcher), they are Graphs, Machines and Audio.

- Click a patch to open it. It is compiled at once, even if "Compile while typing" is off, and its params take the values that were saved with it, or else their defaults.
- New adds a patch that plays its input as it is, and opens it. To start from a patch that is there, choose Duplicate in its menu instead.
- "Open as new patch" above the code of a [recipe](recipes.md) adds that recipe under its title, and opens it. The patch that was open before is still in the list.
- Double-click the name above the code to change it. This works for whatever is open: a patch, a [machine](#machines), a [lib](#libs) or a [graph](#patcher), but not for what comes with the app.
- The menu next to each name renames, duplicates, [exports](#files) or deletes the patch, copies a [link](#links) to it, or moves it to the [machines](#machines). After deleting one, Undo brings it back as long as the button is shown.
- No two patches can have the same name, even if upper and lower case differ. What gets a taken name, such as a copy, gets a number after it.

The field above the list only leaves the patches whose names contain what you type, or each word of it, in any order. Enter opens the first one, and Escape shows all of them again. So does everything that opens or adds a patch that would be hidden, such as New. The [machines](#machines) and the [libs](#libs) have such a field too, which also filters the standard ones. That of the machines [finds other words](#machines) as well.

In the list, the up and down arrow keys go from patch to patch, and Tab reaches the menu of each. The up arrow key goes from the first patch to the field, and the down arrow key back. On the tabs, they switch between the lists.

The undo history of the editor belongs to a patch too. It is kept until the page is closed.

If several tabs are open, the list is the same in all of them. If two show the same patch, each follows what is typed and turned in the other, and the last change counts.

### Machines

<!-- search: instrument, effect, module, standard machines, built-in, move to machines, move to patches, useMachine, Machines tab, group, groups, category, tag, search words, fold -->

The Machines tab is for [machines](language.md#machines), which are patches that others can use as a part. Only what is in this tab can be used with [`useMachine`](reference.md#usemachine). A machine is written, played and saved like a patch, with the values of its params. A new one starts with a short example.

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

Point at a machine in the list to see in a sentence what it does. Help in its menu, or F1 on its row, opens its entry in the docs.

The [standard machines](machines.md) stand there too, with an entry for each in the docs. They can be opened like the others, but they are read-only. Their params can be changed, but that is not saved, and Reset brings back the values that they started with. To keep a change, choose Duplicate in the menu, which makes a machine of your own with the same code and the current values.

A machine of your own cannot get the name of a standard one. If you had one with exactly this name before, your patches still use yours. The standard ones themselves only use standard libs and machines.

### Help for a machine of your own

<!-- search: describe a machine, comments, document, port comments, param comments, help -->

A machine of your own gets the same help as a standard one, wherever you [look it up](#looking-up-a-name). It comes from the comments in its code:

```c machine Crumbs
// An echo that crumbles.
// Group: Delays
// in.signal: The sound to repeat.
// out.signal: The sound together with its echoes.

// How much of each echo comes back. High for long tails.
const feedback = createParam(0, 0.9, 0.5);
const line = createDelay(msToSamples(300));
const echo = line.read(msToSamples(300));
line.write(in.signal + feedback * echo);
out.signal = in.signal + echo;
```

- The comment at the top describes the machine. Its first sentence is what the lists show, so make that a short one.
- A line there that starts with an input or an output and a colon describes that. It has to fit in this one line. An output of `cv` works in the same way, as in `// cv.level: ...`.
- The comment right above a param describes that.
- Names in backticks look like code. All else is shown as it is.

What has no comment is still there, with its range or its choices. The help always shows the version that is saved, so open it again after a change.

### Libs

<!-- search: library, module, share, reuse, functions, useLib, Libs tab -->

The Libs tab is for [libs](language.md#libs), whose functions several patches and machines can use. They are saved, renamed, duplicated and deleted like patches. A new one starts with a short example.

While a lib is open, its name has "Lib" in front of it, and the patch or the machine that was open before plays on. If that uses the lib, directly or through another lib, you hear each change to it, by the same rules as for [changes to a patch](#compiling). So open the patch first, and then the lib. Next to the title of the [params](#knobs-and-menus) stands the name of the patch. They work as usual, and their values are saved with it.

The lib is checked together with the [libs that it uses](language.md#libs-that-use-other-libs), whether a patch uses it or not, with its [errors and warnings](#errors-and-warnings) in the same places as those of a patch. If the lib has no errors, but the patch does not work with it any more, for example because a function is gone, the errors of the patch are listed below the code with its name. In both cases, the last version that worked plays on.

Below your own libs stand the [standard ones](libs.md). They can be opened like the others, but they are read-only. To change one, choose Duplicate in its menu, which makes a lib of your own with the same code.

- What decides that something is a lib is the tab in which it was created. A patch and a lib can have the same name.
- The name of a lib cannot contain quotes or backslashes, because it stands in quotes in [`useLib`](reference.md#uselib). It cannot be that of a standard lib either. If you had one with exactly this name before, your patches still use yours.
- All patches use the current version of a lib, and the one that plays follows its changes, also those made in another tab of the browser. With "Compile while typing" off, it does so when it is compiled the next time. To keep a version for some patches, duplicate the lib and let them use the copy. The copy still uses the current version of the libs that it gets functions from.
- Patches, machines and other libs find a lib by its name. If you rename it, each `useLib` in your code follows, as with [machines](#machines). After the lib is deleted, `useLib` with its name is an error.

### Kept audio files

<!-- search: sample library, samples, sounds, wav, Audio tab, preview, listen, speaker, audition, waveform, add, download, folder, storage, quota -->

The Audio tab is for the audio files that you dropped on the page or opened. The browser keeps them in a place of its own, also after you close the page.

- Click a file to play it as the [test source](#audio-files). A patch can also [use it](#audio-files-of-a-patch) by itself: drag it onto the waveform there.
- The bars behind a name show how loud the file is from its start to its end, compared to its loudest part.
- The speaker next to a name lets you listen to the file once, as it is, at the main volume. It also works while DSP is off. The bars show how far it is. Press it again or press Escape to stop. What plays goes on meanwhile, and a [recording](#recording) does not contain the preview.
- Add takes any number of files at once, without playing them. So does this tab if you drop them on it.
- The menu next to each name renames, downloads or deletes the file. A download is exactly the file that you added. After deleting one, Undo brings it back as long as the button is shown. The test source plays on until the end of the visit, but a patch that [uses the file](#audio-files-of-a-patch) is silent there.
- Each file is there only once. If you add the same one again, also under another name, nothing changes.
- If the browser has no room for a file, a message says so. The file then works until you close the page.

The files are only in this browser, as are your patches. ["Export all"](#exports-with-audio) can save them together with these.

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

  The amounts of a matrix look like this: `// amounts = { dry left: 0.5, dry right: 0 }`, and the points of a [curve](language.md#drawn-curves) like this: `// shape = [[0, 0], [0.02, 1], [1, 0, 4]]`. What was set for a [scope](#scopes) looks like this: `// view = { show: spectrum, seconds: 2, range: auto }`. The view is `wave`, `spectrum` or `spectrogram`, and the range is `auto`, `unipolar` for 0 to 1, or `bipolar` for −1 to 1.

  If the patch uses libs of your own, the file contains what it needs of them in the place of `useLib`, between comments with the name of the lib, so that it works by itself. That includes the [libs that these use](language.md#libs-that-use-other-libs), and each stands there once, in front of what uses it. Most of their names get a prefix there, as in `osc_phasor`, so that none is the same as one of the patch. [Standard libs](libs.md) stay as `useLib`. If the patch or a lib has an error, the file contains the patch as it is, and a message says why.

  If the patch uses [machines](#machines) of your own, they follow it in the file, with the values of their params. So do the machines that these use, and your own libs that any of them needs, which then stay as `useLib` in the code. Each starts with a heading, `// ===== Machine: Drum =====` or `// ===== Lib: Filters =====`. Such a file only works after an import, which puts each part into its own tab again.

- Export in the menu of a [graph](#patcher) saves it as a JSON file, with the machines and libs of your own that it needs. It is a backup with only this graph in it, so it is more for the import than for reading.

- Export all saves all patches and graphs and all of your own machines and libs in a single file, as a backup. If you have [audio files](#kept-audio-files), it asks whether [these go along](#exports-with-audio). The standard [machines](#machines) and [libs](libs.md) are not in it, because they are always there. The file also says which [version](#version) wrote it.

Import takes all of these, also several files at once, and adds what they contain. Both buttons are in the tab of the patches and in that of the graphs, and do the same in both. It never replaces anything. If you already have a lib with the same name and the same code, that one is used. If the code is different, the imported lib gets a number after its name, and all that uses it in the same file does so under the new name.

The same goes for machines, which graphs in the file then use under the new name too, but the values of their params have to be the same as well. If you only turned a knob in your machine since the export, the import therefore adds a second one with the same code. In return, an exported patch or graph is a copy that always sounds as it did, whatever you change in your machines and libs later.

A file from a later [version](#version) can have graphs with something that this one does not know, or with a standard machine that is not there. The graph is added without what cannot be read, and a message says so. A machine that is missing [stays as a module](#patcher), and works once it is there.

The comments with the values can be edited, and lines among them that make no sense are ignored. They have to be the last lines of the text file, or of their section, to be taken out of the code again.

### Exports with audio

<!-- search: zip, full backup, audio files, samples, export with audio, archive, move to another computer -->

An export with audio is a zip file. It has the same file as the export without, and next to that a folder `audio` with the audio files, exactly as they were added.

- "Export all" asks for it if there are [audio files](#kept-audio-files), and then takes all of them. That is the full backup, and also the way to move everything to another browser.
- "Export with audio" in the menu of a patch or a graph takes only the files that it uses. It is there if it uses any.
- Import takes the zip as it is. The audio files go back to the Audio tab, and whatever uses them finds them. One that is there already keeps its name.
- You can also unpack the zip, and pack it again after a change. Only text and JSON files count, and what is in a folder called `audio`.
- A zip can have up to 4 GB. If a file is not in the browser any more, a message names it, and the rest is exported.

### Links

<!-- search: share, send, URL, address, copy link, hash, play link, share a graph -->

"Copy link" in the menu of a patch or a [graph](#patcher) copies an address that opens the app with it. The link contains the patch itself, so it works for anyone, and later changes to your patch do not change it. It has the same content as an exported [file](#files): the code, the values of the params, and what the patch needs of your own machines and libs. For a graph, it has the modules with their places and values, the cables, and the machines and libs too. All that follows goes for both.

The current [test source](#test-source) goes along, with its level and frequency, and an arpeggio, a beat or a pad with its sound and pattern. An audio file does not, because it is only on your computer. Neither do the [files of a patch](#audio-files-of-a-patch). The page says so to whoever opens the link, and keeps the test source that was there. The current [tempo](#tempo) goes along too, but not whether Play is on.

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

<!-- search: graph, graphs, modular, modules, cables, patch cords, wires, connect, canvas, nodes, visual, rename a module, undo, redo, opacity, transparent cables, hide the cables, Copy as patch, Graphs tab, share a graph, export a graph, missing machine, replace a machine, swap, exchange, duplicate a module, copy a module, clone, edit a machine, Edit, Use a copy, own module -->

Above the code, you can switch between Code, Patcher and [Perform](#perform). The patcher is a canvas on which [machines](#machines) are connected by cables instead of code. What is on it is a graph. It plays in the same way as a patch, with the knobs of its machines on the canvas. Patcher opens the last graph again, and Code what was in the editor before. The first visit starts in the patcher, with a small example that plays once DSP is on, and every later one with what was open last.

- Double-click the canvas and type a part of a name to add a machine, a standard one or one of your own. The list there has the same [groups](#machines) as the Machines tab, and finds the same words, such as "echo". A line below the list tells what the selected one does, and F1 opens its entry in the docs. It starts with the values that are saved with it. "Input" is the [test source](#test-source), and only what leads to "Output" is heard, once the DSP button there or at the top is on. The other machines run too, so that their scopes show something. A machine of your own therefore needs no outputs if it has a [scope](language.md#scopes).
- Or drag a machine from the [Machines tab](#machines) to its place on the canvas. Outlines show where it lands and what makes room for it, as when you move a module. Escape, or letting go outside of the canvas, adds nothing. This needs a mouse or a pen, because a finger scrolls the list.
- Drag from an output to an input or a knob to connect them, or the other way round. Or click the one and then the other. An output can have any number of cables, but an input or a knob only takes one, and a new cable replaces it.
- A cable to a knob adds a small second one for its amount, from -1 to 1. It starts at 0, where the cable does nothing and is thin and pale. A cable to a `note` has none, because it sets the note itself. A button or a toggle takes a cable too, and is on while the signal is above 0.
- Drag the end of a cable to another place to move it there, or to an empty place to delete it. Or click the cable and press Delete.
- The slider above the canvas sets the opacity of the cables, so that you can see the knobs below them. A selected cable is always fully visible. The browser remembers this for all graphs, and it is no part of a graph. A double-click on the slider sets it back.
- Drag the title of a module to move it. An outline shows where it lands: where you drop it, in line with its neighbors if it almost is. What is in its way moves down, which further outlines show, and one undo takes all of that back. If it only just touches a neighbor, it goes next to that instead. It never goes back to its old place by itself, unless you hardly moved it. A machine that you add makes room in the same way, and one undo takes both back.
- The button with the three boxes above the canvas tidies up, without changing how you arranged the modules. Those that are roughly below each other become a column, in the same order, and no two overlap any more. Small gaps go away, tops that are almost in line get there, and larger free areas stay. The cables do not matter for it. The sound stays the same, and one undo takes all of it back.
- Double-click the name of a module to change it, or select the module and press F2. The name is that of the variable in the code. The button in the title deletes the module with its cables, and so does Delete.
- The button with the two arrows in the title, or M while the module is selected, replaces its machine with another one, which you pick as when you add one. The module keeps its name, its place and its cables, and its knobs keep their values where the new machine has params with the same names. One undo brings the old machine back.
- The button with the two sheets in the title, or D while the module is selected, duplicates the module. The duplicate lands right below it, with the same machine, the same values, the same [toggles for Randomize](#randomize-a-module) and the same [controls to perform with](#perform), but without cables. What is in its way moves down, and one undo takes all of that back.
- The buttons in the title show when you point at the module or select it.
- The knobs of a module stand in the order of the code of its machine, unless that has a [panel](language.md#panels), which can arrange them in another way and give the module a color. That of a standard machine has the color of its [group](#machines).
- Point at a knob, an input, an output or a title for a moment to see what it is for. The "?" in the title opens the whole entry of the machine in the docs, and so does F1 while the module is selected.
- The dice in the title of a module, or R while it is selected, [gives it random values](#randomize-a-module).
- The two arrows above the canvas undo the last step and bring it back. So do Ctrl+Z (Cmd+Z on a Mac) and the same with Shift. All that you turn on one knob in a row is a single step. This history is kept until you open something else.

The machines play on while you change the modules and the cables, with a short crossfade each time. Restart lets them [start over](#memory-after-a-change). If cables form a loop, the newest one in it passes its signal on one sample later, like a [zbuf](language.md#zbufs).

If a machine is missing, or has errors, its module says so. The module and its cables stay, but neither is in the sound until the machine is back under the same name, or until you replace it with another one, which then takes over the cables. If a cable does not fit any more, for example because the machine has lost that input, it is dotted, and has a mark in its middle. Point at that, or click the cable, to see the reason. The reasons are listed below the canvas too.

"Show code" shows the patch that the graph stands for, which cannot be changed there, and "Show canvas" leads back. "Copy as patch" makes a [patch](#saved-patches) of it with the values of all knobs, to go on with in the editor. From then on, the two have nothing to do with each other. Code never turns back into a graph.

Graphs are saved like patches, in the Graphs tab, with their names, the places of the modules and the values of the knobs. They are renamed, duplicated and deleted there, and [Export all](#files) includes them. Export in the menu of a graph saves only that one as a [file](#files), and "Copy link" makes a [link](#links) that opens it. Both contain the machines and libs of your own that it needs. A graph uses the current version of a machine, like a patch, and finds it by its name. If you [rename the machine](#machines), all graphs follow. That is no step for the undo on the canvas: the earlier steps get the new name too.

### Perform

<!-- search: play, live, touch, finger, multitouch, phone, tablet, mobile, big sliders, large controls, instrument, macro, stage, pin, choose controls, assign, hide a control -->

Perform, next to Patcher, shows the graph that is open as a few large controls, in place of the canvas. It is for shaping a graph that runs by itself, above all with your fingers on a phone or a tablet.

- At first, each module has one bar or button: the control that its [panel](language.md#panels) shows larger, or else the first knob there that [Randomize](#randomize-a-module) can change. Modules without either are left out, or only have a dice.
- The button with the check marks above the page shows all knobs, buttons, toggles and menus of each module, to choose which ones have a control. Press it again to go back to the controls. A module with none of them on, after you switched some off, is left out. The choice is saved with the graph, goes along in files and links, and is a step for the undo.
- A button, a toggle or a `note` that a cable sets has no control, because that would change nothing. Rows of sliders, matrices, curves and audio files stay on the canvas.
- A menu opens when you press it.
- Drag a bar to the left or right. It moves from where it is, so touching it never makes the value jump. With Shift held, it moves more slowly. A finger that moves up or down scrolls.
- The modules stand in the order in which they are on the canvas, from left to right and from top to bottom.
- The dice next to a bar randomizes that module, also what has no control here, such as the steps of a sequence. The one above does this for all modules. Both go by the same toggles as on the canvas.
- It is the same graph with the same values, so all changes are there on the canvas too, and the undo takes them back.

In a narrow window, Perform takes the whole page, without the [test source](#test-source), the docs and the output. The test source goes on with the settings that it has.

To bring graphs to a phone, save them with ["Export all"](#exports-with-audio), or "Export" in the menu of one of them, to a folder that both devices can open, and import the file there.

### Snapshots

<!-- search: snapshot, preset, scene, variation, state, recall, store, morph, interpolate, blend, crossfade between settings, macro -->

A snapshot keeps the values of all modules of a graph, so that you can go back to them, or slowly from one to the next. They stand at the top of [Perform](#perform).

- "+ Snapshot" keeps all values as they are now. A graph can have up to 8 snapshots, each with a number. Press a number to go there at once.
- With two or more, there is a bar on which they stand next to each other. Drag along it to morph from one to the next. Close to a number, it gives exactly the values of that snapshot.
- On the way, knobs, sliders, the amounts of a matrix and the points of a curve move evenly along their travel. What has nothing in between, such as a menu, a toggle or two curves with different numbers of points, changes halfway.
- Turn any control meanwhile. The snapshots stay as they are, and the next move on the bar sets all values again.
- To replace or delete a snapshot, press the button with the check marks. They are at the end of that page.
- A snapshot has all values, also those without a control on this page. It has no cables, no amounts of cables, no audio files and nothing of what the scopes show. A module that you add later stays as it is until you replace the snapshot.
- Snapshots are saved with the graph, and go along in files and links. Adding, replacing or deleting one is a step for the undo, and so is going to one, or a drag along the bar.

### Randomize a module

<!-- search: random, dice, surprise, generate, variation, lock, protect, toggle, All, None, R, whole patch, all modules -->

The dice in the title of a module gives its params random values. So does R while the module is selected. Each knob has the same chance to land anywhere on its travel, and a row of sliders or a matrix gets a new value for each item. One press is a single step for the undo, so press it until you like the result, and go back if an earlier one was better.

The button next to the dice opens a list of all params, each with a toggle. Randomize leaves alone those that are off, exactly as they are. "All" and "None" set all toggles at once.

- Some start with their toggle off, such as levels, a `mix`, a `note` and the settings of the Clock. For a machine of your own, [its code decides](language.md#params-that-randomize-leaves-alone).
- The toggles belong to the module, so two with the same machine can have different ones. They are saved with the graph, and changing them is a step for the undo too.
- A knob with a cable gets a new value, and the cable moves it from there. A `note` or a toggle with a cable stays as it is, because only the cable counts there.
- Buttons, drawn curves, audio files, scopes, the cables and their amounts never change.

The dice above the canvas does this for all modules at once, each by its own toggles. That is a single step for the undo too. To keep a module as it is meanwhile, set its toggles to "None".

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

## Size of a patch

<!-- search: limits, limit, too large, full, how many machines, how many modules, maximum, percent, bar, code size, memory -->

A patch can only have so much of some things. The small bar next to its name, above the code or the canvas, shows how close it is to the first of these limits, in percent. The bar turns yellow at 75% and red at 90%. Click it to see all of them:

- Code is how much the compiler makes of the patch. Each machine, each [call of a function](language.md#your-own-functions) and each pass of a [loop](language.md#loops) adds all that is in it, so this is often the first limit that a graph with many modules gets close to.
- Scopes are those of the patch and of its machines together, up to 32.
- [Audio files](#audio-files-of-a-patch) can last about 10 minutes together. The same file counts only once.
- [Delays](reference.md#createdelay) and [tables](reference.md#createtable) count with their longest time and their number of items. How long they are depends on the sample rate, so this is only known once DSP is on.

Below that are the machines with the most code. In a graph, a click on one leads to its module. To make room, replace or delete one of these.

Values make no difference, so the size stays the same while you turn a knob, except for another audio file. If a patch is over a limit, a message says so, and what played before goes on.

The bar does not show the CPU load. A patch can be far from all limits and still have too much to compute, see [Dropouts](#dropouts).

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

For a [machine](language.md#machines), point at its name in quotes, or at its variable where that is used. This shows how to call it, how many inputs and outputs it has, and the first sentence of the comment at the top of its code. A param in the braces of the call shows its range or choices, and the comment right above it in the machine. An input there shows its comment too.

Next to the code, point at the name of a param to see the same about it. The "?" in the title of a machine there opens its entry in the docs.

To open the entry of a name in the docs from the editor, press F1 with the cursor on it, or click it with Ctrl held (Cmd on a Mac). On a machine, or on an input or a param in its call, this opens the entry of the machine. For one of your own, that is [made from its comments](#help-for-a-machine-of-your-own). Shift+F1 leads to the index of all names, with the standard machines among them, and to the field that filters them.

## Offline and as an app

<!-- search: install, installed, PWA, connection, internet, update, new version, home screen -->

After the first visit, the app also opens without a connection, with everything that is in it: the docs, the standard libs and the machines. It needs HTTPS for that, and a browser that keeps data for the page, which private windows often do not.

Browsers that can install web apps offer that in their address bar or menu. The app then has an icon and a window of its own. It is still the same one, with the same [saved patches](#saved-patches) as in the browser where you installed it.

A new version is loaded in the background while you work, and never interrupts what plays. When it is there, "New version ready" appears next to the [version](#version). Click Update beside it to switch. This reloads the page, so the audio stops until you turn DSP on again, and the patch or graph that was open comes back. Its undo history does not.

Update does not switch while that would break or lose something, and says what to do first:

- The app is open in another tab or window. Close all but one.
- A recording is running. Stop it, so that its file is saved.
- Some changes could not be saved because the storage of the browser is full. See [Saved patches](#saved-patches).

Without the click, the new version takes over the next time you open the app, after all of its tabs and windows were closed. Reloading the page is not enough. The app looks for a new version when you open it, when you come back to its tab, and about once an hour.

## Version

<!-- search: release, commit, build, bug report, about, license, author, source -->

The number next to the logo is the version of the app. The language and the [standard libs](libs.md) share it.

Click the logo or the number for a box with the exact commit that the app was built from. "Copy version" copies both, which helps when you report a problem. The box also has links to the source of the app and to the licenses, its own and those of the packages and the font in it. The licenses are there without a connection too. What plays goes on while the box is open.

As long as the version starts with 0, a new one can change the language so that a patch has to be adapted.
