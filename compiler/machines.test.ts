import { describe, expect, test } from 'bun:test'
import { limitValue } from '../runtime/params'
import { compile, type CompileOptions } from './compile'
import { describeDiagnostics, startPatch } from './test-utils'

const machines = {
  Count: 'const step = createParam(1, 9, 2);\nconst z = createZbuf();\nz.write(z.read() + step);\nout[0] = z.read();',
  Half: 'out[0] = in[0] * 0.5;',
  Swap: 'out[0] = in[1];\nout[1] = in[0];',
  Hiss: 'const a = noise(); out[0] = a;',
}
const libs = new Map([['Tools', 'const last = 1; export const now = beats * 1000; export fn twice(x) => x * 2 * last;']])

const compileWith = (source: string, others: Record<string, string> = {}, options: CompileOptions = {}) =>
  compile(source, libs, { machines: new Map(Object.entries({ ...machines, ...others })), ...options })

const check = (source: string, others?: Record<string, string>) => describeDiagnostics(source, compileWith(source, others).diagnostics)

/** A patch that compiles without any warning. */
function getPatch(source: string, others?: Record<string, string>) {
  const { patch, diagnostics } = compileWith(source, others)
  expect(describeDiagnostics(source, diagnostics)).toEqual([])
  return patch!
}

const play = (source: string, others?: Record<string, string>) => startPatch(getPatch(source, others)).play()

/** What a patch without machines plays. */
const playAlone = (source: string) => startPatch(compile(source, libs).patch!).play()

const getNames = (source: string, others?: Record<string, string>) => getPatch(source, others).params.map(({ name }) => name)

/** Ports that are no pairs. */
const single = (...names: string[]) => names.map((name) => ({ name, isPair: false }))

describe('a machine', () => {
  test('gives a number for a single output, and takes one for a single input', () => {
    expect(play("const half = useMachine('Half'); out[0] = half(in[0]) + 1;")).toEqual(playAlone('out[0] = in[0] * 0.5 + 1;'))
  })

  test('gives a list for several outputs, and takes one for several inputs', () => {
    const swapped = playAlone('out[0] = in[1]; out[1] = in[0];')
    expect(play("const swap = useMachine('Swap'); const y = swap([in[0], in[1]]); out[0] = y[0]; out[1] = y[1];")).toEqual(swapped)
    // What one gives fits into the next.
    const chain = "const a = useMachine('Swap'); const b = useMachine('Swap'); const c = useMachine('Swap'); const y = c(b(a([in[0], in[1]]))); out[0] = y[0]; out[1] = y[1];"
    expect(play(chain)).toEqual(swapped)
  })

  test('can make lists, also of its sliders', () => {
    const Levels = 'const levels = createParamTable(3, 0, 9, [1, 2, 3]); let sum = 0; for (const x of makeList(levels)) sum += x; out[0] = sum + makeList(3, fn(i) => i * 10)[2];'
    expect(play("const a = useMachine('Levels'); out[0] = a();", { Levels })[0]![0]).toBe(26)
  })

  test('has memory of its own for each instance', () => {
    const [first, second] = play("const a = useMachine('Count'); const b = useMachine('Count'); out[0] = a(); out[1] = b() * 2;")
    expect(first!.slice(0, 4)).toEqual([0, 2, 4, 6])
    expect(second!.slice(0, 4)).toEqual([0, 4, 8, 12])
  })

  test.each([
    'let sum = 1; for (let i = 0; i < 2; i++) sum += in[i]; out[0] = sum; out[0] *= 2;',
    'if (in[0] > 0) out[0] = 1; else out[1] = in[1];',
    'if (in[0] > 0) out[2] = 1;',
    'out[0] = 1; if (in[0] > 0) out[0] += in[1]; out[1] = in[0];',
    'out[0] += in[1]; out[0] -= in[0]; out[0] = in[0];',
    'fn f(x) { const d = createDelay(9); d.write(x); if (x > 0) return d.read(3); return 0; } out[0] = f(in[0]) + f(in[1]);',
    'const t = createTimer(); t.restart(in[0] > 0.3); const s = createTable(9); s.write(t.read(), in[1]); out[0] = s.read(1); out[1] = smooth(t.read(), 10);',
    "const { twice, now } = useLib('Tools'); out[0] = twice(in[0]) + in[1] * now + beats;",
  ])('plays the same as by itself: %s', (machine) => {
    const alone = playAlone(machine)
    const { inputs, outputs } = compile(machine, libs).patch!.channels
    const input = inputs === 1 ? 'in[0]' : '[in[0], in[1]]'
    const assignments = Array.from({ length: outputs }, (_, i) => `out[${i}] = y${outputs === 1 ? '' : `[${i}]`};`).join(' ')
    expect(play(`const m = useMachine('M'); const y = m(${input}); ${assignments}`, { M: machine })).toEqual(alone)
    // The variables around it are not those of the machine.
    expect(play(`let sum = 5; const m = useMachine('M'); const y = m(${input}); sum += 1; ${assignments} if (sum < 0) out[0] = 9;`, { M: machine })).toEqual(alone)
  })

  test('takes the values that its inputs have where it is called', () => {
    expect(play("const half = useMachine('Half'); let x = in[0]; const y = half(x); x = 7; out[0] = y;")).toEqual(playAlone('out[0] = in[0] * 0.5;'))
  })

  test('compiles with constant inputs just as with others', () => {
    const pick = 'const LIST = [1, 2, 3]; out[0] = LIST[in[0]];'
    expect(play("const m = useMachine('Pick'); out[0] = m(4);", { Pick: pick })[0]![0]).toBe(2)
  })

  test('stands still in a branch that does not run', () => {
    const [output] = play("const count = useMachine('Count'); const n = createZbuf(); n.write(1 - n.read()); if (n.read()) out[0] = count();")
    expect(output!.slice(0, 8)).toEqual([0, 0, 0, 2, 0, 4, 0, 6])
  })

  test('in a branch does not keep what the patch computes with the same lib from working', () => {
    const lib = "const { now } = useLib('Tools'); out[0] = now;"
    const [output] = play("const m = useMachine('M'); if (in[0] > 2) out[1] = m(); const { now } = useLib('Tools'); out[0] = now;", { M: lib })
    expect(output).toEqual(playAlone(lib)[0]!)
  })

  test('has other noise in each instance, which stays the same wherever it is called', () => {
    const start = "const a = useMachine('Hiss'); const b = useMachine('Hiss');"
    const [a, b] = play(`${start} out[0] = a(); out[1] = b();`)
    expect(a).not.toEqual(b)
    expect(play(`${start} const y = b(); const n = noise(); const x = a() + n * 0; out[0] = x; out[1] = y;`)).toEqual([a!, b!])
  })

  test('has params with the name of the instance in front', () => {
    const all = `const tone = createParam(1, 9, 2, { mid: 3 }); const wave = createParam({ choices: ['a', 'b'] }); const hit = createButton();
      const steps = createParamTable(2, 0, 1, 0); const mix = createParamMatrix(['x'], ['y'], 0, 1, 0);
      out[0] = tone + (wave == 'a') + hit + steps.read(0) + mix.read('x', 'y');`
    const { params } = getPatch("const tone = createParam(0, 1, 0); const m = useMachine('All'); out[0] = m() * tone;", { All: all })
    expect(params.map(({ name }) => name)).toEqual(['tone', 'm.tone', 'm.wave', 'm.hit', 'm.steps', 'm.mix'])
    expect(params.flatMap(({ items }) => items?.map(({ name }) => name) ?? [])).toEqual(['m.steps 0', 'm.steps 1', 'm.mix x y'])
    expect(params[1]).toEqual({ id: 1, name: 'm.tone', min: 1, max: 9, default: 2, mid: 3 })
  })

  test('has knobs of its own for each instance', () => {
    const patch = getPatch("const a = useMachine('Count'); const b = useMachine('Count'); out[0] = a(); out[1] = b();")
    expect(patch.params).toMatchObject([{ id: 0, name: 'a.step' }, { id: 1, name: 'b.step' }])
    const { instance, play } = startPatch(patch)
    instance.setParam(1, 5)
    expect(play().map((output) => output[1])).toEqual([2, 5])
  })

  test('names its delays and tables after the instance', () => {
    const { delayNames, tableNames } = getPatch("const m = useMachine('M'); out[0] = m();", {
      M: 'fn f() { const line = createDelay(9); line.write(1); return line.read(2); } const t = createTable([1]); out[0] = f() + t.read(0);',
    })
    expect([delayNames, tableNames]).toEqual([['m.line in f'], ['m.t']])
  })

  test('can go by another name', () => {
    expect(getNames("const a = useMachine('Count'); const list = [a]; const { b } = { b: list[0] }; out[0] = b();")).toEqual(['a.step'])
  })

  test('gives no warnings about its own code', () => {
    expect(check("const m = useMachine('M'); out[0] = m();", { M: 'const a = 1; fn f(x) => 1; out[0] = 1;' })).toEqual([])
  })
})

