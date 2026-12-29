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

  test('gets the same lists as from functions in the patch', () => {
    const lib = 'export const SQUARES = makeList(4, fn(i) => i * i);\nexport fn reverse(list) => makeList(list.length, fn(i) => list[list.length - 1 - i]);'
    const use = 'const list = reverse(reverse(reverse(SQUARES))); out[0] = list[0] + list[1] * 100; out[1] = list[in[0] * 9];'
    const code = `const { SQUARES, reverse } = useLib('Lists'); ${use}`
    const { patch, diagnostics } = compile(code, new Map([['Lists', lib]]))
    expect(describeDiagnostics(code, diagnostics)).toEqual([])
    const outputs = startPatch(patch!).play()
    expect(outputs[0]![0]).toBe(409)
    expect(outputs).toEqual(play(`${lib.replaceAll('export ', '')} ${use}`))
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
    'error 1:41 [getFactor] "getFactor" is private in this lib. Write "export" in front of it there to use it here',
    'error 1:58 [nyquist] "nyquist" is private in this lib. Write "export" in front of it there to use it here',
  ]],
  ["const { nyquist } = useLib('Filters'); out[0] = nyquist;", ['error 1:9 [nyquist] "nyquist" is private in this lib. Write "export" in front of it there to use it here']],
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
    ['export const a = in.signal;', `error 1:18 [in.signal] A lib has no inputs. Pass the value to a function as an argument instead`],
    ['out[0] = 1;', 'error 1:1 [out[0]] A lib has no outputs. Return the value from a function instead'],
    ['cv.a = 1;', 'error 1:1 [cv.a] A lib has no outputs. Return the value from a function instead'],
    ['out.a = 1;', 'error 1:1 [out.a] A lib has no outputs. Return the value from a function instead'],
    ['const p = createParam(0, 1, 0); export fn f() { return p; }', `error 1:11 [createParam(0, 1, 0)] ${noParams}`],
    ['const p = createParamTable(8, 0, 1, 0);', `error 1:11 [createParamTable(8, 0, 1, 0)] ${noParams}`],
    ['const v = createScope();', 'error 1:11 [createScope()] A lib has no scopes. Pass one in as an argument instead'],
    ['export fn f() { const v = createScope(); }', 'error 1:27 [createScope()] A lib has no scopes. Pass one in as an argument instead'],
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
    ['export const a = makeList(2, fn(i) => noise());', `error 1:18 [makeList(2, fn(i) => noise())] ${hiddenMemory}`],
    ['fn f() { const t = createTable([1, 2]); return t.read(0); } export const a = 1 + f();', `error 1:78 [1 + f()] ${hiddenMemory}`],
    ['export const a = 1; a = 2;', `error 1:21 [a = 2;] ${noStatement}`],
    ['if (samplerate > 5) { }', `error 1:5 [samplerate > 5] ${noStatement}`],
    ['for (let i = 0; i < 2; i++) { }', `error 1:1 [for (let i = 0; i < 2; i++)] ${noStatement}`],
    // Goes by the functions of the lib.
    ['fn a(x) { return b(x); } fn b(x) { return a(x); }', 'error 1:18 [b(x)] "a" cannot call "b", because "b" calls "a", and a function cannot call itself, not even through others'],
  ])('cannot be %j', (source, expected) => {
    expect(checkLib(source)).toEqual([expected])
  })
})

test.each([
  ['export { a };', 'error 1:8 [{] Expected "fn" or "const", found "{"'],
  ['export', 'error 1:7 [] Expected "fn" or "const", found the end of the code'],
  ['fn f() { export const a = 1; return a; }', 'error 1:10 [export] "export" cannot stand inside of a function, a loop, an "if" or an "oversample"'],
  ['if (samplerate) export const a = 1;', 'error 1:16 [] This "if" has nothing to do. A statement or a block in braces has to follow'],
  // Goes on with the next one.
  ['const a = ;\nexport const b = 1;', 'error 1:11 [;] Expected a value, found ";"'],
  ['fn f(x) { return x;\nexport fn g(x) { return x; }', 'error 1:20 [] The body of "f" has no "}" at its end'],
])('reports a wrong export: %j', (source, expected) => {
  expect(checkLib(source)).toEqual([expected])
})

