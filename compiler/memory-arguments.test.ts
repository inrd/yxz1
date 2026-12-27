import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play } from './test-utils'

/** The first samples of the first output. */
const first = (source: string, count = 4) => play(source)[0]!.slice(0, count)

const memory = `const t = createTable(8);
const z = createZbuf();
const d = createDelay(9);
const c = createTimer();
const zs = createZbufs(3);
const ds = createDelays([5, 6]);
`

/** The errors for code that uses this memory, with the lines counted from the start of the code. */
const findErrors = (code: string) =>
  check(memory + code)
    .filter((message) => message.startsWith('error'))
    .map((message) => message.replace(/^error (\d+)/, (_, line) => `${Number(line) - 6}`))

describe('memory that is passed to a function', () => {
  test('is read and written as if the body stood in the place of the call', () => {
    expect(
      play(`fn grain(source, position) => source.read(position) * 0.5;
        fn record(target, position, x) { target.write(position, x); }
        const tape = createTable(64);
        const at = createZbuf();
        const pos = at.read();
        at.write(pos + 1);
        record(tape, pos, in[0]);
        out[0] = grain(tape, pos * 0.5) + grain(tape, pos * 0.25);`),
    ).toEqual(
      play(`const tape = createTable(64);
        const at = createZbuf();
        const pos = at.read();
        at.write(pos + 1);
        tape.write(pos, in[0]);
        out[0] = tape.read(pos * 0.5) * 0.5 + tape.read(pos * 0.25) * 0.5;`),
    )
  })

  test('can be a zbuf, a delay or a timer', () => {
    expect(
      play(`fn count(z) { z.write(z.read() + 1); return z.read(); }
        fn echo(d, x, time) { d.write(x); return d.read(time); }
        fn trigger(c, x) { c.restart(x > 0.5); return min(c.read(), 1); }
        const z = createZbuf(3);
        const d = createDelay(20);
        const c = createTimer();
        out[0] = count(z);
        out[1] = echo(d, in[0], 7.5) + d.length;
        out[2] = trigger(c, in[1]);`),
    ).toEqual(
      play(`const z = createZbuf(3);
        const d = createDelay(20);
        const c = createTimer();
        z.write(z.read() + 1);
        out[0] = z.read();
        d.write(in[0]);
        out[1] = d.read(7.5) + d.length;
        c.restart(in[1] > 0.5);
        out[2] = min(c.read(), 1);`),
    )
  })

  test('can be an item of a list, or a whole list', () => {
    expect(
      play(`fn smoothen(z, x) { z.write(lerp(z.read(), x, 0.1)); return z.read(); }
        fn sum(list) { let total = 0; for (const item of list) total += item.read(); return total / list.length; }
        fn feed(lines, x) { for (let i = 0; i < lines.length; i++) lines[i].write(x * i); }
        const stages = createZbufs(3);
        const lines = createDelays([5, 6]);
        let x = in[0];
        for (let i = 0; i < stages.length; i++) x = smoothen(stages[i], x);
        feed(lines, x);
        out[0] = sum(stages);
        out[1] = lines[0].read(2) + lines[1].read(3);`),
    ).toEqual(
      play(`const stages = createZbufs(3);
        const lines = createDelays([5, 6]);
        let x = in[0];
        for (let i = 0; i < stages.length; i++) {
          stages[i].write(lerp(stages[i].read(), x, 0.1));
          x = stages[i].read();
        }
        for (let i = 0; i < lines.length; i++) lines[i].write(x * i);
        out[0] = (stages[0].read() + stages[1].read() + stages[2].read()) / 3;
        out[1] = lines[0].read(2) + lines[1].read(3);`),
    )
  })

  test('can be passed on to other functions, also to one that was passed in', () => {
    const expected = play(`const t = createTable(8);
      t.write(2, in[0]);
      out[0] = t.read(2) * 3;`)
    expect(
      play(`fn put(t, x) { t.write(2, x); }
        fn get(t) => t.read(2);
        fn both(t, x) { put(t, x); return get(t) * 3; }
        const t = createTable(8);
        out[0] = both(t, in[0]);`),
    ).toEqual(expected)
    expect(
      play(`fn both(put, t, x) { put(t, x); return t.read(2) * 3; }
        const t = createTable(8);
        out[0] = both(fn(t, x) { t.write(2, x); }, t, in[0]);`),
    ).toEqual(expected)
  })

  test('can be memory of the function that makes the call, which every call has for itself', () => {
    expect(
      first(`fn add(z, x) { z.write(z.read() + x); }
        fn sum(x) { const z = createZbuf(); add(z, x); return z.read(); }
        out[0] = sum(1) * 100 + sum(2);`),
    ).toEqual([0, 102, 204, 306])
  })

  test('changes at the end of the block in which it was created', () => {
    // The zbuf of the patch keeps its value for the rest of the sample, although the call stands in a branch.
    expect(
      first(`fn add(z, x) { z.write(z.read() + x); }
        const z = createZbuf();
        if (z.read() < 2) { add(z, 1); }
        out[0] = z.read();`),
    ).toEqual([0, 1, 2, 2])
    // This one belongs to the branch, and stands still while that does not run.
    expect(
      first(`fn count(z) { z.write(z.read() + 1); return z.read(); }
        const even = createZbuf(1);
        even.write(1 - even.read());
        let y = -1;
        if (even.read()) { const z = createZbuf(); y = count(z); }
        out[0] = y;`, 5),
    ).toEqual([0, -1, 1, -1, 2])
  })

  test('can be written by the calls in both branches of an "if"', () => {
    expect(
      first(`fn put(z, x) { z.write(x); }
        const z = createZbuf();
        if (z.read() > 1) put(z, 0); else put(z, z.read() + 1);
        out[0] = z.read();`, 5),
    ).toEqual([0, 1, 2, 0, 1])
  })
})

