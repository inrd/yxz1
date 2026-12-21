<h1><img src="ui/logo.svg" alt="yxz1" width="306" height="60"></h1>

A browser-based environment for prototyping audio DSP algorithms. Code written in a small C-like language is compiled to WebAssembly and runs in realtime in an AudioWorklet.

![The app, with a bassline in the editor, and next to it the index of the docs, the spectrum of the output, four knobs, and rows of sliders for the pitches and accents of the steps](screenshot.png)

The docs explain [the language](docs/language.md) as far as the compiler supports it, collect [recipes](docs/recipes.md) to start from, describe [each name](docs/reference.md) of the language and of the [standard libs](docs/libs.md), and tell how [the app](docs/app.md) works.

## Development

Requires [Bun](https://bun.sh).

```
bun install
bun run dev
```

`bun run test`, `bun run typecheck` and `bun run build` run the tests, the type check and the production build.
