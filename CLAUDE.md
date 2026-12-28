# yxz1

An environment for making sound, in the browser: from a language for audio DSP, in which instruments, effects and sequencers are written, up to a patcher, in which these machines are connected by cables. The language is compiled to WebAssembly on each edit and runs in realtime in an AudioWorklet. The same source is meant to be compiled to C/C++ for use in native plugins.

This file describes the intended design. Check the code for what exists.

## Stack

- TypeScript without a UI framework
- Vite for the dev server and bundling
- Bun for packages, scripts and tests
- CodeMirror 6 for the editor

Chromium is the primary target.

## Commands

- `bun install`: install the dependencies
- `bun run dev`: dev server
- `bun run build`: production build in `dist/`, which `bun run preview` serves. The browser keeps the build that it has opened there, so close all of its tabs to see a new one.
- `bun run typecheck`
- `bun run test`
- `bun run screenshot`: takes the two screenshots in the readme, `screenshot-graph.png` and `screenshot-code.png`, with an installed Chrome or Chromium. The first one shows the graph in `scripts/screenshot-graph.ts`. Run it after a visible change to the UI, look at the results, and commit them with the change. Skip it if the change is not visible in them: the audio is on, so no two images are identical.
- `bun run icons`: draws the icons of the installed app from `ui/favicon.svg` into `public/`, with an installed Chrome or Chromium. Run it after a change to the favicon.
- `bun run release minor`: raises the version, commits it, tags the commit and pushes both. Instead of `minor`, it takes `patch`, `major`, `prerelease` or an exact version, and without any it only lists them. The `preversion` script runs the checks and the build first, and stops it if one fails. The `version` script then takes the screenshots again, so that the tagged commit has them with the new version, and stages them, because the commit takes what is staged. A release therefore needs Chrome or Chromium too. If that fails, nothing is committed, but `package.json` already has the new version: restore it before trying again. The `postversion` script builds again, so that `dist/` has the new version and commit, and does the push.

## Layout

