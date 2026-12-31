import { describe, expect, test } from 'bun:test'
import { compile, diagnoseLib, isSamePatch } from '../compiler/compile'
import { describeDiagnostics, startPatch } from '../compiler/test-utils'
import { standardLibs } from '../libs'
import { inlineLibs } from './inline-libs'
import { readExports } from './lib-exports'
import { exportPatch, importFile } from './patch-files'

type Contents = Record<string, string>

const osc = `// Free to use.

const top = 0.5; // half
const unused = samplerate / 3;

// ----

// From 0 to 1.
export fn phasor(hz) {
  const state = createZbuf();
  const phase = state.read();
  state.write(fract(phase + hzToPhase(hz)));
  return phase;
}

// A wave,
// from phasor.
export fn sine(hz) => sin(2 * pi * phasor(hz)) * top; // quiet
export const A4 = 440;
`

const none = new Map<string, string>()

function compileRight(code: string, libs: Contents = {}) {
  const { patch, diagnostics } = compile(code, new Map([...standardLibs, ...Object.entries(libs)]))
  expect(describeDiagnostics(code, diagnostics.filter(({ severity }) => severity === 'error'))).toEqual([])
  return patch!
}

/** Inlines the libs, which has to work. */
function inline(code: string, libs: Contents): string {
  const result = inlineLibs(code, new Map(Object.entries(libs)), standardLibs)
  expect(result.problem).toBeNull()
  return result.code
}

/** The same, and also checks that the patch compiles to the same module as before. */
function inlineSame(code: string, libs: Contents): string {
  const inlined = inline(code, libs)
  expect(isSamePatch(compileRight(inlined), compileRight(code, libs))).toBe(true)
  return inlined
}

describe('the code of a lib', () => {
  test('stands where the patch uses it, as far as it is needed', () => {
    expect(inline("const gain = 0.5;\nconst osc = useLib('My osc'); // mine\n\nout[0] = osc.sine(osc.A4) * gain;\n", { 'My osc': osc })).toBe(
      `const gain = 0.5;
// From the lib "My osc": sine, A4

// Free to use.

const osc_top = 0.5; // half

// From 0 to 1.
fn osc_phasor(hz) {
  const state = createZbuf();
  const phase = state.read();
  state.write(fract(phase + hzToPhase(hz)));
  return phase;
}

// A wave,
// from phasor.
fn osc_sine(hz) => sin(2 * pi * osc_phasor(hz)) * osc_top; // quiet
const osc_A4 = 440;

const osc = { sine: osc_sine, A4: osc_A4 }; // mine
// End of the lib "My osc"

out[0] = osc.sine(osc.A4) * gain;
`,
    )
  })

  test('keeps the names that the patch takes out of it', () => {
    const lib = 'const half = 0.5;\nfn scale(x) => x * half;\nexport fn soft(x) => scale(tanh(x));\nexport fn loud(x) => soft(x) * 4;'
    expect(inlineSame("const { loud } = useLib('My tools');\nout[0] = loud(in[0]);", { 'My tools': lib })).toBe(
      `// From the lib "My tools": loud
const myTools_half = 0.5;
fn myTools_scale(x) => x * myTools_half;
fn myTools_soft(x) => myTools_scale(tanh(x));
fn loud(x) => myTools_soft(x) * 4;
// End of the lib "My tools"
out[0] = loud(in[0]);`,
    )
  })

  test('keeps the lists that it makes', () => {
    const lib = 'const half = 0.5;\nexport fn scale(list) => makeList(list.length, fn(i) => list[i] * half + noise());'
    expect(inlineSame("const { scale } = useLib('Lists');\nout[0] = scale(scale([1, 2]))[1];", { Lists: lib })).toBe(
      `// From the lib "Lists": scale
const lists_half = 0.5;
fn scale(list) => makeList(list.length, fn(i) => list[i] * lists_half + noise());
// End of the lib "Lists"
out[0] = scale(scale([1, 2]))[1];`,
    )
  })

  test('is there once, however often the patch uses the lib', () => {
    const code = `const { a } = useLib('A');
const lib = useLib('A');
const { b } = useLib("A"); // the other
const again = useLib('A');
out[0] = a(1) + b + lib.a(2) + again.c;`
    expect(inlineSame(code, { A: 'fn next(x) => x + 1;\nexport fn a(x) => next(x);\nexport const b = 2;\nexport const c = 3;' })).toBe(
      `// From the lib "A": a, b, c
fn a_next(x) => x + 1;
fn a(x) => a_next(x);
const b = 2;
const a_c = 3;
// End of the lib "A"
const lib = { a };
// the other
// From the lib "A" above: b
const again = { c: a_c };
out[0] = a(1) + b + lib.a(2) + again.c;`,
    )
  })

  test('comes from several libs, and not from the standard ones', () => {
    const code = "const a = useLib('A'); const b = useLib('B'); const filters = useLib('std_filters'); out[0] = filters.lpf1(a.x + b.x, 100);"
    const inlined = inlineSame(code, { A: 'const y = 1; export const x = y;', B: 'const y = 2; export const x = y;' })
    expect(inlined).toBe(`// From the lib "A": x
const a_y = 1; const a_x = a_y;

const a = { x: a_x };
// End of the lib "A"

// From the lib "B": x
const b_y = 2; const b_x = b_y;

const b = { x: b_x };
// End of the lib "B"
const filters = useLib('std_filters'); out[0] = filters.lpf1(a.x + b.x, 100);`)
  })

  test('is that of the own lib if a standard one has the same name', () => {
    expect(inlineSame("const { sine } = useLib('std_osc'); out[0] = sine;", { std_osc: 'export const sine = 0.25;' })).not.toContain('useLib')
  })

  test('can use the standard ones', () => {
    const lib = "const { lpf1 } = useLib('std_filters'); const osc = useLib('std_osc'); export fn f(x) => lpf1(x, 90) + osc.sine(2);"
    expect(inlineSame("const { lpf1 } = useLib('std_filters'); const { f } = useLib('L'); out[0] = f(lpf1(in[0], 900));", { L: lib })).toContain(
      "const l_parts = useLib('std_filters'); const l_osc = useLib('std_osc'); fn f(x) => l_parts.lpf1(x, 90) + l_osc.sine(2);",
    )
  })

  test('has long lists of names on several lines', () => {
    const names = Array.from({ length: 12 }, (_, i) => `someLongName${i}`)
    const lib = names.map((name, i) => `export const ${name} = ${i};`).join('\n')
    expect(inlineSame(`const long = useLib('Long'); out[0] = ${names.map((name) => `long.${name}`).join(' + ')};`, { Long: lib })).toContain(
      'const long = {\n  someLongName0: long_someLongName0,\n',
    )
  })

  test('leaves out all if nothing is used', () => {
    expect(inline("const osc = useLib('My osc');\nout[0] = 1;", { 'My osc': osc })).toBe(
      '// From the lib "My osc", of which nothing is used\n\nconst osc = {};\n// End of the lib "My osc"\nout[0] = 1;',
    )
  })

  test('takes the place of a statement on several lines, whose comments stay', () => {
    const code = "const {\n  a, // the first\n  // the second\n  b,\n} = useLib('A'); // all\nconst c = useLib( // why\n  'A');\nlet { d } = useLib('A');\nd += 1;\nout[0] = a + b + c.a + d;"
    const inlined = inlineSame(code, { A: 'export const a = 1;\nexport const b = 2;\nexport const d = 3;' })
    expect(inlined).toStartWith('// the first\n// the second\n// all\n// From the lib "A": a, b, d\nconst a = 1;')
    expect(inlined).toContain('// End of the lib "A"\n// why\nconst c = { a };\nlet { d } = { d: a_d };\nd += 1;')
  })
})

