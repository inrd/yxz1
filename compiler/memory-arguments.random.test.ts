import { expect, test } from 'bun:test'
import { hasErrors } from './diagnostics'
import { compile } from './compile'
import { describeDiagnostics, startPatch } from './test-utils'

// Compares random patches, whose functions pass memory around, with the same code written out by hand:
// every call replaced by its body, and every step of an expression by a statement of its own, in the
// order in which the language runs them.

type Kind = 'table' | 'zbuf' | 'delay' | 'timer' | 'zbufs' | 'number' | 'index' | 'function'

interface Argument {
  name: string
  kind: Kind
  /** Whether the function writes it, which only one statement can do for anything but a table. */
  isWritten: boolean
}

interface FunctionNode {
  name: string
  args: Argument[]
  body: Statement[]
}

/** The index is for an item of a list. */
interface Memory {
  name: string
  index: string | null
}

type Expression =
  | { kind: 'text'; text: string }
  | { kind: 'name'; name: string }
  | { kind: 'read'; memory: Memory; position: Expression | null }
  | { kind: 'binary'; operator: string; left: Expression; right: Expression }
  | { kind: 'conditional'; condition: Expression; whenTrue: Expression; whenFalse: Expression }
  | { kind: 'sine'; operand: Expression }
  | Call

interface Call {
  kind: 'call'
  /** A function of the patch, or the name of an argument that is one. */
  callee: FunctionNode | string
  values: (Expression | Memory | FunctionNode)[]
}

type Statement =
  | { kind: 'let'; name: string; value: Expression }
  | { kind: 'assign'; name: string; value: Expression }
  | { kind: 'create'; name: string; creator: string }
  | { kind: 'write'; method: string; memory: Memory; position: Expression | null; value: Expression }
  | { kind: 'if'; condition: Expression; whenTrue: Statement[]; whenFalse: Statement[] }
  | { kind: 'loop'; counter: string; count: number; body: Statement[] }
  | { kind: 'call'; call: Call }
  | { kind: 'return'; value: Expression | null }

/** What the code at a point can use. */
interface Scope {
  numbers: string[]
  lets: string[]
  indices: string[]
  memory: { name: string; kind: Kind }[]
  /** The names of arguments that are functions, which take a table and a number. */
  functions: string[]
  /** What nothing has written so far, except for tables. */
  free: Set<string>
  isInPatch: boolean
}

