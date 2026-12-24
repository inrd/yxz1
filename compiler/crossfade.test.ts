import { describe, expect, test } from 'bun:test'
import { compile } from './compile'
import { blockSize, check, play, start } from './test-utils'

const source = "const source = createParam({ choices: ['main', 'low', 'high'], default: 'low' });\n"
const slot = 'const slot = createParam(0, 2, 0, { step: 1 });\n'

/** The outputs while the first param takes one value after the other, each for some blocks. */
function playSteps(code: string, steps: readonly (readonly [value: number, blocks: number])[]): number[][] {
  const { instance, play, channels } = start(code)
  const outputs = Array.from({ length: channels.outputs }, () => [] as number[])
  for (const [value, blocks] of steps) {
    instance.setParam(0, value)
    play(blocks).forEach((samples, channel) => outputs[channel]!.push(...samples))
  }
  return outputs
}

/** The first output right at the start, for each value of the first param. */
const computeFor = (code: string, values = [0, 1, 2]) => values.map((value) => playSteps(code, [[value, 1]])[0]![0]!)

const compute = (code: string) => play(code)[0]![0]

/** Changes to another signal, and again in the middle of the fade. */
const steps = [[0, 1], [1, 1], [2, 1], [0, 30]] as const

describe('an object with a param with choices', () => {
  test('starts at the picked signal', () => {
    const code = `${source}const signals = { high: 3, main: 1, low: 2, other: 4 }; out[0] = crossfade(signals, source, 100);`
    expect(computeFor(code)).toEqual([1, 2, 3])
    expect(playSteps(code, [[1, 1]])[0]).toEqual(new Array(blockSize).fill(2))
  })

  test('fades as signals with smoothed levels', () => {
    const signals = 'const main = in[0]; const low = in[1] + 2; const high = sin(in[0]);'
    const [faded] = playSteps(`${source}${signals} out[0] = crossfade({ main, low, high }, source, 500);`, steps)
    const level = (name: string) => `${name} * smooth(source == '${name}', 500)`
    expect(faded).toEqual(playSteps(`${source}${signals} out[0] = ${level('main')} + ${level('low')} + ${level('high')};`, steps)[0]!)
  })

  test('has 1% left to go after the time', () => {
    const [faded] = playSteps(`${source}out[0] = crossfade({ main: 0, low: 1, high: 5 }, source, 100);`, [[0, 1], [1, 1]])
    expect(faded![blockSize + 99]).toBeCloseTo(0.99, 6)
  })

  test('the amounts add up to 1, also when it switches in the middle of a fade', () => {
    const [sum] = playSteps(`${source}out[0] = (crossfade({ main: 1, low: 1, high: 1 }, source, 300) - 1) * 1e9;`, steps)
    for (const difference of sum!) expect(Math.abs(difference)).toBeLessThan(1e-5)
    // So a value between others stays between them.
    const [cutoff] = playSteps(`${source}out[0] = crossfade({ main: 100, low: 1000, high: 400 }, source, 300);`, steps)
    for (const value of cutoff!) expect(value >= 100 && value <= 1000).toBe(true)
  })

  test('gives exactly the picked signal once a fade is done', () => {
    const signals = 'const signals = { main: in[0] / 3, low: sin(in[1]), high: 1 / in[0] };'
    const [difference] = playSteps(`${source}${signals} out[0] = (crossfade(signals, source, 10) - signals[source]) * 1e30;`, [[0, 1], [1, 1], [2, 1], [0, 3]])
    expect(difference!.slice(0, blockSize).every((x) => x === 0)).toBe(true)
    expect(difference!.slice(blockSize, blockSize + 10).every((x) => x !== 0)).toBe(true)
    // 1e-30 is left after 15 times the time.
    expect(difference!.slice(3 * blockSize + 10 * 15 + 2).every((x) => x === 0)).toBe(true)
  })

  test('keeps the sign of zero', () => {
    const [inverse] = playSteps(`${source}out[0] = 1 / crossfade({ main: -0, low: 1, high: 0 }, source, 0);`, [[0, 1], [2, 1], [0, 1]])
    expect([inverse![0], inverse![blockSize], inverse![2 * blockSize]]).toEqual([-Infinity, Infinity, -Infinity])
  })

  test('an infinity or NaN is only heard while its signal is', () => {
    const [samples] = playSteps(`${source}out[0] = crossfade({ main: 1, low: 1 / 0, high: 0 / 0 }, source, 5);`, [[0, 1], [1, 1], [0, 1], [2, 1], [0, 1]])
    const block = (index: number) => samples!.slice(index * blockSize, (index + 1) * blockSize)
    expect(block(0)).toEqual(new Array(blockSize).fill(1))
    expect(block(1)).toEqual(new Array(blockSize).fill(Infinity))
    expect(block(2)[0]).toBe(Infinity)
    expect(block(2).slice(5 * 15 + 2).every((x) => x === 1)).toBe(true)
    expect(block(3).every(Number.isNaN)).toBe(true)
    expect(block(4).slice(5 * 15 + 2).every((x) => x === 1)).toBe(true)
  })

  test('switches at once with a time of 0 or less', () => {
    const signals = 'const signals = { main: in[0], low: in[1], high: 1 };'
    const picked = playSteps(`${source}${signals} out[0] = signals[source];`, steps)
    for (const time of ['0', '-5']) expect(playSteps(`${source}${signals} out[0] = crossfade(signals, source, ${time});`, steps)).toEqual(picked)
  })

  test('starts over with a reset', () => {
    const { instance, play } = start(`${source}out[0] = crossfade({ main: 1, low: 2, high: 3 }, source, 1000);`)
    play(1)
    instance.setParam(0, 2)
    play(1)
    instance.reset()
    expect(play(1)[0]![0]).toBe(3)
  })
})

