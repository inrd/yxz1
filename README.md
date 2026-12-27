<h1><img src="ui/logo.svg" alt="yxz1" width="306" height="60"></h1>

A language and development environment for audio DSP, in the browser. Code in the small C-like language is compiled to WebAssembly and runs in realtime in an AudioWorklet.

Try it at [nobodys.club/yxz1/app](https://nobodys.club/yxz1/app/), without installing anything.

![The app, with a bassline in the editor, and next to it the index of the docs, the spectrum of the output, four knobs, and rows of sliders for the pitches and accents of the steps](screenshot.png)

The docs explain [the language](docs/language.md) as far as the compiler supports it, collect [recipes](docs/recipes.md) to start from, describe [each name](docs/reference.md) of the language and of the [standard libs](docs/libs.md), and tell how [the app](docs/app.md) works.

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

After the first visit, a service worker, `sw.js`, opens the app from the files that the browser keeps, also without a connection. It loads a new version in the background, which takes over once all tabs with the old one are closed. It only accepts the exact files of the build, so a server must not change them, for example by adding something to the page. Otherwise the app still works, but only with a connection.

Browsers keep the saved patches for each domain. Before the app moves to another one, export them there with "Export all", and import them at the new address.