function createGenerator(seed: number) {
  let state = seed * 7919 + 1
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647
  const below = (count: number) => Math.floor(random() * count)
  const pick = <Item>(items: readonly Item[]) => items[below(items.length)]!
  let names = 0
  const createName = (prefix: string) => `${prefix}${names++}`
  const functions: FunctionNode[] = []

  const isMoving = (kind: Kind) => kind === 'zbuf' || kind === 'delay' || kind === 'timer' || kind === 'zbufs'
  const copy = (scope: Scope): Scope => ({ ...scope, numbers: [...scope.numbers], lets: [...scope.lets], indices: [...scope.indices], memory: [...scope.memory], free: new Set(scope.free) })
  const find = (scope: Scope, ...kinds: Kind[]) => scope.memory.filter(({ kind }) => kinds.includes(kind))

  function createExpression(scope: Scope, depth: number): Expression {
    const choice = random()
    if (depth === 0 || choice < 0.15) {
      if (scope.numbers.length > 0 && random() < 0.6) return { kind: 'name', name: pick(scope.numbers) }
      return { kind: 'text', text: scope.isInPatch && random() < 0.5 ? `in[${below(2)}]` : pick(['0.5', '1', '2', '3.25', '-1']) }
    }
    if (choice < 0.4) return createRead(scope, depth)
    if (choice < 0.55) return { kind: 'binary', operator: pick(['+', '-', '*', '<', '&&', '||', '==']), left: createExpression(scope, depth - 1), right: createExpression(scope, depth - 1) }
    if (choice < 0.65) {
      return { kind: 'conditional', condition: createExpression(scope, depth - 1), whenTrue: createExpression(scope, depth - 1), whenFalse: createExpression(scope, depth - 1) }
    }
    return createCall(scope, depth, true) ?? createRead(scope, depth)
  }

  function createRead(scope: Scope, depth: number): Expression {
    const { name, kind } = pick(random() < 0.5 ? find(scope, 'table') : scope.memory)
    if (kind === 'zbufs') return { kind: 'read', memory: { name, index: pick([...scope.indices, '0', '2']) }, position: null }
    if (kind === 'zbuf') return { kind: 'read', memory: { name, index: null }, position: null }
    // Infinite before the first restart, which would turn into NaN in what is computed with it.
    if (kind === 'timer') return { kind: 'binary', operator: '<', left: { kind: 'read', memory: { name, index: null }, position: null }, right: { kind: 'text', text: '7' } }
    return { kind: 'read', memory: { name, index: null }, position: createExpression(scope, depth - 1) }
  }

  /** Null if there is none that fits. */
  function createCall(scope: Scope, depth: number, isValue: boolean): Call | null {
    if (isValue && scope.functions.length > 0 && random() < 0.4) {
      return { kind: 'call', callee: pick(scope.functions), values: [{ name: pick(find(scope, 'table')).name, index: null }, createExpression(scope, depth - 1)] }
    }
    const isPossible = ({ kind }: Argument) => kind === 'number' || kind === 'index' || kind === 'function' || find(scope, kind).length > 0
    const candidates = functions.filter(({ args, body }) => args.every(isPossible) && (!isValue || isReturningValue(body)))
    if (candidates.length === 0) return null
    const callee = pick(candidates)
    const values: Call['values'] = []
    // What the call writes is taken first, so that no value in it writes that too.
    const taken = callee.args.map(({ kind, isWritten }): string | null | undefined => {
      if (!isWritten || !isMoving(kind)) return null
      const name = pick(find(scope, kind).filter(({ name }) => scope.free.has(name)))?.name
      if (name) scope.free.delete(name)
      return name
    })
    if (taken.includes(undefined)) {
      taken.forEach((name) => name && scope.free.add(name))
      return null
    }
    for (const [i, { kind }] of callee.args.entries()) {
      if (kind === 'number') values.push(createExpression(scope, depth - 1))
      else if (kind === 'index') values.push({ kind: 'text', text: pick([...scope.indices, '0', '1']) })
      else if (kind === 'function') values.push(createPassedFunction(scope))
      else {
        const list = kind === 'zbuf' && !taken[i] && random() < 0.4 ? find(scope, 'zbufs')[0] : undefined
        values.push(list ? { name: list.name, index: pick([...scope.indices, '1']) } : { name: taken[i] ?? pick(find(scope, kind)).name, index: null })
      }
    }
    return { kind: 'call', callee, values }
  }

  /** A function that takes a table and a number, and changes the table. */
  function createPassedFunction(scope: Scope): FunctionNode {
    if (functions.length > 0 && random() < 0.3) {
      const known = functions.filter(({ args, body }) => args.length === 2 && args[0]!.kind === 'table' && args[1]!.kind === 'number' && isReturningValue(body))
      if (known.length > 0) return pick(known)
    }
    const [table, x] = [createName('t'), createName('x')]
    const own = createScope([{ name: table, kind: 'table', isWritten: true }, { name: x, kind: 'number', isWritten: false }])
    const outer = scope.isInPatch ? [] : scope.numbers.filter((name) => name.startsWith('x'))
    own.numbers.push(...outer)
    const body: Statement[] = [
      { kind: 'write', method: 'write', memory: { name: table, index: null }, position: { kind: 'name', name: x }, value: createExpression({ ...own, memory: find(own, 'table') }, 1) },
      { kind: 'return', value: createRead(own, 1) },
    ]
    return { name: '', args: [{ name: table, kind: 'table', isWritten: true }, { name: x, kind: 'number', isWritten: false }], body }
  }

  function createStatements(scope: Scope, count: number, depth: number): Statement[] {
    return Array.from({ length: count }, () => createStatement(scope, depth)).flat()
  }

  function createStatement(scope: Scope, depth: number): Statement[] {
    const choice = random()
    if (choice < 0.15) {
      const value = createExpression(scope, 2)
      const name = createName('v')
      scope.numbers.push(name)
      scope.lets.push(name)
      return [{ kind: 'let', name, value }]
    }
    if (choice < 0.25 && scope.lets.length > 0) return [{ kind: 'assign', name: pick(scope.lets), value: { kind: 'sine', operand: createExpression(scope, 2) } }]
    if (choice < 0.35) {
      const [kind, creator] = pick([['table', 'createTable([0.1, 0.2, 0.3])'], ['zbuf', 'createZbuf(0.5)'], ['zbufs', 'createZbufs(3)']] as const)
      const name = createName('m')
      scope.memory.push({ name, kind })
      if (isMoving(kind)) scope.free.add(name)
      return [{ kind: 'create', name, creator }]
    }
    if (choice < 0.6) return createWrite(scope)
    if (choice < 0.72 && depth > 0) {
      const condition = createExpression(scope, 2)
      const [first, second] = [copy(scope), copy(scope)]
      const whenTrue = createStatements(first, 2, depth - 1)
      const whenFalse = createStatements(second, below(3), depth - 1)
      for (const name of scope.free) if (!first.free.has(name) || !second.free.has(name)) scope.free.delete(name)
      return [{ kind: 'if', condition, whenTrue, whenFalse }]
    }
    if (choice < 0.8 && depth > 0) return [createLoop(scope, depth)]
    const call = createCall(scope, 2, false)
    if (!call) return createWrite(scope)
    // One that gives a value and writes nothing would have no effect.
    const { args, body } = call.callee as FunctionNode
    return isReturningValue(body) && !args.some(({ isWritten }) => isWritten) ? createWrite(scope) : [{ kind: 'call', call }]
  }

  function createWrite(scope: Scope): Statement[] {
    const free = scope.memory.filter(({ name, kind }) => kind === 'table' || (kind !== 'zbufs' && scope.free.has(name)))
    if (free.length === 0) return []
    const { name, kind } = pick(free)
    scope.free.delete(name)
    const position = kind === 'table' ? createExpression(scope, 2) : null
    const value: Expression = kind === 'timer' ? { kind: 'binary', operator: '<', left: createExpression(scope, 1), right: { kind: 'text', text: '0.2' } } : { kind: 'sine', operand: createExpression(scope, 2) }
    return [{ kind: 'write', method: kind === 'timer' ? 'restart' : 'write', memory: { name, index: null }, position, value }]
  }

  function createLoop(scope: Scope, depth: number): Statement {
    const counter = createName('i')
    const list = find(scope, 'zbufs').find(({ name }) => scope.free.has(name))
    const inner = copy(scope)
    inner.free = new Set()
    inner.indices.push(counter)
    inner.numbers.push(counter)
    if (list) scope.free.delete(list.name)
    const body = createStatements(inner, 1, depth - 1)
    if (list) body.push({ kind: 'write', method: 'write', memory: { name: list.name, index: counter }, position: null, value: { kind: 'sine', operand: createExpression(inner, 2) } })
    return { kind: 'loop', counter, count: 3, body }
  }

  function createScope(args: Argument[]): Scope {
    const own = args.filter(({ kind }) => kind !== 'number' && kind !== 'index' && kind !== 'function')
    const indices = args.filter(({ kind }) => kind === 'index').map(({ name }) => name)
    return {
      numbers: [...args.filter(({ kind }) => kind === 'number').map(({ name }) => name), ...indices],
      lets: [],
      indices,
      memory: own,
      functions: args.filter(({ kind }) => kind === 'function').map(({ name }) => name),
      free: new Set(own.filter(({ kind, isWritten }) => isWritten && isMoving(kind)).map(({ name }) => name)),
      isInPatch: false,
    }
  }

  function createFunction(): FunctionNode {
    const kinds: Kind[] = ['table', 'number', ...Array.from({ length: below(5) }, () => pick<Kind>(['table', 'zbuf', 'delay', 'timer', 'zbufs', 'number', 'number', 'number', 'index', 'function']))]
    const args = kinds.map((kind): Argument => ({ name: createName(kind === 'number' ? 'x' : 'a'), kind, isWritten: kind !== 'number' && kind !== 'index' && kind !== 'function' && random() < 0.6 }))
    const scope = createScope(args)
    const isValue = random() < 0.65
    // The kinds have to follow from what the body does, and what is meant to be written has to be.
    const use: Statement[] = args.flatMap(({ name, kind, isWritten }): Statement[] => {
      const memory = { name, index: null }
      const position: Expression | null = kind === 'table' || kind === 'delay' ? { kind: 'text', text: '1' } : null
      if (kind === 'table' && isWritten) return [{ kind: 'write', method: 'write', memory, position, value: { kind: 'text', text: '0.75' } }]
      if (kind === 'table' || kind === 'zbuf' || kind === 'delay') return [{ kind: 'let', name: createName('u'), value: { kind: 'read', memory, position } }]
      return []
    })
    const body = [...use, ...createStatements(scope, 1 + below(3), 1)]
    if (random() < 0.5) {
      const condition = createExpression(scope, 2)
      // Whatever it writes before it returns can also be written after that.
      const early = createStatements(copy(scope), 1, 0)
      body.push({ kind: 'if', condition, whenTrue: [...early, { kind: 'return', value: isValue ? createExpression({ ...copy(scope), free: new Set() }, 2) : null }], whenFalse: [] })
      body.push(...createStatements(scope, 2, 1))
    }
    for (const { name, kind } of scope.memory.filter(({ name }) => scope.free.has(name))) {
      const value: Expression = { kind: 'sine', operand: createExpression({ ...scope, free: new Set() }, 1) }
      const write: Statement = { kind: 'write', method: kind === 'timer' ? 'restart' : 'write', memory: { name, index: kind === 'zbufs' ? '1' : null }, position: null, value }
      body.push(write)
    }
    scope.free.clear()
    if (isValue) body.push({ kind: 'return', value: { kind: 'sine', operand: createExpression(scope, 2) } })
    return { name: createName('f'), args, body }
  }

  for (let i = 0; i < 4; i++) functions.push(createFunction())
  const scope: Scope = { ...createScope([]), isInPatch: true }
  const creators: Statement[] = [
    ['table', 'createTable([0.3, -0.2, 0.7, 0.1, -0.6])'],
    ['table', "createTable(4, { ends: 'clamp' })"],
    ['zbuf', 'createZbuf()'],
    ['zbuf', 'createZbuf(0.25)'],
    ['zbuf', 'createZbuf()'],
    ['delay', 'createDelay(5)'],
    ['delay', 'createDelay(3.5)'],
    ['timer', 'createTimer()'],
    ['timer', 'createTimer()'],
    ['zbufs', 'createZbufs(3)'],
    ['zbufs', 'createZbufs([0.1, 0.2, 0.3])'],
  ].map(([kind, creator]) => {
    const name = createName('m')
    scope.memory.push({ name, kind: kind as Kind })
    if (isMoving(kind as Kind)) scope.free.add(name)
    return { kind: 'create', name, creator: creator! }
  })
  const memory = [...scope.memory]
  const body = [...creators, ...createStatements(scope, 7, 2)]
  return { functions, body, memory }
}