describe('libs that use other libs', () => {
  const filters = `// One pole.

const unused = 1;
fn getFactor(hz) => 1 - exp(-hz / samplerate);

// Takes the highs away.
export fn lowpass(x, hz) {
  const state = createZbuf();
  state.write(state.read() + (x - state.read()) * getFactor(hz));
  return state.read();
}
export fn highpass(x, hz) => x - lowpass(x, hz);
export const never = 3;
`
  const warmth = `const { lowpass, never } = useLib('Filters'); // mine

// Soft.
export fn warm(x) => tanh(lowpass(x, 3000));
export const three = never;
`
  const echo = "const filters = useLib( // why\n  'Filters');\nexport fn echo(x) => filters.highpass(x, 200);\nexport const tools = { low: filters.lowpass };\n"

  /** Counts the comments that start the code of a lib. */
  const countBlocks = (code: string, lib: string) => code.split(`// From the lib "${lib}":`).length - 1

  test('have the code of those in front of their own, as far as it is needed', () => {
    const code = "const w = useLib('Warmth'); // all\nout[0] = w.warm(in[0]);\n"
    expect(inlineSame(code, { Filters: filters.replace(/const unused.*\n/, ''), Warmth: warmth })).toBe(
      `// From the lib "Filters": lowpass

// One pole.

fn filters_getFactor(hz) => 1 - exp(-hz / samplerate);

// Takes the highs away.
fn filters_lowpass(x, hz) {
  const state = createZbuf();
  state.write(state.read() + (x - state.read()) * filters_getFactor(hz));
  return state.read();
}
// End of the lib "Filters"

// From the lib "Warmth": warm

// mine
// From the lib "Filters" above: lowpass

// Soft.
fn w_warm(x) => tanh(filters_lowpass(x, 3000));

const w = { warm: w_warm }; // all
// End of the lib "Warmth"
out[0] = w.warm(in[0]);
`,
    )
  })

  test('get an object if they do not take the other lib apart', () => {
    const inlined = inlineSame("const { echo, tools } = useLib('Echo');\nout[0] = echo(in[0]) + tools.low(in[1], 9);", { Filters: filters, Echo: echo })
    expect(inlined).toContain(`// From the lib "Echo": echo, tools

// why
const echo_filters = { lowpass: filters_lowpass, highpass: filters_highpass };
fn echo(x) => echo_filters.highpass(x, 200);
const tools = { low: echo_filters.lowpass };
// End of the lib "Echo"
`)
  })

  test.each([
    ["const { warm } = useLib('Warmth'); const e = useLib('Echo'); const { lowpass } = useLib('Filters');", 'lowpass'],
    ["const { lowpass } = useLib('Filters'); const e = useLib('Echo'); const { warm } = useLib('Warmth');", 'lowpass'],
    ["const e = useLib('Echo'); const f = useLib('Filters'); const { warm } = useLib('Warmth');", 'f.lowpass'],
  ])('share a lib with each other and the patch, with %s', (uses, lowpass) => {
    const code = `${uses}\nout[0] = warm(in[0]) + e.echo(in[0]) + e.tools.low(in[1], 50) + ${lowpass}(in[1], 90);`
    const libs = { Filters: filters, Warmth: warmth, Echo: echo }
    const inlined = inline(code, libs)
    expect(['Filters', 'Warmth', 'Echo'].map((lib) => countBlocks(inlined, lib))).toEqual([1, 1, 1])
    expect(inlined.indexOf('From the lib "Filters": lowpass, highpass')).toBeLessThan(inlined.search(/From the lib "(Warmth|Echo)":/))
    expect(inlined).not.toMatch(/never|unused|useLib/)
    expect(startPatch(compileRight(inlined)).play()).toEqual(startPatch(compileRight(code, libs)).play())
  })

  test('follow each other over several steps', () => {
    const libs = {
      D: "const { c } = useLib('C'); const a = useLib('A'); export fn d(x) => c(x) + a.a(x);",
      C: "const b = useLib('B'); export fn c(x) => b.b(x) * 3;",
      A: 'const k = 2; export fn a(x) => x * k;',
      B: "const { a } = useLib('A'); export fn b(x) { const list = { a }; return list.a(x) + a(1); }",
    }
    const inlined = inlineSame("const { d } = useLib('D'); out[0] = d(in[0]);", libs)
    expect(inlined.match(/(?<=From the lib ")\w(?=":)/g)).toEqual(['A', 'B', 'C', 'D'])
    expect(inlined).toContain('const list = { a: a_a }; return list.a(x) + a_a(1);')
  })

  test('leave out those that nothing needed uses', () => {
    const lib = "const other = useLib('Other'); const { b } = useLib('More');\nexport fn f(x) => x * 2;\nexport fn g(x) => other.a + b;"
    const inlined = inlineSame("const { f } = useLib('L'); out[0] = f(in[0]);", { L: lib, Other: 'export const a = 1;', More: 'export const b = 1;' })
    expect(inlined).toBe('// From the lib "L": f\nfn f(x) => x * 2;\n// End of the lib "L"\nout[0] = f(in[0]);')
  })

  test('can use the other one in any way', () => {
    const base = 'const o = { p: 2, q: fn(x) => x * 3 }; export const { p, q } = o; export const list = [1, 2]; export fn f(x) => x + p;'
    const lib = "const b = useLib('Base'); const again = b; const { f } = again; const { p, q, list } = useLib('Base'); export const all = { p, q, f, twice: fn(x) => f(f(x)) }; export fn g(list2) { const { q } = b; return q(p) + list[1] + b.list[0] + all.twice(list2); }"
    const code = "const l = useLib('L'); out[0] = l.g(in[0]) + l.all.q(in[1]) + l.all.p;"
    // Also when the statement that becomes a comment is not the first one on its line.
    expect(inlineSame(code, { Base: base, L: lib })).toContain('const l_parts = l_again;\n// From the lib "Base" above: p, q, list\nconst l_all =')
  })

  test('can stand on a line with other statements', () => {
    const lib = "const { b } = useLib('M'); fn half(x) => x / 2; const m = useLib('M'); export fn f(x) => half(x) * b + m.b;"
    expect(inlineSame("const { f } = useLib('L'); out[0] = f(in[0]);", { L: lib, M: 'export const b = 2;' })).toContain(`// From the lib "M" above: b
fn l_half(x) => x / 2; const l_m = { b: m_b }; fn f(x) => l_half(x) * m_b + l_m.b;`)
  })

  test('keep the standard ones as they are, also those that only they use', () => {
    const libs = { Outer: "const { soft } = useLib('Inner'); export fn f(x) => soft(x);", Inner: "const { lpf1 } = useLib('std_filters'); export fn soft(x) => lpf1(x, 90);" }
    const inlined = inlineSame("const { lpf1 } = useLib('std_filters'); const { f } = useLib('Outer'); out[0] = f(lpf1(in[0], 900));", libs)
    expect(inlined).toContain("const inner_parts = useLib('std_filters'); fn inner_soft(x) => inner_parts.lpf1(x, 90);")
  })

  test('get an own one with the name of a standard one, but the standard ones do not', () => {
    const own = { std_osc: "const { base } = useLib('Base'); export const sine = base;", Base: 'export const base = 0.25;' }
    expect(inlineSame("const { f } = useLib('L'); out[0] = f();", { ...own, L: "const { sine } = useLib('std_osc'); export fn f() => sine;" })).not.toContain('useLib')
    const standard = new Map([['std_a', 'export const a = 1;'], ['std_b', "const { a } = useLib('std_a'); export const b = a;"]])
    // One with the same code counts as the standard one.
    const libs = new Map([['std_a', 'export const a = 2;'], ['std_b', standard.get('std_b')!], ['L', "const { a } = useLib('std_a'); const { b } = useLib('std_b'); export const c = a * 10 + b;"]])
    const { code, problem } = inlineLibs("const { c } = useLib('L'); out[0] = c;", libs, standard)
    expect(problem).toBeNull()
    expect(code).toContain("const l_parts = useLib('std_b');")
    expect(startPatch(compile(code, standard).patch!).play()[0]![0]).toBe(21)
  })

  test('have names that are clear of each other', () => {
    const libs = {
      'My lib': "const { a } = useLib('my-lib'); const myLib_a = 1; const k = 2; export fn f(x) { const myLib2_k = 3; return x * a(k) + myLib_a + myLib2_k; }",
      'my-lib': 'const k = 5; export fn a(x) => x * k;',
    }
    const inlined = inlineSame("const { f } = useLib('My lib'); fn g(myLib3_a) => myLib3_a; out[0] = f(in[0]) + g(1);", libs)
    expect(inlined).toContain('const myLib4_k = 5; fn myLib4_a(x) => x * myLib4_k;')
    expect(inlined).toContain('return x * myLib4_a(myLib_k) + myLib_myLib_a + myLib2_k;')
  })

  test('can have the names that the patch takes out of another one', () => {
    const libs = {
      A: 'export fn a(x) => x * 2; export const k = 3;',
      B: "const lib = useLib('A'); fn a(x) => lib.a(x) + 1; const k = 7; export fn b(x) { const lib = 4; return a(x) * k + lib; }",
    }
    inlineSame("const { b } = useLib('B'); const { a, k } = useLib('A'); out[0] = a(in[0]) + b(in[1]) + k;", libs)
  })
})

