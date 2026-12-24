import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play } from './test-utils'

/** The first sample of every output. */
const compute = (source: string) => play(source).map(([value]) => value)

const filter = `fn filter(x, { type = 'lowpass', cutoff }) {
  const last = createZbuf();
  const low = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(low);
  return type == 'lowpass' ? low : x - low;
}
`

describe('symbols', () => {
  test('are equal if they have the same name', () => {
    expect(
      compute(`out[0] = 'a' == 'a'; out[1] = 'a' == 'b'; out[2] = 'a' != 'a'; out[3] = 'a' != 'b';
        out[4] = 'a' == "a"; out[5] = 'a' == 'A'; out[6] = 'a b' == 'a b'; out[7] = 'constructor' == 'toString';`),
    ).toEqual([1, 0, 0, 1, 1, 0, 1, 0])
  })

  test('are known while compiling', () => {
    expect(compute(`const side = 'right'; const z = createZbuf(side == 'left'); z.write(1); out[side == 'right'] = 5; out[0] = z.read();`)).toEqual([0, 5])
  })

  test('can be options of functions, with a default', () => {
    const outputs = play(`${filter} out[0] = filter(in[0], { type: 'highpass', cutoff: 800 }); out[1] = filter(in[1], { cutoff: 800 });`)
    expect(outputs).toEqual(
      play(`fn split(x) { const last = createZbuf(); const low = lerp(last.read(), x, 1 - exp(-hzToRadians(800))); last.write(low); return { low, high: x - low }; }
        out[0] = split(in[0]).high; out[1] = split(in[1]).low;`),
    )
    expect(outputs[0]!.some((value) => value !== 0)).toBe(true)
  })

  test('can go through variables, objects, arguments and results', () => {
    expect(
      compute(`const MODE = 'b';
        const o = { mode: MODE, inner: { mode: 'c' } };
        const { mode } = o;
        fn same(x) { const y = x; return y; }
        fn index(x) { return x == 'a' ? 1 : x == 'b' ? 2 : 3; }
        fn pick(o) { return index(same(o.inner).mode) * 10 + index(o.mode); }
        fn name() { return 'a'; }
        fn both(x, y) { return x == y; }
        out[0] = index(MODE); out[1] = index(mode); out[2] = pick(o); out[3] = index(same(name()));
        out[4] = both('a', same('a')); out[5] = both('a', 'b'); out[6] = both(1, 1);`),
    ).toEqual([2, 2, 32, 1, 1, 0, 1])
  })

  test('can be chosen by a constant condition, as objects can', () => {
    expect(
      compute(`const LOUD = 1;
        const a = LOUD ? 'x' : 'y';
        const o = a == 'y' ? { gain: 2 } : { gain: 3, other: 4 };
        fn flip(x) { return x == 'x' ? 'y' : 'x'; }
        fn choose(first, a, b) { return first ? a : b; }
        out[0] = a == 'x'; out[1] = o.gain; out[2] = flip(a) == 'y'; out[3] = flip(flip(a)) == 'x';
        out[4] = choose(1, 'x', 'y') == 'x'; out[5] = choose(0, 5, { gain: 6 }.gain); out[6] = choose(in[0], 7, 7);`),
    ).toEqual([1, 3, 1, 1, 1, 6, 7])
  })

  test('are not part of the patch', () => {
    const { patch } = compile(`const o = { mode: 'a', x: in[0] }; out[0] = o.x * (o.mode == 'a');`)
    expect(patch!.bytes).toEqual(compile('const o = { x: in[0] }; out[0] = o.x * 1;').patch!.bytes)
  })
})