describe('a lib that uses other libs', () => {
  const dark = "const { lowpass } = useLib('Filters'); const filters = useLib('Filters'); export fn dark(x) => lowpass(filters.highpass(x, filters.ROOT), filters.high);"
  const checkOpen = (name: string, all: Record<string, string>) =>
    describeDiagnostics(all[name]!, diagnoseLib(all[name]!, { name, libs: new Map([...libs, ...Object.entries(all)]) }))
  /** The errors of a patch that uses one of the libs. */
  const checkUse = (name: string, all: Record<string, string>) => check(`const l = useLib('${name}');`, all)
  const getMessage = (diagnostics: string[]) => {
    expect(diagnostics).toHaveLength(1)
    return diagnostics[0]!.replace(/^.*?\] /, '')
  }

  test('computes the same as with all of the functions in the patch', () => {
    const { patch, diagnostics } = compile("const { dark } = useLib('Dark'); out[0] = dark(in[0]); out[1] = dark(dark(in[1]));", new Map([...libs, ['Dark', dark]]))
    expect(diagnostics).toEqual([])
    const own = `${inPatch} fn dark(x) => lowpass(highpass(x, ROOT), high); out[0] = dark(in[0]); out[1] = dark(dark(in[1]));`
    const outputs = startPatch(patch!).play()
    expect(outputs).toEqual(startPatch(compile(own).patch!).play())
    expect(outputs[0]!.some((value) => value !== 0)).toBe(true)
  })

  test('can go through several, which can share one', () => {
    const all = {
      Base: 'export const one = samplerate / samplerate; export fn twice(x) => x * 2;',
      Left: "const base = useLib('Base'); export fn left(x) => base.twice(x) + base.one;",
      Right: "const { twice, one } = useLib('Base'); export fn right(x) => twice(twice(x)) + one;",
      Top: "const { left } = useLib('Left'); const { right } = useLib('Right'); export fn both(x) => left(x) + right(x);",
    }
    const source = "const { both } = useLib('Top'); const base = useLib('Base'); out[0] = both(3) + base.one;"
    expect(check(source, all)).toEqual([])
    const { patch } = compile(source, new Map(Object.entries(all)))
    expect(startPatch(patch!).play()[0]![0]).toBe(21)
    for (const name of Object.keys(all)) expect(checkOpen(name, all)).toEqual([])
  })

  test('shares no names with it, and warns about what it does not use when it is open', () => {
    const all = { Outer: "const nyquist = 2; const filters = useLib('Filters'); export fn lowpass(x) => filters.lowpass(x, 100) * nyquist;", Unused: "const f = useLib('Filters');" }
    expect(checkOpen('Outer', all)).toEqual([])
    expect(checkOpen('Unused', all)).toEqual(['warning 1:7 [f] "f" is never read'])
    expect(check("const { lowpass } = useLib('Outer'); out[0] = lowpass(in[0]);", all)).toEqual([])
  })

  test.each([
    ["fn f() { const { ROOT } = useLib('Filters'); return ROOT; } export const a = f();", 'error 1:27 [useLib(\'Filters\')] A function cannot use "useLib". Write "const filters = useLib(\'Filters\');" above the function, which can then use it'],
    ["export fn f() { for (let i = 0; i < 2; i++) { const f = useLib('Filters'); } return 1; }", 'error 1:57 [useLib(\'Filters\')] A function cannot use "useLib". Write "const filters = useLib(\'Filters\');" above the function, which can then use it'],
    ["if (samplerate > 5) { const f = useLib('Filters'); }", 'error 1:5 [samplerate > 5] A lib only consists of "fn" and "const". Put this into a function instead'],
    ["export const a = useLib('Filters').ROOT;", 'error 1:18 [useLib(\'Filters\')] "useLib" has to be the whole value of a declaration, as in "const filters = useLib(\'Filters\');"'],
    ["let f = useLib('Filters');", 'error 1:5 [f] A lib has no "let" variables. Declare it with const, or inside of a function'],
    ["const f = useLib('Filtres');", 'error 1:11 [useLib(\'Filtres\')] There is no lib "Filtres" in the Libs tab'],
    ["const f = useLib('Filters'); export const a = f.nyquist;", 'error 1:49 [nyquist] "nyquist" is private in this lib. Write "export" in front of it there to use it here'],
  ])('reports %j', (source, expected) => {
    expect(checkOpen('Open', { Open: source })).toEqual([expected])
  })

  describe('keeps them private', () => {
    const use = "const f = useLib('Filters');"
    test.each([
      ["export const f = useLib('Filters');", "useLib('Filters')"],
      ["export const { lowpass, ROOT } = useLib('Filters');", "useLib('Filters')"],
      [`${use} export const g = f;`, 'f'],
      [`${use} export const { low } = f;`, 'f'],
      [`${use} export const low = f.lowpass;`, 'f.lowpass'],
      [`${use} const { lowpass } = f; export const low = lowpass;`, 'lowpass'],
      [`${use} export const o = { f };`, '{ f }'],
      [`${use} export const o = [1, { g: f }][1];`, '[1, { g: f }][1]'],
    ])('so %j is an error', (source, place) => {
      expect(checkOpen('Open', { Open: source })).toEqual([
        expect.stringContaining(`[${place}] A lib cannot export what it gets from another lib. Export a function or a constant of its own that uses it instead`),
      ])
    })

    test.each([
      [`${use} export fn low(x) => f.lowpass(x, 100);`],
      [`${use} export const low = fn(x) => f.lowpass(x, 100);`],
      [`${use} export const TOP = f.ROOT;`],
      [`${use} const { ROOT } = f; export const o = { root: ROOT, shape: f.lowpass };`],
    ])('but %j is right', (source) => {
      expect(checkOpen('Open', { Open: source })).toEqual([])
    })

    test('and tells the patch nothing about them', () => {
      const all = { Open: `${use} const { lowpass } = f; const own = 1; export fn low(x) => lowpass(x, 9) * own;` }
      expect(check("const { lowpass } = useLib('Open'); out[0] = lowpass(1, 2);", all)).toEqual([
        'error 1:9 [lowpass] "useLib(...)" has no member "lowpass". It has "low"',
      ])
      expect(check("const { own } = useLib('Open'); out[0] = own;", all)[0]).toContain('"own" is private in this lib')
    })
  })

  test('reports an error in one of them with the way there, at the "useLib" of the patch', () => {
    const all = {
      C: 'export const a = 1;\n\nexport const b = x;',
      B: "\nconst { a } = useLib('C'); export const b = a;",
      A: "const { b } = useLib('B'); export const c = b;",
    }
    const problem = 'has an error in line 3: Unknown name "x"'
    expect(check("const { c } = useLib('A'); const { b } = useLib('B'); out[0] = b + c;", all)).toEqual([
      `error 1:15 [useLib('A')] The lib "A" uses "B", which uses "C", which ${problem}`,
      `error 1:42 [useLib('B')] The lib "B" uses "C", which ${problem}`,
    ])
    expect(checkOpen('A', all)).toEqual([`error 1:15 [useLib('B')] The lib "B" uses "C", which ${problem}`])
    expect(checkOpen('B', all)).toEqual([`error 2:15 [useLib('C')] The lib "C" ${problem}`])
    // One that is missing is an error of the lib that asks for it.
    expect(getMessage(checkUse('D', { D: "const m = useLib('Gone');" }))).toBe('The lib "D" has an error in line 1: There is no lib "Gone" in the Libs tab')
  })

  test('reports hidden memory in one of them only there', () => {
    const all = { A: "const { n } = useLib('N'); export const a = n;", N: 'export const n = noise();' }
    expect(checkOpen('A', all)).toEqual([expect.stringContaining('The lib "N" has an error in line 1: A lib has no memory')])
  })

  describe('cannot be used in a circle', () => {
    const uses = (name: string) => `const l = useLib('${name}'); export fn f(x) => l.f(x);`
    const circle = { A: uses('B'), B: uses('C'), C: uses('A'), Outside: uses('A') }
    const start = 'cannot be used, because libs cannot use each other in a circle'

    test('which names the whole path in a patch', () => {
      expect(getMessage(checkUse('A', circle))).toBe(`The lib "A" ${start}: "A" uses "B", "B" uses "C", and "C" uses "A"`)
      expect(getMessage(checkUse('Outside', circle))).toBe(`The lib "Outside" uses "A", which ${start}: "A" uses "B", "B" uses "C", and "C" uses "A"`)
    })

    test('for each of them that the patch uses', () => {
      const messages = check("const a = useLib('A'); const c = useLib('C');", circle)
      expect(messages).toHaveLength(2)
      expect(messages[1]).toEndWith(`The lib "C" ${start}: "C" uses "A", "A" uses "B", and "B" uses "C"`)
    })

    test('nor through the lib that is open', () => {
      expect(getMessage(checkOpen('B', circle))).toBe(`The lib "C" ${start}: "C" uses "A", "A" uses "B", and "B" uses "C"`)
      expect(getMessage(checkOpen('Outside', circle))).toBe(`The lib "A" ${start}: "A" uses "B", "B" uses "C", and "C" uses "A"`)
    })

    test('nor by itself', () => {
      const all = { Self: uses('Self') }
      expect(getMessage(checkOpen('Self', all))).toBe('The lib "Self" cannot be used, because it uses itself')
      expect(getMessage(checkUse('Self', all))).toBe('The lib "Self" cannot be used, because it uses itself')
    })
  })

  describe('if it is a standard one', () => {
    const standardLibs = new Map([['std_a', "const { b } = useLib('std_b'); export const a = b * 10;"], ['std_b', 'export const b = 1;']])
    const own = new Map([...standardLibs, ['std_b', 'export const b = 2;'], ['Mine', "const { a } = useLib('std_a'); const { b } = useLib('std_b'); export const sum = a + b;"]])
    const playFirst = (source: string) => {
      const { patch, diagnostics } = compile(source, own, { standardLibs })
      expect(diagnostics).toEqual([])
      return startPatch(patch!).play()[0]![0]
    }

    test('only gets standard ones, while patches and other libs get those of the user first', () => {
      expect(playFirst("const { a } = useLib('std_a'); out[0] = a;")).toBe(10)
      expect(playFirst("const { b } = useLib('std_b'); out[0] = b;")).toBe(2)
      expect(playFirst("const { sum } = useLib('Mine'); out[0] = sum;")).toBe(12)
    })

    test('does not see a lib of the user, also while it is open', () => {
      const source = "const m = useLib('Mine'); export fn f() => m.sum;"
      const standard = new Map([['std_c', source]])
      const options = { libs: new Map([...own, ...standard]), standardLibs: standard }
      expect(describeDiagnostics(source, diagnoseLib(source, { name: 'std_c', ...options }))).toEqual([
        'error 1:11 [useLib(\'Mine\')] There is no lib "Mine" in the Libs tab',
      ])
      expect(diagnoseLib(source, { name: 'Copy', ...options, standardLibs })).toEqual([])
    })

    test('is no circle with a lib of the user that has the name of one that it uses', () => {
      const source = "const { a } = useLib('std_a'); export const b = a + 1;"
      const libs = new Map([...standardLibs, ['std_b', source]])
      expect(diagnoseLib(source, { name: 'std_b', libs, standardLibs })).toEqual([])
      const { patch } = compile("const { b } = useLib('std_b'); out[0] = b;", libs, { standardLibs })
      expect(startPatch(patch!).play()[0]![0]).toBe(11)
    })
  })
})

