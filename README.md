<h1><img src="ui/logo.svg" alt="yxz1" width="306" height="60"></h1>

A browser-based environment for prototyping audio DSP algorithms. Code written in a small C-like language is compiled to WebAssembly and runs in realtime in an AudioWorklet.

![The app, with a lowpass filter in the editor, a knob for its cutoff and the guide next to it](screenshot.png)

[The guide](docs/guide.md) explains the language as far as the compiler supports it, and [the reference](docs/reference.md) describes each of its names.

## Development

Requires [Bun](https://bun.sh).

```
bun install
bun run dev
```

`bun run test`, `bun run typecheck` and `bun run build` run the tests, the type check and the production build.
