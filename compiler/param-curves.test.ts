import { describe, expect, test } from 'bun:test'
import type { CurveParam, CurvePoint, PatchExports } from '../runtime/abi'
import { curveIdCount, getCurveHeight, layOutCurve, listCurveNumbers } from '../runtime/param-curves'
import { compile } from './compile'
import { check, start } from './test-utils'

const getMessages = (source: string) => check(source).map((text) => text.replace(/^error \d+:\d+ /, ''))

/** What a patch with a single output gives for positions that go through no conversion, with a function to set params between the calls. */
function prepare(source: string) {
  const { patch, diagnostics } = compile(source)
  expect(diagnostics).toEqual([])
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(patch!.bytes))
  const { memory, init, process, setParam, reset } = exports as unknown as PatchExports
  init(48000)
  const start = memory.grow(1) * 65536
  const read = (positions: number[]) => {
    const { length } = positions
    new Float64Array(memory.buffer).set(positions, start / 8)
    process(start, start + length * 8, length)
    return Array.from(new Float64Array(memory.buffer, start + length * 8, length))
  }
  const param = patch!.params[0] as CurveParam
  const set = (points: readonly CurvePoint[]) => listCurveNumbers(param, points).forEach(([id, number]) => setParam(id, number))
  return { param, read, set, setParam, reset }
}

const prepareCurve = (points: readonly CurvePoint[], [min, max] = [0, 1]) => prepare(`const c = createParamCurve(${min}, ${max}, ${JSON.stringify(points)}); out[0] = c.read(in[0]);`)

/** From before the start to after the end, with all sixteenths. */
const positions = [-Infinity, -1e300, -1, -1e-300, -0, ...Array.from({ length: 129 }, (_, i) => i / 128), 1 - 2 ** -53, 1.5, 1e300, Infinity]

const full = Array.from({ length: 16 }, (_, i): CurvePoint => (i === 0 ? [0, 0.5] : i === 15 ? [1, 0.25, 3] : [i / 16, (i * 7 % 16) / 16, i - 8]))

const shapes: CurvePoint[][] = [
  [[0, 0], [1, 1]],
  [[0, 1], [1, 0, 4]],
  [[0, 0], [0.125, 1], [1, 0, 4]],
  [[0, 0.25], [0.5, 1, -3], [0.75, 0.5], [1, 0, 700]],
  full,
]

describe('reading', () => {
  test.each(shapes.map((points) => [points]))('%j is the same as segments', (points) => {
    const segments = points.slice(1).map(([position, height, bend], i) => `, ${position - points[i]![0]}, ${bend ? `curve(${height}, ${bend})` : height}`)
    const expected = prepare(`out[0] = segments(in[0], ${points[0]![1]}${segments.join('')});`).read(positions)
    expect(prepareCurve(points).read(positions)).toEqual(expected)
    expected.forEach((height, i) => expect(getCurveHeight(points, positions[i]!)).toBeCloseTo(height, 12))
  })

  test('jumps where points are at the same position', () => {
    const { read } = prepareCurve([[0, 0.1], [0, 0.2], [0.5, 0.4], [0.5, 0.9], [0.5, 0.6], [1, 0.8], [1, 0.3]])
    expect(read([-1, -1e-9, 0, 0.5, 1, 2, Infinity, -Infinity])).toEqual([0.1, 0.1, 0.2, 0.6, 0.3, 0.3, 0.3, 0.1])
    expect(read([0.5 - 2 ** -53, 1 - 2 ** -53]).map((height) => Number(height.toFixed(9)))).toEqual([0.4, 0.8])
  })

  test('gives NaN for NaN, as segments do', () => {
    expect(prepareCurve(shapes[2]!).read([NaN])).toEqual([NaN])
  })

  test('works for a timer that never started', () => {
    expect(start('const t = createTimer(); t.restart(in[0] > 9); const c = createParamCurve(0, 9, [[0, 0], [0.5, 9], [1, 3]]); out[0] = c.read(t.read() / 100);').play(1)[0]![5]).toBe(3)
  })

  test('works in a function, a loop and a branch, with several curves', () => {
    const { play } = start(`
      const a = createParamCurve(0, 9, [[0, 1], [1, 3]]); const p = createParam(0, 9, 7); const b = createParamCurve(0, 9, [[0, 9], [1, 5]]);
      fn read(shape, x) => shape.read(x);
      out[0] = read(a, 0.5) + read(b, 0.5) * 10;
      for (let i = 0; i < 3; i++) out[1] += a.read(i / 2);
      let x = p;
      if (in[0] > -9) x = b.read(1);
      out[2] = x;`)
    expect(play(1).map((output) => output[0])).toEqual([72, 6, 5])
  })

  test('is not constant', () => {
    expect(check('const c = createParamCurve(1, 9, [[0, 5], [1, 5]]); const d = createDelay(c.read(0)); d.write(in[0]); out[0] = d.read(1);')[0]).toContain('cannot depend on')
  })
})