describe('gives the same patch', () => {
  test.each<[string, string, string]>([
    ['arguments and variables with the name of something in the lib', "const l = useLib('L'); out[0] = l.f(in[0], { g: 2 }) + l.h(in[0]);", `
      const g = 0.5; const k = 0.25; fn x(k) => k * 3;
      export fn f(k, { g = 1, h = k * 2 }) { const x = g + h; let sum = x; if (sum > 0) { const f = 2; sum *= f; } else { sum = g; } return sum + k; }
      export fn h(y) { let z = x(y) + k; for (let k = 0; k < 2; k++) { const g = k; z += g; } for (const g of [1, 2]) z += g; return z * g; }`],
    ['an "oversample" whose variables have the name of something in the lib', "const l = useLib('L'); let y = 0; oversample (2) { y = l.f(in[0]) + l.g; } out[0] = y;", `
      export const g = 0.5; const amount = 4; const k = 3;
      export fn f(x) { let y = k; oversample (amount, { filter: 'lowLatency' }) { const k = x * g; const amount = createZbuf(); amount.write(k); y = k + amount.read(); } return y * k; }`],
    ['members with the name of something in the lib', "const l = useLib('L'); out[0] = l.f(in[0]).g;", `
      const g = 2; const o = { g: 3, k: { g } }; fn k(x) => x * o.g + o.k.g; const m = { k: fn(g) => g * 2, g: fn() => g };
      export fn f(k2) { const { k, g } = m; const r = { g, k: k(k2) }; return { g: r.k + r.g() + m.k(g()) }; }`],
    ['objects in the short form', "const { f } = useLib('L'); out[0] = f(in[0]);", 'const a = 2; const b = 3; const o = { a, b: { b } }; export fn f(x) { const { a, b } = o; return x * a + b.b; }'],
    ['lists, and tables that a function gets', "const l = useLib('L'); const t = createTable(4, l.fill); out[0] = l.pick(1) + t.read(in[0]) + l.steps.length;", `
      export const steps = [1, 2, 4]; const half = fn(x) => x / 2; export fn pick(i) => half(steps[i]) + steps[0]; export fn fill(i) => half(i);`],
    ['a lib that is passed on', "const l = useLib('L'); fn play(o, x) => o.a(x) + o.b; out[0] = play(l, in[0]);", 'const c = 3; export fn a(x) => x * c; export const b = 1;'],
    ['a lib with another name', "const l = useLib('L'); const m = l; const { b } = m; out[0] = m.a(in[0]) + b;", 'export fn a(x) => x * 2; export const b = 1;'],
    ['a lib that is taken apart later', "const l = useLib('L'); const { a } = l; out[0] = a(in[0]);", 'export fn a(x) => x * 2; export const b = 1;'],
    ['a lib in functions, loops and branches', "const l = useLib('L'); fn f(l) => l.a; fn g(x) { let y = 0; for (let i = 0; i < 2; i++) if (x > 0) y += l.b(x); return y; } out[0] = f({ a: 1 }) + g(in[0]);", 'export const a = 5; export fn b(x) { const z = createZbuf(); z.write(x); return z.read(); }'],
    ['names that the lib gets out of objects', "const l = useLib('L'); out[0] = l.f(in[0]) + l.high;", 'fn split(x) => { low: x * 0.5, high: x * 2, list: [x] }; const { low, list } = split(samplerate); export const { high } = split(100); export fn f(x) { const o = { low }; return x * low + o.low + list[0] + high; }'],
    ['names that the lib and the patch get out of objects', "const { high } = useLib('L'); const l = useLib('L'); out[0] = high(in[0]) + l.low;", 'export const { // both\n low, high } = { low: 200, high: fn(x) => x * 2 };'],
    ['functions that need the sample rate, and keep values in variables', "const l = useLib('L'); out[0] = l.a * l.b(in[0]);", 'fn sum() { let s = samplerate; for (let i = 0; i < 3; i++) s += s * i; return s; } export const a = sum(); export fn b(x) => x * a;'],
    ['the statement and others on the same line', "const g = 2; const l = useLib('L');   out[0] = l.a * g; // end", 'export const a = 1;'],
    ['functions with delays, timers and memory as an argument', "const l = useLib('L'); const d = createDelay(100); const z = createZbuf(); l.feed(d, z, in[0]); out[0] = d.read(9) + z.read() + l.age(in[0]);", 'fn put(z, x) { z.write(x); } export fn feed(d, z, x) { d.write(x); put(z, x); } export fn age(x) { const t = createTimer(); t.restart(x > 0); return t.read(); }'],
  ])('with %s', (_, code, lib) => {
    // What is wrong here must not look like a problem with the libs.
    expect(describeDiagnostics(lib, diagnoseLib(lib).filter(({ severity }) => severity === 'error'))).toEqual([])
    const inlined = inlineSame(code, { L: lib })
    expect(inlined).not.toContain('useLib')
    expect(startPatch(compileRight(inlined)).play()).toEqual(startPatch(compileRight(code, { L: lib })).play())
  })

  test('with params', () => {
    const inlined = inlineSame("const hz = createParam(20, 2000, 440); const { sine } = useLib('My osc'); const mode = createParam({ choices: ['a', 'b'] }); out[0] = sine(hz) * (mode == 'a' ? 1 : 0);", { 'My osc': osc.replace(/const unused.*\n/, '') })
    expect(compileRight(inlined).params.map(({ name }) => name)).toEqual(['hz', 'mode'])
  })

  test('without the values that the patch does not need of the lib', () => {
    const code = "const osc = useLib('My osc'); out[0] = osc.sine(osc.A4);"
    const inlined = inline(code, { 'My osc': osc })
    expect(isSamePatch(compileRight(inlined), compileRight(code, { 'My osc': osc }))).toBe(false)
    expect(startPatch(compileRight(inlined)).play()).toEqual(startPatch(compileRight(code, { 'My osc': osc })).play())
  })

  test('with noise', () => {
    inlineSame("const n = useLib('N'); out[0] = n.hiss() + n.hiss() + noise();", { N: 'fn soft() => noise() * 0.5; export fn hiss() { const a = soft(); return a + noise(); }' })
    // A call without a value has a starting number that goes by the name of the function, which is another one now.
    const code = "const n = useLib('N'); const z = createZbuf(); n.hiss(z); out[0] = z.read();"
    expect(inline(code, { N: 'fn fill(z) { z.write(noise()); } export fn hiss(z) { fill(z); }' })).toContain('n_fill(z);')
  })

  test.each([...standardLibs])('with all of %s', (name, code) => {
    const libs = { Own: code }
    const names = readExports(name, code).map(({ name }) => name)
    const all = `const { ${names.join(', ')} }`
    for (const start of [`${all} = useLib('Own');`, `const lib = useLib('Own'); const other = lib; ${all} = other;`]) {
      // Checks them all without calling them, which depends on the lib.
      const uses = names.map((name, i) => `const use${i} = { f: ${name} };`).join('\n')
      expect(inlineSame(`${start}\n${uses}\nout[0] = 0;`, libs)).not.toContain('export')
    }
  })

  test.each([
    ['std_delays', 'out[0] = lib.diffuse(in[0], 40 + 9 * in[1], { feedback: 0.7, maxTime: 60 }) + lib.diffuse(in[1], 30) + lib.pingPong([in[0], in[1]], { time: 40 + 9 * in[1], timeChange: \'glide\', feedback: 0.7, lowCut: 90, highCut: 9000, width: 0.6, mix: 0.4, maxTime: 60 })[0] + lib.pingPong([in[1], in[0]])[1] + lib.multitap([in[0], in[1]], { taps: [{ time: 30, level: 0.6, position: in[1] }, { time: 50 }], timeChange: \'glide\', feedback: 0.7, lowCut: 90, highCut: 9000, mix: 0.4, maxTime: 60 })[0] + lib.multitap([in[1], in[0]])[1];'],
    ['std_drums', 'out[0] = lib.kick(in[0] > 0, { hz: 60, sweep: 2, decay: 900, click: 0.5 }) + lib.kick(in[1] > 0, {}) + lib.snare(in[0] > 0, { hz: 200, decay: 700, snap: 0.4 }) + lib.snare(in[1] > 0, {}) + lib.hat(in[0] > 0, { decay: 600, tone: 0.8 }) + lib.hat(in[1] > 0, {}) + lib.clap(in[0] > 0, { decay: 800, tone: 0.2 }) + lib.clap(in[1] > 0, {});'],
    ['std_dynamics', 'const both = lib.compress([in[0], in[1]], { threshold: -30, ratio: 3, knee: 9, attack: 5, release: 50, makeup: 4, mix: 0.7, key: [in[1]] }); out[0] = both[0] + lib.compress([in[0]])[0] + lib.compressBus([in[0], in[1]], { threshold: -30, ratio: 4, attack: 5, release: 9000, autoRelease: 0, makeup: 4, mix: 0.7, key: [in[1]] })[0] + lib.compressBus([in[0]])[0]; out[1] = both[1] + lib.followLevel([in[0], in[1]], { attack: 4, release: 40 }) + lib.followLevel([in[1]]) + lib.limit([in[0], in[1]], { ceiling: -6, lookahead: 7, release: 40 })[1] + lib.limit([in[1]])[0] + lib.noiseGate([in[0], in[1]], { threshold: -20, hysteresis: 3, attack: 4, hold: 9, release: 40, range: 30, key: [in[1]] })[0] + lib.noiseGate([in[0]])[0] + lib.transients([in[0], in[1]], { attack: 6, sustain: -9, key: [in[1]] })[0] + lib.transients([in[0]], { attack: 3 })[0] + lib.compressBands([in[0], in[1]], { freqs: [500], bands: [{ threshold: -30, ratio: 3, knee: 9 }, { attack: 5, release: 50, makeup: 4 }], makeup: 2, mix: 0.7, key: [in[1]] })[0] + lib.compressBands([in[0]])[0];'],
    ['std_env', 'out[0] = lib.ad(in[0] > 0, { attack: 5, decay: 20 }) + lib.ad(0, { attack: 3, decay: 7, bend: -2, loop: 1 }) + lib.ar(in[1] > 0, { attack: 4, release: 9 }) + lib.adsr(in[0] > 0, { attack: 2, decay: 6, sustain: 0.4, release: 8, bend: 1 }) + lib.curvePosition(in[0] > 0, { length: 9, loopStart: 0.2, loopEnd: 0.7 }) + lib.curvePosition(in[1] > 0, { length: 5 });'],
    ['std_filters', 'out[0] = lib.lpf1(in[0], 300) + lib.hpf1(in[1], 900) + lib.allpass(in[0], 90) + lib.svf(in[1], 700, { resonance: 0.8, drive: 2 }).band + lib.lpf4(in[0], 800) + lib.hpf4(in[1], 200) + lib.splitBands(in[0], [300, 900])[1] + lib.ladder(in[0], 600, { resonance: 0.9, drive: 1, keepBass: 0.5 }).low24 + lib.diodeLadder(in[1], 400, { resonance: 0.8, drive: 2, keepBass: 1 }) + lib.sallenKeyLow(in[0], 700, { resonance: 0.9, drive: 2 }) + lib.sallenKeyHigh(in[1], 300, { resonance: 0.8, drive: 1 }) + lib.comb(in[0], 220, { feedback: 0.9, damping: 0.4, drive: 1 }) + lib.hilbert(in[1]).im + lib.freqShift(in[0], 30) + lib.lowpassGate(in[1], in[0], { decay: 4800, resonance: 0.6, mode: \'both\' }) + lib.biquad(in[0], 500, { type: \'bell\', gain: 6 }) + lib.rawBiquad(in[1], { b0: 0.5, b1: 0, b2: 0.1, a1: -0.4, a2: 0.2 }) + lib.dcBlocker(in[1]);'],
    ['std_granular', "out[0] = lib.grains([in[0], in[1]], { time: 90, scatter: 40, length: 60, hz: 900, jitter: 0.5, trig: in[1] > 0.9, semitones: 7, detune: 2, window: 'tukey', width: 0.5, freeze: in[1] > 0, mix: 0.7, maxTime: 3000 })[0] + lib.grains([in[1], in[0]])[1];"],
    ['std_granular', "const f = createAudioFiles(3); out[0] = in[0] + lib.grainTrig(900, { jitter: 0.5 }) + lib.fileGrains(f, { file: in[1] * 3, position: in[0], semitones: 7, reverse: in[1] > 0 })[0];"],
    ['std_lists', 'const list = lib.reverse(lib.join([in[0], 2], lib.interleave([3, 4, 5], [6]))); out[0] = lib.rotate(list, 1)[beats * 1000] + lib.slice(list, in[1], 3)[1];'],
    ['std_modulation', "out[0] = lib.phaser([in[0], in[1]], { hz: 3, phase: in[1], spread: 0.1, low: 90, high: 9000, stages: 3, feedback: 0.7, mix: 0.4 })[0] + lib.phaser([in[1], in[0]])[1] + lib.flanger([in[0], in[1]], { hz: 3, phase: in[1], spread: 0.1, low: 90, high: 9000, feedback: 0.7, mix: 0.4 })[0] + lib.flanger([in[1], in[0]])[1] + lib.chorus([in[0], in[1]], { hz: 3, phase: in[1], spread: 0.1, time: 90, depth: 0.7, mix: 0.4 })[0] + lib.chorus([in[1], in[0]])[1] + lib.tremolo([in[0], in[1]], { hz: 3, phase: in[1], spread: 0.1, depth: 0.7 })[0] + lib.tremolo([in[1], in[0]])[1];"],
    ['std_noise', 'out[0] = lib.pink() + lib.brown();'],
    ['std_osc', 'const wave = createTable([0, 1, 0, -1]); out[0] = lib.phasor(3) + lib.sine(440) + lib.table(wave, 100);'],
    ['std_physical', "out[0] = lib.string(in[0], 300 + 9 * in[1], { decay: 900, damping: 0.6, position: 0.3 }) + lib.string(in[1], 500, {}) + lib.pluck(in[0] > 0, 700, { decay: 800, damping: 0.2, position: 0.4 }) + lib.pluck(in[1] > 0, 400, {}) + lib.modes(in[0], 300 + 9 * in[1], { material: 'bell', decay: 900, damping: 0.6, position: 0.3 }) + lib.modes(in[1], 500, { ratios: [1, 2.5] }) + lib.strike(in[0] > 0, 700, { material: 'wood', decay: 800, damping: 0.2, position: 0.4, hardness: 0.8 }) + lib.strike(in[1] > 0, 400, {});"],
    ['std_random', 'const trig = in[0] > 0; const r = lib.randomTrig(trig); out[0] = lib.randomAt(beats * 1000, { seed: 3 }) + lib.pick([1, 2, 3], r) + lib.pickOther(5, r, trig) + lib.shuffleAt(beats * 1000, 6) + lib.walk(r, trig, { low: 0, high: 5, step: 1 }) + lib.shiftReg(r, trig, { length: 8, chance: 0.5, seed: 2 }) + lib.markov([[0, 1], [1, 2]], r, trig, { start: 1, reset: in[1] > 0 }) + lib.drift(900);'],
    ['std_reverbs', 'out[0] = lib.room([in[0], in[1]], { decay: 9000, size: 0.5 + in[0], damping: 0.5, lowCut: 90, diffusion: 0.6, modulation: 0.5, predelay: 40, width: 0.6, freeze: in[1] > 0, mix: 0.4 })[0] + lib.room([in[1], in[0]])[1] + lib.plate([in[0], in[1]], { decay: 9000, size: 0.5 + in[0], damping: 0.5, lowCut: 90, diffusion: 0.6, modulation: 0.5, predelay: 40, width: 0.6, freeze: in[1] > 0, mix: 0.4 })[0] + lib.plate([in[1], in[0]])[1] + lib.spring([in[0], in[1]], { tank: in[0] > 0 ? \'dub\' : \'amp\', decay: 9000, tension: in[0], damping: 0.5, lowCut: 90, chirp: 0.6, drive: 20, predelay: 40, width: 0.6, freeze: in[1] > 0, mix: 0.4 })[0] + lib.spring([in[1], in[0]])[1];'],
    // All reverbs together would be too large for a patch.
    ['std_reverbs', 'out[0] = lib.shimmer([in[0], in[1]], { semitones: 7 * in[0], feedback: 0.5, decay: 9000, size: 0.5 + in[0], damping: 0.5, lowCut: 90, diffusion: 0.6, modulation: 0.5, predelay: 40, width: 0.6, freeze: in[1] > 0, mix: 0.4 })[0] + lib.shimmer([in[1], in[0]])[1];'],
    ['std_scales', "const name = createParam({ choices: ['major', 'blues'] }); const scale = lib.SCALES[name]; out[0] = lib.quantize(in[0] * 30, { root: 2, scale }) + lib.stepToNote(in[1] * 20, { scale });"],
    ['std_seq', 'const trig = lib.stepTrig(lib.swing(beats * 1000, 0.2), { count: 3 }); out[0] = trig + 2 * lib.gateTrig(in[0] > 0) + lib.trigProbability(trig, 0.5, in[1]) + lib.euclid(beats * 1000, 3, 8, { shift: 1 }) + lib.hold(in[1], trig) + lib.advance(5, trig, { reset: in[0] > 0 }) + lib.stretch(beats * 1000, [3, 1, 2]) + lib.jump(beats * 1000, [3, 1, 2], fn(i, count) => i + count) + lib.bounce(beats * 1000, 4) + lib.pickStep(beats * 1000, 4, 3);'],
    ['std_shapers', 'const soft = lib.softClip(in[0], { drive: 6 }); out[0] = soft + lib.hardClip(in[1], { drive: 12 }) + lib.saturate(in[0], { drive: 9, bias: 0.4 }) + lib.bitcrush(in[1], { bits: 5, hz: 9000 }) + lib.bitcrush(soft, { hz: 700 }) + lib.wavefold(soft, { drive: 12, bias: 0.2 }) + lib.wavefold(in[1], { drive: 12, type: \'triangle\' });'],
    ['std_tables', 'const notes = createTable(8); const drawn = createParamTable(8, 0, 1, 0.5); lib.follow(notes, drawn, { reset: in[1] > 0 }); lib.shuffle(notes, in[0], in[0] > 0, { amount: 0.5 }); out[0] = notes.read(beats * 1000);'],
    ['std_utils', 'const wide = lib.widenStereo(lib.balanceStereo([in[0], in[1]], 0.3), 1.5); const sum = lib.addStereo(lib.panMono(in[0], in[1]), lib.gainStereo(lib.toStereo(in[1]), 0.5)); const mix = lib.mixStereo(wide, lib.fromMidSide(lib.toMidSide(sum)), 0.4); const bands = lib.splitStereo(wide, [300, 2000]); out[0] = mix[0] + lib.toMono(wide) + bands[1][0]; out[1] = mix[1] + lib.sumStereo(bands)[1] + lib.modulate(in[0], in[1], { min: 0.1, max: 1, mid: 0.3 });'],
    ['std_windows', "out[0] = lib.window(in[0]) + lib.window(in[1], { type: in[0] > 0 ? 'tukey' : 'gaussian' });"],
  ])('with calls of %s', (name, calls) => {
    inlineSame(`const lib = useLib('Own'); ${calls}`, { Own: standardLibs.get(name)! })
  })
})