describe('outputs with names', () => {
  const seq = { Seq: 'out.note = 60 + in[0]; out.gate = in[0] > 0;' }
  const numbered = playAlone('out[0] = 60 + in[0]; out[1] = in[0] > 0;')

  test('are the members of what the call gives', () => {
    expect(play("const seq = useMachine('Seq'); const s = seq(in[0]); out[0] = s.note; out[1] = s.gate;", seq)).toEqual(numbered)
    expect(play("const seq = useMachine('Seq'); const { gate, note } = seq(in[0]); out[1] = gate; out[0] = note;", seq)).toEqual(numbered)
    expect(play("const seq = useMachine('Seq'); out[0] = seq(in[0]).note;", seq)).toEqual([numbered[0]!])
  })

  test('are members also if there is only one', () => {
    expect(play("const m = useMachine('One'); out[0] = m().mix;", { One: 'out.mix = 3;' })[0]![0]).toBe(3)
    expect(check("const m = useMachine('One'); out[0] = m();", { One: 'out.mix = 3;' })).toEqual([
      'error 1:39 [m()] "m(...)" is an object with the output "mix", not a number. Use that, as in "m(...).mix"',
    ])
  })

  const sound = 'is an object with the output "signal", not a number. Use that, as in'
  test.each([
    ['out = echo({ signal: 1 });', `[echo({ signal: 1 })] "echo(...)" ${sound} "echo(...).signal"`],
    ['const y = echo(); out = y;', `[y] "y" ${sound} "y.signal"`],
    ['out = other({ signal: echo() }).signal;', `[echo()] "echo(...)" ${sound} "echo(...).signal"`],
    // Only one side fits here.
    ['out[0] = echo();', `[echo()] "echo(...)" ${sound} "echo(...).signal[0]"`],
    ['out = echo() * 2;', `[echo()] "echo(...)" ${sound} "echo(...).signal[0]"`],
    ['out = mono({ signal: echo() }).low;', `[echo()] "echo(...)" ${sound} "echo(...).signal[0]"`],
    ['out = mono();', '[mono()] "mono(...)" is an object with the outputs "low" and "high", not a number. Use one of them, as in "mono(...).low"'],
    ['out[0] = echo()[1];', '[echo()[1]] "echo(...)" is an object with the output "signal", not a list, so it has no items. Use that, as in "echo(...).signal[1]"'],
    ['const y = echo(); for (let i = 0; i < 1; i++) out[0] = y[i];', '[y[i]] "y" is an object with the output "signal", not a list, so it has no items. Use that, as in "y.signal[i]"'],
    ['out[0] = echo()[2];', '[echo()[2]] "echo(...)" is an object with the output "signal", not a list, so it has no items. Use that, as in "echo(...).signal[0]"'],
    ['out[0] = mono()[0];', '[mono()[0]] "mono(...)" is an object with the outputs "low" and "high", not a list, so it has no items. Use one of them, as in "mono(...).low"'],
    ['out = mono({ level: echo() }).low;', '[echo()] "level" of "mono" has to be a number, not an object with the output "signal"'],
  ])('are named by the error if one is forgotten, as in %j', (source, expected) => {
    const others = {
      Echo: 'out.signal = [in.signal[0], in.signal[1]];',
      Mono: 'const level = createParam(0, 1, 1); out.low = in.signal * level; out.high = in.signal;',
    }
    const errors = check(`const echo = useMachine('Echo'); const other = useMachine('Echo'); const mono = useMachine('Mono'); ${source}`, others).filter((message) => message.startsWith('error'))
    expect(errors.map((message) => message.replace(/^error \d+:\d+ /, ''))).toEqual([expected])
  })

  test('are channels in the order of the code, with the names next to them', () => {
    const { channels, outputPorts } = getPatch('for (let i = 0; i < 2; i++) { if (i == 1) out.b = 1; else out.a = 2; } if (in[0] > 0) { oversample (2) out.c = 3; } out.a += 1;')
    expect([channels, outputPorts]).toEqual([{ inputs: 1, outputs: 3 }, single('b', 'a', 'c')])
    expect(getPatch('out[1] = 1;').outputPorts).toBeNull()
  })

  test('are there also if the code that assigns them never runs', () => {
    const outputs = play("const m = useMachine('M'); const { a, b } = m(); out[0] = a; out[1] = b;", { M: 'const isOn = 0; if (isOn) out.a = 1; out.b = 2;' })
    expect(outputs.map(([first]) => first)).toEqual([0, 2])
  })

  test.each([
    'out.a = in[0]; out.b = in[1];',
    'out.a += in[1]; out.a -= in[0]; out.b = 1; out.b++;',
    'if (in[0] > 0) out.a = 1; else out.b = in[1];',
    'out.a = 1; if (in[0] > 0) out.a += in[1]; out.b = in[0];',
    'let sum = 0; out.a = 1; oversample (4) { sum += in[0]; out.b = sum; out.a += in[1]; }',
    'for (let i = 0; i < 2; i++) { out.a += in[i]; if (in[i] > 0) out.b = i; }',
  ])('play the same as with numbers, also in a machine in a machine: %s', (code) => {
    const alone = playAlone(code.replaceAll('out.a', 'out[0]').replaceAll('out.b', 'out[1]'))
    expect(playAlone(code)).toEqual(alone)
    const outer = "const inner = useMachine('Inner'); const { a, b } = inner([in[0], in[1]]); out.a = a; out.b = b;"
    expect(play("const m = useMachine('Outer'); const y = m([in[0], in[1]]); out[0] = y.a; out[1] = y.b;", { Inner: code, Outer: outer })).toEqual(alone)
  })

  test('can be called like names of the language', () => {
    expect(play("const m = useMachine('M'); const y = m(); out[0] = y.in + y.out + y.noise;", { M: 'out.in = 1; out.out = 2; out.noise = 4;' })[0]![0]).toBe(7)
  })

  test('can be one more without changing the noise of the others', () => {
    expect(playAlone('out.b = 1; out.a = noise();')[1]).toEqual(playAlone('out.a = noise();')[0]!)
  })

  const names = (count: number) => Array.from({ length: count }, (_, i) => `out.n${i} = ${i};`).join(' ')
  test('can be as many as there are channels', () => {
    expect(getPatch(names(32)).channels.outputs).toBe(32)
    expect(check(names(33))).toEqual([expect.stringMatching(/\[out\.n32\] There can be at most 32 outputs in all, and "out\.n32" is one more$/)])
  })

  const useNamesOrNumbers = 'Use either names or numbers for all of them'
  test.each([
    ['out[0] = 1; out.a = 2;', `error 1:13 [out.a] The outputs above have no names, so this one cannot have one. ${useNamesOrNumbers}`],
    ['if (0) out.a = 1; out[0] += 2;', `error 1:19 [out[0]] The outputs above have names, so this one cannot have a number. ${useNamesOrNumbers}`],
    ['out.a = 1; out.b = out.a;', 'error 1:20 [out] Outputs cannot be read'],
    ['out.a', 'error 1:6 [] Expected "=", found the end of the code'],
    ['fn f(x) { out.a = x; return x; } out.b = f(1);', 'error 1:11 [out.a] A function cannot use "out". Return the value instead, and assign it where "f" is called, as in "out.a = f(...);"'],
    ["const m = useMachine('Seq'); out.a = m(1).pitch;", 'error 1:43 [pitch] "m(...)" has no member "pitch". It has "note" and "gate"'],
    ["const m = useMachine('Mixed'); out.a = m();", `error 1:11 [useMachine('Mixed')] The machine "Mixed" has an error in line 2: The outputs above have names, so this one cannot have a number. ${useNamesOrNumbers}`],
  ])('reports the right error for %j', (source, expected) => {
    expect(check(source, { ...seq, Mixed: 'out.a = 1;\nout[1] = 2;' })).toEqual([expected])
  })
})

describe('outputs of cv', () => {
  const both = { Both: 'cv.gate = in[0] > 0; out.left = in[0]; cv.note = 60; out.right = 2;' }

  test('are in the same object as those of out', () => {
    const expected = playAlone('out[0] = in[0] > 0; out[1] = in[0]; out[2] = 60; out[3] = 2;')
    expect(play("const m = useMachine('Both'); const { gate, left, note, right } = m(in[0]); out[0] = gate; out[1] = left; out[2] = note; out[3] = right;", both)).toEqual(expected)
  })

  test('are channels behind those that are heard, and play nothing', () => {
    const patch = getPatch(both.Both)
    expect([patch.channels, patch.outputPorts]).toEqual([{ inputs: 1, outputs: 2, cv: 2 }, single('left', 'right', 'gate', 'note')])
    expect(startPatch(patch).play()).toEqual(playAlone('out[0] = in[0]; out[1] = 2;'))
    expect(getPatch('cv.a = 1; out.b = 2;').channels).toEqual({ inputs: 0, outputs: 1, cv: 1 })
    expect(startPatch(getPatch('cv.a = 100;')).play()).toEqual([])
    expect(getPatch('out.a = 1;').channels.cv).toBeUndefined()
  })

  test.each([
    'cv.a += in[1]; cv.a -= in[0]; out.b = 1; cv.a++;',
    'if (in[0] > 0) cv.a = 1; else out.b = in[1];',
    'let sum = 0; cv.a = 1; oversample (4) { sum += in[0]; out.b = sum; cv.a += in[1]; }',
    'for (let i = 0; i < 2; i++) { cv.a += in[i]; if (in[i] > 0) out.b = i; }',
  ])('work like those of out, also in a machine in a machine: %s', (code) => {
    const outer = "const inner = useMachine('Inner'); const { a, b } = inner([in[0], in[1]]); cv.a = a; out.b = b;"
    expect(play("const m = useMachine('Outer'); const y = m([in[0], in[1]]); out[0] = y.a; out[1] = y.b;", { Inner: code, Outer: outer })).toEqual(
      playAlone(code.replaceAll('cv.a', 'out[0]').replaceAll('out.b', 'out[1]')),
    )
  })

  const needsNames = 'Next to "cv", the outputs of "out" need names too, as in "out.level"'
  test.each([
    ['out[0] = 1; cv.a = 2; out[1] = 3;', [`error 1:1 [out[0]] ${needsNames}`, `error 1:23 [out[1]] ${needsNames}`]],
    ['out.a = 1; cv.a = 2;', ['error 1:12 [cv.a] "a" is an output of "out" already, so "cv" needs another name for this one']],
    ['if (in[0] > 0) cv.a = 1; else out.a = 2;', ['error 1:31 [out.a] "a" is an output of "cv" already, so "out" needs another name for this one']],
    ['cv = 1;', ['error 1:1 [cv] An output of "cv" needs a name, as in "cv.gate"']],
    ['cv[0] = 1;', ['error 1:1 [cv[0]] An output of "cv" needs a name, as in "cv.gate"']],
    ['cv.a = 1; cv.b = cv.a;', ['error 1:18 [cv] Outputs cannot be read']],
    ['fn f(x) { cv.a = x; return x; } cv.b = f(1);', ['error 1:11 [cv.a] A function cannot use "cv". Return the value instead, and assign it where "f" is called, as in "cv.a = f(...);"']],
    ['const cv = 1; out[0] = cv;', [expect.stringMatching(/^error 1:7 \[cv\] "cv" is part of the language/), 'error 1:24 [cv] Outputs cannot be read']],
    [Array.from({ length: 33 }, (_, i) => `${i % 2 ? 'cv' : 'out'}.n${i} = 1;`).join(' '), [expect.stringContaining('[cv.n31] There can be at most 32 outputs in all, and "cv.n31" is one more')]],
  ])('report the right errors for %j', (source, expected) => {
    expect(check(source)).toEqual(expected)
  })
})