describe('a function that gives no value', () => {
  test('is called as a statement', () => {
    expect(first('fn put(t, x) { t.write(0, x); } const t = createTable(2); put(t, 5); out[0] = t.read(0);', 2)).toEqual([5, 5])
  })

  test('can end early with "return;"', () => {
    const start = 'const t = createTable(1); const n = createZbuf(); n.write(n.read() + 1);'
    expect(
      first(`fn put(t, n) { if (n == 1) return; if (n == 2) { t.write(0, 20); return; } t.write(0, n); }
        ${start} put(t, n.read()); out[0] = t.read(0);`),
    ).toEqual([0, 0, 20, 3])
  })

  test.each([
    ['fn put(t, x) => t.write(0, x);', 'put(t, 5);'],
    ['const put = fn(t, x) => t.write(0, x);', 'put(t, 5);'],
    // Another function that gives no value, in either form.
    ['fn put(t, x) => t.write(0, x); fn five(t) => put(t, 5);', 'five(t);'],
    ['fn put(t, x) { t.write(0, x); } fn five(t) => put(t, 5);', 'five(t);'],
    ['fn put(t, x) => t.write(0, x); fn five(t) { put(t, 5); }', 'five(t);'],
    // One that is passed in, or a member.
    ['fn put(t, x) => t.write(0, x); fn five(f, t) => f(t, 5);', 'five(put, t);'],
    ['fn five(o, t) => o.put(t, 5);', 'five({ put: fn(t, x) => t.write(0, x) }, t);'],
    ['fn choose(name) { return name == \'put\' ? fn(t, x) => t.write(0, x) : fn(t, x) { }; } fn five(t) => choose(\'put\')(t, 5);', 'five(t);'],
    ['const make = fn() => fn(t, x) => t.write(0, x);', 'make()(t, 5);'],
  ])('can be written in the short form: %s', (functions, call) => {
    const statements = `const t = createTable(2); ${call} out[0] = t.read(0);`
    expect(first(`${functions} ${statements}`, 2)).toEqual([5, 5])
  })

  test('can be the write of a zbuf or a delay or a restart in the short form', () => {
    expect(first('fn put(z, x) => z.write(x); const z = createZbuf(); put(z, z.read() + 1); out[0] = z.read();')).toEqual([0, 1, 2, 3])
    expect(first('fn put(zs, x) => zs[1].write(x); const zs = createZbufs(2); put(zs, zs[1].read() + 1); out[0] = zs[1].read() + zs[0].read();')).toEqual([0, 1, 2, 3])
    expect(first('fn start(c, x) => c.restart(x); const c = createTimer(); start(c, 1); out[0] = c.read();')).toEqual([Infinity, 0, 1, 2])
  })

  test('has the same code in both forms', () => {
    const compileWith = (body: string) => compile(`fn put(t, z, x) ${body} const t = createTable(4); const z = createZbuf(); z.write(1); put(t, z, in[0]); out[0] = t.read(0);`).patch!.bytes
    expect(compileWith('=> t.write(z.read(), x);')).toEqual(compileWith('{ t.write(z.read(), x); }'))
  })

  test('still gives a value in the short form if an object has a function with that name', () => {
    expect(first('fn put(o, x) => o.write(x); out[0] = put({ write: fn(x) => x * 2 }, 4);', 2)).toEqual([8, 8])
  })

  test('is checked in the short form as well', () => {
    const hint = 'To give one, it has to end with "return", as in "return 1;". Otherwise, call it as a statement of its own, as in'
    const noValue = (name: string, example: string) => `"${name}" gives no value. ${hint} "${example}"`
    expect(findErrors('fn put(a) => a.write(1, 2);\nout[0] = put(t);')).toEqual([`2:10 [put(t)] ${noValue('put', 'put(a);')}`])
    expect(findErrors('fn put(a) => a.write(1, 2); fn f(b) { return put(b); }\nout[0] = f(t);')).toEqual([
      `2:10 [f(t)] This call does not fit "f". ${noValue('put', 'put(a);')}`,
    ])
    expect(findErrors('fn put(a) => a.write(1, 2);\nput(z);')).toEqual(['2:1 [put(z)] This call does not fit "put". "a" has to be a table or a scope, not a zbuf'])
    expect(findErrors('fn put(a) => a.write(1);\nput(z);\nput(z);')).toEqual([
      '3:1 [put(z)] This call does not fit "put". "z" is already written, and a zbuf can only be written once',
    ])
    expect(findErrors('fn put(a) => a.write(1) + 1;\nout[0] = put(z);')).toEqual([
      '2:10 [put(z)] This call does not fit "put". "a.write" gives no value, so it has to be a statement of its own',
    ])
    expect(findErrors('fn put(o) => o.write(1);\nput({ write: fn(x) => x });')).toEqual([
      '2:1 [put({ write: fn(x) => x })] "put" has no effect as a statement, only as a value, as in "out[0] = put(o);"',
    ])
    expect(findErrors('const a = createTable(4, fn(i) => t.write(i, 1));')).toEqual([
      '1:35 [t] "t" is a table outside of the function, which cannot use it. Pass it in as an argument instead',
    ])
    expect(findErrors('fn none(x) { } const a = createTable(4, fn(i) => none(i));')).toEqual([
      '1:41 [fn(i) => none(i)] The function for the items of a table has to return the value of each, as in "return 1;"',
    ])
  })

  test('cannot be used as a value', () => {
    const hint = 'To give one, it has to end with "return", as in "return 1;". Otherwise, call it as a statement of its own, as in "f(a);"'
    expect(findErrors('fn f(a) { a.write(1, 2); }\nout[0] = f(t);')).toEqual([`2:10 [f(t)] "f" gives no value. ${hint}`])
  })

  test('cannot mix a "return" with a value and one without', () => {
    expect(findErrors('fn f(a, x) { if (x) return; a.write(1, 1); return 2; }\nout[0] = f(t, in[0]);')).toEqual([
      '1:21 [return;] This "return" needs a value, because another one in "f" gives one',
    ])
    expect(findErrors('fn f(a, x) { if (x) return 1; a.write(1, 1); }\nout[0] = f(t, in[0]);')).toEqual([
      '1:46 [}] Not every way through "f" ends with "return". Add one for the rest at the end, as in "return 1;"',
    ])
  })
})

