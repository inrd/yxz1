# yxz1

A browser-based environment for prototyping audio DSP algorithms. A small C-like language is compiled to WebAssembly on each edit and runs in realtime in an AudioWorklet. The same source is meant to be compiled to C/C++ for use in native plugins.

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
- `bun run build`: production build in `dist/`, which `bun run preview` serves
- `bun run typecheck`

## Layout

- `compiler/`: lexer, parser, checker, IR and backends. No DOM or Web Audio, so it can be tested headlessly.
- `runtime/`: math approximations and shared ABI definitions.
- `engine/`: AudioWorklet processor, module host, routing, ring buffers.
- `ui/`: editor, scopes, sample library, patch manager.

`compiler/` and `engine/` must not depend on `ui/`.

## Audio engine

- All DSP runs in WebAssembly, never in JS on the audio thread.
- Avoid allocating in the worklet's `process` callback, since garbage collection causes dropouts.
- The main thread compiles the module and posts it to the worklet, which instantiates it and swaps it in with a short crossfade (about 20 ms).
- Visualizers read the signal from ring buffers in a `SharedArrayBuffer`, on `requestAnimationFrame`.

Every compiled patch exports the same interface:

```
init(sampleRate)
process(inPtr, outPtr, n)
setParam(id, value)
reset()
```

## Numeric model

- Values and state are `f64`. Indices and counters are `i32`, inferred by the compiler.
- The sample type goes through an IR alias (`sample`) so each backend can choose its own.
- Audio files are stored as `f32` and converted on read. Audio I/O is converted once per block.
- `zbuf` is the language's one-sample delay. Its writes flush tiny values to zero by default, because WebAssembly cannot disable denormals in hardware.
- Math functions such as `sin`, `exp` and `tanh` come from `runtime/`, not from JS `Math`, so every backend gives the same result.
- WebAssembly output is the reference for testing other backends. Compile C with `-ffp-contract=off` for bit-exact comparison.

## Compiler

- Backends consume the IR only, never the syntax tree.
- The editor shows the compiler's own diagnostics. Do not add a second parser for linting.

## Cross-origin isolation

`SharedArrayBuffer` requires these headers in development and production:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Bundle or self-host every asset: no CDN scripts or fonts. `crossOriginIsolated` is `true` in the console when the headers work.
