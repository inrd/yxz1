import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { check, play, start } from './test-utils'

describe('a list', () => {
  test('gives the same bits as a variable for each item', () => {
    expect(play('const a = [in[0] * 2, in[1], 0.25]; out[0] = a[0] + a[1] * a[2]; out[1] = a.length;')).toEqual(
      play('const a = in[0] * 2; const b = in[1]; out[0] = a + b * 0.25; out[1] = 3;'),
    )
  })

  test('can hold numbers, symbols, objects, functions and lists', () => {
    const [output] = play(`const list = [2, 'a', { gain: 3 }, fn(x) => x * 10, tanh, [4, 5],];
      out[0] = list[0] + (list[1] == 'a') * 10 + list[2].gain * 100 + list[3](100) + list[4](0) + list[5][1] * 10000;`)
    expect(output![0]).toBe(51312)
  })

  test('can be a member, an argument, an option with a default and a result', () => {
    const [output] = play(`const o = { levels: [1, 2, 3] };
      fn last(list) { return list[list.length - 1]; }
      fn pick({ list = [7, 8], i = 0 }) { return list[i]; }
      fn pair(x) { return [x, x * 2]; }
      out[0] = last(o.levels) + pick() * 10 + pick({ list: o.levels, i: 1 }) * 100 + pair(4)[1] * 1000 + last(pair(3)) * 10000;`)
    expect(output![0]).toBe(68273)
  })

  test('keeps the values that its items had when it was created', () => {
    expect(play('let a = 1; const list = [a, a * 2]; a = 5; out[0] = list[0] + list[1] * 10 + a * 100;')[0]![0]).toBe(521)
  })

  test('computes each item once', () => {
    const source = (uses: string) => `const list = [sin(in[0])]; out[0] = ${uses};`
    expect(compile(source('list[0] + list[0]')).patch!.bytes.length - compile(source('list[0]')).patch!.bytes.length).toBeLessThan(10)
  })

  test('has constant items and a constant length if the values are', () => {
    const { channels } = start(`const list = [1, 2, samplerate];
      const z = createZbuf(list[1]);
      z.write(0);
      const d = createDelay(list[2] / 100);
      d.write(in[list.length]);
      out[list[0]] = z.read() + d.read(1);`)
    expect(channels).toEqual({ inputs: 4, outputs: 2 })
  })

  test('is told apart from an object with a length', () => {
    expect(play('fn size(x) { return x.length; } out[0] = size([1, 2, 3]) + size({ length: 10 });')[0]![0]).toBe(13)
    expect(play('const { length } = [1, 2]; out[0] = length;')[0]![0]).toBe(2)
  })

  test('can be chosen by a constant condition', () => {
    expect(play("fn notes(mode) { return mode == 'major' ? [0, 4, 7] : [0, 3, 7]; } out[0] = notes('major')[1] * 10 + notes('minor')[1];")[0]![0]).toBe(43)
  })
})

const unknownIndex = 'The index of an item has to be known while compiling, so it cannot depend on inputs, params, zbufs, delays, timers, tables, the sample rate or "let" variables'

