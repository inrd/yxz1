import { describe, expect, test } from 'bun:test'
import { compile, diagnoseLib } from './compile'
import { describeDiagnostics, startPatch } from './test-utils'

const filters = `const nyquist = samplerate / 2;
export const ROOT = 55;
export const { low, high } = { low: 200, high: nyquist * 0.5 };

fn getFactor(hz) {
  return 1 - exp(-hzToRadians(min(hz, nyquist)));
}

export fn lowpass(x, hz) {
  const last = createZbuf();
  const y = lerp(last.read(), x, getFactor(hz));
  last.write(y);
  return y;
}

export const highpass = fn(x, hz) => x - lowpass(x, hz);
export fn split(x, { hz = low }) {
  const step = fn(y) => lowpass(y, hz);
  return { low: step(step(x)), high: x };
}
`

/** The same without \`export\`, to stand in a patch. */
const inPatch = filters.replaceAll('export ', '')

const libs = new Map([
  ['Filters', filters],
  ['My sounds', 'fn hiss() => noise() * 0.1;\nexport fn wind(hz) => hiss() * hz;'],
])

const check = (source: string, others: Record<string, string> = {}) =>
  describeDiagnostics(source, compile(source, new Map([...libs, ...Object.entries(others)])).diagnostics)
const checkLib = (source: string) => describeDiagnostics(source, diagnoseLib(source))

/** The bytes of a patch that compiles without any warning. */
function getBytes(source: string): Uint8Array {
  const { patch, diagnostics } = compile(source, libs)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  return patch!.bytes
}

const play = (source: string) => startPatch(compile(source, libs).patch!).play()

describe('a patch that uses a lib', () => {
  test.each([
    ['out[0] = filters.lowpass(in[0], 800);', 'out[0] = lowpass(in[0], 800);'],
    ['out[0] = filters.highpass(in[0], filters.ROOT) * filters.high;', 'out[0] = highpass(in[0], ROOT) * high;'],
    ['out[0] = filters.split(in[0], {}).low; out[1] = filters.split(in[1], { hz: 90 }).low;', 'out[0] = split(in[0], {}).low; out[1] = split(in[1], { hz: 90 }).low;'],
  ])('computes the same as with the functions in the patch: %s', (use, own) => {
    const outputs = play(`const filters = useLib('Filters'); ${use}`)
    expect(outputs).toEqual(startPatch(compile(inPatch + own).patch!).play())
    expect(outputs[0]!.some((value) => value !== 0)).toBe(true)
  })

  test('can take it apart', () => {
    const start = "const filters = useLib('Filters');"
    expect(getBytes("const { lowpass, ROOT } = useLib('Filters'); out[0] = lowpass(in[0], ROOT);")).toEqual(
      getBytes(`${start} out[0] = filters.lowpass(in[0], filters.ROOT);`),
    )
    expect(getBytes(`${start} const { lowpass, ROOT } = filters; out[0] = lowpass(in[0], ROOT);`)).toEqual(
      getBytes(`${start} out[0] = filters.lowpass(in[0], filters.ROOT);`),
    )
  })

  test('has memory of its own for each call', () => {
    const start = "const { lowpass } = useLib('Filters');"
    expect(play(`${start} out[0] = lowpass(in[0], 300); out[1] = lowpass(in[1], 900);`)).toEqual([
      ...play(`${start} out[0] = lowpass(in[0], 300);`),
      play(`${start} out[1] = lowpass(in[1], 900);`)[1]!,
    ])
  })

  test('can use several, the same one twice, and in its own functions, loops and branches', () => {
    getBytes(`const filters = useLib('Filters');
      const { split } = useLib("Filters");
      const sounds = useLib('My sounds');
      const lowpass = filters.lowpass;
      fn apply(f, x) => f(x, 300);
      fn soften(x) { return apply(filters.lowpass, x); }
      let sum = soften(in[0]) + lowpass(in[0], 90);
      for (let i = 0; i < 2; i++) sum += split(in[i], {}).low;
      if (in[0] > 0.5) sum += sounds.wind(1);
      out[0] = sum;`)
  })

  test('shares no names with it', () => {
    getBytes("const nyquist = 3; fn lowpass(x) { return x * nyquist; } const filters = useLib('Filters'); out[0] = filters.lowpass(lowpass(in[0]), 100);")
  })

  test('keeps the seeds of its own noise, and gets other ones for each call', () => {
    const own = 'const a = noise(); out[0] = a;'
    const [alone] = play(own)
    // The constant "a" of the lib calls a function under the same name.
    const lib = 'fn one() => 1; export const a = one(); export fn hiss() => noise();'
    const { patch } = compile(`const sounds = useLib('Sounds'); ${own} out[1] = sounds.hiss() * sounds.a; out[2] = sounds.hiss();`, new Map([['Sounds', lib]]))
    const [first, second, third] = startPatch(patch!).play()
    expect(first).toEqual(alone!)
    expect(second).not.toEqual(first!)
    expect(second).not.toEqual(third!)
  })

  test('can be compared with one that has other names around its noise', () => {
    const [a, b] = ['const a = noise(); out[0] = a;', 'const b = noise(); out[0] = b;']
    expect(compile(a).patch!.bytes).not.toEqual(compile(b).patch!.bytes)
    const options = { hasEqualSeeds: true }
    expect(compile(a, libs, options).patch!.bytes).toEqual(compile(b, libs, options).patch!.bytes)
  })

  test('gets no warnings about it', () => {
    expect(check("const { a } = useLib('Unused'); out[0] = a;", { Unused: 'const b = 1; fn f(x) { for (let i = 0; i < 2; i++) { let y = 1; } return 2; } export const a = 1;' })).toEqual([])
  })
})

