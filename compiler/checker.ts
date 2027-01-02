import type { ParamInfo, PatchMemory } from '../runtime/abi'
import type { Panel } from '../runtime/panels'
import { createAudioFileChecker } from './checker/audio-files'
import { createBranchChecker } from './checker/branches'
import { createCallChecker } from './checker/calls'
import { createChannelChecker } from './checker/channels'
import { createConditionChecker } from './checker/conditions'
import type { CodeChecker, Place } from './checker/context'
import { findDeclaredNames, isNamedInput } from './checker/declarations'
import { createCrossfadeChecker } from './checker/crossfades'
import { createCurveChecker } from './checker/curves'
import { createFunctionChecker } from './checker/functions'
import { createGrowthChecker } from './checker/growth'
import { createLibChecker, type FindLib, type ParsedLib } from './checker/libs'
import { createListChecker } from './checker/lists'
import { createLoopChecker } from './checker/loops'
import { createMachineChecker, type FindMachine, type MachineInstance, type PatchSize } from './checker/machines'
import { createMakeListChecker } from './checker/make-list'
import { createMatrixChecker } from './checker/matrices'
import { createMemoryArgumentChecker } from './checker/memory-arguments'
import { describeKind, describePath } from './checker/messages'
import { createNameChecker } from './checker/names'
import { createObjectChecker } from './checker/objects'
import { operations } from './checker/operations'
import { createOwnerChecker } from './checker/owners'
import { createOversamplingChecker } from './checker/oversampling'
import { createPanelChecker } from './checker/panels'
import { createParamCurveChecker } from './checker/param-curves'
import { createParamMatrixChecker } from './checker/param-matrices'
import { createParamTableChecker } from './checker/param-tables'
import { createParamChecker } from './checker/params'
import { createReporter } from './checker/reporter'
import { createReturnChecker } from './checker/returns'
import { createSeedTracker } from './checker/seeds'
import { createScopeChecker } from './checker/scopes'
import { createSelectorChecker } from './checker/selectors'
import { createSettingChecker } from './checker/settings'
import { createShapeChecker } from './checker/shapes'
import { createSignalTracker } from './checker/signals'
import { createSpectralChecker } from './checker/spectral'
import { createStoreListChecker } from './checker/store-lists'
import { createStoreChecker } from './checker/stores'
import { createTableListChecker } from './checker/table-lists'
import { createTableChecker } from './checker/tables'
import { findUnusedNames } from './checker/unused-names'
import { createValueTracker } from './checker/value-tracker'
import {
  findLanguageFunction,
  isNumber,
  isStore,
  isStoreList,
  nameValue,
  type CallResult,
  type Scope,
  type Value,
  type Variable,
} from './checker/values'
import { hasErrors, type Diagnostic } from './diagnostics'
import { combine, createConstant, createUnary, type IrExpression, type IrPatch } from './ir'
import { curveExample, curveName } from './language-functions'
import { creators, panelExample, panelName, paramCreators } from './language-names'
import { MemoryNotes } from './memory-notes'
import { PatchBuilder } from './patch-builder'
import type { Port } from './ports'
import type {
  Assignment,
  Call,
  Declaration,
  Expression,
  FunctionDeclaration,
  MemberDeclaration,
  MemberExpression,
  Program,
  Reference,
  Statement,
} from './syntax'

interface CheckedPatch {
  ir: IrPatch
  /** Those with names, in the order of the channels. Null if the inputs have numbers instead, or if there are none. */
  inputPorts: readonly Port[] | null
  /** Those with names, in the order of the channels, so those of `cv` come last. Null if the outputs have numbers instead, or if there are none. */
  outputPorts: readonly Port[] | null
  /** In the order of the source, with those of a machine where it is called. */
  params: ParamInfo[]
  /** Null if the code has none. Those of its machines are left out. */
  panel: Panel | null
  /** In the order of their calls, each before those that it uses. */
  instances: MachineInstance[]
  memory: PatchMemory
  /** In the order of the delays in the IR. */
  delayNames: string[]
  /** In the order of the tables in the IR. */
  tableNames: string[]
  /** For each table that holds the delays of the bins of a `spectral`, how many. Null for the others. */
  tableDelays: (number | null)[]
  size: PatchSize
}