describe('inputs with names', () => {
  const vca = { Vca: 'const level = createParam(0, 1, 1); out[0] = in.signal * level + in.offset;' }

  test('are set in the braces of the call, next to the params, in any order', () => {
    expect(play("const vca = useMachine('Vca'); out[0] = vca({ offset: in[1], level: 0.5, signal: in[0] });", vca)).toEqual(playAlone('out[0] = in[0] * 0.5 + in[1];'))
    expect(play("const vca = useMachine('Vca'); const signal = in[0]; out[0] = vca({ signal });", vca)).toEqual(playAlone('out[0] = in[0];'))
  })

  test('are silent if they are not set', () => {
    expect(play("const vca = useMachine('Vca'); out[0] = vca({ offset: in[1] });", vca)).toEqual(playAlone('out[0] = in[1];'))
    for (const call of ['vca()', 'vca({})', 'vca({ level: 1 })']) expect(play(`const vca = useMachine('Vca'); out[0] = ${call} + 1;`, vca)).toEqual(playAlone('out[0] = 1;'))
  })

  test('have no range, unlike params', () => {
    expect(play("const vca = useMachine('Vca'); out[0] = vca({ signal: in[0] * 1000, offset: -5000 });", vca)).toEqual(playAlone('out[0] = in[0] * 1000 - 5000;'))
  })

  test('are channels in the order of the code, with the names next to them', () => {
    const { channels, inputPorts } = getPatch('if (0) out[0] = in.b; else out[0] = in.a; oversample (2) out[0] += [in.b, in.c * 2][0];')
    expect([channels, inputPorts]).toEqual([{ inputs: 3, outputs: 1 }, single('b', 'a', 'c')])
    expect(getPatch('out[0] = in[1];').inputPorts).toBeNull()
    expect(getPatch('out[0] = 1;').inputPorts).toBeNull()
  })

  test.each([
    'out[0] = in.a - in.b;',
    'if (in.a > 0) out[0] = 1; else out[0] = in.b;',
    'let sum = 0; oversample (4) { sum += in.a; out[0] = sum + tanh(in.b); }',
    'fn f(x) { const d = createDelay(9); d.write(x); return d.read(3); } out[0] = f(in.a) + f(in.b);',
    'for (const x of [in.a, in.b]) out[0] += smooth(x, 10);',
  ])('play the same as with numbers, also in a machine in a machine: %s', (code) => {
    const alone = playAlone(code.replaceAll('in.a', 'in[0]').replaceAll('in.b', 'in[1]'))
    expect(playAlone(code)).toEqual(alone)
    const outer = "const inner = useMachine('Inner'); out[0] = inner({ b: in.y, a: in.x });"
    expect(play("const m = useMachine('Outer'); out[0] = m({ x: in[0], y: in[1] });", { Inner: code, Outer: outer })).toEqual(alone)
  })

  test('have nothing to do with how the outputs are written', () => {
    expect(play("const m = useMachine('M'); out[0] = m({ a: in[0] }).b;", { M: 'out.b = in.a;' })).toEqual(playAlone('out[0] = in[0];'))
    expect(play("const m = useMachine('M'); out[0] = m(in[0]).b;", { M: 'out.b = in[0];' })).toEqual(playAlone('out[0] = in[0];'))
  })

  test('can be called like names of the language', () => {
    expect(play("const m = useMachine('M'); out[0] = m({ in: 1, out: 2, noise: 4 });", { M: 'out[0] = in.in + in.out + in.noise;' })[0]![0]).toBe(7)
  })

  const names = (count: number) => `out[0] = ${Array.from({ length: count }, (_, i) => `in.n${i}`).join(' + ')};`
  test('can be as many as there are channels', () => {
    expect(getPatch(names(32)).channels.inputs).toBe(32)
    expect(check(names(33))).toEqual([expect.stringMatching(/\[in\.n32\] There can be at most 32 inputs, and "in\.n32" is one more$/)])
  })

  test('leave it to an object from elsewhere to set only params', () => {
    expect(play("const vca = useMachine('Vca'); const settings = { level: 0.5 }; out[0] = vca(settings) + 1;", vca)).toEqual(playAlone('out[0] = 1;'))
  })

  const useNamesOrNumbers = 'Use either names or numbers for all of them'
  test.each([
    ['out[0] = in.a + in[0];', `error 1:17 [in[0]] The inputs above have names, so this one cannot have a number. ${useNamesOrNumbers}`],
    ['if (0) out[0] = in[0]; out[0] = in.a;', `error 1:33 [in.a] The inputs above have numbers, so this one cannot have a name. ${useNamesOrNumbers}`],
    ['fn f(x) { return x * in.a; } out[0] = f(in.a);', 'error 1:22 [in.a] A function cannot use "in". Give it an argument for the input, and pass "in.a" in where "f" is called'],
    ['const { a } = in; out[0] = a;', 'error 1:15 [in] "in" needs a channel, as in "in[0]", or a name, as in "in.signal"'],
    ...['createParam(0, 1, 0)', 'createButton()', 'createParamTable(3, 0, 1, 0)', "createParamMatrix(['x'], ['y'], 0, 1, 0)", 'createParamCurve(0, 1, [[0, 0], [1, 1]])'].map((creator) => [
      `const a = ${creator}; out[0] = in.a;`,
      'error 1:7 [a] "a" is also an input, as "in.a". The call of a machine sets both by their names, so one of them needs another name',
    ]),
  ])('report the right error for %j', (source, expected) => {
    expect(check(source!)).toEqual([expected!])
  })

  const byNames = '"vca" takes its inputs by their names, in the same braces as its params, as in "vca({ signal: in[0], offset: in[1] })"'
  const onlyBraces = 'Only braces in the call itself can set the inputs of "vca", so that equal names alone connect nothing.'
  test.each([
    ['vca(in[0])', `[vca(in[0])] ${byNames}`],
    ['vca([in[0], in[1]])', `[vca([in[0], in[1]])] ${byNames}`],
    ['vca(in[0], { level: 1 })', `[vca(in[0], { level: 1 })] ${byNames}`],
    ['vca({ signal: 1 }, { level: 1 })', `[vca({ signal: 1 }, { level: 1 })] ${byNames}`],
    ['vca(seq())', `[seq()] ${onlyBraces} Declare a const for the object, such as "values", and write out what each input gets, as in "vca({ signal: values.signal })"`],
    ['vca(some)', `[some] ${onlyBraces} Write out what each input gets, as in "vca({ signal: some.signal })"`],
    ['vca({ signal: seq() })', '[seq()] "seq(...)" is an object with the outputs "gate" and "signal", not a number. Use one of them, as in "seq(...).signal"'],
    ['vca({ signal: [1, 2] })', '[[1, 2]] "signal" of "vca" takes a single number, not a list'],
    ['vca({ sinal: 1 })', '[sinal] "vca" has no input or param "sinal". It has "signal", "offset" and "level"'],
    ['vca({ signal: 1, level: 2 })', '[2] "level" of "vca" goes from 0 to 1, so it cannot be 2'],
  ])('report the right error for the call %s', (call, expected) => {
    const source = `const vca = useMachine('Vca'); const seq = useMachine('Seq'); const some = { signal: 1 }; out[0] = ${call};`
    const errors = check(source, { ...vca, Seq: 'cv.gate = 1; cv.signal = 2;' }).filter((message) => message.startsWith('error'))
    expect(errors.map((message) => message.replace(/^error \d+:\d+ /, ''))).toEqual([expected])
  })

  test('with numbers stay as they are', () => {
    expect(check("const half = useMachine('Half'); out[0] = half({ signal: 1 });")).toEqual(['error 1:50 [signal] "half" has no param "signal". It has none'])
  })
})