test.each([
  // Which lib
  ["const f = useLib('Filtres'); out[0] = f.x;", ["error 1:11 [useLib('Filtres')] There is no lib \"Filtres\" in the Libs tab"]],
  ["const n = 'Filters'; const f = useLib(n);", ['error 1:32 [useLib(n)] "useLib" takes the name of a lib in quotes, as in "const filters = useLib(\'Filters\');"']],
  ['const f = useLib();', ['error 1:11 [useLib()] "useLib" takes the name of a lib in quotes, as in "const filters = useLib(\'Filters\');"']],
  ["const f = useLib('Filters', 1);", ['error 1:11 [useLib(\'Filters\', 1)] "useLib" takes the name of a lib in quotes, as in "const filters = useLib(\'Filters\');"']],
  // Where it stands
  ["out[0] = useLib('Filters').ROOT;", ['error 1:10 [useLib(\'Filters\')] "useLib" has to be the whole value of a declaration, as in "const filters = useLib(\'Filters\');"']],
  ["let f = useLib('Filters');", ['error 1:9 [useLib(\'Filters\')] "f" is declared with let, so it cannot be an object, which never changes. Use const instead']],
  ["fn f() { const { ROOT } = useLib('Filters'); return ROOT; } out[0] = f();", ['error 1:27 [useLib(\'Filters\')] A function cannot use "useLib". Write "const filters = useLib(\'Filters\');" above the function, which can then use it']],
  ["for (let i = 0; i < 2; i++) { const f = useLib('Filters'); }", ['error 1:41 [useLib(\'Filters\')] A loop cannot use "useLib". Write "const filters = useLib(\'Filters\');" above the loop, which can then use it']],
  ["if (in[0]) { const f = useLib('Filters'); }", ['error 1:24 [useLib(\'Filters\')] A branch of an "if" cannot use "useLib". Write "const filters = useLib(\'Filters\');" above the "if", which can then use it']],
  // What it gives
  ["const f = useLib('Filters'); out[0] = f.getFactor(1) + f.nyquist;", [
    'error 1:41 [getFactor] "getFactor" is private in this lib. Write "export" in front of it there to use it in a patch',
    'error 1:58 [nyquist] "nyquist" is private in this lib. Write "export" in front of it there to use it in a patch',
  ]],
  ["const { nyquist } = useLib('Filters'); out[0] = nyquist;", ['error 1:9 [nyquist] "nyquist" is private in this lib. Write "export" in front of it there to use it in a patch']],
  ["const { wnd } = useLib('My sounds'); out[0] = wnd(1);", ['error 1:9 [wnd] "useLib(...)" has no member "wnd". It has "wind"']],
  ["const f = useLib('Filters');", ['warning 1:7 [f] "f" is never read']],
  // Calls
  ["const f = useLib('Filters');\nout[0] = f.lowpass(in[0], 'a');", ['error 2:10 [f.lowpass(in[0], \'a\')] This call does not fit "getFactor". "hz" is a symbol, not a number. It can be compared, as in "hz == \'a\'"']],
  // Exports
  ['export const a = 1;\nout[0] = a;', ['error 1:1 [export] Only a lib can export something, and libs are written in the Libs tab']],
])('reports the right errors for the patch %j', (source, expected) => {
  expect(check(source)).toEqual(expected)
})

test.each([
  ['fn f() { return 1; }\n\nexport fn g() { return f() * x; }', '3: Unknown name "x"'],
  ['export fn g(x) {\n  return x +;\n}', '2: Expected a value, found ";"'],
  ['\nconst a = 2 % 3;', '2: There is no "%". Write "wrap(a, 0, b)" instead'],
])('reports an error in a lib where the patch uses it: %j', (lib, problem) => {
  const message = `The lib "Broken" has an error in line ${problem}`
  // In the patch, nothing else that depends on the lib is reported.
  expect(check("const { g } = useLib('Broken'); const b = useLib('Broken'); out[0] = g(1) + b.g(2);", { Broken: lib })).toEqual([
    `error 1:15 [useLib('Broken')] ${message}`,
    `error 1:43 [useLib('Broken')] ${message}`,
  ])
})