interface CheckOptions {
  findLib?: FindLib
  findMachine?: FindMachine
  hasEqualSeeds?: boolean
  keepsMemory?: boolean
}

/**
 * Checks what the syntax tree means and translates it to the IR on the way. The
 * result is only valid if no errors were reported.
 */
export function check(program: Program, diagnostics: Diagnostic[], options: CheckOptions = {}): CheckedPatch {
  return createChecker(program, diagnostics, options).checkPatch()
}

/** Checks a lib by itself, without a patch that uses it. */
export function checkLib(lib: ParsedLib, findLib: FindLib): void {
  createChecker({ statements: [] }, [], { findLib }).checkLibAlone(lib)
}

function createChecker(program: Program, diagnostics: Diagnostic[], { findLib = () => null, findMachine = () => null, hasEqualSeeds = false, keepsMemory = false }: CheckOptions) {
  const patchScope: Scope = {
    parent: null,
    block: null,
    declaration: null,
    name: null,
    variables: new Map(),
    declaredNames: findDeclaredNames(program.statements),
  }
  const current: Place = {
    source: { kind: 'patch', statements: program.statements, diagnostics },
    scope: patchScope,
    namePrefix: '',
    settings: null,
    paramLocals: new Set(),
    callSpan: null,
    passes: [],
    branch: null,
    oversampling: null,
    hop: null,
    returns: null,
    isLeftOut: false,
    changesArguments: false,
    builder: new PatchBuilder(),
    depth: 0,
    deepest: 0,
    translatedExpressions: 0,
    seedPrefix: '',
    seedName: '',
  }
  const notes = new MemoryNotes(current)
  current.builder.notes = notes
  // Each part is given the ones before it that it uses.
  const reporter = createReporter(current)
  const signals = createSignalTracker(current)
  const tracker = createValueTracker(current, reporter, signals)
  const names = createNameChecker(current, reporter)
  const code: CodeChecker = { checkValue, checkExpression, checkResult, checkStatement, checkSourceStatement, pickTable, pickFile, showFile }
  const channels = createChannelChecker(current, reporter, tracker, signals, code)
  const owners = createOwnerChecker(reporter, tracker, names, code)
  const objects = createObjectChecker(reporter, tracker, names, owners, code)
  const settings = createSettingChecker(current)
  const params = createParamChecker(current, reporter, tracker, objects, settings, code)
  const growth = createGrowthChecker(current)
  const shapes = createShapeChecker(current, reporter, tracker, growth)
  const selectors = createSelectorChecker(current, reporter, tracker, objects, params)
  const lists = createListChecker(reporter, tracker, names, owners, selectors, shapes, code)
  const conditions = createConditionChecker(current, reporter, tracker, names, shapes, code)
  const stores = createStoreChecker(current, reporter, tracker, code)
  const storeLists = createStoreListChecker(current, reporter, tracker, stores, code)
  const seeds = createSeedTracker(current, hasEqualSeeds)
  const returns = createReturnChecker(current, reporter, tracker, names, code)
  const branches = createBranchChecker(current, reporter, tracker, seeds, returns, code)
  const memoryArguments = createMemoryArgumentChecker(current, reporter, tracker, stores)
  const functions = createFunctionChecker(current, reporter, tracker, names, memoryArguments, growth, seeds, returns, branches, code)
  const loops = createLoopChecker(current, reporter, tracker, names, owners, growth, code)
  const oversampling = createOversamplingChecker(current, reporter, tracker, signals, objects, branches, code)
  const crossfades = createCrossfadeChecker(current, tracker, lists, shapes, code)
  const matrices = createMatrixChecker(current, reporter, tracker, selectors, shapes, code)
  const curves = createCurveChecker(current, reporter, tracker, code)
  const makeList = createMakeListChecker(current, reporter, tracker, owners, matrices, growth, code)
  const spectral = createSpectralChecker(current, reporter, tracker, signals, objects, functions, code)
  const libs = createLibChecker(current, reporter, names, seeds, findLib, code)
  const scopes = createScopeChecker(current, reporter, params, objects, stores, tracker, code)
  const machines = createMachineChecker(current, reporter, tracker, channels, growth, seeds, libs, scopes, findMachine, code)
  const calls = createCallChecker(current, reporter, tracker, names, owners, objects, stores, memoryArguments, signals, seeds, functions, crossfades, makeList, spectral, matrices, curves, scopes, machines, code)
  const tables = createTableChecker(current, reporter, tracker, objects, calls, growth, code)
  const tableLists = createTableListChecker(current, reporter, tracker, owners, storeLists, selectors, tables, code)
  const paramTables = createParamTableChecker(current, reporter, params, tables, settings, code)
  const audioFiles = createAudioFileChecker(current, reporter, tracker, names, stores, scopes, params, tables, storeLists, selectors, code)
  const paramMatrices = createParamMatrixChecker(current, reporter, params, tables, settings, code)
  const paramCurves = createParamCurveChecker(current, reporter, params, objects, tables, settings, code)
  const panels = createPanelChecker(current, reporter, names)
  const { report, reportMismatch } = reporter
  const { findUnknown, requireNumber, createContent, combineConditions, combinePassConstants } = tracker
  const { findVariable, checkNewName, checkVariableRead, reportStoreValue, reportFileListValue, checkAssignedVariable } = names
  const { checkParamName, checkInputRead, checkOutputAssignment } = channels
  const { checkOwner, isFileItem } = owners
  const { checkObject, checkMember, findMember } = objects
  const { checkList, checkItem } = lists
  const { checkEquality, checkConditional } = conditions
  const { checkParam, checkButton } = params
  const { checkZbuf, checkDelay, checkTimer } = stores
  const { checkZbufs, checkDelays } = storeLists
  const { checkTable } = tables
  const { checkTables } = tableLists
  const { checkParamTable } = paramTables
  const { checkAudioFile, checkAudioFiles } = audioFiles
  const { checkParamMatrix } = paramMatrices
  const { checkParamCurve } = paramCurves
  const { checkScope } = scopes
  const { checkReturn } = returns
  const { createFunction } = functions
  const { checkLoop } = loops
  const { checkIf } = branches
  const { checkOversample } = oversampling
  const { getTarget, findLanguageValue } = signals
  const { checkLibUse } = libs
  const { checkMachineUse } = machines
  const { checkCall, checkStoreCall, checkMemberCall, checkCallStatement, checkCallResult, checkReceiver, checkValueCall, checkArguments } = calls

  /** Whether an expression gives a lib to the patch or to another lib. Anywhere else than in their own declarations, `checkValue` reports it. */
  function isLibUse(expression: Expression): expression is Call {
    return expression.kind === 'call' && expression.name === 'useLib' && isOutsideBlocks()
  }

  /** Whether the current statement is outside of functions, and of what has a scope of its own within the code. */
  function isOutsideBlocks(): boolean {
    return !current.scope.declaration && !current.scope.block
  }

  function checkDeclaration({ keyword, name, nameSpan, value }: Declaration): void {
    checkNewName(name, nameSpan)
    if (value.kind === 'call' && isParamDeclaration(value)) checkParamName(name, nameSpan)
    // Before the variable exists, because its own value cannot use it.
    const content = checkDeclaredValue(keyword, name, value)
    current.scope.variables.set(name, { role: keyword, content, isUsed: false })
  }

  /** Declares a variable for each of the members, and computes the object only once. */
  function checkMemberDeclaration({ keyword, names, value }: MemberDeclaration): void {
    const owner = isLibUse(value) ? checkLibUse(value) : checkOwner(value)
    for (const { name, nameSpan } of names) {
      checkNewName(name, nameSpan)
      const member = owner && findMember(owner, value, name, nameSpan)
      const expression: MemberExpression = { kind: 'member', receiver: value, name, nameSpan, span: nameSpan }
      // A member cannot change either, so a const is only another name for it.
      const content = keyword === 'const' ? member : createVariableContent(keyword, name, member, expression)
      current.scope.variables.set(name, { role: keyword, content, isUsed: false })
    }
  }

  function checkFunction(declaration: FunctionDeclaration): void {
    checkNewName(declaration.name, declaration.nameSpan)
    current.scope.variables.set(declaration.name, { role: 'function', content: createFunction(declaration), isUsed: false })
  }

  /** Whether a declaration creates a param or a scope of the patch or of a machine. Anywhere else, `checkValue` reports it. */
  function isParamDeclaration(value: Call): boolean {
    return paramCreators.has(value.name) && current.source.kind !== 'lib' && isOutsideBlocks()
  }

  function checkDeclaredValue(
    keyword: Declaration['keyword'],
    name: string,
    value: Expression,
  ): Variable['content'] {
    if (value.kind === 'call' && isParamDeclaration(value)) {
      if (value.name === 'createParam') return checkParam(name, value)
      if (value.name === 'createButton') return checkButton(name, value)
      if (value.name === 'createScope') return checkScope(name, value)
      if (value.name === 'createAudioFile') return checkAudioFile(name, value)
      if (value.name === 'createAudioFiles') return checkAudioFiles(name, value)
      if (value.name === 'createParamTable') return checkParamTable(name, value)
      return value.name === 'createParamMatrix' ? checkParamMatrix(name, value) : checkParamCurve(name, value)
    }
    if (value.kind === 'call' && value.name === 'createZbuf') return checkZbuf(name, value)
    if (value.kind === 'call' && value.name === 'createDelay') return checkDelay(name, value)
    if (value.kind === 'call' && value.name === 'createZbufs') return checkZbufs(name, value)
    if (value.kind === 'call' && value.name === 'createDelays') return checkDelays(name, value)
    if (value.kind === 'call' && value.name === 'createTimer') return checkTimer(name, value)
    if (value.kind === 'call' && value.name === 'createTable') return checkTable(name, value)
    if (value.kind === 'call' && value.name === 'createTables') return checkTables(name, value)
    const content = createVariableContent(keyword, name, checkUse(name, value), value)
    // Only another way to declare a function.
    if (value.kind === 'functionExpression' && content?.kind === 'function' && !current.callSpan) content.checked.isPassed = false
    return content
  }

  /** The value of a declaration, which can also be a lib or a machine. Null if there was an error. */
  function checkUse(name: string, value: Expression): Value | null {
    if (value.kind === 'call' && isOutsideBlocks()) {
      if (value.name === 'useLib') return checkLibUse(value)
      if (value.name === 'useMachine' && current.source.kind !== 'lib') return checkMachineUse(name, value)
    }
    return checkValue(value)
  }

  /** What a variable holds that is declared with the value of an expression. Null if there was an error. */
  function createVariableContent(keyword: Declaration['keyword'], name: string, value: Value | null, expression: Expression): Value | null {
    // Neither can change, so the variable is only another name for it.
    if (keyword === 'const' && value && (!isNumber(value) || findUnknown(value))) return nameValue(value, name)
    if (value && !isNumber(value)) {
      const reason = value.kind === 'choice' ? '' : ', which never changes'
      reportMismatch(`"${name}" is declared with let, so it cannot be ${describeKind(value)}${reason}. Use const instead`, expression.span)
      return null
    }
    const number = requireNumber(value, expression)
    return number && createContent(keyword, number)
  }

  function checkAssignment(assignment: Assignment): void {
    const { target, operator, value } = assignment
    if (target.kind === 'namedOutput') return checkOutputAssignment(assignment)
    switch (target.name) {
      case 'in':
        report('Inputs cannot be assigned', target.span)
        checkExpression(value)
        break
      case 'out':
        checkOutputAssignment(assignment)
        break
      case 'cv':
        report('An output of "cv" needs a name, as in "cv.gate"', target.span)
        checkExpression(value)
        break
      default: {
        const variable = checkAssignedVariable(target, operator)
        if (!variable) {
          checkValue(value)
          break
        }
        if (operator) variable.isUsed = true
        const checkedValue = checkExpression(value)
        if (checkedValue && variable.content?.kind === 'local') {
          const target = getTarget(variable.content)
          current.builder.setLocal(target.local, operator ? combine(operations[operator], target, checkedValue) : checkedValue)
        }
      }
    }
  }

  /** The number that an expression gives. Null if there was an error, so that what depends on the value does not cause more. */
  function checkExpression(expression: Expression): IrExpression | null {
    return requireNumber(checkValue(expression), expression)
  }

  /** Like `checkExpression`, but the value can also be something else than a number. */
  function checkValue(expression: Expression): Value | null {
    enterExpression()
    const value = translateExpression(expression)
    current.depth--
    return value
  }

  /** Like `checkValue`, but a call need not give a value. */
  function checkResult(expression: Expression): CallResult {
    const { kind } = expression
    if (kind !== 'call' && kind !== 'methodCall' && kind !== 'resultCall') return { value: checkValue(expression), givesValue: true }
    enterExpression()
    const result = checkCallResult(expression)
    current.depth--
    return result
  }

  function enterExpression(): void {
    current.translatedExpressions++
    current.depth++
    if (current.depth > current.deepest) current.deepest = current.depth
  }

  function translateExpression(expression: Expression): Value | null {
    switch (expression.kind) {
      case 'number':
        return { kind: 'constant', type: 'sample', value: expression.value }
      case 'symbol':
        return { kind: 'symbol', name: expression.name }
      case 'reference':
        if (expression.name === 'in') return checkInputRead(expression)
        return expression.index ? checkNamedItem(expression, expression.index) : checkRead(expression)
      case 'call':
        return checkCall(expression)
      case 'methodCall': {
        const receiver = checkReceiver(expression)
        if (isStore(receiver)) return checkStoreCall(receiver, expression)
        return checkMemberCall(receiver, expression)
      }
      case 'resultCall': {
        const callee = checkValue(expression.callee)
        if (callee) return checkValueCall(callee, expression).value
        checkArguments(expression)
        return null
      }
      case 'functionExpression': {
        const value = createFunction(expression)
        if (value && !current.callSpan) value.checked.isPassed = true
        return value
      }
      case 'object':
        return checkObject(expression)
      case 'list':
        return checkList(expression)
      case 'item':
        // Reports how to read it.
        if (isFileItem(expression.receiver)) {
          const side = checkOwner(expression)
          if (isStore(side)) reportStoreValue(side.kind, describePath(expression)!, expression.span)
          return null
        }
        return checkItem(checkValue(expression.receiver), expression.receiver, expression.index, expression.span)
      case 'member':
        return isNamedInput(expression) ? checkInputRead(expression) : checkMember(expression)
      case 'negate': {
        const operand = checkExpression(expression.operand)
        return operand && combinePassConstants(createUnary('negate', operand), operand)
      }
      case 'not': {
        const operand = checkExpression(expression.operand)
        // Also right for NaN, which holds as a condition and does not equal 0.
        return operand && combineConditions(combine('equal', operand, createConstant(0)), operand)
      }
      case 'binary': {
        if (expression.operator === '==' || expression.operator === '!=') return checkEquality(expression)
        const left = checkExpression(expression.left)
        const right = checkExpression(expression.right)
        return left && right && combineConditions(combine(operations[expression.operator], left, right), left, right)
      }
      case 'conditional':
        return checkConditional(expression)
    }
  }

  /** The item of the list with a name, or the member of an object. Null if there was an error. */
  function checkNamedItem(reference: Reference, index: Expression): Value | null {
    if (isFileItem(reference)) {
      if (checkOwner(reference)) reportFileListValue(reference)
      return null
    }
    if (isStoreList(findVariable(reference.name).variable?.content)) {
      const item = checkOwner(reference)
      if (isStore(item)) reportStoreValue(item.kind, describePath(reference)!, reference.span)
      return null
    }
    // Reports how to read it.
    if (findVariable(reference.name).variable?.content?.kind === 'table') {
      checkExpression(index)
      return checkVariableRead(reference)
    }
    const list: Reference = { ...reference, index: null }
    return checkItem(checkRead(list), list, index, reference.span)
  }

  /** The value of a name other than `in`, without an index. Null if there was an error. */
  function checkRead(reference: Reference): Value | null {
    const example = reference.name === curveName ? curveExample : reference.name === panelName ? panelExample : creators.get(reference.name)
    if (example) {
      report(`"${reference.name}" has to be called, as in "${example}"`, reference.span)
      return null
    }
    if (reference.name === 'out' || reference.name === 'cv') {
      report('Outputs cannot be read', reference.span)
      return null
    }
    return findLanguageValue(reference.name) ?? findLanguageFunction(reference.name) ?? checkVariableRead(reference)
  }

  /** What `CodeChecker` has for audio files. */
  function pickFile(...args: Parameters<CodeChecker['pickFile']>): ReturnType<CodeChecker['pickFile']> {
    return audioFiles.pickFile(...args)
  }

  function showFile(...args: Parameters<CodeChecker['showFile']>): boolean {
    return audioFiles.checkShow(...args)
  }

  /** What `CodeChecker` has for a list of tables. */
  function pickTable(...args: Parameters<CodeChecker['pickTable']>): ReturnType<CodeChecker['pickTable']> {
    return tableLists.pickTable(...args)
  }

  function checkStatement(statement: Statement): void {
    seeds.nameStatement(statement)
    switch (statement.kind) {
      case 'declaration':
        return checkDeclaration(statement)
      case 'memberDeclaration':
        return checkMemberDeclaration(statement)
      case 'function':
        return checkFunction(statement)
      case 'return':
        checkReturn(statement)
        break
      case 'if':
        checkIf(statement)
        break
      case 'loop':
        return checkLoop(statement)
      case 'oversample':
        return checkOversample(statement)
      case 'assignment':
        return checkAssignment(statement)
      case 'callStatement':
        if (statement.call.kind === 'call' && statement.call.name === panelName) return panels.checkPanel(statement.call)
        return checkCallStatement(statement.call)
    }
  }

  function checkSourceStatement(statement: Statement): void {
    if ('exportSpan' in statement && statement.exportSpan) report('Only a lib can export something, and libs are written in the Libs tab', statement.exportSpan)
    checkStatement(statement)
  }

  /** Only without errors, because a variable can look unused just because of one. */
  function warnAboutUnusedNames(program: Program, scope: Scope, diagnostics: Diagnostic[]): void {
    if (!hasErrors(diagnostics)) diagnostics.push(...findUnusedNames(program, scope, functions.checkedFunctions, loops.checkedLoops, branches.checkedBranches))
  }

  function checkPatch(): CheckedPatch {
    // Without a code, that of any other version counts as the same.
    if (keepsMemory) notes.enterMachine('')
    program.statements.forEach(checkSourceStatement)
    warnAboutUnusedNames(program, patchScope, diagnostics)
    const outputPorts = channels.finishOutputs()
    scopes.finishScopes(channels.counts)
    const { builder } = current
    const { delayNames, tableNames } = builder
    const tableDelays = builder.tables.map(({ delays }) => delays)
    const memory: PatchMemory = { states: builder.states.length, delays: builder.delays.length, machines: notes.machines }
    const size: PatchSize = { code: growth.getShare(growth.measure()), scopes: scopes.getCount(), machines: machines.listSizes() }
    return { ir: builder.build(channels.counts, params.irParams), inputPorts: channels.inputPorts, outputPorts, params: params.infos, panel: panels.findPanel(program.statements), instances: machines.instances, memory, delayNames, tableNames, tableDelays, size }
  }

  function checkLibAlone(lib: ParsedLib): void {
    if (lib.program) warnAboutUnusedNames(lib.program, libs.checkLib(lib, lib.program), lib.diagnostics)
  }

  return { checkPatch, checkLibAlone }
}