describe('new names', () => {
  const lib = 'const a = 2; export fn f(x) => x * a;'

  test.each([
    ['in the patch', 'const l_a = 5; out[0] = l.f(l_a);', lib, 'l2_'],
    ['in a function of the patch', 'fn g(l_f, l2_a) => l_f + l2_a; out[0] = g(1, l.f(1));', lib, 'l3_'],
    ['in the lib', 'out[0] = l.f(1);', 'const a = 2; export fn f(x) { const l_a = 3; return x * a * l_a; }', 'l2_'],
    ['in the lib, where it is an argument', 'out[0] = l.f(1);', 'const a = 2; export fn f(l_a) => l_a * a;', 'l2_'],
    ['in the lib, where it is private', 'out[0] = l.f(1);', 'const l_a = 1; const a = 2; export fn f(x) => x * l_a * a;', 'l2_'],
  ])('are others than those %s', (_, code, lib, prefix) => {
    expect(inlineSame(`const l = useLib('L'); ${code}`, { L: lib })).toContain(`const l = { f: ${prefix}f };`)
  })

  test('are others than those of another lib', () => {
    const inlined = inlineSame("const { f } = useLib('My lib'); const { g } = useLib('my-lib'); out[0] = f(1) + g(1);", { 'My lib': lib, 'my-lib': lib.replace('fn f', 'fn g') })
    expect(inlined).toContain('const myLib_a = 2; fn f(x) => x * myLib_a;')
    expect(inlined).toContain('const myLib2_a = 2; fn g(x) => x * myLib2_a;')
  })

  test('leave the patch its own', () => {
    expect(inlineSame("const a = 7; fn f(x) => x + a; const l = useLib('L'); out[0] = f(1) + l.f(1);", { L: lib })).toContain('const a = 7; fn f(x) => x + a;')
  })

  test.each([
    ['My osc', 'myOsc_'],
    ['MyOsc', 'myOsc_'],
    ['FM', 'fm_'],
    ['808 kit', 'lib808Kit_'],
    ['Töne (neu)', 'toneNeu_'],
    ['音', 'lib_'],
  ])('start with that of the lib %j', (name, prefix) => {
    expect(inlineSame(`const { f } = useLib('${name}'); out[0] = f(1);`, { [name]: lib })).toContain(`const ${prefix}a = 2;`)
  })
})