describe('a list with a number', () => {
  test('has the index rules of a selection', () => {
    const indexes = ['0', '1.9', '2.9999999999999996', '3', '-1', '-0.1', '-1e-20', '-0', '301', '0 / 0', '1 / 0', '-1 / 0', '1e300', '2 ** 60'].map((index) => index.replace('2 ** 60', 'pow(2, 60)'))
    for (const index of indexes) {
      const code = (pick: string) => `let i = ${index}; const list = [10, 20, 30]; out[0] = ${pick};`
      expect(play(code('crossfade(list, i, 50)'))).toEqual(play(code('list[i]')))
    }
  })

  test('fades between the items', () => {
    const list = 'const list = [in[0], in[1], 2];'
    const [faded] = playSteps(`${slot}${list} out[0] = crossfade(list, slot, 500);`, steps)
    const level = (i: number) => `list[${i}] * smooth(slot == ${i}, 500)`
    expect(faded).toEqual(playSteps(`${slot}${list} out[0] = ${level(0)} + ${level(1)} + ${level(2)};`, steps)[0]!)
  })

  test('does not fade while a fraction changes', () => {
    const [samples] = playSteps('const p = createParam(0, 1.9, 1); out[0] = crossfade([1, 2], p, 500);', [[1, 1], [1.5, 1], [1.9, 1]])
    expect(samples!.every((x) => x === 2)).toBe(true)
  })

  test('can be long', () => {
    const items = Array.from({ length: 5000 }, (_, i) => i).join(', ')
    expect(compute(`let i = 4321; out[0] = crossfade([${items}], i, 100);`)).toBe(4321)
  })
})

describe('objects and lists', () => {
  test('fade all of their numbers together', () => {
    const signals = 'const a = { l: in[0], r: [in[1], 1] }; const b = { l: 2, r: [in[0], 5] };'
    const all = playSteps(`${slot}${signals} const o = crossfade([a, b, a], slot, 300); out[0] = o.l; out[1] = o.r[0]; out[2] = o.r[1];`, steps)
    const single = (part: string) => `crossfade([a.${part}, b.${part}, a.${part}], slot, 300)`
    expect(all).toEqual(playSteps(`${slot}${signals} out[0] = ${single('l')}; out[1] = ${single('r[0]')}; out[2] = ${single('r[1]')};`, steps))
  })

  test('share one amount per signal', () => {
    const list = (count: number) => `[${Array.from({ length: count }, (_, i) => `in[${i % 2}]`).join(', ')}]`
    const getSize = (count: number) => compile(`${slot}const x = crossfade([${list(count)}, ${list(count)}, ${list(count)}], slot, 100); let y = 0; for (const v of x) y += v; out[0] = y;`).patch!.bytes.length
    // Less than the three calls of `smooth` that each number would take otherwise.
    const smooth = compile(`${slot}out[0] = smooth(slot, 100);`).patch!.bytes.length - compile(`${slot}out[0] = slot;`).patch!.bytes.length
    expect((getSize(12) - getSize(2)) / 10).toBeLessThan(smooth)
  })

  test('can be named in a declaration', () => {
    expect(computeFor(`${source}const { left, right } = crossfade({ main: { left: 1, right: 2 }, low: { left: 3, right: 4 }, high: { right: 6, left: 5 } }, source, 100); out[0] = left * 10 + right;`)).toEqual([12, 34, 56])
  })
})