describe('setting', () => {
  test('gives any other curve, with more or fewer points', () => {
    const { read, set, reset } = prepareCurve(shapes[0]!)
    for (const points of [full, shapes[0]!, shapes[3]!, full, shapes[1]!]) {
      set(points)
      expect(read(positions)).toEqual(prepareCurve(points).read(positions))
    }
    reset()
    expect(read(positions)).toEqual(prepareCurve(shapes[1]!).read(positions))
  })

  test('never leads to NaN or out of the range, whatever the numbers are', () => {
    const { param, read, setParam } = prepareCurve(full, [-1, 2])
    let seed = 1
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let round = 0; round < 3000; round++) {
      const kind = random()
      const number = kind < 0.2 ? 0 : kind < 0.4 ? 1 : kind < 0.45 ? Infinity : kind < 0.5 ? -Infinity : kind < 0.55 ? NaN : random() * 6 - 3
      setParam(param.id + Math.floor(random() * curveIdCount), number)
      // Apart from rounding errors.
      const outside = read([...positions, random(), random()]).filter((height) => !(height >= -1 - 1e-12 && height <= 2 + 1e-12))
      expect(outside).toEqual([])
    }
  })

  test('leaves other params alone', () => {
    const source = 'const a = createParam(0, 1, 0.5); const c = createParamCurve(0, 1, [[0, 0], [1, 0]]); const b = createParam(0, 1, 0.25); out[0] = a; out[1] = c.read(0.5); out[2] = b;'
    const [, curve] = compile(source).patch!.params
    const { instance, play } = start(source)
    for (const [id, number] of listCurveNumbers(curve as CurveParam, [[0, 1], [1, 1]])) instance.setParam(id, number)
    expect(play(1).map((output) => output[0])).toEqual([0.5, 1, 0.25])
    instance.setParam(1 + curveIdCount, 0.75)
    expect(play(1).map((output) => output[0])).toEqual([0.5, 1, 0.75])
  })
})

describe('creation', () => {
  test('is a single param from outside', () => {
    const source = `const a = createParam(0, 1, 0); const POINTS = [[0, -1], [0.5 * 1, 2, 0], [1, 0, 1 + 1]];
      const c = createParamCurve(-1, 1 * 2, POINTS); const b = createButton(); out[0] = a + b + c.read(0);`
    expect(check(source)).toEqual([])
    expect(compile(source).patch!.params).toEqual([
      { id: 0, name: 'a', min: 0, max: 1, default: 0 },
      { id: 1, name: 'c', min: -1, max: 2, points: [[0, -1], [0.5, 2], [1, 0, 2]] },
      { id: 1 + curveIdCount, name: 'b', isButton: true },
    ])
  })

  test('fills the missing points with the last one', () => {
    const { positions, heights, bends } = layOutCurve([[0, 0], [0.5, 1, 4], [1, 0.25, 2]])
    expect(positions).toEqual([0.5, ...new Array(14).fill(1)])
    expect(heights).toEqual([0, 1, ...new Array(14).fill(0.25)])
    expect(bends).toEqual([4, 2, ...new Array(13).fill(0)])
  })
})

test('a machine can have one, with the name of the instance, but a call cannot set it', () => {
  const machines = new Map([['Shaper', 'const c = createParamCurve(0, 1, [[0, 0.5], [1, 1]]); out[0] = c.read(in[0]);']])
  const { patch } = compile("const shaper = useMachine('Shaper'); out[0] = shaper(in[0]);", new Map(), { machines })
  expect(patch!.params).toEqual([{ id: 0, name: 'shaper.c', min: 0, max: 1, points: [[0, 0.5], [1, 1]] }])
  const { diagnostics } = compile("const shaper = useMachine('Shaper'); out[0] = shaper(in[0], { c: 1 });", new Map(), { machines })
  expect(diagnostics.map(({ message }) => message)).toEqual(['"c" of "shaper" is a curve, whose points can only be set on the page. What they start at can stand in the braces of "useMachine"'])
})

