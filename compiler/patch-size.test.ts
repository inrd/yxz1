import { describe, expect, test } from 'bun:test'
import { maxScopes } from '../runtime/abi'
import { compile } from './compile'

const machines = new Map([
  ['Small', 'const f = fn(x) => x * 2 + 1; out[0] = f(in[0]);'],
  ['Large', 'let sum = 0; for (let i = 0; i < 500; i++) sum += in[0] * (i + 1); out[0] = sum;'],
  ['Outer', "const inner = useMachine('Large'); out[0] = inner(in[0]);"],
  ['Watched', 'const s = createScope(); s.write(in[0]); out[0] = in[0];'],
])
const measure = (code: string) => compile(code, new Map(), { machines }).size

/** With as many instances of a machine, one after the other. */
function chain(machine: string, count: number): string {
  const names = Array.from({ length: count }, (_, i) => `m${i}`)
  return `${names.map((name) => `const ${name} = useMachine('${machine}');`).join(' ')} out[0] = ${names.reduce((signal, name) => `${name}(${signal})`, 'in[0]')};`
}

describe('size of a patch', () => {
  test('is close to nothing for a few lines', () => {
    const { code, scopes, machines } = measure('const s = createScope(); s.write(in[0]); out[0] = in[0];')!
    expect(code).toBeLessThan(0.001)
    expect(scopes).toBe(1)
    expect(machines).toEqual([])
  })

  test('has the share of each machine that the patch uses, with those that these use in turn', () => {
    const { code, machines } = measure("const a = useMachine('Small'); const b = useMachine('Large'); const c = useMachine('Outer'); out[0] = c(b(a(in[0])));")!
    expect(machines.map(({ name, machine }) => [name, machine])).toEqual([['c', 'Outer'], ['b', 'Large'], ['a', 'Small']].reverse())
    const [a, b, c] = machines.map(({ share }) => share)
    expect(b).toBeGreaterThan(a! * 10)
    expect(c).toBeGreaterThanOrEqual(b!)
    expect(a! + b! + c!).toBeLessThanOrEqual(code * 1.0001)
    expect(a! + b! + c!).toBeGreaterThan(code * 0.9)
  })

  test('counts code in a machine, wherever it stands', () => {
    const terms = Array.from({ length: 50 }, (_, i) => `x * ${i + 2}`).join(' + ')
    const machines = new Map([['Direct', `const x = in[0]; out[0] = ${terms};`], ['Called', `fn f(x) => ${terms}; out[0] = f(in[0]);`]])
    const [direct, called] = ['Direct', 'Called'].map((machine) => compile(chain(machine, 4), new Map(), { machines }).size!.code)
    expect(direct! / called!).toBeGreaterThan(0.9)
    expect(direct! / called!).toBeLessThan(1.1)
  })

  test('grows with the number of machines', () => {
    const [one, four] = [1, 4].map((count) => measure(chain('Large', count))!.code)
    expect(four! / one!).toBeCloseTo(4, 1)
  })

  test.each([2, 4, 8])('fits to what the filters of an oversample by %i add', (amount) => {
    const byHand = 'fn run(x) { const line = createDelay(64); line.write(x); let sum = 0; for (let i = 1; i < 30; i++) sum += (line.read(i) + line.read(60 - i)) * 0.01; return sum; } out[0] = run(in[0]);'
    /** How much the filters count per byte, compared to one that is written by hand. */
    const compare = (filter: string) => {
      const withFilters = new Map([['ByHand', byHand], ['Filters', `fn run(x) { let y = 0; oversample (${amount}, { filter: '${filter}' }) { y = x; } return y; } out[0] = run(in[0]);`]])
      const [own, filters] = ['ByHand', 'Filters'].map((machine) => {
        const { patch, size } = compile(chain(machine, 4), new Map(), { machines: withFilters })
        return size!.code / patch!.bytes.length
      })
      return filters! / own!
    }
    for (const filter of ['linearPhase', 'lowLatency']) {
      expect(compare(filter), filter).toBeGreaterThan(0.4)
      expect(compare(filter), filter).toBeLessThan(1)
    }
  })

  test('is there if the patch is too large, and not for other errors', () => {
    const { patch, size } = compile(chain('Large', 100), new Map(), { machines })
    expect(patch).toBeNull()
    expect(size!.code).toBeGreaterThan(1)
    expect(measure('out[0] = nothing;')).toBeNull()
    expect(measure('out[0] = ')).toBeNull()
  })

  test('is there if there are too many scopes', () => {
    expect(measure(chain('Watched', maxScopes))!.scopes).toBe(maxScopes)
    expect(measure(chain('Watched', maxScopes + 3))!.scopes).toBeGreaterThan(maxScopes)
  })
})