describe('errors', () => {
  test.each([
    // The index.
    ['out[0] = a[2];', ['error 2:12 [2] "a" has 2 items, so the index has to be a whole number from 0 to 1, not 2']],
    ['out[0] = a[-1] + a[0.5];', [
      'error 2:12 [-1] "a" has 2 items, so the index has to be a whole number from 0 to 1, not -1',
      'error 2:20 [0.5] "a" has 2 items, so the index has to be a whole number from 0 to 1, not 0.5',
    ]],
    ['out[0] = a[in[0]];', [`error 2:12 [in[0]] ${unknownIndex}`]],
    ['let i = 1; out[0] = a[i];', [`error 2:23 [i] ${unknownIndex}`]],
    ['out[0] = [][0] + [5][1];', [
      'error 2:13 [0] This list has no items, so there is none to read',
      'error 2:22 [1] This list has only one item, so the index has to be 0, not 1',
    ]],
    // Not a number.
    ['out[0] = a;', ['error 2:10 [a] "a" is a list, not a number. Use one of its items, as in "a[0]"']],
    ['out[0] = a * 2 + [a][0];', [
      'error 2:10 [a] "a" is a list, not a number. Use one of its items, as in "a[0]"',
      'error 2:18 [[a][0]] This is a list, not a number',
    ]],
    ['const z = createZbuf(); z.write(a); out[0] = z.read();', ['error 2:33 [a] "a" is a list, not a number. Use one of its items, as in "a[0]"']],
    ['out[0] = a == [1, 2];', ['error 2:10 [a == [1, 2]] Lists cannot be compared. Compare their items instead, as in "a[0] == b[0]"']],
    ["out[0] = a == 'x';", ['error 2:10 [a] "a" is a list, so it cannot be compared with a symbol']],
    ['const b = in[0] > 0 ? a : [3, 4]; out[0] = b[0];', ['error 2:11 [in[0] > 0] This condition can change while the patch plays, so it can only choose between numbers, not lists']],
    // Never changes.
    ['a[0] = 5;', ['error 2:1 [a[0]] An item of a list cannot be assigned, because a list never changes']],
    ['a[0] += 5;', ['error 2:1 [a[0]] An item of a list cannot be assigned, because a list never changes']],
    ['const o = { a }; o.a[0] = 5;', ['error 2:18 [o.a[0]] An item of a list cannot be assigned, because a list never changes']],
    ['fn f(x) { x[0]++; return 1; } out[0] = f(a);', ['error 2:11 [x[0]] An item of a list cannot be assigned, because a list never changes']],
    ['a = 5;', ['error 2:1 [a] "a" is declared with const, so it cannot be assigned again']],
    ['let b = a;', ['error 2:9 [a] "b" is declared with let, so it cannot be a list, which never changes. Use const instead']],
    // Members and calls.
    ['out[0] = a.size + a.push(3);', [
      'error 2:12 [size] "a" is a list, so it has no member "size", only "length"',
      'error 2:21 [push] "a" is a list, so it has no member "push", only "length"',
    ]],
    ['out[0] = a.length();', ['error 2:10 [a.length()] "a.length" is a number, so it cannot be called. Without the parentheses, "a.length" is its value']],
    ['out[0] = a(1);', ['error 2:10 [a(1)] "a" is a list, so it cannot be called']],
    ['out[0] = a[0](1);', ['error 2:10 [a[0](1)] "a[0]" is a number, so it cannot be called. To multiply, write "a[0] * (...)"']],
    ['out[0] = [tanh][0](1, 2);', ['error 2:10 [[tanh][0](1, 2)] This function takes one value, as in "f(in[0])"']],
    // What it cannot hold.
    ['const z = createZbuf(); const b = [z]; out[0] = 1;', ['error 2:36 [z] A list in brackets cannot hold a zbuf, only numbers, symbols, objects, functions and other lists']],
    ['const b = [createZbuf(), createDelay(9), createTimer()];', [
      'error 2:12 [createZbuf()] A list in brackets cannot hold a zbuf, only numbers, symbols, objects, functions and other lists. To create several at once, write "const zs = createZbufs(4);"',
      'error 2:26 [createDelay(9)] A list in brackets cannot hold a delay, only numbers, symbols, objects, functions and other lists. To create several at once, write "const lines = createDelays([1031, 1327]);"',
      'error 2:42 [createTimer()] A list in brackets cannot hold a timer, only numbers, symbols, objects, functions and other lists',
    ]],
    ['const b = [1, c]; out[0] = b[0] + b[1];', ['error 2:15 [c] Unknown name "c"']],
    // In functions.
    ['fn f(x) { return x[0] + x; } out[0] = f(a);', ['error 2:25 [x] "x" is also used as a list, so it cannot be a number']],
    ['fn f(x) { return x * 2 + x[0]; } out[0] = f(a);', ['error 2:26 [x[0]] "x" is also used as a number, so it has no items']],
    ['fn f(x, i) { return x[i]; } out[0] = f(a, 1) + f(a, 2) + f(a, in[0]) + f(3, 0);', [
      'error 2:48 [f(a, 2)] This call does not fit "f". "x" has 2 items, so the index has to be a whole number from 0 to 1, not 2',
      `error 2:58 [f(a, in[0])] This call does not fit "f". ${unknownIndex}`,
      'error 2:72 [f(3, 0)] This call does not fit "f". "x" is a number, not a list, so it has no items',
    ]],
    ['fn f({ list = [1] }) { return list[0]; } out[0] = f([1]);', ['error 2:53 [[1]] The options of "f" have to be in braces, as in "{ list: [1, 2] }"']],
  ])('%j', (source, errors) => {
    expect(check(`const a = [1, 2];\n${source}`)).toEqual(errors)
  })

  // While typing.
  test.each([
    ['out[0] = a[;', 'error 1:12 [;] Expected a value, found ";"'],
    ['out[0] = a[1;', 'error 1:13 [;] Expected "]", found ";"'],
    ['out[0] = a.b[1;', 'error 1:15 [;] Expected "]", found ";"'],
    ['out[0] = a[1][', 'error 1:15 [] Expected a value, found the end of the code'],
    ['a.b[0];', 'error 1:7 [;] Expected "(", found ";"'],
    ['const a = [1, 2\nout[0] = 1;', 'error 2:1 [out] Expected "," or "]", found "out"'],
  ])('%j', (source, error) => {
    expect(check(source)).toEqual([error])
  })
})

test('warns about a list that is never read', () => {
  expect(check('const a = [1, 2]; fn f(b) { const c = [b]; return b[0]; } out[0] = f([1]);')).toEqual([
    'warning 1:7 [a] "a" is never read',
    'warning 1:35 [c] "c" is never read',
  ])
})