- `compiler/`: lexer, parser, checker, IR and backends. No DOM or Web Audio, so it can be tested headlessly. `checker.ts` goes through the statements and expressions, and leaves the rest to its parts in `checker/`. The parameters of each part say what it uses of the others, and `Place` is the state that all of them share.
- `runtime/`: math approximations, shared ABI definitions, how controls map to the values of params, which numbers a param curve consists of, the filters of `oversample`, and the transforms of `spectral`.
- `libs/`: the standard libs, which every patch can use, written in the language itself. They only grow: patches always follow their libs, so a function that is there keeps its name and arguments, and does not change how it sounds. `docs/libs.md` describes them.
- `machines/`: the standard machines of the app. All that connects them has a name, and a sound is called `signal`, at the input and at the output, so that they all connect in the same way. The effects are in stereo, so theirs is a pair. Only the filter has other names for its outputs, `low`, `band` and `high`, because it gives all three at once. `fm.yxz1` is an instrument that a patch plays, and `complex.yxz1` an oscillator that sounds all the time, as a drone, whose level the patch shapes. The machines for control, such as `clock.yxz1`, give gates and other signals for the rest to play with. Their outputs are named ones of `cv`, so they are silent by themselves, and a scope of their own shows what they do. `math.yxz1` is one of them that takes sound too, so its inputs and outputs are pairs. It smooths its knobs, but never its signals, which pass exactly. Only the clock follows `beats`, and the LFO if its `sync` says so. Most of the others move on when a gate opens, and start over with a reset, which the clock opens for a single sample, together with its first gate. The envelope also runs by itself in a loop, and opens its `end` for a single sample after each round. The machines for shaping stand right behind an oscillator. The `signal` of `lowpass-gate.yxz1` has a single channel, and what else it gives is `cv`. `filter.yxz1` is in stereo, and brings the circuits of `std_filters` to about the same level. The machines for dynamics, such as `compressor.yxz1`, are effects. Each is made of a function of `std_dynamics` with knobs, so nothing is computed in two places. `mixer.yxz1` puts up to four sounds together. Its inputs are pairs with a letter each, and the params of an input end with that letter, as in `levelA`. The mix is `signal`, and a second pair, `send`, is for an effect that they share. No machine has an input to modulate one of its params, because a call can set them to a signal, with `modulate` where it needs an amount. `scope.yxz1` only shows its two inputs and passes them on, through `cv` because they are often no sound, so it is silent by itself. All of these start with the defaults in their code, and are not for the test source. The others are patches that the test source can play. As standard machines they have all of their params, and values from a fixed number for Randomize. Randomize picks the values of all of their params from a single number, which is saved, so the ranges in the code are what decides how the results can sound. They count their steps from `beats`, and start no notes while that stands still. They have no inputs and one output, which never goes beyond full scale, and no echo or reverb, so that nothing in them is mistaken for an effect of the patch. That only goes for those that the test source plays.
- `engine/`: AudioWorklet processor, module host, routing, ring buffers. The hand-written patches in `engine/patches/` are for tests only.
- `graph/`: machines that are connected by cables, as data, and the code of the patch that they turn into. No DOM. It goes one way only: code never turns back into a graph. `graph.ts` has the data, which can be saved as JSON, with what changes and reads it. `connections.ts` finds out what a cable can connect, from what `compile` tells about each machine, and what is missing, which stays in the graph but not in the code. `generate-code.ts` writes the code, which has to be good to read, because it can be copied to go on with by hand. The name of an instance is that of its variable, so nothing but renaming it may change it, and all other names give way to it. In a loop, the newest cable gets the zbuf, so a change elsewhere never moves that. The code has neither values nor amounts, so that turning a knob never changes it: `listPatchValues` gives them by the names of the params in the patch.
- `ui/`: editor, scopes, sample library, patch manager, patcher. `saved-library.ts` keeps anything with a name in the browser, `patch-library.ts` is that for patches, machines and libs, and `graph-library.ts` for graphs. What is saved has to stay readable, so its form only grows. `patcher.ts` is the canvas, `module-view.ts` a module on it, and `graph-player.ts` compiles and plays the graph and keeps its undo history. `themes.css` has all colors, once for each theme, so `style.css` and the code only use their variables. Where things are on the canvas is computed without the DOM, in `module-layout.ts`, `module-places.ts` and `cable-shape.ts`, so that it can be tested.
- `public/`: files that the build copies as they are, such as the manifest and the icons of the installed app.
- `docs/`: the documentation, which the app shows in a panel. See [Docs](#docs) for what belongs to which page. The plugin in `scripts/markdown.ts` renders it at build time. The same plugin collects the data of the index of names, which the editor uses too, for its suggestions and on hover: the first sentence of an entry is its description there, so it has to be short, and further search words stand below a heading in a comment, `<!-- search: ... -->`.

`compiler/`, `engine/`, `graph/`, `libs/` and `machines/` must not depend on `ui/`. The compiler only knows the libs that are passed to it, so apart from its tests, it does not depend on `libs/` either.

## Docs

Each page is a file and a tab of the panel, and each fact stands on one of them only. The others link to it.

- `language.md` explains the ideas of the language, in the order in which one learns them: what a first filter needs comes first, and what only larger patches need comes last. Its examples are small, and show nothing but the idea.
- `recipes.md` has complete patches for a purpose, such as a filter or an envelope. The title says what the patch makes. Below it are the patch and a few sentences about how it works and what to change, with links to the language for the rest. Each recipe has a single code block, which the app opens as a new patch with the title as its name.
- `reference.md` has an entry for each name of the language, with its exact behavior and limits. The sections group the names by purpose, and the index shows these groups. Keep them small.
- `libs.md` has a section for each standard lib, with an entry for each function that it exports, in the form of those in `reference.md`. The index shows them in groups of their own. The editor suggests and describes them only where a patch uses the lib, because they are not names of the language. A lib of the user has no entries, so the hover shows the comment right above an export instead.
- `app.md` describes everything around the code: compiling, errors, knobs, saved patches, and the protection of the output.

A block that starts with ```` ```c lib Name ```` is a lib, which the patches on the same page can use, next to the standard ones, and one that starts with ```` ```c machine Name ```` is a machine. The tests compile every code block without warnings, and check that no entry is missing, neither for a name of the language nor for what a standard lib exports, and that every link leads to a heading. The links also have to work in the files themselves, as in `[zbuf](language.md#zbufs)`.

## Version

The app, the language and the standard libs share the `version` in `package.json`. The app shows it with the commit of the build, and the backup file contains it. Patches do not name a version. While it is 0.x, a change to the language can break patches. From 1.0 on, those that compile have to keep compiling.

## Audio engine

- All patch processing runs in WebAssembly, never in JS on the audio thread. The host itself is JS: it converts and routes the channels, mixes the crossfade and guards the output.
- Avoid allocating in the worklet's `process` callback, since garbage collection causes dropouts.
- The main thread compiles the module and posts it to the worklet, which instantiates it and swaps it in with a short crossfade (about 20 ms).
- The browser compiles a function when it is first called, which takes longer than a block for a large patch. `Engine` therefore runs each patch for a block with `warmUp` before it posts it, on the main thread and in an instance of its own. All instances of a module share the compiled code, so nothing of that is left for the audio thread.
- The machines of a patch go on from what they keep when another version of it is swapped in. `engine/memory-copy.ts` pairs what both versions have when the new one arrives, which allocates, and copies it on the audio thread when the new one starts to play, which must not. A machine is the same if its path is, or if it is the only one with that code whose name changed, and if its code, its libs and how often it runs are the same. The rest starts as `init` left it: what stands in the patch itself, machines whose states hold NaN or an infinity that they do not start with, and everything after a mute, for another patch, or with Restart, which swaps in the same module again. For graphs, the zbufs of loops are handed on too, with the option `keepsMemory` of `compile`.
- `OutputGuard` protects the speakers. It checks each block after the crossfade, before it is played: samples up to full scale pass through bit for bit, up to +12 dB they are clamped, and above that, or with NaN or infinity, the output is muted until the next patch or an unmute, which also calls the patch's `reset`. Everything a patch plays must go through it, and nothing after it may add gain.
- Visualizers read the signal before the guard, so that mistakes are visible. They read it from ring buffers in a `SharedArrayBuffer`, on `requestAnimationFrame`.
- The scopes of a patch have such a buffer too, a new one for each patch that is swapped in, so that the two of a crossfade do not share one. `engine/scope-buffer.ts` keeps the latest samples for the fast times, and the lowest and highest value of each block for the slow ones. The audio thread always writes both, whatever the page shows, so that a change of the time needs no message.

Every compiled patch exports the same interface:

```
init(sampleRate)
process(inPtr, outPtr, n)
setParam(id, value)
setTransport(tempo, beats, isPlaying)
reset()
```

`init` returns 0, or a code from `runtime/abi.ts` if the patch cannot start, for example because its delays are too long at that sample rate. It also exports its `memory`. The host calls `setTransport` before each block. The worklet has a single `Transport` for the patch and the machine, so that they share the tempo and the position. The main thread sets it for a sample that is a little ahead, and has one of its own with the same settings, by which it schedules an audio file in time. `inPtr` and `outPtr` point to planar `f64` buffers that the host adds with `memory.grow`: `n` samples per channel, channels back to back. `runtime/abi.ts` has the details.

All that a patch keeps, apart from the params, is in its `memory`: first the states, then a map that `init` writes, with the place and the length of each delay and table, then these themselves. `PatchMemory`, which travels as metadata, tells for each machine which of them are its own, by names that stay the same as long as its code does. A backend only has to keep to this order.

Each patch has its own number of input and output channels, either of which can be 0. The counts travel as metadata next to the module, not as exports, and so do the names of inputs and outputs, as in `in.signal` and `out.dry`: in the module and the IR, they are channels in the order of the code. A named one can be a pair, which is two channels in a row, so the metadata has a `Port` for each name, which tells that. Which outputs are pairs is only known once the values are checked, so `checker/channels.ts` numbers their channels at the end of the code. The outputs of `cv` come behind all others. The host leaves them out, so they are neither heard nor shown nor checked by the guard. Behind those come the signals of the scopes, counted by `scopes`. The host does not play them either, but writes them to a buffer that the page reads. The host is stereo. A single output channel plays on both sides. Otherwise channels correspond by index: missing ones are silent and extra ones are dropped. If the inputs have names, the host only feeds the first one, with both sides if that is a pair, or a mono source on both. It feeds none if the name of that says that it is a gate.

## Numeric model

- Values and state are `f64`. Indices and counters are `i32`, inferred by the compiler.
- The sample type goes through an IR alias (`sample`) so each backend can choose its own.
- Audio files are stored as `f32` and converted on read. Audio I/O is converted once per block.
- `zbuf` is the language's one-sample delay. Its writes flush tiny values to zero by default, because WebAssembly cannot disable denormals in hardware.
- `noise` is the integer generator `minstd_rand`, computed exactly with `f64` operations, so the IR has no integers. Its seeds are computed while compiling.
- Math functions such as `sin`, `exp` and `tanh` come from `runtime/`, not from JS `Math`, so every backend gives the same result.
- WebAssembly output is the reference for testing other backends. Compile C with `-ffp-contract=off` for bit-exact comparison.

## Compiler

- Backends consume the IR only, never the syntax tree.
- The IR has no objects, no lists and no symbols. The checker takes objects and lists apart, so that each member or item is a value of its own, and turns comparisons of symbols into numbers. A symbol that is picked while the patch plays is the same as a param with choices: the number of one of the names that can be picked. A member that such a value picks is a chain of `select`s, and an item that a changing index picks is a tree of them. If all items are constant and there are at least four, it is read from a constant table instead, one for all equal lists, which gives the same bits. If what is picked is an object or a list, `checker/shapes.ts` does this for each number and each symbol in it. `crossfade` picks in the same way, but gives a sum of what it can pick, with amounts that it keeps in states.
- The IR has no lists of zbufs or delays either, only the items, as zbufs and delays of their own. The checker finds out which one an index means, and checks for each that only one statement writes it.
- A table is a block of memory in the IR, with a single operation to read an item and a statement to write one, both limited to the table by the backend. The checker does the blending and wrapping with other operations. A write takes effect where it stands, so unlike a zbuf or a delay, a table can have any number of them, and the checker keeps what is read in a local. What a table starts with is computed while compiling.
- The tables of `createTables` are a single table in the IR, one after the other. In the checker, each of them, also one that a changing index picks, is a `Table` with an `offset`, so what uses a table need not know about the list. Names of the tables only exist in the checker, which turns them into numbers. The backend only limits an index to all of them, so the checker limits it to the one that is meant, for writes as well.
- The items of a param table are params to the outside, each with an id of its own for `setParam`, which writes them into a table of the IR. No statement writes them, and `reset` leaves them as they are. A param matrix is such a table too, one row after the other. Its names only exist in the checker and in the info about the param, by which the UI keeps the amounts.
- A param curve is three such tables: the positions, the heights and the bends of its points. All 16 points are always there, and the last one stands for those that are missing, so nothing has to tell a patch how many there are. `runtime/param-curves.ts` tells which id stands for what. The numbers only make sense together, so the host sends all that change in a single message, which the worklet applies between two blocks. Whatever they are, a read never gives NaN or leaves the range.
- The IR has no scopes either. What one is given is a local that the end of the patch puts into a further output channel, so a scope cannot change the sound. If the write is in a branch, a state keeps the last value. The time and the range of a scope are only for the page, which is why it is in the list of the params but has no id, and why its value is only there if it differs from the code.
- The IR has no functions. The checker inserts the body of a function at every call, with its own zbufs, delays, timers and tables. A `return` in a branch sets a local, and what follows stands in an `if` that asks for it. Functions are values too, but only in the checker, which always knows which one a call means. A zbuf, delay, timer or table that is passed in stays the same one, so what the body does to it counts for where it was created. It also checks each body once by itself, so that errors are reported there and not per call. What an argument is used for there decides what a call can pass.
- The IR has branches, as an `if` with statements on both sides, so what does not run takes no time. A zbuf, a delay or a timer belongs to the block in which it is created, and changes at the end of that. In a branch, it therefore stands still while that does not run. If the condition is known while compiling, the checker only keeps one side, and the IR has no `if` for it.
- What only depends on params, the tempo and what is fixed stands in the `blockBody` of the IR, which runs once per call of `process`, before the samples. The checker does not care about that: it puts everything into the `body`, and `once-per-block.ts` then moves what it can, without changing a bit of the result. What takes only a few operations stays where it is, because keeping the value would cost more.
- The IR has no libs either. `compile` gets their source text by name, and the checker goes through a lib once, where the patch or another lib first uses it, in the same builder but with a scope and diagnostics of its own. The `source` in `Place` says whose text the spans belong to. A body of a lib that is inserted for a call counts as the patch's, so that errors are reported at the call. The standard libs are passed to it separately as well, because they only get each other, and never a lib of the user with the same name.
- The IR has no machines either. `compile` gets their source text by name, and `checker/machines.ts` goes through the code of one in the place of its call, like that of a patch, with a scope, diagnostics, channels and libs of its own. Each instance gets a syntax tree of its own, because the checker keeps what it knows about a function by its place in the tree. What a machine is given goes through a local, so it counts as something that changes, even if it is constant. A machine that compiles by itself therefore also does in a patch. The standard machines are passed to `compile` separately as well, because they only get each other and the standard libs. The names of its params get that of the instance in front, as in `kick.decay`, so the name of a param is not always one that a variable can have.
- `memory-notes.ts` names each state, delay and table of a machine while the checker adds it, by the statement that it belongs to, with the same keys as the seeds of `noise`. The names must not depend on anything outside of the machine. A signal in place of a param adds an upsampling filter to some machines, so these are named by which of the outside values they are for, and the others keep their names.
- The IR has no `for` loops. The checker writes the body out once per pass, and stops at the first pass with an error, so that it is reported once. `makeList` works in the same way: the checker inserts the call for each item, so nothing of it gets into the IR. `checker/growth.ts` limits how large calls, loops and these lists can make a patch.
- An `oversample` is a loop in the IR, a `repeat`: its statements are there once, and share their states and delays between the steps. The filters are ordinary statements before and after it, from `runtime/oversampling.ts` and `runtime/low-latency-oversampling.ts`, and pass on the values of the steps in tables. `checker/signals.ts` puts these in the place of what is read from outside. `held-values.ts` finds out from the IR what is not filtered, because it only depends on params or is a condition. Those with a linear phase delay each direction by 16 samples, whatever the amount is, so changing that does not shift anything.
- `spectral` is the other one that uses `repeat`. `runtime/spectrum.ts` has the transforms, as loops over tables, and `checker/spectral.ts` puts the body of the function in a loop over the bins. Each of the signals it takes has a transform of its own, all for the same frame, and there is a single one back. All of the work for a frame is done in the sample that completes it, which costs far less than spreading it, and gives a delay of exactly the size. Calls with different code do this at different samples of the hop, but those with the same code together, so that a mono sound stays mono. What the function gives goes into tables of its own, so that the spectrum it reads stays the same for all bins, also where `bin.read` gives another one. That is a function of the language that only exists as a member of the bin, so its value brings along how a call is translated, as `apply`. While the body is added, `createState` of the builder gives a table with an item per bin instead of a state, so zbufs, timers, `smooth`, `crossfade` and `noise` belong to the bin without knowing about it. The items for `noise` start with a seed for each bin. In the same way, `createDelay` gives a table with the delays of all bins, whose values take turns, so those of a frame stand next to each other. Each bin has a position of its own in it, because a delay in a branch stands still only for the bins for which that does not run. Such a table has `delays` in the IR, and counts towards the limit for delays. Anything else that keeps something would be shared by all bins, so the checker looks for such statements and reports them.
- The editor shows the compiler's own diagnostics. Do not add a second parser for linting. The suggestions use the lexer and the parser too: `ui/cursor-place.ts` closes what is open at the cursor, so that the parser can read it.
- A change to the language updates `docs/` in the same commit.

## Offline

`ui/service-worker.ts` keeps all files of the build in the browser, and answers from there. `scripts/service-worker.ts` makes `sw.js` of it at the end of the build, with the list of the files and their hashes. The dev server has no worker.

- A new version must not interrupt what plays. It is loaded in the background and waits until all tabs with the old one are closed, so never call `skipWaiting`.
- The files are only accepted if their hashes match, so that a half-finished upload cannot leave a mix of two versions.
- `sw.js` and the manifest keep their names and stay next to `index.html`, since the browser knows the app by them.

## Cross-origin isolation

`SharedArrayBuffer` requires these headers in development and production:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

`vite.config.ts` sets them for the dev server and the preview, and `public/.htaccess`, which the build copies into `dist/`, for Apache. The app has to work in any folder of any server, so all paths are relative, and no tracked file except the readme names an address where it runs. Without the headers, the app says why it has no audio.

Bundle or self-host every asset: no CDN scripts or fonts. `crossOriginIsolated` is `true` in the console when the headers work.