describe('a condition that only compares symbols', () => {
  const functions = `fn echo(x) { const line = createDelay(9000000); line.write(x); return line.read(5); }
    fn soften(x) { const z = createZbuf(); z.write((x + z.read()) / 2); return z.read(); }
    `

  /** Whether two patches are the same for the engine. */
  const expectSame = (a: string, b: string) => {
    expect(check(functions + a).filter((message) => message.startsWith('error'))).toEqual([])
    expect(compile(functions + a).patch!.bytes).toEqual(compile(functions + b).patch!.bytes)
  }

  test('leaves out the side that is not chosen, with its memory', () => {
    const source = (type: string) => `fn f(x, { type }) { return type == 'echo' ? echo(x) : type == 'smooth' ? soften(x) : sin(x); } out[0] = f(in[0], { type: '${type}' });`
    expectSame(source('echo'), 'fn f(x) { return echo(x); } out[0] = f(in[0]);')
    expectSame(source('smooth'), 'fn f(x) { return soften(x); } out[0] = f(in[0]);')
    expectSame(source('none'), 'fn f(x) { return sin(x); } out[0] = f(in[0]);')
  })

  test('can be combined, and come from a variable, an object or a function', () => {
    expectSame(`const m = 'a'; out[0] = !(m == 'b') && (m == 'c' || m != 'd') ? soften(in[0]) : echo(in[0]);`, 'out[0] = soften(in[0]);')
    expectSame(
      `fn f(x, isEcho) { return isEcho ? echo(x) : soften(x); } const o = { isEcho: 'a' == 'b' }; const { isEcho } = o; out[0] = f(in[0], isEcho);`,
      'out[0] = soften(in[0]);',
    )
  })

  test('is the only one that does', () => {
    const { patch } = compile('out[0] = 1 ? sin(in[0]) : cos(in[0]);')
    expect(patch!.bytes.length).toBeGreaterThan(compile('out[0] = sin(in[0]);').patch!.bytes.length)
    const source = (condition: string) => compile(`out[0] = ${condition} ? sin(in[0]) : cos(in[0]);`).patch!.bytes.length
    expect(source(`('a' == 'b' && in[0])`)).toBeGreaterThan(source(`'a' == 'b'`))
  })

  test('does not hide errors on the other side', () => {
    expect(check(`out[0] = 'a' == 'a' ? 1 : foo;`)).toEqual(['error 1:27 [foo] Unknown name "foo"'])
    expect(check(`fn f(o, m) { return m == 'a' ? 1 : o.x; } out[0] = f(1, 'a');`)).toEqual([
      `error 1:52 [f(1, 'a')] This call does not fit "f". "o" is a number, so it has no member "x"`,
    ])
  })
})

