<h1><img src="ui/logo.svg" alt="yxz1" width="306" height="60"></h1>

An environment for making sound, in the browser. Write instruments, effects and sequencers in a language made for audio, or patch finished ones together with cables.

Try it at [nobodys.club/yxz1/app](https://nobodys.club/yxz1/app/), without installing anything. It runs offline after the first visit, can be installed, and keeps everything you make in your browser.

![The patcher, with twelve machines that are connected by cables: two sequencers play an oscillator with drawn waves, a bell, and a sampler that cuts up a drum loop, a drawn envelope shapes the notes, and a machine that freezes moments of the sound shows its spectrogram](screenshot-graph.png)

In the patcher, machines such as oscillators, sequencers, filters, reverbs and spectral effects are connected by cables, and play on while you change them.

<img src="screenshot-perform.png" alt="The same graph on a phone, as large bars in the colors of the machines, each with a button for random values, below a bar that morphs between two snapshots" width="300">

The [Perform](docs/app.md#perform) page lets you play a graph by touch, with a large control for each machine, and a bar that morphs between snapshots of all values, on a phone too.

![The editor, with the code of a bassline, and next to it the index of the docs, the spectrum of the output, three knobs, and rows of sliders for the pitches and accents of the steps](screenshot-code.png)

Each machine is a patch in the yxz1 language, down to the single sample. The standard ones can be read and copied, and your own appear in the patcher next to them. Code is compiled to WebAssembly on each edit and runs in realtime in an AudioWorklet, and a graph turns into code of the same kind, to go on with by hand.

Some of what is built in:

- The sound goes on while you edit. A new version fades in, and loops, echoes and sequences in the machines that stayed the same play on.
- Feedback works down to a single sample, in code with a [`zbuf`](docs/language.md#zbufs) and in the patcher with a cable.
- One line of code makes a knob, a row of sliders, a matrix or a [curve to draw](docs/language.md#drawn-curves).
- [`oversample`](docs/language.md#oversampling) runs a block of statements several times per sample, with the filters around it, so that a distortion hardly aliases.
- [`spectral`](docs/language.md#spectrum) takes a sound apart into its frequencies and lets a function change each of them. A spectral gate, a freeze or a vocoder is a few lines of code.

```c
const drive = createParam(1, 20, 8);
const threshold = createParam(0, 0.05, 0.005);

let y = 0;
oversample (4) {
  y = tanh(in[0] * drive);
}
// Only the frequencies above the threshold get through.
out[0] = spectral(y, fn(bin) => bin.level > threshold ? 1 : 0) * 0.5;
```

The docs tell how [the app](docs/app.md) works, with the [patcher](docs/app.md#patcher) and the [standard machines](docs/machines.md), explain [the language](docs/language.md) as far as the compiler supports it, collect [recipes](docs/recipes.md) to start from, and describe [each name](docs/reference.md) of the language and of the [standard libs](docs/libs.md).

## Development

Requires [Bun](https://bun.sh).

```
bun install
bun run dev
```

`bun run test`, `bun run typecheck` and `bun run build` run the tests, the type check and the production build.

## Hosting

`bun run build` writes the app to `dist/`. These are static files that work in any folder of a server, as long as it uses HTTPS and sends these headers with them:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Without them, the browser does not provide the `SharedArrayBuffer` that the app needs for its audio. The app then says so, and everything but the audio works. `crossOriginIsolated` is `true` in the console of the browser when the headers arrive.

For Apache, the build contains a `.htaccess` with these headers, which needs `mod_headers` and an `AllowOverride` that includes `FileInfo`. Hidden files are easily missed when copying, so check that it is on the server. It also sets how long browsers keep the files, which is worth doing on other servers too:

- `index.html`, `sw.js` and the other files next to them: `Cache-Control: no-cache`, so that browsers find a new version.
- `assets/`: `Cache-Control: public, max-age=31536000, immutable`, because the names of these files change with their content.

After the first visit, a service worker, `sw.js`, opens the app from the files that the browser keeps, also without a connection. It loads a new version in the background, and the app then says so next to its version. The new one takes over with a click on Update there, or once all tabs with the old one are closed. It only accepts the exact files of the build, so a server must not change them, for example by adding something to the page. Otherwise the app still works, but only with a connection.

Browsers keep the saved patches for each domain. Before the app moves to another one, export them there with "Export all", and import them at the new address.