describe('pairs', () => {
  const stereo = {
    Swap2: 'out.signal = [in.signal[1], in.signal[0]];',
    Half2: 'const half = fn(x) => [x[0] * 0.5, x[1] * 0.5]; cv.sum = in.signal[0] + in.signal[1]; out.signal = half(in.signal);',
    Mono: 'out.signal = in.signal * 2;',
  }
  const uses = "const swap = useMachine('Swap2'); const half = useMachine('Half2'); const mono = useMachine('Mono');"
  const unused = (used: string) => uses.split(/(?<=;) /).filter((use) => used.includes(`${use.split(' ')[1]}(`)).join(' ')
  const playPair = (value: string) => play(`${unused(value)} const y = ${value}; out[0] = y[0]; out[1] = y[1];`, stereo)

  test('chain under the same name as single numbers, which go to both sides', () => {
    expect(playPair('swap({ signal: [in[0], in[1]] }).signal')).toEqual(playAlone('out[0] = in[1]; out[1] = in[0];'))
    expect(playPair('half({ signal: swap({ signal: [in[0], in[1]] }).signal }).signal')).toEqual(playAlone('out[0] = in[1] * 0.5; out[1] = in[0] * 0.5;'))
    expect(playPair('half({ signal: mono({ signal: in[1] }).signal }).signal')).toEqual(playAlone('const y = in[1] * 2 * 0.5; out[0] = y; out[1] = y;'))
    expect(playPair('swap().signal')).toEqual(playAlone('out[0] = 0; out[1] = 0;'))
  })

  test('are two channels each, in the order of the code', () => {
    const { channels, inputPorts, outputPorts } = getPatch('cv.b = [1, 2]; out.a = in.x; cv.c = in.y; out.signal = [in.y, in.signal[1]]; out.d = 3;')
    expect(channels).toEqual({ inputs: 4, outputs: 4, cv: 3 })
    expect(inputPorts).toEqual([...single('x', 'y'), { name: 'signal', isPair: true }])
    expect(outputPorts).toEqual([...single('a'), { name: 'signal', isPair: true }, ...single('d'), { name: 'b', isPair: true }, ...single('c')])
    expect(playAlone('out.b = 1; out.a = [2, 3]; out.c = 4; out.b += 5;').map(([first]) => first)).toEqual([6, 2, 3, 4])
  })

  test('can be of cv, next to those of out', () => {
    const code = "const m = useMachine('M'); const y = m(); out[0] = y.sides[0]; out[1] = y.sides[1]; out[2] = y.mix; out[3] = y.signal[1];"
    expect(play(code, { M: 'cv.sides = [1, 2]; out.mix = 3; out.signal = [4, 5];' }).map(([first]) => first)).toEqual([1, 2, 3, 5])
  })

  test.each([
    ['out.a = [in[0], in[1]]; out.b = in[0];', 'out[0] = in[0]; out[1] = in[1]; out[2] = in[0];'],
    ['out.b = 1; out.a += [in[1], in[0]]; out.a -= in[0]; out.a *= [2, 3]; out.a++;', 'out[2] = 1; out[0] = (in[1] - in[0]) * 2 + 1; out[1] = (in[0] - in[0]) * 3 + 1;'],
    ['if (in[0] > 0) out.a = [1, in[1]]; else out.b = in[1];', 'if (in[0] > 0) { out[0] = 1; out[1] = in[1]; } else out[2] = in[1];'],
    ['if (in[0] > 0) out.a = in[1] * 2; else out.a = [3, 4]; out.b = 0;', 'if (in[0] > 0) { out[0] = in[1] * 2; out[1] = in[1] * 2; } else { out[0] = 3; out[1] = 4; } out[2] = 0;'],
    ['out.b = 0; out.a = [1, 2]; if (in[0] > 0) out.a += in[1];', 'out[2] = 0; out[0] = 1; out[1] = 2; if (in[0] > 0) { out[0] += in[1]; out[1] += in[1]; }'],
    [
      'let sum = 0; out.a = 1; oversample (4) { sum += in[0]; out.b = sum; out.a += [in[1], sum]; }',
      'let sum = 0; out[0] = 1; out[1] = 1; oversample (4) { sum += in[0]; out[2] = sum; out[0] += in[1]; out[1] += sum; }',
    ],
    ['const x = [in[1], in[0]]; for (let i = 0; i < 2; i++) { out.a += x; out.b += x[i]; }', 'out[0] = in[1] + in[1]; out[1] = in[0] + in[0]; out[2] = in[1] + in[0];'],
    ['let x = in[0]; const y = in[1] > 0 ? [x, 1] : [2, x]; x = 5; out.a = y; out.b = x; out.a += [x, 1];', 'const isUp = in[1] > 0; out[0] = (isUp ? in[0] : 2) + 5; out[1] = (isUp ? 1 : in[0]) + 1; out[2] = 5;'],
  ])('play the same as two numbers, also in a machine in a machine: %s', (code, numbered) => {
    const expected = playAlone(numbered)
    expect(play("const m = useMachine('M'); const y = m([in[0], in[1]]); out[0] = y.a[0]; out[1] = y.a[1]; out[2] = y.b;", { M: code })).toEqual(expected)
    const outer = "const m = useMachine('M'); const y = m([in.x[0], in.x[1]]); out.a = y.a; out.b = y.b;"
    expect(play("const o = useMachine('O'); const y = o({ x: [in[0], in[1]] }); out[0] = y.a[0]; out[1] = y.a[1]; out[2] = y.b;", { M: code, O: outer })).toEqual(expected)
  })

  test('compute a number for both sides only once', () => {
    const [left, right] = playAlone('out.a = [0, 0]; out.a += noise();')
    expect(left).toEqual(right!)
  })

  test('as inputs can be read whole, or on one side only', () => {
    expect(playAlone('for (const x of in.signal) out[0] += x; out[1] = in.signal[1]; out[2] = in.signal.length;')).toEqual(playAlone('out[0] = in[0] + in[1]; out[1] = in[1]; out[2] = 2;'))
    expect(playAlone('out[0] = in.signal[1];')).toEqual(playAlone('out[0] = in[1];'))
    expect(playAlone('for (let i = 0; i < 2; i++) out[i] = in.signal[1 - i];')).toEqual(playAlone('out[0] = in[1]; out[1] = in[0];'))
    expect(playAlone('oversample (2) out[0] = tanh(in.signal[1]); out[1] = in.signal[0];')).toEqual(playAlone('oversample (2) out[0] = tanh(in[1]); out[1] = in[0];'))
  })

  test('count as two of the channels', () => {
    const pairs = (count: number) => Array.from({ length: count }, (_, i) => `out.n${i} = [in.n${i}[0], in.n${i}[1]];`).join(' ')
    expect(getPatch(pairs(16)).channels).toEqual({ inputs: 32, outputs: 32 })
    const errors = check(`${pairs(16)} cv.last = in.last;`)
    expect(errors).toEqual([
      expect.stringMatching(/\[in\.last\] There can be at most 32 inputs, where a pair counts as two, and "in\.last" is one more$/),
      expect.stringMatching(/\[cv\.last\] There can be at most 32 outputs in all, where a pair counts as two, and "cv\.last" is one more$/),
    ])
    expect(check("const m = useMachine('M'); out[0] = m({}).n0[0];", { M: `${pairs(16)}\nout.last = 1;` })).toEqual([expect.stringContaining('The machine "M" has an error in line 2: There can be at most 32 outputs in all')])
  })

  const readSides = '"in.a" is only a pair if its sides are read somewhere, as in "[in.a[0], in.a[1]]"'
  const wholeOnly = 'One side of a pair cannot be assigned by itself. Assign both at once, as in'
  test.each([
    ['out.a = 1; const x = [1, 2]; out.a = x;', 'error 1:38 [x] "out.a" is a single number above, so it cannot be a pair here. Give it both sides there too, as in "out.a = [0, 0];"'],
    ['cv.a = [1, 2, 3];', 'error 1:8 [[1, 2, 3]] "cv.a" takes a number, or a list of two for the left and the right side, as in "cv.a = [left, right];", not a list of 3'],
    ["out.a = [1, 'b'];", "error 1:13 ['b'] 'b' is a symbol, not a number. It can be compared, as in \"mode == 'b'\""],
    ['out.a[0] = 1;', `error 1:1 [out.a[0]] ${wholeOnly} "out.a = [left, right];"`],
    ['cv.a[1]++;', `error 1:1 [cv.a[1]] ${wholeOnly} "cv.a = [left, right];"`],
    ['out[0] = in.a[0] + in.a;', 'error 1:20 [in.a] "in.a" is a list, not a number. Use one of its items, as in "in.a[0]"'],
    ['out[0] = in.a[2];', 'error 1:15 [2] "in.a" has 2 items, so the index has to be a whole number from 0 to 1, not 2'],
    ['fn f(x) => x[0] + x[1]; out[0] = f(in.a);', `error 1:34 [f(in.a)] This call does not fit "f". "x" is a number, not a list, so it has no items. ${readSides}`],
    ['for (const x of in.a) out[0] += x;', `error 1:17 [in.a] "in.a" is a number, not a list, so a loop cannot go through it. ${readSides}`],
    ['fn f(x) { out.a = x; return x; } out.a = [f(1), 1];', 'error 1:11 [out.a] A function cannot use "out". Return the value instead, and assign it where "f" is called, as in "out.a = f(...);"'],
  ])('report the right error for %j', (source, expected) => {
    expect(check(source)).toEqual([expected])
  })

  test.each([
    ['mono({ signal: pair })', '[pair] "signal" of "mono" takes a single number, not a list. Give it one of the items, as in "pair[0]"'],
    ['swap({ signal: [1, 2, 3] })', '[[1, 2, 3]] "signal" of "swap" takes a number, or a list of two for the left and the right side, not a list of 3'],
    ['swap({ signal: half() })', '[half()] "half(...)" is an object with the outputs "signal" and "sum", not a number. Use one of them, as in "half(...).signal"'],
    ['swap(pair)', '[swap(pair)] "swap" takes its inputs by their names, in the same braces as its params, as in "swap({ signal: [in[0], in[1]] })"'],
  ])('report the right error for the call %s', (call, expected) => {
    const errors = check(`${uses} const pair = [1, 2]; const y = ${call};`, stereo).filter((message) => message.startsWith('error'))
    expect(errors.map((message) => message.replace(/^error \d+:\d+ /, ''))).toEqual([expected])
  })
})

