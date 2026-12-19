# yxz1

A browser-based environment for prototyping audio DSP algorithms. Code written in a small C-like language is compiled to WebAssembly and runs in realtime in an AudioWorklet.

[The language](docs/language.md) describes what the compiler supports so far.

## Development

Requires [Bun](https://bun.sh).

```
bun install
bun run dev
```

`bun run test`, `bun run typecheck` and `bun run build` run the tests, the type check and the production build.
