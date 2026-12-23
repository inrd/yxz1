import { describe, expect, test } from 'bun:test'
import { WasmPatch } from '../engine/patch'
import { compile } from './compile'
import { check } from './test-utils'

const blockSize = 4

function start(source: string) {
  expect(check(source)).toEqual([])
  const { bytes, channels, params } = compile(source).patch!
  const patch = new WasmPatch({ module: new WebAssembly.Module(bytes), channels }, 48000, blockSize)
  return { patch, params, run: () => Array.from(patch.process([])[0]!) }
}

describe('a button', () => {
  test('is a param without a value, next to the others', () => {
    const { params } = start('const a = createParam(0, 1, 0.5); const b = createButton(); const c = createParam(0, 1, 0.5); out[0] = a + b + c;')
    expect(params).toStrictEqual([
      { id: 0, name: 'a', min: 0, max: 1, default: 0.5 },
      { id: 1, name: 'b', isButton: true },
      { id: 2, name: 'c', min: 0, max: 1, default: 0.5 },
    ])
  })

  test('gives 1 while it is held, and 0 otherwise', () => {
    const { patch, run } = start('const play = createButton(); out[0] = play;')
    expect(run()).toEqual([0, 0, 0, 0])
    patch.setButton(0, true)
    expect(run()).toEqual([1, 1, 1, 1])
    expect(run()).toEqual([1, 1, 1, 1])
    patch.setButton(0, false)
    expect(run()).toEqual([0, 0, 0, 0])
  })

  test('triggers a timer once per press, also with presses that are over before the next block', () => {
    const { patch, run } = start('const play = createButton(); const timer = createTimer(); timer.restart(play); out[0] = timer.read() == 0;')
    for (let i = 0; i < 2; i++) {
      patch.setButton(0, true)
      patch.setButton(0, false)
    }
    expect([run(), run(), run(), run(), run()]).toEqual([[0, 1, 0, 0], [0, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]])
  })

  test('stays held through a reset', () => {
    const { patch, run } = start('const play = createButton(); out[0] = play;')
    patch.setButton(0, true)
    patch.reset()
    expect(run()).toEqual([1, 1, 1, 1])
  })

  test('can be a condition and be read in functions, loops and branches', () => {
    const { patch, run } = start('const play = createButton(); fn f() => play ? 1 : 0; let a = 0; if (play) { a = play; } for (let i = 0; i < 2; i++) { a += play; } out[0] = a + f() + !play;')
    expect(run()[0]).toBe(1)
    patch.setButton(0, true)
    expect(run()[0]).toBe(4)
  })

  test.each([
    ['const a = createButton(1); out[0] = a;', ['error 1:11 [createButton(1)] "createButton" takes no values, as in "const play = createButton();"']],
    ['const a = createButton(); a = 1;', ['error 1:27 [a] "a" is a param, so it cannot be assigned']],
    ['out[0] = createButton();', ['error 1:10 [createButton()] "createButton" has to be the whole value of a declaration, as in "const play = createButton();"']],
    ['fn f() { const a = createButton(); return a; } out[0] = f();', ['error 1:20 [createButton()] A function cannot create a button. Create it above "f", which can then read it, or pass it in as an argument']],
    ['if (in[0]) { const a = createButton(); out[0] = a; }', ['error 1:24 [createButton()] A branch of an "if" cannot create a button. Create it above the "if", which can then read it']],
  ])('is checked in %s', (source, errors) => {
    expect(check(source)).toEqual(errors)
  })
})