describe('out as a whole', () => {
  test.each([
    ['out = [in[1], in[0]];', 'out[0] = in[1]; out[1] = in[0];'],
    ['out = in[0] * 0.5;', 'out[0] = in[0] * 0.5;'],
    ['out = [in[0]];', 'out[0] = in[0];'],
    ['out = [1, in[0], 3];', 'out[0] = 1; out[1] = in[0]; out[2] = 3;'],
    ['const x = [in[0], in[1]]; out = x; out += x; out *= 0.5; out++;', 'out[0] = in[0] * 2 * 0.5 + 1; out[1] = in[1] * 2 * 0.5 + 1;'],
    ['out = in[0]; out[1] += in[1];', 'out[0] = in[0]; out[1] = in[0] + in[1];'],
    ['out[1] = in[1]; out += in[0];', 'out[0] = in[0]; out[1] = in[1] + in[0];'],
    ['for (let i = 0; i < 2; i++) out[i] = in[i]; if (in[0] > 0) out = 0;', 'const isOn = !(in[0] > 0); out[0] = isOn ? in[0] : 0; out[1] = isOn ? in[1] : 0;'],
    ['if (in[0] > 0) out = in[1]; else out = [1, 2];', 'if (in[0] > 0) { out[0] = in[1]; out[1] = in[1]; } else { out[0] = 1; out[1] = 2; }'],
    ['out = [1, 2, 3]; if (in[0] > 0) out = [4, 5];', 'out[2] = 3; if (in[0] > 0) { out[0] = 4; out[1] = 5; } else { out[0] = 1; out[1] = 2; }'],
    ['let sum = 0; oversample (4) { sum += in[0]; out = [tanh(sum), in[1]]; }', 'let sum = 0; oversample (4) { sum += in[0]; out[0] = tanh(sum); out[1] = in[1]; }'],
  ])('plays the same as its channels: %s', (code, numbered) => {
    const expected = playAlone(numbered)
    expect(playAlone(code)).toEqual(expected)
    const input = getPatch(code).channels.inputs === 2 ? '[in[0], in[1]]' : 'in[0]'
    expect(play(`const m = useMachine('M'); out = m(${input});`, { M: code })).toEqual(expected)
  })

  test('takes what a machine gives, whatever that is', () => {
    expect(play("const a = useMachine('Swap'); const b = useMachine('Pair'); out = b({ signal: a([in[0], in[1]]) }).signal;", { Pair: 'out.signal = [in.signal[0] * 2, in.signal[1]];' })).toEqual(
      playAlone('out[0] = in[1] * 2; out[1] = in[0];'),
    )
    expect(play("const half = useMachine('Half'); out = half(in[0]);")).toEqual(playAlone('out[0] = in[0] * 0.5;'))
  })

  test('computes a number for all channels only once', () => {
    const [left, right] = playAlone('out = [0, 0]; out += noise();')
    expect(left).toEqual(right!)
  })

  const tooLate = 'A number above went to all channels of "out", which was only one there, so there cannot be another one here. Give "out" a list there, as in "out = [0, 0];"'
  test.each([
    ['const x = [1, 2]; out = 0; if (in[0] > 0) out = x;', `error 1:49 [x] ${tooLate}`],
    ['out = in[0]; for (let i = 0; i < 2; i++) out[i] += 1;', `error 1:42 [out[i]] ${tooLate}. This happens at i = 1`],
    ['out = [];', 'error 1:7 [[]] "out" takes a number, or a list with an item for each channel, from 1 to 32, not a list of 0'],
    ["out = { a: 1 };", 'error 1:7 [{ a: 1 }] This is an object, not a number'],
    ['out.a = 1; out = 2;', 'error 1:12 [out] The outputs above have names, so "out" cannot be assigned as a whole. Give this one a name too, as in "out.signal"'],
    ['out = 1; out.a = 2;', 'error 1:10 [out.a] The outputs above have no names, so this one cannot have one. Use either names or numbers for all of them'],
    ['cv.a = 1; out = 2;', 'error 1:11 [out] Next to "cv", the outputs of "out" need names too, as in "out.level"'],
    ['fn f(x) { out = x; return x; } out = f(1);', 'error 1:11 [out] A function cannot use "out". Return the value instead, and assign it where "f" is called, as in "out = f(...);"'],
    ['out[0] = [1, 2];', 'error 1:10 [[1, 2]] This is a list, not a number'],
    ['out = 1; const y = out;', 'error 1:20 [out] Outputs cannot be read'],
  ])('reports the right error for %j', (source, expected) => {
    expect(check(source)).toEqual([expected])
  })
})

test('tells which machine each instance is, the outer ones first', () => {
  const outer = "const kick = useMachine('Count'); out[0] = kick();"
  const options = { machines: new Map([['Drums', outer], ['Count', machines.Count]]), standardMachines: new Map([['Count', machines.Count]]) }
  const { patch } = compile("const drums = useMachine('Drums'); const other = useMachine('Count'); const never = useMachine('Count'); out[0] = other() + drums();", libs, options)
  expect(patch!.instances).toEqual([
    { path: 'other', machine: 'Count', isStandard: true },
    { path: 'drums', machine: 'Drums', isStandard: false },
    { path: 'drums.kick', machine: 'Count', isStandard: true },
  ])
})

test('warns about an instance that is never called, which has no knobs', () => {
  const never = (source: string) => {
    const { patch, diagnostics } = compileWith(source)
    expect(patch!.params).toEqual([])
    return describeDiagnostics(source, diagnostics)
  }
  expect(never("const m = useMachine('Count'); out[0] = 1;")).toEqual(['warning 1:7 [m] "m" is never called'])
  expect(never("const m = useMachine('Count'); const list = [m]; out[0] = list.length;")).toEqual(['warning 1:7 [m] "m" is never called'])
  expect(check("const m = useMachine('Count'); const n = m; out[0] = m();")).toEqual([])
})