describe('checking the functions of a lib', () => {
  /** Each one after the first calls the one before twice, so that the last one contains the first 2 ** count times. */
  const doubling = (count: number) =>
    ['fn f0(x) => x;', ...Array.from({ length: count }, (_, i) => `fn f${i + 1}(x) => f${i}(x) + f${i}(x);`)].join('\n')
  const large = `${doubling(12)}\nexport fn small(x) => x * 2;\nexport fn big(x) => f12(x);`

  test('takes no space from the patch', () => {
    const libs = { A: large, B: `${large}\n`, C: `${large}\n\n` }
    const uses = Object.keys(libs).map((name) => `const ${name.toLowerCase()} = useLib('${name}');`).join(' ')
    expect(check(`${uses} out[0] = a.small(1) + b.small(1) + c.big(1);`, libs)).toEqual([])
  })

  test('leaves the limit for what is called', () => {
    const calls = Array.from({ length: 20 }, () => 'big(in[0])').join(' + ')
    expect(check(`const { big } = useLib('A'); out[0] = ${calls};`, { A: large })).toEqual([expect.stringContaining('The patch gets too large with this call')])
  })

  test('has a limit too', () => {
    const before = performance.now()
    expect(checkLib(doubling(40))).toEqual([expect.stringContaining('The patch gets too large with this call')])
    expect(performance.now() - before).toBeLessThan(2000)
  })
})
