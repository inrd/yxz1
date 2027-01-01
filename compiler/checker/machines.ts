import { evaluateConstant } from '../constants'
import type { IrExpression } from '../ir'
import { machineExample, startExample } from '../language-names'
import { getSize, splitByPort, type Port } from '../ports'
import type { AnyCall, Call, Expression, Program } from '../syntax'
import { silence, type ChannelChecker, type MachineChannels } from './channels'
import type { CodeChecker, Place } from './context'
import { findDeclaredNames, findInputPorts } from './declarations'
import { createFailureTracker } from './failures'
import { maxDepth } from './functions'
import type { Growth, GrowthChecker } from './growth'
import type { LibChecker, ParsedSource, User } from './libs'
import { describeMembers, describePath } from './messages'
import { findMemberExpression } from './objects'
import { findItemExpression } from './params'
import type { Reporter } from './reporter'
import type { ScopeChecker } from './scopes'
import type { SeedTracker } from './seeds'
import { createSettings, type Settings } from './settings'
import type { ValueTracker } from './value-tracker'
import { isComplete, isNumber, type Machine, type ObjectValue, type Scope, type StartValues, type Value } from './values'

export interface ParsedMachine extends ParsedSource {
  /** Whether it comes with the app. Such a machine only gets libs and other machines that do. */
  isStandard: boolean
}

/**
 * Finds a machine by its name, for the patch or for the machine that uses it. Null if there is none. Gives another object with a syntax tree of its own each
 * time, because the checker keeps what it knows about a function or a loop by its place in the tree, and that can
 * differ between two instances.
 */
export type FindMachine = (name: string, user: User) => ParsedMachine | null

/** A use of a machine that is called, so that it has params in the patch. */
export interface MachineInstance {
  /** The names of the variables that lead to it, as in "drums.kick". Those of its params stand after it. Unique within the patch. */
  path: string
  /** The name of the machine. */
  machine: string
  /** Whether it is the one that comes with the app, and not another one with the same name. */
  isStandard: boolean
  /** The names of its params whose knobs start at a value in the code that uses it. Left out if there are none. */
  starts?: readonly string[]
}

/** How much of the size that a patch can have a machine takes, with those that it uses. */
export interface MachineSize {
  /** The name of its variable, as in "kick". */
  name: string
  /** The name of the machine. */
  machine: string
  /** Of the whole patch that there can be, so 1 would leave room for nothing else. */
  share: number
}

/** How much of its limits a patch uses, as far as that is known without starting it. */
export interface PatchSize {
  /** How much of the code that a patch can have. Above 1, it has too much, and nobody counted how much more. */
  code: number
  /** How many scopes it has, those of its machines included. More than `maxScopes` if there are too many. */
  scopes: number
  /** The machines that the patch itself uses, in the order of the calls. Each counts with those that it uses in turn. */
  machines: readonly MachineSize[]
}

/** How much of the stack each machine takes that another one uses, in nested expressions, see `maxDepth`. */
const machineDepth = 10

export type MachineChecker = ReturnType<typeof createMachineChecker>

/**
 * Creates what checks `useMachine`, and inserts the code of a machine where it is called. That code is checked like
 * a patch, which can use other machines in turn, with names, memory, params, inputs and outputs of its own. What it
 * is given counts as something that can change with every sample, even if it is constant, so that a machine that
 * compiles by itself also does here.
 */