function isReturningValue(body: Statement[]): boolean {
  const last = body.at(-1)
  return last?.kind === 'return' && last.value !== null
}

/** Shows everything that is left in the memory at the end of each sample. */
const showMemory = (memory: Scope['memory']) =>
  memory
    .map(({ name, kind }, i) => {
      const reads = kind === 'zbufs' ? [0, 1, 2].map((i) => `${name}[${i}].read()`) : kind === 'timer' ? [`min(${name}.read(), 100)`] : kind === 'zbuf' ? [`${name}.read()`] : [0, 1, 2, 3].map((i) => `${name}.read(${i}) * ${i + 1}`)
      return `out[${i}] = ${reads.join(' + ')};`
    })
    .join('\n')

const printMemory = ({ name, index }: Memory) => (index === null ? name : `${name}[${index}]`)

function print({ functions, body, memory }: ReturnType<typeof createGenerator>): string {
  const printExpression = (expression: Expression): string => {
    switch (expression.kind) {
      case 'text':
        return expression.text
      case 'name':
        return expression.name
      case 'read':
        return `${printMemory(expression.memory)}.read(${expression.position ? printExpression(expression.position) : ''})`
      case 'binary':
        return `(${printExpression(expression.left)} ${expression.operator} ${printExpression(expression.right)})`
      case 'conditional':
        return `(${printExpression(expression.condition)} ? ${printExpression(expression.whenTrue)} : ${printExpression(expression.whenFalse)})`
      case 'sine':
        return `sin(${printExpression(expression.operand)})`
      case 'call':
        return printCall(expression)
    }
  }
  const printCall = ({ callee, values }: Call): string => {
    const printed = values.map((value) => ('kind' in value ? printExpression(value) : 'body' in value ? value.name || `fn${printFunction(value)}` : printMemory(value)))
    return `${typeof callee === 'string' ? callee : callee.name}(${printed.join(', ')})`
  }
  const printFunction = ({ args, body }: FunctionNode) => `(${args.map(({ name }) => name).join(', ')}) ${printBlock(body)}`
  const printBlock = (statements: Statement[]) => `{\n${statements.map(printStatement).join('\n')}\n}`
  const printStatement = (statement: Statement): string => {
    switch (statement.kind) {
      case 'let':
        return `let ${statement.name} = ${printExpression(statement.value)};`
      case 'assign':
        return `${statement.name} = ${printExpression(statement.value)};`
      case 'create':
        return `const ${statement.name} = ${statement.creator};`
      case 'write':
        return `${printMemory(statement.memory)}.${statement.method}(${[statement.position, statement.value].flatMap((value) => (value ? printExpression(value) : [])).join(', ')});`
      case 'if':
        return `if (${printExpression(statement.condition)}) ${printBlock(statement.whenTrue)} else ${printBlock(statement.whenFalse)}`
      case 'loop':
        return `for (let ${statement.counter} = 0; ${statement.counter} < ${statement.count}; ${statement.counter}++) ${printBlock(statement.body)}`
      case 'call':
        return `${printCall(statement.call)};`
      case 'return':
        return statement.value ? `return ${printExpression(statement.value)};` : 'return;'
    }
  }
  return [...functions.map((node) => `fn ${node.name}${printFunction(node)}`), ...body.map(printStatement), showMemory(memory)].join('\n')
}