describe('params that the call sets', () => {
  const wrap = (params: string, output: string) => ({ M: `${params} out[0] = ${output};` })
  const decay = wrap('const decay = createParam(100, 800, 350); const tone = createParam(1, 2, 1);', 'decay * tone')

  test('are no knobs, while the others are', () => {
    const { params } = getPatch("const m = useMachine('M'); out[0] = m({ decay: in[0] });", decay)
    expect(params).toMatchObject([{ id: 0, name: 'm.tone' }])
    expect(getNames("const m = useMachine('M'); out[0] = m({});", decay)).toEqual(['m.decay', 'm.tone'])
  })

  test('come after the inputs', () => {
    const gain = { M: 'const gain = createParam(0, 9, 1); out[0] = in[0] * gain; out[1] = in[1];' }
    expect(play("const m = useMachine('M'); const y = m([in[0], in[1]], { gain: 3 }); out[0] = y[0]; out[1] = y[1];", gain)).toEqual(playAlone('out[0] = in[0] * 3; out[1] = in[1];'))
  })

  test('are limited to their range while they play', () => {
    const [output] = play("const m = useMachine('M'); const n = createZbuf(-200); n.write(n.read() + 200); out[0] = m({ decay: n.read() });", decay)
    expect(output!.slice(0, 7)).toEqual([100, 100, 200, 400, 600, 800, 800])
  })

  test.each([
    [0, 1, 0.1],
    [-1, 1, 0.25],
    [0.3, 0.9, 0.3],
    [20, 80, 1],
    [-3, 9, 2],
    [0, 1, 1 / 3],
    [1e-20, 1, 0.5],
  ])('are on the same steps as a knob from %d to %d by %d', (min, max, step) => {
    const values = Array.from({ length: 40 }, (_, i) => min - step + (i * (max - min + 2 * step)) / 39)
    const machine = wrap(`const p = createParam(${min}, ${max}, ${min}, { step: ${step} });`, 'p')
    const [output] = play(`const m = useMachine('M'); const t = createTable([${values}]); const n = createZbuf(); n.write(n.read() + 1); out[0] = m({ p: t.read(n.read()) });`, machine)
    const expected = values.map((value) => limitValue({ min, max, default: min, step }, value))
    for (const [i, value] of expected.entries()) {
      // Nothing can be exact with so many decimals.
      if (step === 1 / 3 || min === 1e-20) expect(output![i]!).toBeCloseTo(value, 12)
      else expect(output![i]!).toBe(value)
    }
  })

  test('can be a constant, which the machine still takes as one that can change', () => {
    const all = wrap('const LIST = [5, 6, 7]; const p = createParam(0, 9, 0); const q = createParam(0, 1, 0, { step: 0.1 });', 'LIST[p] + q')
    expect(play("const m = useMachine('M'); out[0] = m({ p: 4, q: 0.1 + 0.2 });", all)[0]![0]).toBe(6.3)
  })

  test('can be read in functions, also if they are declared with let', () => {
    expect(play("const m = useMachine('M'); out[0] = m({ p: in[0] });", { M: 'let p = createParam(-9, 9, 0); fn f() => p * 2; out[0] = f();' })).toEqual(playAlone('out[0] = in[0] * 2;'))
    const assign = "const m = useMachine('M'); out[0] = m({ p: 1 });"
    expect(check(assign, { M: 'let p = createParam(-9, 9, 0); p = 2; out[0] = p;' })).toEqual([expect.stringContaining('"p" is a param, so it cannot be assigned')])
  })

  test('can be buttons, which are held while a condition holds', () => {
    const button = wrap('const play = createButton();', 'play')
    const source = "const m = useMachine('M'); out[0] = m({ play: in[0] * 5 }); out[1] = in[0] != 0;"
    const [output, expected] = play(source, button)
    expect(output).toEqual(expected!)
    expect(getNames(source, button)).toEqual([])
  })

  test('can be choices, from a symbol or from another param', () => {
    const lead = wrap("const wave = createParam({ choices: ['a', 'b', 'c'] });", "{ a: 1, b: 2, c: 3 }[wave] + (wave == 'c') * 10")
    const source = "const m = useMachine('M'); out[0] = m({ wave: 'c' });"
    expect(play(source, lead)[0]![0]).toBe(13)
    expect(getNames(source, lead)).toEqual([])
    const { instance, play: playNext } = startPatch(getPatch("const shape = createParam({ choices: ['c', 'b'] }); const m = useMachine('M'); out[0] = m({ wave: shape });", lead))
    expect(playNext(1)[0]![0]).toBe(13)
    instance.setParam(0, 1)
    expect(playNext(1)[0]![0]).toBe(2)
  })

  test('can be choices that change, whatever the order of these is', () => {
    const lead = wrap("const wave = createParam({ choices: ['a', 'b', 'c'] });", '{ a: 1, b: 2, c: 3 }[wave]')
    const count = 'const z = createZbuf(); z.write(z.read() + 1);'
    const [chosen, listed, plain] = play(
      `${count} const m = useMachine('M'); const n = useMachine('M'); const NAMES = ['c', 'a']; out[0] = m({ wave: z.read() > 2 ? 'b' : 'c' }); out[1] = n({ wave: NAMES[z.read()] }); out[2] = z.read();`,
      lead,
    ).map((output) => output.slice(0, 5))
    expect(plain).toEqual([0, 1, 2, 3, 4])
    expect(chosen).toEqual([3, 3, 3, 2, 2])
    expect(listed).toEqual([3, 1, 3, 1, 3])
  })

  test.each([
    ["{ wave: in[0] > 0 ? 'a' : 'd' }", `[in[0] > 0 ? 'a' : 'd'] "wave" of "m" has no choice 'd'. It has 'a' and 'b'`],
    ["{ wave: ['c', 'b', 'd'][in[0]] }", `[['c', 'b', 'd'][in[0]]] "wave" of "m" has no choice 'c' and 'd'. It has 'a' and 'b'`],
    ["{ wave: 'd' }", `['d'] "wave" of "m" has no choice 'd'. It has 'a' and 'b'`],
    ['{ wave: 1 }', `[1] "wave" of "m" has to be one of its choices, not a number. It has 'a' and 'b'`],
    ['{ wave: shape }', `[shape] "wave" of "m" has no choice 'x' and 'y'. It has 'a' and 'b'`],
  ])('cannot be the choice %s', (options, expected) => {
    const source = `const shape = createParam({ choices: ['x', 'a', 'y'] }); const m = useMachine('M'); out[0] = m(${options}) + (shape == 'a');`
    const messages = check(source, wrap("const wave = createParam({ choices: ['a', 'b'] });", "wave == 'a'"))
    expect(messages.map((message) => message.replace(/^error \S+ /, ''))).toEqual([expected])
  })

  const all = {
    M: `const hz = createParam(1, 9, 1); const st = createParam(0, 9, 1, { step: 1 }); const play = createButton(); const steps = createParamTable(4, 0, 1, 0);
      const mix = createParamMatrix(['a'], ['b'], 0, 1, 0); out[0] = hz + st + play + steps.read(0) + mix.read('a', 'b');`,
    Broken: 'out[0] = ;',
  }
  test.each([
    ['{ hz: 10 }', '[10] "hz" of "m" goes from 1 to 9, so it cannot be 10'],
    ['{ hz: 0 / 0 }', '[0 / 0] "hz" of "m" goes from 1 to 9, so it cannot be NaN'],
    ['{ st: 2.5 }', '[2.5] "st" of "m" has a step of 1, so it has to be 2 or 3, not 2.5'],
    ["{ hz: 'a' }", `['a'] "hz" of "m" has to be a number, not a symbol`],
    ['{ play: [1] }', '[[1]] "play" of "m" is a button, so it has to be a number or a condition, not a list'],
    ['{ steps: [1, 2, 3, 4] }', '[steps] "steps" of "m" is a param table, whose sliders can only be set on the page. What they start at can stand in the braces of "useMachine"'],
    ['{ mix: 1 }', '[mix] "mix" of "m" is a matrix, whose amounts can only be set on the page. What they start at can stand in the braces of "useMachine"'],
    ['{ Hz: 1 }', '[Hz] "m" has no param "Hz". It has "hz", "st" and "play"'],
    ['{ hz: x }', '[x] Unknown name "x"'],
    ['1, 2, { hz: 1 }', '[m(1, 2, { hz: 1 })] "m" takes its inputs as a single value, which is a list if there are several, and after that its params in braces, as in "m([in[0], in[1]], { ... })"'],
    ['{ hz: 1 }, 1', '[m({ hz: 1 }, 1)] "m" takes its inputs as a single value, which is a list if there are several, and after that its params in braces, as in "m([in[0], in[1]], { ... })"'],
  ])('cannot be %s', (options, expected) => {
    expect(check(`const m = useMachine('M'); out[0] = m(${options});`, all).map((message) => message.replace(/^error \S+ /, ''))).toEqual([expected])
  })

  test('are not checked if the machine has an error', () => {
    expect(check("const m = useMachine('Broken'); out[0] = m({ hz: 1 });", all)).toEqual([expect.stringContaining('The machine "Broken" has an error')])
  })
})