describe('errors', () => {
  const hint = (name: string, symbol: string) => `It can be compared, as in "${name} == '${symbol}'"`

  test.each([
    // Instead of a number.
    [`out[0] = 'a';`, [`error 1:10 ['a'] 'a' is a symbol, not a number. ${hint('mode', 'a')}`]],
    [`const m = 'a'; out[0] = m;`, [`error 1:25 [m] "m" is a symbol, not a number. ${hint('m', 'a')}`]],
    [`const o = { m: 'a' }; out[0] = o.m;`, [`error 1:32 [o.m] "o.m" is a symbol, not a number. ${hint('o.m', 'a')}`]],
    [`out[0] = 'a' + 'b';`, [
      `error 1:10 ['a'] 'a' is a symbol, not a number. ${hint('mode', 'a')}`,
      `error 1:16 ['b'] 'b' is a symbol, not a number. ${hint('mode', 'b')}`,
    ]],
    [`const m = 'a'; out[0] = m < 'b';`, [
      `error 1:25 [m] "m" is a symbol, not a number. ${hint('m', 'a')}`,
      `error 1:29 ['b'] 'b' is a symbol, not a number. ${hint('mode', 'b')}`,
    ]],
    [`const m = 'a'; out[0] = m ? 1 : 2;`, [`error 1:25 [m] "m" is a symbol, not a number. ${hint('m', 'a')}`]],
    [`const m = 'a'; out[0] = -m;`, [`error 1:26 [m] "m" is a symbol, not a number. ${hint('m', 'a')}`]],
    [`const m = 'a'; out[0] = !m && 1;`, [`error 1:26 [m] "m" is a symbol, not a number. ${hint('m', 'a')}`]],
    [`out[0] = sin('a');`, [`error 1:14 ['a'] 'a' is a symbol, not a number. ${hint('mode', 'a')}`]],
    [`out['a'] = 1;`, [`error 1:5 ['a'] 'a' is a symbol, not a number. ${hint('mode', 'a')}`]],
    [`const z = createZbuf('a'); z.write('b'); out[0] = z.read();`, [
      `error 1:22 ['a'] 'a' is a symbol, not a number. ${hint('mode', 'a')}`,
      `error 1:36 ['b'] 'b' is a symbol, not a number. ${hint('mode', 'b')}`,
    ]],
    [`const p = createParam(0, 1, 'a'); out[0] = p;`, [`error 1:29 ['a'] 'a' is a symbol, not a number. ${hint('mode', 'a')}`]],
    [`let m = 'a';`, [`error 1:9 ['a'] "m" is declared with let, so it cannot be a symbol, which never changes. Use const instead`]],
    [`let m = 1; m = 'a'; out[0] = m;`, [`error 1:16 ['a'] 'a' is a symbol, not a number. ${hint('mode', 'a')}`]],
    [`const o = { m: 'a', x: { y: 1 } }; out[0] = o;`, ['error 1:45 [o] "o" is an object, not a number. Use one of its members, as in "o.x.y"']],
    [`const o = { m: 'a' }; out[0] = o;`, ['error 1:32 [o] "o" is an object, not a number']],
    // Compared with something else.
    [`out[0] = in[0] == 'a';`, [`error 1:10 [in[0]] This is a number, so it cannot be compared with a symbol`]],
    [`const m = 'a'; out[0] = m != 0;`, [`error 1:30 [0] This is a number, so it cannot be compared with a symbol`]],
    [`const o = { a: 1 }; out[0] = 'a' == o;`, [`error 1:37 [o] "o" is an object, so it cannot be compared with a symbol`]],
    [`out[0] = foo == 'a';`, ['error 1:10 [foo] Unknown name "foo"']],
    // Chosen while the patch plays.
    [`const m = in[0] > 0 ? 'a' : 'b'; out[0] = m == 'a';`, ['error 1:11 [in[0] > 0] This condition can change while the patch plays, so it can only choose between numbers, or objects and lists of numbers, but \'a\' is a symbol']],
    [`out[0] = in[0] > 0 ? 1 : 'b';`, [`error 1:26 ['b'] 'b' is a symbol, not a number. ${hint('mode', 'b')}`]],
    [`out[0] = 1 ? 1 : 'b';`, [`error 1:18 ['b'] 'b' is a symbol, not a number. ${hint('mode', 'b')}`]],
    // Reading something of it.
    [`const m = 'a'; out[0] = m.x;`, ['error 1:27 [x] "m" is a symbol, so it has no member "x"']],
    [`const m = 'a'; out[0] = m.read();`, ['error 1:25 [m] "m" is not a zbuf, a delay, a timer, a table, a matrix or a curve, so it has no methods']],
    [`out[0] = 'a'.read();`, [`error 1:10 ['a'] Only a zbuf, a delay, a timer, a table, a matrix or a curve has methods`]],
    // Within a function, where an argument can be anything.
    [`fn f(m) { return m == 'a' ? m : 1; } out[0] = f('a');`, ['error 1:29 [m] "m" is also used as a symbol, so it cannot be a number']],
    [`fn f(m) { return m * 2 + (m == 'a'); } out[0] = f(1);`, ['error 1:27 [m] "m" is also used as a number, so it cannot be compared with a symbol']],
    [`fn f(m) { return m.x + (m == 'a'); } out[0] = f(1);`, ['error 1:25 [m] "m" is also used as an object, so it cannot be compared with a symbol']],
    [`fn f(m) { return (m == 'a') + m.x; } out[0] = f(1);`, ['error 1:33 [x] "m" is also used as a symbol, so it has no member "x"']],
    [`fn f({ m = 1 }) { return m == 'a'; } out[0] = f();`, ['error 1:26 [m] "m" is also used as a number, so it cannot be compared with a symbol']],
    [`fn f({ m = 'a' }) { return m * 2; } out[0] = f();`, ['error 1:28 [m] "m" is also used as a symbol, so it cannot be a number']],
  ])('%j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })

  test.each([
    ['out[0] = filter(in[0], { type: 1, cutoff: 800 });', ['error 7:10 [filter(in[0], { type: 1, cutoff: 800 })] This call does not fit "filter". "type" is a number, so it cannot be compared with a symbol']],
    [`out[0] = filter('x', { cutoff: 800 });`, [`error 7:10 [filter('x', { cutoff: 800 })] This call does not fit "filter". "x" is a symbol, not a number. ${hint('x', 'x')}`]],
    [`out[0] = filter(in[0], 'lowpass');`, [`error 7:24 ['lowpass'] The options of "filter" have to be in braces, as in "{ type: 'lowpass' }"`]],
    [`fn same(a, b) { return a == b; }\nout[0] = same('a', 1) + same({}, 1);`, [
      `error 8:10 [same('a', 1)] This call does not fit "same". "b" is a number, so it cannot be compared with a symbol`,
      'error 8:25 [same({}, 1)] This call does not fit "same". "a" is an object, not a number',
    ]],
    [`fn pick(x) { return x ? 'a' : 'b'; }\nout[0] = (pick(1) == 'a') + (pick(in[0]) == 'a');`, [
      'error 8:30 [pick(in[0])] This call does not fit "pick". This condition can change while the patch plays, so it can only choose between numbers, or objects and lists of numbers, but \'a\' is a symbol',
    ]],
    [`fn keep(x) { let y = x; y += 1; return y; }\nout[0] = keep('a');`, [`error 8:10 [keep('a')] This call does not fit "keep". "y" is declared with let, so it cannot be a symbol, which never changes. Use const instead`]],
  ])('that depend on the call are reported there: %j', (source, errors) => {
    expect(check(filter + source)).toEqual(errors)
  })

  test.each([
    [`const m = 'sa\nout[0] = 1;`, [`error 1:11 ['sa] This symbol has no closing quote`]],
    [`out[0] = filter(1, { type: ', cutoff: 2 });\nout[1] = 1;`, [`error 1:28 ['] This symbol has no closing quote`]],
  ])('while typing: %j', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })
})

test('warns about symbols that are never read', () => {
  expect(check(`const m = 'a';`)).toEqual(['warning 1:7 [m] "m" is never read'])
  expect(check(`const m = 'a'; out[0] = m == 'b';`)).toEqual([])
})