const maxLines = 800

/** What the names in a function stand for in a call. */
type Names = ReadonlyMap<string, string | { node: FunctionNode; names: Names }>

/** Null if it gets too long, because functions that call each other can add up to more than a patch can have. */
function writeOut({ body, memory }: ReturnType<typeof createGenerator>): string | null {
  const lines: string[] = []
  let count = 0
  const add = (value: string) => {
    const name = `c${count++}`
    lines.push(`const ${name} = ${value};`)
    return name
  }
  const rename = (name: string, names: Names) => (names.get(name) ?? name) as string
  const renameMemory = ({ name, index }: Memory, names: Names) => {
    const owner = rename(name, names)
    return index === null ? owner : `${owner}[${rename(index, names)}]`
  }
  /** Computes an expression step by step, and gives the name of the result. */
  const evaluate = (expression: Expression, names: Names): string => {
    switch (expression.kind) {
      case 'text':
        return add(rename(expression.text, names))
      case 'name':
        return add(rename(expression.name, names))
      case 'read': {
        const position = expression.position ? evaluate(expression.position, names) : ''
        return add(`${renameMemory(expression.memory, names)}.read(${position})`)
      }
      case 'binary': {
        const left = evaluate(expression.left, names)
        const right = evaluate(expression.right, names)
        return add(`${left} ${expression.operator} ${right}`)
      }
      case 'conditional': {
        const condition = evaluate(expression.condition, names)
        const whenTrue = evaluate(expression.whenTrue, names)
        const whenFalse = evaluate(expression.whenFalse, names)
        return add(`${condition} ? ${whenTrue} : ${whenFalse}`)
      }
      case 'sine':
        return add(`sin(${evaluate(expression.operand, names)})`)
      case 'call':
        return insert(expression, names)!
    }
  }
  /** Gives the name of the result. Null if there is none. */
  const insert = ({ callee, values }: Call, names: Names): string | null => {
    if (lines.length > maxLines) return '0'
    const passed = values.map((value) => {
      if ('kind' in value) return evaluate(value, names)
      return 'body' in value ? { node: value, names } : renameMemory(value, names)
    })
    const target = typeof callee === 'string' ? (names.get(callee) as { node: FunctionNode; names: Names }) : { node: callee, names: new Map() }
    const { node } = target
    const result = isReturningValue(node.body) ? `r${count++}` : null
    if (result) lines.push(`let ${result} = 0;`)
    runAll(node.body, new Map([...target.names, ...node.args.map(({ name }, i) => [name, passed[i]!] as const)]), result)
    return result
  }
  const runAll = (statements: Statement[], names: Names, result: string | null): void => {
    let own = names
    for (const [i, statement] of statements.entries()) {
      if (statement.kind === 'if' && statement.whenTrue.at(-1)?.kind === 'return') {
        lines.push(`if (${evaluate(statement.condition, own)}) {`)
        runAll(statement.whenTrue, own, result)
        lines.push('} else {')
        runAll(statements.slice(i + 1), own, result)
        lines.push('}')
        return
      }
      own = run(statement, own, result)
    }
  }
  /** Gives the names for what follows. */
  const run = (statement: Statement, names: Names, result: string | null): Names => {
    const declare = (name: string, value: string, keyword = 'const'): Names => {
      const own = `${name}_${count++}`
      lines.push(`${keyword} ${own} = ${value};`)
      return new Map([...names, [name, own]])
    }
    switch (statement.kind) {
      case 'let':
        return declare(statement.name, evaluate(statement.value, names), 'let')
      case 'assign': {
        const value = evaluate(statement.value, names)
        lines.push(`${rename(statement.name, names)} = ${value};`)
        return names
      }
      case 'create':
        // The memory of the patch keeps its names, which show what is in it at the end.
        if (names.size > 0) return declare(statement.name, statement.creator)
        lines.push(`const ${statement.name} = ${statement.creator};`)
        return names
      case 'write': {
        const values = [statement.position, statement.value].flatMap((value) => (value ? evaluate(value, names) : []))
        lines.push(`${renameMemory(statement.memory, names)}.${statement.method}(${values.join(', ')});`)
        return names
      }
      case 'if':
        lines.push(`if (${evaluate(statement.condition, names)}) {`)
        runAll(statement.whenTrue, names, result)
        lines.push('} else {')
        runAll(statement.whenFalse, names, result)
        lines.push('}')
        return names
      case 'loop': {
        const counter = `${statement.counter}_${count++}`
        lines.push(`for (let ${counter} = 0; ${counter} < ${statement.count}; ${counter}++) {`)
        runAll(statement.body, new Map([...names, [statement.counter, counter]]), result)
        lines.push('}')
        return names
      }
      case 'call':
        insert(statement.call, names)
        return names
      case 'return':
        if (statement.value) lines.push(`${result} = ${evaluate(statement.value, names)};`)
        return names
    }
  }
  runAll(body, new Map(), null)
  return lines.length > maxLines ? null : [...lines, showMemory(memory)].join('\n')
}

/** The outputs of a patch, which can have warnings, but no errors. */
function playAnyway(source: string): number[][] {
  const { patch, diagnostics } = compile(source)
  if (hasErrors(diagnostics)) throw new Error(`${describeDiagnostics(source, diagnostics).join('\n')}\n${source}`)
  return startPatch(patch!).play(1)
}

test('functions that are given memory do the same as their code written out', () => {
  let count = 0
  for (let seed = 1; seed <= 300; seed++) {
    const patch = createGenerator(seed)
    const writtenOut = writeOut(patch)
    if (writtenOut === null) continue
    expect({ seed, outputs: playAnyway(print(patch)) }).toEqual({ seed, outputs: playAnyway(writtenOut) })
    count++
  }
  expect(count).toBeGreaterThan(100)
}, 30_000)