describe('a choice that never changes', () => {
  test.each([
    ['a symbol', "crossfade(o, 'low', 100)", "o['low']"],
    ['a constant index', 'crossfade(list, 1, 100)', 'list[1]'],
    ['a fixed index', 'crossfade(list, samplerate, 100)', 'list[samplerate]'],
    ['a list with one item', 'crossfade([in[0]], in[1], 100)', '[in[0]][in[1]]'],
    ['an argument', "pick(o, 'low') + pick(list, 0)", 'o.low + list[0]'],
  ])('%s gives the signal as it is, without memory', (_, faded, picked) => {
    const code = (value: string) => `const o = { main: in[0], low: in[1] }; const list = [in[0], in[1]]; fn pick(from, i) => crossfade(from, i, 100); out[0] = ${value};`
    const getBytes = (value: string) => compile(code(value)).patch!.bytes
    expect(getBytes(faded)).toEqual(getBytes(picked))
  })

  test('can pick what is not a number', () => {
    expect(compute("out[0] = crossfade({ soft: tanh, hard: abs }, 'hard', 100)(-3);")).toBe(3)
  })
})

describe('its memory', () => {
  const clock = 'const clock = createZbuf(); clock.write(clock.read() + 1); const n = clock.read();\n'

  test('stands still in a branch that does not run', () => {
    const [samples] = play(`${clock} if (n < 1 || n >= 100) out[0] = crossfade([0, 1], n >= 1, 1);`)
    expect(samples!.slice(98, 102).map((x) => Number(x.toFixed(6)))).toEqual([0, 0, 0.99, 0.9999])
  })

  test('belongs to each call of a function and each pass of a loop', () => {
    const fade = (i: number) => `crossfade([1, 2, 4], n * ${i}, 3)`
    const separate = play(`${clock} out[0] = ${fade(1)}; out[1] = ${fade(2)};`)
    expect(play(`${clock} fn f(i) => crossfade([1, 2, 4], i, 3); out[0] = f(n * 1); out[1] = f(n * 2);`)).toEqual(separate)
    expect(play(`${clock} for (let i = 0; i < 2; i++) out[i] = crossfade([1, 2, 4], n * (i + 1), 3);`)).toEqual(separate)
  })
})

describe('in functions', () => {
  test('that are given any of its values', () => {
    const object = '{ main: 1, low: 2, high: 3 }'
    expect(computeFor(`${source}fn f(o, name, t) => crossfade(o, name, t); out[0] = f(${object}, source, 9) + f([10, 20], 1, 0);`)).toEqual([21, 22, 23])
    expect(computeFor(`${source}fn f(o) { const { l } = crossfade(o, source, 9); return l; } out[0] = f({ main: { l: 1 }, low: { l: 2 }, high: { l: 3 } });`)).toEqual([1, 2, 3])
    expect(computeFor(`${source}fn f(a, b) => crossfade({ main: a, low: b, high: a }, source, 9); out[0] = f(1, 2) + f([10], [20])[0];`)).toEqual([11, 22, 11])
  })

  test('as a value', () => {
    expect(computeFor(`${source}const fade = crossfade; fn f(pick, o) => pick(o, source, 9); const o = { main: 1, low: 2, high: 3 }; out[0] = fade(o, source, 9) + f(crossfade, o) * 10;`)).toEqual([11, 22, 33])
  })
})