describe('start values of knobs', () => {
  const M = `const hz = createParam(1, 9, 1, { mid: 3 }); const st = createParam(0, 9, 1, { step: 1 }); const wave = createParam({ choices: ['a', 'b'] });
    const play = createButton(); const steps = createParamTable(4, 0, 1, 0); const view = createScope(); view.write(in.x);
    out[0] = hz * 100 + st * 10 + (wave == 'b') + play + steps.read(0);`

  test('take the place of the defaults, and the knobs stay', () => {
    const { params } = getPatch("const HZ = 4; const m = useMachine('M', { hz: HZ * 2, st: 3, wave: 'b' }); out[0] = m();", { M })
    expect(params).toMatchObject([
      { name: 'm.hz', min: 1, max: 9, mid: 3, default: 8 },
      { name: 'm.st', default: 3 },
      { name: 'm.wave', default: 1 },
      { name: 'm.play' },
      { name: 'm.steps' },
      { name: 'm.view' },
    ])
    expect(play("const m = useMachine('M', { hz: 8, st: 3, wave: 'b' }); out[0] = m();", { M })).toEqual(playAlone('out[0] = 831;'))
  })

  test('belong to one instance, and can come from an object', () => {
    const { params } = getPatch("const starts = { hz: 5 }; const a = useMachine('M', starts); const b = useMachine('M'); out[0] = a() + b();", { M })
    expect(params.filter(({ name }) => name.endsWith('.hz'))).toMatchObject([{ name: 'a.hz', default: 5 }, { name: 'b.hz', default: 1 }])
  })

  test('leave other params to the call, also in a machine that uses another one', () => {
    const Outer = "const m = useMachine('M', { hz: 6 }); out[0] = m({ st: 2 });"
    const { params } = getPatch("const o = useMachine('Outer'); out[0] = o();", { M, Outer })
    expect(params.find(({ name }) => name === 'o.m.hz')).toMatchObject({ default: 6 })
    expect(params.some(({ name }) => name === 'o.m.st')).toBe(false)
  })

  test.each([
    ['{ hz: 10 }', '[10] "hz" of "m" goes from 1 to 9, so it cannot be 10'],
    ['{ st: 2.5 }', '[2.5] "st" of "m" has a step of 1, so it has to be 2 or 3, not 2.5'],
    ["{ hz: 'a' }", `['a'] "hz" of "m" has to be a number, not a symbol`],
    ['{ wave: 1 }', `[1] "wave" of "m" has to be one of its choices, not a number. It has 'a' and 'b'`],
    ["{ wave: 'c' }", `['c'] "wave" of "m" has no choice 'c'. It has 'a' and 'b'`],
    ['{ play: 1 }', '[1] "play" of "m" is a button, which has no start value'],
    ['{ steps: [1] }', '[[1]] This does not fit "steps" of "m". The list has to have one default for each slider, but it has only one item for 4 sliders'],
    ['{ steps: [0, 1, 2, 0] }', '[2] This does not fit "steps" of "m". It goes from 0 to 1, so it cannot be 2'],
    ['{ steps: in[0] }', '[in[0]] What the knob "steps" starts at has to be constant. To set it to something that changes, write it into the call of the machine'],
    ['{ steps: [0, 0, 0, tempo] }', '[tempo] This does not fit "steps" of "m". A value for "useMachine" has to be constant, so it cannot depend on inputs, params, zbufs, delays, timers, tables, matrices, curves, the sample rate, the tempo or "let" variables'],
    ["{ steps: 'a' }", `['a'] This does not fit "steps" of "m". The default of a param table has to be a number for all sliders, or a list with one for each, not a symbol`],
    ['{ view: 1 }', '[view] "view" of "m" is a scope, whose time and range can only be set on the page'],
    ['{ x: 1 }', '[x] "x" of "m" is an input, which has no knob. Set it in the call, as in "m({ x: ... })"'],
    ['{ Hz: 1 }', '[Hz] "m" has no param "Hz". It has "hz", "st", "wave" and "steps"'],
    ['{ hz: in[0] }', '[in[0]] What the knob "hz" starts at has to be constant. To set it to something that changes, write it into the call of the machine'],
    ["{ wave: tempo > 9 ? 'a' : 'b' }", `[tempo > 9 ? 'a' : 'b'] What the knob "wave" starts at has to be constant. To set it to something that changes, write it into the call of the machine`],
    ['5', `[5] What the knobs of a machine start at has to be in braces, as in "const kick = useMachine('Drum', { decay: 200 });"`],
    ['{ hz: y }', '[y] Unknown name "y"'],
    ['{}, 1', `[useMachine('M', {}, 1)] "useMachine" takes the name of a machine in quotes, as in "const kick = useMachine('Drum');". After it, braces can tell what its knobs start at, as in "const kick = useMachine('Drum', { decay: 200 });"`],
  ])('cannot be %s', (starts, expected) => {
    expect(check(`const m = useMachine('M', ${starts}); out[0] = m();`, { M }).map((message) => message.replace(/^error \S+ /, ''))).toEqual([expected])
  })

  const Drawn = `const steps = createParamTable(3, 0, 9, [1, 2, 3], { step: 0.5 }); const mix = createParamMatrix(['a', 'b'], 2, 0, 9, 1);
    const shape = createParamCurve(0, 1, [[0, 0], [1, 1]]); out[0] = steps.read(1) * 1000 + mix.read('b', 1) * 100 + shape.read(0.5);`
  const startDrawn = (starts: string) => `const m = useMachine('Drawn', ${starts}); out[0] = m();`

  test('can be those of tables, matrices and curves, in the form of their defaults', () => {
    const starts = '{ steps: [4, 5.5, 6], mix: [[0, 2], [3, 4]], shape: [[0, 1], [0.5, 0.25, 3], [1, 0]] }'
    const [steps, mix, shape] = getPatch(startDrawn(starts), { Drawn }).params
    expect(steps!.items!.map((item) => item.default)).toEqual([4, 5.5, 6])
    expect(mix!.items!.map((item) => item.default)).toEqual([0, 2, 3, 4])
    const code = 'const c = createParamCurve(0, 1, [[0, 1], [0.5, 0.25, 3], [1, 0]]); out[0] = c.read(0);'
    expect(shape!.points).toEqual(getPatch(code).params[0]!.points)
    expect(play(startDrawn(starts), { Drawn })).toEqual(playAlone('out[0] = 5900.25;'))
  })

  test('can be a number for a whole table or matrix, and leave the others at their defaults', () => {
    const [steps, mix, shape] = getPatch(startDrawn('{ steps: 7, mix: 2 }'), { Drawn }).params
    expect(steps!.items!.map((item) => item.default)).toEqual([7, 7, 7])
    expect(mix!.items!.map((item) => item.default)).toEqual([2, 2, 2, 2])
    expect(shape!.points).toHaveLength(2)
  })

  test.each([
    ['{ steps: [1, 2.2, 3] }', '[2.2] This does not fit "steps" of "m". It has a step of 0.5, so it has to be 2 or 2.5, not 2.2'],
    ['{ mix: [[1, 2]] }', '[[[1, 2]]] This does not fit "mix" of "m". The list has to have a list of defaults for each row, but it has only one item for 2 rows'],
    ['{ mix: [[1, 2], [3, 10]] }', '[10] This does not fit "mix" of "m". It goes from 0 to 9, so it cannot be 10'],
    ['{ shape: 1 }', '[1] This does not fit "shape" of "m". The points of a curve have to be a list with a list for each, as in "[[0, 0], [0.1, 1], [1, 0]]", not a number'],
    ['{ shape: [[0, 0], [1, 2]] }', '[2] This does not fit "shape" of "m". The height of a point has to be from 0 to 1, not 2'],
  ])('cannot be %s for what is drawn', (starts, expected) => {
    expect(check(startDrawn(starts), { Drawn }).map((message) => message.replace(/^error \S+ /, ''))).toEqual([expected])
  })

  test('of a list in a machine that uses another one are reported as an error of that', () => {
    const Outer = `const b = 1;\n${startDrawn('{ steps: [1] }')}`
    expect(check("const o = useMachine('Outer'); out[0] = o();", { Drawn, Outer })).toEqual([
      expect.stringContaining('The machine "Outer" has an error in line 2: This does not fit "steps" of "m". The list has to have one default'),
    ])
  })

  test('cannot be for a param that the call sets', () => {
    expect(check("const m = useMachine('M', { hz: 2 }); out[0] = m({ hz: 3 });", { M })).toEqual([
      'error 1:29 [hz] The call of "m" sets "hz", so it has no knob that could start at something. Leave it out in one of the two',
    ])
  })
})

describe('machines that use others', () => {
  const kit = {
    Kick: 'const decay = createParam(1, 9, 2); const play = createButton(); const z = createZbuf(); z.write(z.read() + decay * play); out[0] = z.read();',
    Drums: "const kick = useMachine('Kick'); const other = useMachine('Kick'); const level = createParam(0, 9, 1); out[0] = kick({ play: 1 }) * level; out[1] = other({ play: 1, decay: 3 });",
  }

  test('have knobs with the names of all instances around them', () => {
    const source = "const drums = useMachine('Drums'); const kick = useMachine('Kick'); const y = drums({ level: 2 }); out[0] = y[0]; out[1] = y[1]; out[2] = kick({});"
    expect(getNames(source, kit)).toEqual(['drums.kick.decay', 'kick.decay', 'kick.play'])
    expect(play(source, kit).map((output) => output.slice(0, 3))).toEqual([[0, 4, 8], [0, 3, 6], [0, 0, 0]])
    expect(check("const drums = useMachine('Drums'); out[0] = drums({ kick: 1 })[0];", kit)[0]).toEndWith('"drums" has no param "kick". It has "level"')
  })

  test('have other noise in each', () => {
    const outputs = play("const a = useMachine('Two'); const b = useMachine('Two'); const x = a(); const y = b(); out[0] = x[0]; out[1] = x[1]; out[2] = y[0]; out[3] = y[1];", {
      Two: "const l = useMachine('Hiss'); const r = useMachine('Hiss'); out[0] = l(); out[1] = r();",
    })
    expect(new Set(outputs.map(([first]) => first)).size).toBe(4)
  })

  test('keep the channels of each apart, also in branches', () => {
    const inner = 'if (in[0] > 0) out[0] = in[0]; else out[1] = in[1];'
    const outer = "const m = useMachine('Inner'); if (in[1] > 0) { out[1] = 1; const y = m([in[1], in[0]]); out[0] = y[0] - y[1]; } else out[2] = in[0];"
    const own = 'if (in[1] > 0) { out[1] = 1; out[0] = in[1]; } else out[2] = in[0];'
    expect(play("const m = useMachine('Outer'); const y = m([in[0], in[1]]); out[0] = y[0]; out[1] = y[1]; out[2] = y[2];", { Inner: inner, Outer: outer })).toEqual(playAlone(own))
  })

  test('report an error with the way there', () => {
    const all = { A: "const b = useMachine('B');\nout[0] = b();", B: "\nconst c = useMachine('C'); out[0] = c();", C: '\n\nout[0] = x;', D: "\nconst g = useMachine('Gone');" }
    const checkUse = (name: string) => check(`const m = useMachine('${name}'); out[0] = m();`, all)
    expect(checkUse('A')).toEqual([`error 1:11 [useMachine('A')] The machine "A" uses "B", which uses "C", which has an error in line 3: Unknown name "x"`])
    expect(checkUse('D')).toEqual([`error 1:11 [useMachine('D')] The machine "D" has an error in line 2: There is no machine "Gone" in the Machines tab`])
  })

  test('cannot use each other in a circle', () => {
    const uses = (name: string) => `const m = useMachine('${name}'); out[0] = m();`
    const all = { A: uses('B'), B: uses('A'), Self: uses('Self'), Outside: uses('A') }
    const checkUse = (name: string) => check(uses(name), all).map((message) => message.replace(/^.*?\] /, ''))
    const circle = 'cannot be used, because machines cannot use each other in a circle: "A" uses "B", and "B" uses "A"'
    expect(checkUse('A')).toEqual([`The machine "A" ${circle}`])
    expect(checkUse('Outside')).toEqual([`The machine "Outside" uses "A", which ${circle}`])
    expect(checkUse('Self')).toEqual(['The machine "Self" cannot be used, because it uses itself'])
  })

  test('cannot make the patch too large', () => {
    const twice = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`T${i}`, `const a = useMachine('T${i + 1}'); const b = useMachine('T${i + 1}'); out[0] = a() + b();`]))
    expect(check("const m = useMachine('T0'); out[0] = m();", { ...twice, T30: 'out[0] = 1;' })).toEqual([expect.stringContaining('The patch gets too large with this machine')])
  })
})

