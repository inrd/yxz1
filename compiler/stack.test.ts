import { expect, test } from 'bun:test'
import { join } from 'node:path'

/**
 * The stack of Bun is larger than that of browsers, so only Node can tell whether the limits are low
 * enough. It has the same stack as Chromium, 984 KB. Some of that is left for what calls the compiler.
 */
const stackSize = 900

const repeat = (opening: string, middle: string, closing: string, count: number) => opening.repeat(count) + middle + closing.repeat(count)

const sources: Record<string, (depth: number) => string> = {
  parentheses: (depth) => `out[0] = ${repeat('(', '1', ')', depth)};`,
  channels: (depth) => `out[0] = ${repeat('in[', '0', ']', depth)};`,
  lists: (depth) => `const a = ${repeat('[', '1', ']', depth)};`,
  operators: (depth) => `out[0] = ${repeat('1 || 1 && 1 == 1 < 1 + 1 * (', '1', ')', depth)};`,
  calls: (depth) => `out[0] = ${repeat('max(1, ', '1', ')', depth)};`,
  segments: (depth) => `out[0] = ${repeat('segments(1, 1, 1, curve(1, ', '1', '))', depth)};`,
  crossfades: (depth) => `out[0] = ${repeat('crossfade([1, ', '1', '], in[0], 1)', depth)};`,
  methods: (depth) => `out[0] = ${repeat('a.f(', '1', ')', depth)};`,
  objects: (depth) => `const a = ${repeat('{ a: ', '1', ' }', depth)};`,
  // These nest to the left, so that each level holds the one before.
  members: (depth) => `const a = ${repeat('{ a: ', '1', ' }', 499)}; out[0] = a${'.a'.repeat(depth)};`,
  items: (depth) => `const a = ${repeat('[', '1', ']', 999)}; out[0] = a${'[0]'.repeat(depth)};`,
  'items of functions': (depth) => `const f = fn(a) => a${'[0]'.repeat(depth)}; const a = ${repeat('[', '1', ']', 999)}; out[0] = f(a);`,
  sums: (depth) => `out[0] = in[0]${' + in[0]'.repeat(depth)};`,
  loops: (depth) => `${'for (let i = 0; i < 1; i++) '.repeat(depth)}out[0] += sin(1);`,
  'blocks of loops': (depth) => repeat('for (const x of [1]) { ', 'out[0] += x;', ' }', depth),
  branches: (depth) => `${'if (in[0]) '.repeat(depth)}out[0] += sin(1);`,
  'blocks of branches': (depth) => repeat('if (in[0]) { ', 'out[0] += 1;', ' } else { out[0] = 2; }', depth),
  'else if': (depth) => `${'if (in[0]) out[0] = 1; else '.repeat(depth)}out[0] = 2;`,
  'loops in functions': (depth) => `const a = ${repeat('fn() { let a = 0; for (let i = 0; i < 1; i++) a = ', '1', '; return a; }', depth)};`,
  'loops in calls without end': (depth) => `const f = fn(self, x) { let y = 1; ${'for (let i = 0; i < 1; i++) '.repeat(depth)}y = self(self, x); return y; };
    out[0] = f(f, 1);`,
  'branches in calls without end': (depth) => `const f = fn(self, x) { let y = 1; ${'if (x) '.repeat(depth)}y = self(self, x); return y; };
    out[0] = f(f, in[0]);`,
  'early returns': (depth) => `fn f(x) { ${'if (x > 1) return 1; '.repeat(depth)}return x; } out[0] = f(in[0]);`,
  'early returns in calls without end': (depth) => `const f = fn(self, x) { ${'if (x) return 1; '.repeat(depth)}return self(self, x); };
    out[0] = f(f, in[0]);`,
  // Not nested, but far more than a call can have values.
  zbufs: (depth) => `for (let i = 0; i < ${depth * 10}; i++) { const z = createZbuf(); z.write(1); out[0] += z.read(); }`,
  conditionals: (depth) => `out[0] = ${repeat('in[0] ? ', '1', ' : 1', depth)};`,
  functions: (depth) => `const a = ${repeat('fn() { const a = ', '1', '; return a; }', depth)};`,
  'short functions': (depth) => `const a = ${repeat('fn() => sin(', '1', ')', depth)};`,
  'short calls without end': (depth) => `const f = fn(self, x) => self(self, x);
    const a = ${repeat('fn() => sin(', 'f(f, 1)', ')', depth)};`,
  'calls without end': (depth) => `const f = fn(self, x) { const a = self(self, x); return a; };
    const a = ${repeat('fn() { const a = ', 'f(f, 1)', '; return a; }', depth)};`,
  machines: (depth) => `const m = useMachine('${Math.max(0, chainLength - depth)}'); out[0] = m();`,
}

/** Machines that each use the next one. The last one has a call without end. */
const chainLength = 200
const machines = Array.from({ length: chainLength + 1 }, (_, i) => {
  const code = i < chainLength ? `const m = useMachine('${i + 1}'); out[0] = max(1, sin(m()));` : 'const f = fn(self, x) => self(self, x); out[0] = f(f, 1);'
  return [String(i), code] as const
})

/** Beyond the limit for everything at first, then close to the limit of each source. */
const depths = [2000, 998, 499, 332, 249, 199, 166, 142, 99, 1]

// In a process each, because functions that V8 has optimized need less of the stack.
test.skipIf(!Bun.which('node')).concurrent.each(Object.entries(sources))('the stack of a browser is large enough for nested %s', async (_, createSource) => {
  const { outputs } = await Bun.build({ entrypoints: [join(import.meta.dir, 'compile.ts')], target: 'node' })
  const script = `${await outputs[0]!.text()}\nconst machines = new Map(${JSON.stringify(machines)});\nfor (const source of ${JSON.stringify(depths.map(createSource))}) compile(source, new Map(), { machines });`
  const { exited, stderr } = Bun.spawn(['node', `--stack-size=${stackSize}`, '--input-type=module', '-'], { stdin: new Blob([script]), stderr: 'pipe' })
  expect(await new Response(stderr).text()).toBe('')
  expect(await exited).toBe(0)
})