describe('errors', () => {
  const only = '"crossfade" can only fade between numbers, or objects and lists of numbers, but'
  const sameShape = '"crossfade" can only fade between values of the same shape, but'
  const fixedTime = 'The time of "crossfade" has to be fixed once the patch starts, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the tempo or "let" variables'
  const example = 'as in "crossfade(signals, source, msToSamples(20))"'

  test.each([
    // The number of values.
    ['out[0] = crossfade();', [`2:10 [crossfade()] "crossfade" takes three values, ${example}`]],
    ['out[0] = crossfade([1, 2], in[0]);', [`2:10 [crossfade([1, 2], in[0])] "crossfade" takes three values, ${example}`]],
    ['out[0] = crossfade([1, 2], in[0], 5, foo);', [`2:10 [crossfade([1, 2], in[0], 5, foo)] "crossfade" takes three values, ${example}`, '2:38 [foo] Unknown name "foo"']],
    // The time.
    ['out[0] = crossfade([1, 2], in[0], in[1]);', [`2:35 [in[1]] ${fixedTime}`]],
    ['out[0] = crossfade([1, 2], in[0], [5]);', ['2:35 [[5]] This is a list, not a number']],
    ['fn f(x, t) => crossfade([1, 2], x, t); out[0] = f(in[0], 5) + f(in[0], in[1]);', [`2:63 [f(in[0], in[1])] This call does not fit "f". ${fixedTime}`]],
    // The signals and the index, as for a selection.
    ['out[0] = crossfade(in[0], 0, 5);', ['2:20 [in[0]] This is a number, not a list, so it has no items']],
    ["const x = 1; out[0] = crossfade(x, 'low', 5);", ['2:33 [x] "x" is a number, not an object, so it has no members']],
    ['const o = { low: 1 }; out[0] = crossfade(o, source, 5);', [`2:45 [source] "o" needs a member for every choice of "source", but has none for 'main' and 'high'. It has "low"`]],
    ['const o = { low: 1 }; out[0] = crossfade(o, in[0], 5);', ['2:45 [in[0]] "o" is an object, so its index has to be a symbol or a param with choices, not a number']],
    ["const o = { low: 1 }; out[0] = crossfade(o, 'lwo', 5);", ['2:45 [\'lwo\'] "o" has no member "lwo". It has "low"']],
    ['const p = createParam(0, 2, 0); out[0] = crossfade([1, 2], p, 5);', ['2:60 [p] This list has 2 items, so a param as the index has to stay within 0 to 1, unlike "p", which goes from 0 to 2']],
    ['out[0] = crossfade([1, 2], 2, 5);', ['2:28 [2] This list has 2 items, so the index has to be a whole number from 0 to 1, not 2']],
    ['out[0] = crossfade([], in[0], 5);', ['2:24 [in[0]] This list has no items, so there is none to read']],
    // What cannot be faded.
    ["out[0] = crossfade([1, 'a'], in[0], 5);", [`2:24 ['a'] ${only} the item 1 is a symbol`]],
    ['const o = { main: 1, low: tanh, high: 1 }; out[0] = crossfade(o, source, 5);', [
      `2:66 [source] ${only} "o.low" is a function. Choose between the results instead, as in "crossfade({ low: o.low(x), ... }, source, time)"`,
    ]],
    ['const l = [1, tanh]; out[0] = crossfade(l, in[0], 5);', [`2:44 [in[0]] ${only} "l[1]" is a function. Choose between the results instead, as in "crossfade([l[1](x), ...], i, time)"`]],
    ['out[0] = crossfade([[1, 2], [1]], in[0], 5)[0];', [`2:29 [[1]] ${sameShape} the item 1 has only one item, and the item 0 has 2 items`]],
    ['const z = createZbuf(); z.write(1); out[0] = crossfade(z, 0, 5);', ['2:56 [z] "z" is a zbuf, not a number. Its value is "z.read()"']],
    // An error in a value is reported once, and does not hide those in the others.
    ['out[0] = crossfade([1, foo], bar, baz);', ['2:24 [foo] Unknown name "foo"', '2:30 [bar] Unknown name "bar"', '2:35 [baz] Unknown name "baz"']],
    ['out[0] = crossfade([1, 2], slot, in[0]);', ['2:28 [slot] Unknown name "slot"', `2:34 [in[0]] ${fixedTime}`]],
    // Its name.
    ['const crossfade = 1; out[0] = 1;', ['2:7 [crossfade] "crossfade" is part of the language, so it cannot be declared']],
    ['out[0] = crossfade;', [`2:10 [crossfade] "crossfade" is a function, so it has to be called, ${example}`]],
    ['crossfade([1, 2], in[0], 5);', [`2:1 [crossfade([1, 2], in[0], 5)] "crossfade" has no effect as a statement, only as a value, as in "out[0] = crossfade(signals, source, msToSamples(20));"`]],
    // It is not constant.
    ['const d = createDelay(crossfade([1, 2], in[0], 5)); d.write(1); out[0] = d.read(1);', [expect.stringContaining('The maximum of a delay has to be fixed')]],
  ])('%j', (code, errors) => {
    const found = check(source + code).filter((message) => message.startsWith('error'))
    expect(found).toEqual(errors.map((error) => (typeof error === 'string' ? `error ${error}` : error)))
  })

  test('its amounts count towards the size of the patch', () => {
    const items = Array.from({ length: 1000 }, (_, i) => i).join(', ')
    expect(check(`const list = [${items}]; let y = 0; for (let i = 0; i < 50; i++) y += crossfade(list, in[0] + i, 5); out[0] = y;`)).toEqual([
      expect.stringContaining('The patch gets too large with this loop'),
    ])
  })
})