describe('a function that gives a value', () => {
  test('can be called as a statement if it changes memory that it was given', () => {
    expect(first('fn next(z) { z.write(z.read() + 1); return z.read(); } const z = createZbuf(); next(z); out[0] = z.read();')).toEqual([0, 1, 2, 3])
  })

  test('has no effect as a statement otherwise', () => {
    const message = '"f" has no effect as a statement, only as a value, as in "out[0] = f(a);"'
    expect(findErrors('fn f(a) => a.read(1);\nf(t);\nout[0] = f(t);')).toEqual([`2:1 [f(t)] ${message}`])
  })
})

describe('the order', () => {
  // "f" writes the item that is read next to it.
  const order = (expression: string) =>
    first(`fn f(t, x) { t.write(0, x); return 10; }
      fn add(a, b) => a * 100 + b;
      const t = createTable([1]);
      const on = in[0] < 5;
      out[0] = ${expression};
      out[1] = add(on, 0);`, 1)[0]

  test.each([
    ['f(t, 2) + t.read(0)', 12],
    ['t.read(0) + f(t, 2)', 11],
    ['t.read(0) * 100 + f(t, 2) + t.read(0)', 112],
    ['add(t.read(0), f(t, 2))', 110],
    ['add(f(t, 2), t.read(0))', 1002],
    ['add(f(t, 2) + t.read(0), f(t, 3) + t.read(0))', 1213],
    ['max(t.read(0), f(t, 2) * 0) + t.read(0)', 3],
    ['f(t, f(t, 2) + t.read(0)) + t.read(0)', 22],
    ['add(t.read(0), [f(t, 2), t.read(0)][1])', 102],
    ['add(t.read(0), { a: f(t, 2), b: t.read(0) }.b)', 102],
    // Both sides of these always run.
    ['(on ? 7 : f(t, 2)) + t.read(0)', 9],
    ['(on ? t.read(0) : f(t, 2)) + t.read(0)', 3],
    ['(f(t, 2) > 5 ? t.read(0) : 0)', 2],
    ['(on || f(t, 2)) + t.read(0)', 3],
    ['(!on && f(t, 2)) + t.read(0)', 2],
  ])('is from left to right in %s', (expression, expected) => {
    expect(order(expression)).toBe(expected)
  })

  test('is from left to right with memory that changes in a condition and in both of its branches', () => {
    expect(
      first(`fn add(t, x) { t.write(0, t.read(0) + x); return t.read(0); }
        const t = createTable([0]);
        let y = t.read(0);
        if (add(t, 1) > 1) y += add(t, 10); else y += add(t, 100);
        out[0] = y * 1000 + t.read(0);`, 2),
    ).toEqual([101101, 213112])
  })

  test('is that of the passes of a loop', () => {
    expect(
      first(`fn append(t, x) { t.write(0, t.read(0) * 10 + x); }
        const t = createTable([0]);
        for (let i = 1; i < 4; i++) append(t, i);
        out[0] = t.read(0);`, 2),
    ).toEqual([123, 123123])
  })
})