test('leaves the machines that come with the app as they are', () => {
  const machines = new Map([['Beat', "const { sine } = useLib('std_osc'); out[0] = sine(2);"]])
  const { code, problem } = inlineLibs("const beat = useMachine('Beat'); const { a } = useLib('L'); out[0] = beat() * a;", new Map([['L', 'export const a = 2;']]), standardLibs, machines)
  expect(problem).toBeNull()
  expect(code).toContain("useMachine('Beat')")
  expect(code).not.toContain('useLib')
})

test.each<[string, Contents, string]>([
  ["const l = useLib('L'); const m = useLib('M'); out[0] = l.a;", { L: 'export const a = 1;' }, 'there is no lib "M"'],
  ["const { a } = useLib('L'); out[0] = a;", { L: 'export const a = 1 +;' }, 'the lib "L" has an error'],
  ["const { a } = useLib('L'); out[0] = a + b;", { L: 'export const a = 1;' }, 'the patch has an error'],
  ["const { a } = useLib('L'); out[0] = b.;", { L: 'export const a = 1;' }, 'the patch has an error'],
  ["fn f() { const l = useLib('L'); return l.a; } out[0] = f();", { L: 'export const a = 1;' }, 'the patch has an error'],
  ["const l = useLib('L'); out[0] = l.a;", { L: "const { b } = useLib('M'); export const a = b * 2;" }, 'there is no lib "M"'],
  ["const l = useLib('L'); out[0] = l.a;", { L: "const { b } = useLib('M'); export const a = b * 2;", M: 'export const b = ;' }, 'the lib "M" has an error'],
  ["const l = useLib('L'); out[0] = l.a;", { L: "const m = useLib('M'); export const a = 1;", M: "const l = useLib('L'); export const b = 1;" }, 'the lib "M" has an error'],
  ["const l = useLib('L'); out[0] = l.b;", { L: 'const b = 1; export const a = 1;' }, 'the patch has an error'],
])('leaves %j as it is, and tells why', (code, libs, problem) => {
  expect(inlineLibs(code, new Map(Object.entries(libs)), standardLibs)).toEqual({ code, problem })
})

test.each(["out[0] = useLib;", '', "// useLib('L')\nout[0] = ;", "const f = useLib('std_osc'); out[0] = f.;"])('has nothing to do for %j', (code) => {
  expect(inlineLibs(code, none, standardLibs)).toEqual({ code, problem: null })
})

test('the file of a patch gives back the inlined code and the positions', () => {
  // The lib has something that looks like positions itself.
  const lib = '// Param values:\n// hz = 1\nexport fn f(x) => x * 2; // hz = 2\n// Param values:\n// hz = 3\nexport const a = 1;'
  const code = "const hz = createParam(0, 9, 5);\nconst l = useLib('L');\nout[0] = l.f(hz) + l.a;"
  const inlined = inlineSame(code, { L: lib })
  for (const params of [new Map(), new Map([['hz', 7]])]) {
    const file = exportPatch({ id: '1', name: 'P', code: inlined, params })
    expect(importFile(file).patches).toEqual([{ name: 'P', code: inlined, params }])
    expect(isSamePatch(compileRight(file.text), compileRight(code, { L: lib }))).toBe(true)
  }
})