export function createMachineChecker(
  current: Place,
  reporter: Reporter,
  { requireNumber, shareValue }: ValueTracker,
  { enterMachine: enterChannels }: ChannelChecker,
  { isTooLarge, reportMachineGrowth, measure, getShare }: GrowthChecker,
  { enterMachine: enterSeeds }: SeedTracker,
  { enterMachine: enterLibs, listLibKeys }: LibChecker,
  { getCount: countScopes }: ScopeChecker,
  findMachine: FindMachine,
  { checkValue, checkSourceStatement }: CodeChecker,
) {
  const { report, reportMismatch } = reporter
  const { createFailure, createCircle, reportFailure } = createFailureTracker('machine', reporter)
  /** The machines whose code is being checked, each used by the one before. */
  const openMachines: Array<{ title: string; isStandard: boolean }> = []
  const instances: MachineInstance[] = []
  /** Only those that the patch itself uses. */
  const growths: Array<Growth & Omit<MachineSize, 'share'>> = []

  /** The value of a declaration with `useMachine`. Null if there was an error. */
  function checkMachineUse(name: string, { args, span }: Call): Machine | null {
    const [title, startExpression] = args
    if (args.length < 1 || args.length > 2 || title?.kind !== 'symbol') {
      report(`"useMachine" takes the name of a machine in quotes, as in "${machineExample}"${args.length > 1 ? `. After it, braces can tell what its knobs start at, as in "${startExample}"` : ''}`, span)
      return null
    }
    const starts = startExpression ? checkStarts(startExpression) : null
    if (startExpression && !starts) return null
    const parsed = findMachine(title.name, openMachines.at(-1) ?? null)
    if (!parsed) {
      report(`There is no machine "${title.name}" in the Machines tab`, span)
      return null
    }
    const start = openMachines.findIndex((open) => open.title === title.name && open.isStandard === parsed.isStandard)
    if (start >= 0) {
      reportFailure(createCircle(title.name, openMachines.slice(start).map(({ title }) => title)), span)
      return null
    }
    return { kind: 'machine', name, title: title.name, parsed, span, starts, isCalled: false }
  }

  /** What the knobs of a machine start at. Whether that fits them is only known once its code is checked. Null if there was an error. */
  function checkStarts(expression: Expression): StartValues | null {
    const object = checkValue(expression)
    if (!object) return null
    if (object.kind !== 'object') {
      report(`What the knobs of a machine start at has to be in braces, as in "${startExample}"`, expression.span)
      return null
    }
    if (!object.isComplete) return null
    const values = object.members as ReadonlyMap<string, Value>
    const changing = [...values].filter(([, value]) => value.kind === 'choice' || (isNumber(value) && evaluateConstant(value) === null))
    for (const [name] of changing) {
      report(`What the knob "${name}" starts at has to be constant. To set it to something that changes, write it into the call of the machine`, findMemberExpression(expression, name).span)
    }
    return changing.length > 0 ? null : { values, expression, source: current.source }
  }

  /** What a machine gives: an object if its outputs have names, otherwise a number for a single one, or a list. `path` is how messages name it. Null if there was an error, or if a statement calls one without outputs. */
  function checkMachineCall(machine: Machine, call: AnyCall, path: string, isStatement: boolean): Value | null {
    const { args, span } = call
    const { program } = machine.parsed
    const inputPorts = program && findInputPorts(program.statements)
    const values = args.map(checkValue)
    const problem = findCallProblem(machine, inputPorts, values, path)
    machine.isCalled = true
    if (problem) {
      reportMismatch(problem, span)
      return null
    }
    if (!values.every(isComplete)) return null
    const last = values.at(-1)
    const options = last?.kind === 'object' ? last : null
    const inputs = inputPorts ? checkNamedInputs(inputPorts, options, args[0], path) : checkInputs(values.slice(0, options ? -1 : undefined), args)
    if (!inputs) return null
    if (isTooLarge() || current.depth > maxDepth) {
      reportMachineGrowth(span)
      return null
    }
    const settings = createSettings(path, inputPorts, (options?.members ?? new Map()) as ReadonlyMap<string, Value>, machine.starts)
    const channels = insertMachine(machine, inputs, settings, call, isStatement)
    if (!channels) return null
    const { outputs, outputPorts } = channels
    if (outputs.length === 0) return null
    if (!outputPorts) return createSound(outputs)
    const sounds = splitByPort(outputPorts, outputs).map(createSound)
    return { kind: 'object', members: new Map(outputPorts.map(({ name }, i) => [name, sounds[i]!])), isComplete: true, isMachineOutput: true }
  }

  /** Why a machine cannot be called like this. Null if it can. */
  function findCallProblem({ title, isCalled }: Machine, inputPorts: readonly Port[] | null, values: (Value | null)[], path: string): string | null {
    if (current.scope.declaration || current.callSpan) return `"${path}" is a machine, which a function cannot call. Call it outside of the function, and pass what it gives in as an argument`
    if (isInLoop(current.scope)) return `"${path}" is a machine, which a loop cannot call, because it can only be called once. Declare one for each pass, and call them outside of the loop`
    if (isCalled) return `"${path}" is already called, and a machine can only be called once. For another one, write "const other = useMachine('${title}');"`
    const [first, second] = values
    if (inputPorts) {
      if (values.length === 0 || (values.length === 1 && (!first || first.kind === 'object'))) return null
      return `"${path}" takes its inputs by their names, in the same braces as its params, as in "${getNamedInputExample(path, inputPorts)}"`
    }
    if (values.length < 2 || (values.length === 2 && first?.kind !== 'object' && (!second || second.kind === 'object'))) return null
    return `"${path}" takes its inputs as a single value, which is a list if there are several, and after that its params in braces, as in "${getInputExample(path, 2, ', { ... }')}"`
  }

  /** The signals that a call passes in. Null if there was an error. */
  function checkInputs([value]: readonly (Value | null)[], [expression]: readonly Expression[]): IrExpression[] | null {
    if (!value || !expression) return []
    const numbers =
      value.kind === 'list'
        ? value.items.map((item, i) => requireNumber(item, findItemExpression(expression, i)))
        : [requireNumber(value, expression, true)]
    return numbers.every((number) => number !== null) ? numbers : null
  }

  /**
   * The signals for the channels of the inputs with names, in the same order. Those that the call does not set are silent, and a
   * number for a pair goes to both sides. Only
   * braces in the call itself can set them, because an object from elsewhere can have the same names by chance. Null if there was an error.
   */
  function checkNamedInputs(ports: readonly Port[], options: ObjectValue | null, expression: Expression | undefined, path: string): IrExpression[] | null {
    if (!options || !expression) return ports.flatMap((port) => fill(port, silence))
    const given = ports.find(({ name }) => options.members.has(name))?.name
    if (given !== undefined && expression.kind !== 'object') {
      const isNamed = expression.kind === 'reference' || expression.kind === 'member'
      const owner = (isNamed && describePath(expression)) || 'values'
      const advice = isNamed ? 'Write out what each input gets' : `Declare a const for the object, such as "${owner}", and write out what each input gets`
      report(`Only braces in the call itself can set the inputs of "${path}", so that equal names alone connect nothing. ${advice}, as in "${path}({ ${given}: ${owner}.${given} })"`, expression.span)
      return null
    }
    const numbers = ports.flatMap((port) => {
      const { name } = port
      return options.members.has(name) ? checkNamedInput(port, options.members.get(name)!, findMemberExpression(expression, name), path) : fill(port, silence)
    })
    return numbers.every((number) => number !== null) ? numbers : null
  }

  /** The signal for each channel of an input. Null if there was an error. */
  function checkNamedInput(port: Port, value: Value, expression: Expression, path: string): (IrExpression | null)[] {
    if (value.kind !== 'list') {
      const number = requireNumber(value, expression, port.isPair)
      return fill(port, number && port.isPair ? shareValue(number) : number)
    }
    const { items } = value
    if (port.isPair && items.length === 2) return items.map((item, i) => requireNumber(item, findItemExpression(expression, i)))
    const subject = `"${port.name}" of "${path}" takes`
    if (port.isPair) {
      reportMismatch(`${subject} a number, or a list of two for the left and the right side, not a list of ${items.length}`, expression.span)
    } else {
      const source = describePath(expression)
      const example = source && items.length > 0 ? `. Give it one of the items, as in "${source}[0]"` : ''
      reportMismatch(`${subject} a single number, not a list${example}`, expression.span)
    }
    return [null]
  }

  /** Whether a call only sets params that there are, to what fits them. The code of the machine has been checked with the settings. */
  function checkSettings({ path, inputPorts, values, names, fixedNames, problems, startNames }: Settings, options: Expression): boolean {
    for (const name of values.keys()) {
      const fixed = fixedNames.get(name)
      const problem = problems.get(name)
      if (problem) {
        report(problem, findMemberExpression(options, name).span)
      } else if (!names.includes(name)) {
        const member = options.kind === 'object' ? options.members.find((member) => member.name === name) : undefined
        const hint = startNames.includes(name) ? `. What they start at can stand in the braces of "useMachine"` : ''
        const reason = fixed ? `"${name}" of "${path}" is ${fixed} can only be set on the page${hint}` : `"${path}" has no ${inputPorts ? 'input or param' : 'param'} "${name}". ${describeMembers([...(inputPorts ?? []).map(({ name }) => name), ...names])}`
        report(reason, member?.nameSpan ?? options.span)
      }
    }
    return problems.size === 0 && [...values.keys()].every((name) => names.includes(name))
  }

  /** The same for what its knobs start at, in the braces of `useMachine`. */
  function checkStartNames({ path, inputPorts, values, fixedNames, starts, startNames, startProblems }: Settings): boolean {
    if (!starts) return true
    const problems = [...starts.values.keys()].flatMap((name) => {
      const problem = startProblems.get(name)
      if (problem) return [{ name, problem, isName: false }]
      if (startNames.includes(name)) return []
      const fixed = fixedNames.get(name)
      if (fixed) return [{ name, problem: `"${name}" of "${path}" is ${fixed} can only be set on the page`, isName: true }]
      if (inputPorts?.some((port) => port.name === name)) return [{ name, problem: `"${name}" of "${path}" is an input, which has no knob. Set it in the call, as in "${path}({ ${name}: ... })"`, isName: true }]
      const isSet = values.has(name)
      return [{ name, problem: isSet ? `The call of "${path}" sets "${name}", so it has no knob that could start at something. Leave it out in one of the two` : `"${path}" has no param "${name}". ${describeMembers(startNames)}`, isName: true }]
    })
    const { expression } = starts
    for (const { name, problem, isName } of problems) {
      const member = expression.kind === 'object' ? expression.members.find((member) => member.name === name) : undefined
      report(problem, isName ? (member?.nameSpan ?? expression.span) : findMemberExpression(expression, name).span)
    }
    return problems.length === 0
  }

  /** The values of the outputs, and which have names. There are only none for a statement. Null if there was an error. */
  function insertMachine({ name, title, parsed, span: useSpan, starts }: Machine, inputs: IrExpression[], settings: Settings, { args, span }: AnyCall, isStatement: boolean): Pick<MachineChannels, 'outputs' | 'outputPorts'> | null {
    const { path } = settings
    const { source, program, diagnostics } = parsed
    openMachines.push({ title, isStandard: parsed.isStandard })
    instances.push({ path: current.namePrefix + name, machine: title, isStandard: parsed.isStandard, ...(starts && { starts: [...starts.values.keys()] }) })
    current.depth += machineDepth
    const before = measure()
    const scopesBefore = countScopes()
    const channels = program && checkMachine(name, parsed, program, inputs, settings)
    current.depth -= machineDepth
    if (current.namePrefix === '') {
      const after = measure()
      growths.push({ name, machine: title, expressions: after.expressions - before.expressions, locals: after.locals - before.locals })
    }
    openMachines.pop()
    const error = diagnostics.find(({ severity }) => severity === 'error')
    if (error) reportFailure(createFailure(title, source, error), useSpan)
    // An output that depends on a wrong setting is missing, so that comes first.
    if (error || !channels) return null
    const areStartsRight = checkStartNames(settings)
    if (!checkSettings(settings, args.at(-1)!) || !areStartsRight) return null
    const { inputCount, outputs, outputPorts } = channels
    if (inputCount !== inputs.length) {
      report(`"${path}" ${describeInputs(inputCount, path, inputs.length)}`, span)
      return null
    }
    // Those of the machines that it uses count too. Without any, nobody could tell that it was called.
    const hasScope = countScopes() > scopesBefore
    if (outputs.length === 0 && !(isStatement && hasScope)) {
      const advice = hasScope ? `. Call it as a statement of its own, as in "${path}(${args.length > 0 ? '...' : ''});"` : ''
      report(`"${path}" has no outputs, so it gives nothing${advice}`, span)
      return null
    }
    if (isStatement && !hasScope) {
      report(`"${path}" has no effect as a statement, only as a value, as in "out[0] = ${path}();"`, span)
      return null
    }
    return { outputs, outputPorts }
  }

  /** Checks the statements of a machine, in the place of its call. */
  function checkMachine(name: string, { key, diagnostics, isStandard }: ParsedMachine, { statements }: Program, inputs: IrExpression[], settings: Settings) {
    const { source, scope, namePrefix, settings: outerSettings, isLeftOut } = current
    const outer = { source, scope, namePrefix, settings: outerSettings, isLeftOut }
    const ownScope: Scope = { parent: null, block: null, declaration: null, name: null, variables: new Map(), declaredNames: findDeclaredNames(statements) }
    const leaveChannels = enterChannels(statements, inputs.map((input) => current.builder.createLocal(input)))
    const { notes, block } = current.builder
    const leaveOthers = [enterSeeds(name), enterLibs({ isStandard })]
    // After the seeds, whose keys the names of the memory consist of.
    const leaveNotes = notes?.enterMachine(namePrefix + name)
    Object.assign(current, {
      source: { kind: 'machine', statements, diagnostics },
      scope: ownScope,
      namePrefix: `${namePrefix}${name}.`,
      settings,
      // Its errors have nothing to do with the code around the call.
      isLeftOut: false,
    })
    statements.forEach(checkSourceStatement)
    const channels = leaveChannels()
    // How often it runs decides what its delays and timers count.
    const pace = block.parent ? [block.steps?.total ?? 'branch'] : []
    leaveNotes?.([key, ...listLibKeys(), ...pace].join(' '))
    Object.assign(current, outer)
    for (const leave of leaveOthers) leave()
    return channels
  }

  /** Once all of the patch is checked. */
  function listSizes(): MachineSize[] {
    return growths.map(({ name, machine, ...growth }) => ({ name, machine, share: getShare(growth) }))
  }

  return { instances, listSizes, checkMachineUse, checkMachineCall }
}