describe('the single write of a zbuf, a delay or a timer', () => {
  const put = 'fn put(a) { a.write(1); }\n'
  const misfit = 'This call does not fit "put".'

  test.each([
    ['put(z);\nput(z);', `3:1 [put(z)] ${misfit} "z" is already written, and a zbuf can only be written once`],
    ['z.write(1);\nput(z);', `3:1 [put(z)] ${misfit} "z" is already written, and a zbuf can only be written once`],
    ['put(d);\nd.write(1);', '3:1 [d.write(1)] "d" is already written, and a delay can only be written once'],
    ['put(zs[1]);\nput(zs[1]);', `3:1 [put(zs[1])] ${misfit} "zs[1]" is already written, and a zbuf can only be written once`],
    ['fn twice(a) { put(a); put(a); }\ntwice(z);', `2:23 [put(a)] ${misfit} "a" is already written, and a zbuf, a delay or a scope can only be written once`],
    ['fn twice(g, a) { g(a); g(a); }\ntwice(put, z);', `3:1 [twice(put, z)] ${misfit} "z" is already written, and a zbuf can only be written once`],
    ['fn both(a, b) { a.write(1); b.write(2); }\nboth(z, z);', '3:1 [both(z, z)] This call does not fit "both". "z" is already written, and a zbuf can only be written once'],
    ['fn f(a) { a.write(1); return a.read(); }\nz.write(f(z));', '3:9 [f(z)] This call does not fit "f". "z" is already written, and a zbuf can only be written once'],
    ['fn start(a) { a.restart(1); }\nstart(c);\nstart(c);', '4:1 [start(c)] This call does not fit "start". "c" already has a "restart", and a timer can only have one'],
    [
      'for (let i = 0; i < 2; i++) put(z);',
      `2:29 [put(z)] ${misfit} "z" is written in every pass of the loop, but a zbuf can only be written once. Create it inside of the loop, so that every pass has a zbuf of its own`,
    ],
    ['fn all(a) { for (let i = 0; i < 2; i++) a.write(i); }\nall(z);', '2:41 [a.write(i)] "a" is written in every pass of the loop, but a zbuf, a delay or a scope can only be written once'],
  ])('is counted across calls in %s', (code, message) => {
    expect(findErrors(put + code)).toEqual([message])
  })

  test('is one per item in a loop', () => {
    expect(findErrors(`${put}for (let i = 0; i < 3; i++) put(zs[i]);`)).toEqual([])
  })

  test('is no rule for a table', () => {
    expect(findErrors('fn put(a) { a.write(1, 1); a.write(2, 1); }\nput(t);\nput(t);\nfor (let i = 0; i < 3; i++) put(t);')).toEqual([])
  })
})