const start = "const m = useMachine('Count');"

test.each([
  // Which machine
  ["const m = useMachine('Drums'); out[0] = m();", '[useMachine(\'Drums\')] There is no machine "Drums" in the Machines tab'],
  ["const n = 'Count'; const m = useMachine(n);", `[useMachine(n)] "useMachine" takes the name of a machine in quotes, as in "const kick = useMachine('Drum');"`],
  // Where it stands
  ["const { step } = useMachine('Count');", `[useMachine('Count')] "useMachine" has to be the whole value of a declaration, as in "const kick = useMachine('Drum');"`],
  ["let m = useMachine('Count');", `[useMachine('Count')] "m" is declared with let, so it cannot be a machine, which never changes. Use const instead`],
  ["fn f() { const m = useMachine('Count'); return 1; }", `[useMachine('Count')] A function cannot use "useMachine". Write "const kick = useMachine('Drum');" outside of the function`],
  ["for (let i = 0; i < 2; i++) { const m = useMachine('Count'); }", `[useMachine('Count')] A loop cannot use "useMachine". Write "const kick = useMachine('Drum');" outside of the loop`],
  // Where it is called
  [`${start} out[0] = m() + m();`, `[m()] "m" is already called, and a machine can only be called once. For another one, write "const other = useMachine('Count');"`],
  [`${start} if (in[0]) out[0] = m(); else out[0] = m();`, `[m()] "m" is already called, and a machine can only be called once. For another one, write "const other = useMachine('Count');"`],
  [`${start} fn f() => m(); out[0] = f();`, '[m()] "m" is a machine, which a function cannot call. Call it outside of the function, and pass what it gives in as an argument'],
  [`${start} fn f(g) => g(); out[0] = f(m);`, '[f(m)] This call does not fit "f". "g" is a machine, which a function cannot call. Call it outside of the function, and pass what it gives in as an argument'],
  ...['i < 2', 'i < 0'].map((condition) => [
    `${start} for (let i = 0; ${condition}; i++) if (in[0]) out[0] += m();`,
    '[m()] "m" is a machine, which a loop cannot call, because it can only be called once. Declare one for each pass, and call them outside of the loop',
  ]),
  [`${start} m();`, '[m()] "m" has no effect as a statement, only as a value, as in "out[0] = m();"'],
  ["const m = useMachine('Mute'); m();", '[m()] "m" has no outputs, so it gives nothing'],
  ["const m = useMachine('Show'); out[0] = m({ a: 1 });", '[m({ a: 1 })] "m" has no outputs, so it gives nothing. Call it as a statement of its own, as in "m(...);"'],
  ["const m = useMachine('Show'); m({ b: 1 });", '[b] "m" has no input or param "b". It has "a"'],
  ["const s = useMachine('Show'); s({ a: 1 }); const m = useMachine('Half'); m(1);", '[m(1)] "m" has no effect as a statement, only as a value, as in "out[0] = m();"'],
  // What it is
  [`${start} out[0] = m;`, '[m] "m" is a machine, not a number. Its output is what a call gives, as in "m()"'],
  [`${start} out[0] = m.step;`, '[step] "m" is a machine, so it has no member "step"'],
  [`${start} out[0] = in[0] ? m : m;`, '[in[0]] This condition can change while the patch plays, so it can only choose between numbers and symbols, or objects and lists of them, but "m" is a machine'],
  // What it is given
  [`${start} out[0] = m(1);`, '[m(1)] "m" takes no inputs, but it is given 1. Call it as "m()"'],
  ["const m = useMachine('Half'); out[0] = m([in[0], in[1]]);", '[m([in[0], in[1]])] "m" takes 1 input, as in "m(in[0])", not 2'],
  ["const m = useMachine('Half'); out[0] = m();", '[m()] "m" takes 1 input, as in "m(in[0])", not 0'],
  ["const m = useMachine('Swap'); out[0] = m(in[0])[0];", '[m(in[0])] "m" takes 2 inputs, as in "m([in[0], in[1]])", not 1'],
  ["const m = useMachine('Swap'); out[0] = m(in[0], in[1])[0];", '[m(in[0], in[1])] "m" takes its inputs as a single value, which is a list if there are several, and after that its params in braces, as in "m([in[0], in[1]], { ... })"'],
  ["const m = useMachine('Half'); out[0] = m('a');", `['a'] 'a' is a symbol, not a number. It can be compared, as in "mode == 'a'"`],
  // What it gives
  ["const m = useMachine('Swap'); out[0] = m([1, 2]);", '[m([1, 2])] "m(...)" is a list, not a number. Use one of its items, as in "m(...)[0]"'],
  ["const m = useMachine('Mute'); out[0] = m();", '[m()] "m" has no outputs, so it gives nothing'],
])('reports the right error for %j', (source, expected) => {
  expect(check(source, { Mute: 'const a = 1;', Show: 'const view = createScope(); view.write(in.a);' })).toEqual([expect.stringMatching(/^error /)])
  expect(check(source, { Mute: 'const a = 1;', Show: 'const view = createScope(); view.write(in.a);' })[0]!.replace(/^error \S+ /, '')).toBe(expected)
})

test('reports an error in a machine with its line, at the "useMachine" of the patch', () => {
  const all = {
    Unknown: 'const a = 1;\nout[0] = a + b;',
    Syntax: '\n\nconst a = ;',
    Lib: "const { c } = useLib('Tools');",
    Export: 'export const a = 1; out[0] = a;',
  }
  const checkUse = (name: string) => check(`const m = useMachine('${name}');\nout[0] = m() + 1;`, all)
  expect(checkUse('Unknown')).toEqual([`error 1:11 [useMachine('Unknown')] The machine "Unknown" has an error in line 2: Unknown name "b"`])
  expect(checkUse('Syntax')).toEqual([`error 1:11 [useMachine('Syntax')] The machine "Syntax" has an error in line 3: Expected a value, found ";"`])
  expect(checkUse('Lib')).toEqual([`error 1:11 [useMachine('Lib')] The machine "Lib" has an error in line 1: "useLib(...)" has no member "c". It has "now" and "twice"`])
  expect(checkUse('Export')).toEqual([expect.stringContaining('The machine "Export" has an error in line 1: Only a lib can export something')])
})

test('a lib cannot use one', () => {
  const useLib = "const l = useLib('L'); out[0] = l.a;"
  for (const lib of ["const m = useMachine('Half'); export const a = 1;", "export fn a() { const m = useMachine('Half'); return 1; }"]) {
    const { diagnostics } = compile(useLib, new Map([['L', lib]]), { machines: new Map([['Half', machines.Half]]) })
    expect(describeDiagnostics(useLib, diagnostics)).toEqual([expect.stringContaining('has an error in line 1: A lib cannot use machines, only a patch can')])
  }
})

test('the patch cannot get too large with them', () => {
  const large = `fn f(x) => ${'sin(x) + '.repeat(200)}x; out[0] = ${'f(in[0]) + '.repeat(100)}0;`
  const numbers = Array.from({ length: 9 }, (_, i) => i)
  const source = `${numbers.map((i) => `const m${i} = useMachine('Large');`).join(' ')} out[0] = ${numbers.map((i) => `m${i}(1)`).join(' + ')};`
  expect(check(source, { Large: large })).toEqual([expect.stringContaining('too large')])
})

describe('if it is a standard one', () => {
  const standardLibs = new Map([['std_a', 'export const a = 1;']])
  const standardMachines = new Map([
    ['Inner', 'out[0] = 1;'],
    ['Outer', "const { a } = useLib('std_a'); const inner = useMachine('Inner'); out[0] = inner() * 10 + a;"],
  ])
  const ownLibs = new Map([...standardLibs, ['std_a', 'export const a = 2;'], ['Mine', 'export const b = 3;']])
  const options = { standardLibs, standardMachines }
  const compileOwn = (source: string, own: Record<string, string>) =>
    compile(source, ownLibs, { machines: new Map([...standardMachines, ...Object.entries(own)]), ...options })
  const playFirst = (source: string, own: Record<string, string> = {}) => {
    const { patch, diagnostics } = compileOwn(source, own)
    expect(describeDiagnostics(source, diagnostics)).toEqual([])
    return startPatch(patch!).play()[0]![0]
  }

  test('only gets standard libs and machines, while the patch and other machines get those of the user first', () => {
    const own = { Inner: 'out[0] = 2;', Mine: "const { a } = useLib('std_a'); const inner = useMachine('Inner'); out[0] = inner() * 10 + a;" }
    expect(playFirst("const m = useMachine('Outer'); out[0] = m();", own)).toBe(11)
    expect(playFirst("const m = useMachine('Inner'); out[0] = m();", own)).toBe(2)
    expect(playFirst("const m = useMachine('Mine'); out[0] = m();", own)).toBe(22)
    // The patch gets its own again after the machine.
    expect(playFirst("const m = useMachine('Outer'); const y = m(); const { a } = useLib('std_a'); out[0] = y * 100 + a;", own)).toBe(1102)
  })

  test('is replaced by one of the user with the same name, which is like any other then', () => {
    const own = { Outer: "const { b } = useLib('Mine'); out[0] = b;" }
    expect(playFirst("const m = useMachine('Outer'); out[0] = m();", own)).toBe(3)
  })

  test('is no circle with one of the user that has the name of one that it uses', () => {
    const own = { Inner: "const m = useMachine('Outer'); out[0] = m() + 1;" }
    expect(playFirst("const m = useMachine('Inner'); out[0] = m();", own)).toBe(12)
  })
})