describe('a lib by itself', () => {
  test('has nothing to complain about if it is right', () => {
    for (const lib of libs.values()) expect(checkLib(lib)).toEqual([])
    expect(checkLib('')).toEqual([])
  })

  test('has warnings about what is neither used nor exported', () => {
    expect(checkLib('const a = 1; fn f() { return 1; } export fn g(x) { const y = 1; return 2; } export const b = 1;')).toEqual([
      'warning 1:7 [a] "a" is never read',
      'warning 1:17 [f] "f" is never called',
      'warning 1:47 [x] "x" is never read',
      'warning 1:58 [y] "y" is never read',
    ])
  })

  const memory = (creator: string) =>
    `A lib has no memory of its own. Put "${creator}" into a function, where each call creates its own, or pass the memory in as an argument`
  const hiddenMemory = 'A lib has no memory of its own, which this value needs from one sample to the next. Put it into a function instead, where each call has its own'
  const noParams = 'A lib has no params. Pass the value in as an argument instead'
  const noStatement = 'A lib only consists of "fn" and "const". Put this into a function instead'

  test.each([
    ['export const a = in[0];', `error 1:18 [in[0]] A lib has no inputs. Pass the value to a function as an argument instead`],
    ['out[0] = 1;', 'error 1:1 [out[0]] A lib has no outputs. Return the value from a function instead'],
    ['const p = createParam(0, 1, 0); export fn f() { return p; }', `error 1:11 [createParam(0, 1, 0)] ${noParams}`],
    ['const p = createParamTable(8, 0, 1, 0);', `error 1:11 [createParamTable(8, 0, 1, 0)] ${noParams}`],
    ['const p = createButton();', `error 1:11 [createButton()] ${noParams}`],
    ['export fn f() { const p = createParam(0, 1, 0); return p; }', `error 1:27 [createParam(0, 1, 0)] ${noParams}`],
    ['let a = 1; export fn f() { return a; }', 'error 1:5 [a] A lib has no "let" variables. Declare it with const, or inside of a function'],
    ['export let a = 1;', 'error 1:8 [let] A "let" variable cannot be exported. Use const instead'],
    ['const z = createZbuf(); export fn f() { return z.read(); }', `error 1:11 [createZbuf()] ${memory('createZbuf')}`],
    ['let z = createZbuf();', `error 1:5 [z] ${memory('createZbuf')}`],
    ['const d = createDelay(9);', `error 1:11 [createDelay(9)] ${memory('createDelay')}`],
    ['const t = createTimer();', `error 1:11 [createTimer()] ${memory('createTimer')}`],
    ['const t = createTable([1]);', `error 1:11 [createTable([1])] ${memory('createTable')}`],
    ['export const a = noise();', `error 1:18 [noise()] ${hiddenMemory}`],
    ['fn f() { const t = createTable([1, 2]); return t.read(0); } export const a = 1 + f();', `error 1:78 [1 + f()] ${hiddenMemory}`],
    ['export const a = 1; a = 2;', `error 1:21 [a = 2;] ${noStatement}`],
    ['if (samplerate > 5) { }', `error 1:5 [samplerate > 5] ${noStatement}`],
    ['for (let i = 0; i < 2; i++) { }', `error 1:1 [for (let i = 0; i < 2; i++)] ${noStatement}`],
    ["const f = useLib('Filters');", "error 1:11 [useLib('Filters')] A lib cannot use another lib"],
    ["const { a } = useLib('Filters');", "error 1:15 [useLib('Filters')] A lib cannot use another lib"],
    ["export fn f() { const a = useLib('Filters'); return a.b; }", "error 1:27 [useLib('Filters')] A lib cannot use another lib"],
    // Goes by the functions of the lib.
    ['fn a(x) { return b(x); } fn b(x) { return a(x); }', 'error 1:18 [b(x)] "a" cannot call "b", because "b" calls "a", and a function cannot call itself, not even through others'],
  ])('cannot be %j', (source, expected) => {
    expect(checkLib(source)).toEqual([expected])
  })
})

test.each([
  ['export { a };', 'error 1:8 [{] Expected "fn" or "const", found "{"'],
  ['export', 'error 1:7 [] Expected "fn" or "const", found the end of the code'],
  ['fn f() { export const a = 1; return a; }', 'error 1:10 [export] "export" cannot stand inside of a function, a loop or an "if"'],
  ['if (samplerate) export const a = 1;', 'error 1:16 [] This "if" has nothing to do. A statement or a block in braces has to follow'],
  // Goes on with the next one.
  ['const a = ;\nexport const b = 1;', 'error 1:11 [;] Expected a value, found ";"'],
  ['fn f(x) { return x;\nexport fn g(x) { return x; }', 'error 1:20 [] The body of "f" has no "}" at its end'],
])('reports a wrong export: %j', (source, expected) => {
  expect(checkLib(source)).toEqual([expected])
})