describe('an argument', () => {
  const misfit = 'This call does not fit "f".'

  test.each([
    ['fn f(a) => a.read(1);\nout[0] = f(z);', `2:10 [f(z)] ${misfit} "a" has to be a delay, a table or a curve, not a zbuf`],
    ['fn f(a) => a.read(1);\nout[0] = f(3);', `2:10 [f(3)] ${misfit} "a" has to be a delay, a table or a curve, not a number`],
    ['fn f(a) => a.read(1);\nout[0] = f(zs);', `2:10 [f(zs)] ${misfit} "a" has to be a delay, a table or a curve, not a list of zbufs`],
    ['fn f(a) => a.read();\nout[0] = f(t);', `2:10 [f(t)] ${misfit} "a" has to be a zbuf or a timer, not a table`],
    ['fn f(a) { a.write(1, 1); }\nf(d);', `2:1 [f(d)] ${misfit} "a" has to be a table or a scope, not a delay`],
    ['fn f(a) { a.write(1); return a.length; }\nout[0] = f(z);', `2:10 [f(z)] ${misfit} "a" has to be a delay, not a zbuf`],
    ['fn f(a) => a.length;\nout[0] = f(z);', `2:10 [f(z)] ${misfit} "a" has to be a delay, a table or a list, not a zbuf`],
    ['fn f(a) => a[0].read();\nout[0] = f(t);', `2:10 [f(t)] ${misfit} "a" has to be a list, not a table`],
    ['fn f(a) => a * 2;\nout[0] = f(z);', `2:10 [f(z)] ${misfit} "a" has to be a number, not a zbuf. Its value is "z.read()"`],
    ['fn f(a) => a(2);\nout[0] = f(z);', `2:10 [f(z)] ${misfit} "a" has to be a function, not a zbuf`],
  ])('has to be of the right kind in %s', (code, message) => {
    expect(findErrors(code)).toEqual([message])
  })

  test.each([
    ['a.read() + a.read(1)', '1:25 [read] "a.read" with one value needs a delay, a table or a curve, but "a" is also used as a zbuf or a timer'],
    ['a.length + a.read()', '1:25 [read] "a.read" with no values needs a zbuf or a timer, but "a" is also used as a delay or a table'],
    ['a + a.read()', '1:18 [read] "a" is also used as a number, so it has no member "read"'],
    ['a.read() * a', '1:23 [a] "a" is also used as a zbuf or a timer, so it cannot be a number'],
  ])('cannot be used in two ways, as in %s', (body, message) => {
    // Reported even if nothing calls the function.
    expect(findErrors(`fn f(a) => ${body};`)).toEqual([message])
  })
})

describe('memory', () => {
  const outside = 'is a table outside of the function, which cannot use it. Pass it in as an argument instead'
  const inObject = 'An object cannot hold a table, only a value that is read from it, as in "{ t: t.read(0) }". Pass a table to a function as an argument of its own'
  const inList = 'only numbers, symbols, objects, functions and other lists'

  test.each([
    ['fn f(x) => x * t.read(1);\nout[0] = f(1);', [`1:16 [t] "t" ${outside}`]],
    ['fn f(a) { return a; }\nout[0] = f(t);', ['2:10 [f(t)] This call does not fit "f". A function cannot return a table, only a value that is read from it, as in "return a.read(0);"']],
    ['fn f() { const s = createZbuf(); return s; }\nout[0] = f();', ['1:41 [s] A function cannot return a zbuf, only a value that is read from it, as in "return s.read();"']],
    ['const o = { t };', [`1:13 [t] ${inObject}`]],
    ['const l = [t, zs];', [`1:12 [t] A list in brackets cannot hold a table, ${inList}`, `1:15 [zs] A list in brackets cannot hold a list of zbufs, ${inList}`]],
    [
      'out[0] = (in[0] ? t : z).read(1);',
      [
        '1:19 [t] "?" cannot choose a table, only a value that is read from it, as in "t.read(0)"',
        '1:23 [z] "?" cannot choose a zbuf, only a value that is read from it, as in "z.read()"',
      ],
    ],
  ])('is only passed directly, and not as in %s', (code, messages) => {
    expect(findErrors(code)).toEqual(messages)
  })

  test('counts as read once it is passed to a function that reads it', () => {
    const functions = 'fn put(t) { t.write(0, 1); }\nfn get(t) => t.read(0);\nconst t = createTable(2);\nput(t);\n'
    expect(check(`${functions}out[0] = get(t);`)).toEqual([])
    expect(check('fn put(t) { t.write(0, 1); }\nconst t = createTable(2);\nput(t);\nout[0] = 1;')).toEqual(['warning 2:7 [t] "t" is never read'])
  })
})