/** What a machine gives for the channels of an output: a number for a single one, otherwise a list. */
function createSound(channels: IrExpression[]): Value {
  return channels.length === 1 ? channels[0]! : { kind: 'list', items: channels, isComplete: true }
}

/** The same value for each channel of an input. */
function fill<Value>(port: Port, value: Value): Value[] {
  return Array.from({ length: getSize(port) }, () => value)
}

function isInLoop(scope: Scope | null): boolean {
  return scope !== null && (scope.block === 'loop' || isInLoop(scope.parent))
}

/** How messages go on that tell how many inputs a machine has, and not as many as it was given. */
function describeInputs(count: number, path: string, given: number): string {
  if (count === 0) return `takes no inputs, but it is given ${given}. Call it as "${path}()"`
  return `takes ${count} input${count === 1 ? '' : 's'}, as in "${getInputExample(path, count)}", not ${given}`
}

/** How to call a machine whose inputs have names. `hasMore` tells whether there are params too. */
export function getNamedInputExample(path: string, ports: readonly Port[], hasMore = false): string {
  const inputs = ports.slice(0, 2).map(({ name, isPair }, i) => `${name}: ${isPair ? '[in[0], in[1]]' : `in[${i}]`}`)
  return `${path}({ ${[...inputs, ...(hasMore || ports.length > 2 ? ['...'] : [])].join(', ')} })`
}

/** How to call a machine with inputs. `options` is what follows them. */
export function getInputExample(path: string, count: number, options = ''): string {
  // With many of them, the first ones are enough to show how it goes.
  const inputs = Array.from({ length: Math.min(count, 2) }, (_, i) => `in[${i}]`).join(', ')
  return `${path}(${count === 1 ? inputs : `[${inputs}${count > 2 ? ', ...' : ''}]`}${options})`
}