describe('marks', () => {
  const params = 'const a = createParam(0, 1, 0.25); const b = createParam(0.5, 1, 0.75, { step: 0.25 });'
  const getCurve = (marks: string) => `const c = createParamCurve(0, 1, [[0, 0], [1, 1]], { marks: ${marks} }); out[0] = c.read(0);`
  const findMarks = (source: string, machine?: string) => {
    const { patch, diagnostics } = compile(source, new Map(), { machines: new Map([['Shaper', machine ?? '']]) })
    expect(diagnostics).toEqual([])
    return (patch!.params.find(({ points }) => points) as CurveParam).marks
  }

  test('are the names of params', () => {
    expect(findMarks(params + getCurve('[a, b]'))).toEqual(['a', 'b'])
    expect(findMarks(`${params} const ends = [b, a]; ${getCurve('ends')} out[1] = a + b;`)).toEqual(['b', 'a'])
    expect(findMarks(getCurve('[]'))).toBeUndefined()
    expect(findMarks('const c = createParamCurve(0, 1, [[0, 0], [1, 1]], {}); out[0] = c.read(0);')).toBeUndefined()
  })

  test('change nothing in the patch', () => {
    const getBytes = (options: string) => compile(`${params} const c = createParamCurve(0, 1, [[0, 0], [1, 1]]${options}); out[0] = c.read(a + b);`).patch!.bytes
    expect(getBytes(', { marks: [a, b] }')).toEqual(getBytes(''))
  })

  test('have the name of the instance in a machine, without those that its call sets', () => {
    const machine = params + getCurve('[a, b]')
    const getSource = (options: string) => `const x = createParam(0, 1, 0); const shaper = useMachine('Shaper'); out[0] = shaper(${options}) + x;`
    expect(findMarks(getSource(''), machine)).toEqual(['shaper.a', 'shaper.b'])
    expect(findMarks(getSource('{ a: 0.5 }'), machine)).toEqual(['shaper.b'])
    expect(findMarks(getSource('{ a: x, b: 1 }'), machine)).toBeUndefined()
  })

  const kind = 'A mark of a curve has to be a param with a range of numbers itself, with nothing computed from it, as in "{ marks: [loopStart, loopEnd] }"'
  test.each([
    ['a', '[a] The marks of a curve have to be a list of params, as in "{ marks: [loopStart, loopEnd] }", not a number'],
    ['[a, 0.5]', `[0.5] ${kind}`],
    ['[a / 2]', `[a / 2] ${kind}`],
    ['[button]', `[button] ${kind}`],
    ['[choice]', `[choice] ${kind}`],
    ["['a']", `['a'] ${kind}`],
    ['[a, wide]', '[wide] A mark is a position from 0 to 1, but "wide" goes from 0 to 2'],
    ['[later]', '[later] Unknown name "later"'],
  ])('cannot be %s', (marks, message) => {
    const others = "const button = createButton(); const choice = createParam({ choices: ['x', 'y'] }); const wide = createParam(0, 2, 1); out[1] = button + wide + (choice == 'x');"
    expect(getMessages(params + others + getCurve(marks)).filter((text) => !text.startsWith('warning'))).toEqual([message])
  })
})

const example = 'const shape = createParamCurve(0, 1, [[0, 0], [0.1, 1], [1, 0, 4]]);'

describe('messages', () => {
  const takes = `"createParamCurve" takes the minimum, the maximum and the points, as in "${example}"`
  const many = `[${Array.from({ length: 17 }, (_, i) => `[${i / 16}, 0]`).join(', ')}]`
  test.each([
    ['createParamCurve()', `[createParamCurve()] ${takes}`],
    ['createParamCurve(0, 1)', `[createParamCurve(0, 1)] ${takes}`],
    ['createParamCurve(0, 1, [[0, 0], [1, 1]], {}, 1)', `[createParamCurve(0, 1, [[0, 0], [1, 1]], {}, 1)] ${takes}. Options can follow in braces, as in "{ marks: [loopStart, loopEnd] }"`],
    ['createParamCurve(0, 1, [[0, 0], [1, 1]], 1)', '[1] The options of "createParamCurve" have to be in braces, as in "{ marks: [loopStart, loopEnd] }"'],
    ['createParamCurve(0, 1, [[0, 0], [1, 1]], { mark: 1 })', '[mark] "createParamCurve" has no option "mark". It has "marks"'],
    ['createParamCurve(1, 1, [[0, 1], [1, 1]])', '[1, 1] The minimum of a curve has to be less than its maximum, but 1 is not less than 1'],
    ['createParamCurve(0, 1, 5)', '[5] The points of a curve have to be a list with a list for each, as in "[[0, 0], [0.1, 1], [1, 0]]", not a number'],
    ['createParamCurve(0, 1, [[0, 0]])', '[[[0, 0]]] A curve can have from 2 to 16 points, not 1'],
    [`createParamCurve(0, 1, ${many})`, `[${many}] A curve can have from 2 to 16 points, not 17`],
    ['createParamCurve(0, 1, [0, 1])', '[0] A point of a curve has to be a list with its position and its height, as in "[0.1, 1]", not a number'],
    ['createParamCurve(0, 1, [[0, 0], [1]])', '[[1]] A point of a curve has a position, a height and at most a bend, as in "[0.1, 1]" or "[0.1, 1, 4]", but this one has only one item'],
    ['createParamCurve(0, 1, [[0, 0], [1, 1, 1, 1]])', '[[1, 1, 1, 1]] A point of a curve has a position, a height and at most a bend, as in "[0.1, 1]" or "[0.1, 1, 4]", but this one has 4 items'],
    ['createParamCurve(0, 1, [[0, 0, 4], [1, 1]])', '[4] The first point cannot have a bend, because no segment leads to it'],
    ['createParamCurve(0, 1, [[0.1, 0], [1, 1]])', '[0.1] The first point of a curve has to be at the position 0, not 0.1'],
    ['createParamCurve(0, 1, [[0, 0], [0.9, 1]])', '[0.9] The last point of a curve has to be at the position 1, not 0.9'],
    ['createParamCurve(0, 1, [[0, 0], [0.6, 1], [0.5, 1], [1, 0]])', '[0.5] The points of a curve have to be in order, so this one has to be at a position from 0.6 to 1, not 0.5'],
    ['createParamCurve(0, 1, [[0, 0], [2, 1], [1, 0]])', '[2] The points of a curve have to be in order, so this one has to be at a position from 0 to 1, not 2'],
    ['createParamCurve(0, 1, [[0, 0], [1, 2]])', '[2] The height of a point has to be from 0 to 1, not 2'],
    ['createParamCurve(0, 1, [[0, 0], [1, 1, 1000]])', '[1000] The bend of a segment has to be from -700 to 700, not 1000'],
  ])('%s', (creation, message) => {
    expect(getMessages(`const c = ${creation}; out[0] = c.read(0);`)).toEqual([message])
  })

  test('tell which point of a list in a variable is wrong', () => {
    const [error] = check('const list = [[0, 0], [1, 5]]; const c = createParamCurve(0, 1, list); out[0] = c.read(0);')
    expect(error).toContain('has to be from 0 to 1, not 5')
    expect(error).toContain('This happens at')
  })

  test.each([
    ['c.write(0, 1);', '[write] Unknown method "write". A curve has "read" and "show"'],
    ['c.read(0);', '[c.read(0)] "c.read" has no effect as a statement, only as a value, as in "out[0] = c.read(0.5);"'],
    ['c = 1;', '[c] "c" is a curve, whose points can only be changed on the page, so a patch cannot write to it'],
    ['out[1] = c;', '[c] "c" is a curve, not a number. Read its height at a position from 0 to 1, as in "c.read(0.5)"'],
    ['out[1] = c[0];', '[c[0]] "c" is a curve, not a number. Read its height at a position from 0 to 1, as in "c.read(0.5)"'],
    ['out[1] = c.read();', '[c.read()] "c.read" takes one value, the position from 0 to 1, as in "c.read(0.5)"'],
    ['fn f(x) => c.read(x); out[1] = f(0);', '[c] "c" is a curve outside of the function, which cannot use it. Pass it in as an argument instead'],
  ])('%s', (code, message) => {
    expect(getMessages(`const c = createParamCurve(0, 1, [[0, 0], [1, 1]]); out[0] = c.read(0); ${code}`)).toEqual([message])
  })

  test.each([
    ['fn f(x) { const c = CREATION; return x; } out[0] = f(1);', 'A function cannot create a curve. Create it above "f", and pass it in as an argument'],
    ['if (in[0]) { const c = CREATION; out[0] = c.read(0); }', 'A branch of an "if" cannot create a curve. Create it above the "if", which can then read it'],
    ['for (let i = 0; i < 2; i++) { const c = CREATION; out[0] = c.read(0); }', 'A loop cannot create a curve. Create it above the loop, which can then read it'],
    ['out[0] = CREATION.read(0);', `"createParamCurve" has to be the whole value of a declaration, as in "${example}"`],
  ])('refuse it anywhere but at the top: %s', (code, message) => {
    const creation = 'createParamCurve(0, 1, [[0, 0], [1, 1]])'
    expect(getMessages(code.replace('CREATION', creation)).filter((text) => !text.startsWith('warning'))).toEqual([`[${creation}] ${message}`])
  })

  test('warn if it is never read', () => {
    expect(check('const c = createParamCurve(0, 1, [[0, 0], [1, 1]]);')).toEqual(['warning 1:7 [c] "c" is never read'])
  })
})
