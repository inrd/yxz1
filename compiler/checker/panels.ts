import { panelBackgrounds, panelColors, placesPerRow, widePlaces, type Panel, type PanelRow } from '../../runtime/panels'
import type { Span } from '../diagnostics'
import { languageNames, panelExample, panelName, panelOptions, paramCreators } from '../language-names'
import type { Call, Expression, ListExpression, Reference, Statement } from '../syntax'
import type { Place } from './context'
import { describeChoices, describeMembers } from './messages'
import type { NameChecker } from './names'
import type { Reporter } from './reporter'

/** Those whose controls are as wide as the panel. */
const wideCreators: ReadonlySet<string> = new Set(['createParamTable', 'createParamMatrix', 'createParamCurve', 'createScope', 'createAudioFile', 'createAudioFiles'])

/** What a control takes of a row: all of it, two places or one. */
type Width = 'row' | 'menu' | 'single'

export type PanelChecker = ReturnType<typeof createPanelChecker>

/**
 * Creates what checks `panel`. It goes by what is written there and computes nothing, so that the panel is known without
 * the patch, and nothing of it gets into the IR.
 */
export function createPanelChecker(current: Place, { report }: Reporter, { checkVariable }: NameChecker) {
  /** What the code of the patch or of a machine has. Its statements tell which, as they belong to nothing else. */
  const panels = new Map<Statement[], Panel>()

  /** A call of `panel` as a statement. */
  function checkPanel({ args, span }: Call): void {
    const { kind, statements } = current.source
    if (kind === 'lib') return report('A lib has no controls, so it cannot have a panel', span)
    if (current.scope.declaration || current.scope.block) return report(`"${panelName}" has to stand outside of functions, loops and branches, because it is about all of the code`, span)
    if (panels.has(statements)) return report('There already is a panel, and there can only be one', span)
    const panel: Panel = { color: null, background: null, big: [], rows: [] }
    panels.set(statements, panel)
    const [options] = args
    if (args.length !== 1 || options?.kind !== 'object') return report(`"${panelName}" takes options in braces, as in "${panelExample}"`, span)
    const given = new Map<string, Expression>()
    for (const { name, nameSpan, value } of options.members) {
      if (!panelOptions.includes(name)) report(`"${panelName}" has no option "${name}". ${describeMembers(panelOptions)}`, nameSpan)
      else if (given.has(name)) report(`The option "${name}" is already there`, nameSpan)
      else given.set(name, value)
    }
    panel.color = checkChoice('color', panelColors, given.get('color'))
    panel.background = checkChoice('background', panelBackgrounds, given.get('background'))
    // First, because the rows need more room for them.
    panel.big = checkBig(given.get('big'))
    panel.rows = checkRows(given.get('rows'), panel.big)
  }

  /** Null without a value, or if there was an error. */
  function checkChoice<Choice extends string>(option: string, choices: readonly Choice[], value: Expression | undefined): Choice | null {
    if (!value) return null
    const choice = value.kind === 'symbol' ? choices.find((choice) => choice === value.name) : undefined
    if (choice) return choice
    const actual = value.kind === 'symbol' ? `There is no '${value.name}'` : `The option "${option}" has to be a name in quotes`
    report(`${actual}. ${describeChoices(choices)}`, value.span)
    return null
  }

  function checkBig(value: Expression | undefined): string[] {
    const list = checkList(value, 'The option "big" has to be a list of params, as in "big: [cutoff]"')
    const names: string[] = []
    for (const item of list?.items ?? []) {
      const control = checkControl(item)
      if (!control) continue
      const { name } = control
      if (names.includes(name)) report(`"${name}" is already in the list`, item.span)
      else if (control.width !== 'single') report(`"${name}" cannot be big, only a knob, a button or a toggle can`, item.span)
      else names.push(name)
    }
    return names
  }

  function checkRows(value: Expression | undefined, big: readonly string[]): PanelRow[] {
    const list = checkList(value, 'The option "rows" has to be a list of rows, as in "rows: [[cutoff, resonance], [drive]]"')
    const placed = new Set<string>()
    return (list?.items ?? []).map((row) => {
      if (row.kind === 'symbol') return { title: row.name }
      const controls = checkList(row, 'A row has to be a list of params, as in "[cutoff, resonance]", or a title in quotes')
      return { params: controls ? checkRow(controls, big, placed) : [] }
    })
  }

  /** The names of the params in a row. `placed` has those that the rows before it have, and gets its own. */
  function checkRow({ items, span }: ListExpression, big: readonly string[], placed: Set<string>): string[] {
    if (items.length === 0) report('A row needs at least one param', span)
    const names: string[] = []
    let places = 0
    for (const item of items) {
      if (item.kind === 'symbol') {
        report(`A title is a row of its own, so '${item.name}' has to stand outside of the brackets`, item.span)
        continue
      }
      const control = checkControl(item)
      if (!control) continue
      const { name, width } = control
      if (placed.has(name)) {
        report(`"${name}" already has a place in the panel`, item.span)
        continue
      }
      placed.add(name)
      names.push(name)
      if (width === 'row' && items.length > 1) report(`"${name}" is as wide as the panel, so it needs a row of its own`, item.span)
      if (width !== 'row') places += width === 'menu' || big.includes(name) ? widePlaces : 1
    }
    if (places > placesPerRow) report(`This row needs ${places} places, but it only has ${placesPerRow}. A menu and a big control take ${widePlaces}, and all others one`, span)
    return names
  }

  /** Null without a value, or if there was an error. */
  function checkList(value: Expression | undefined, problem: string): ListExpression | null {
    if (!value || value.kind === 'list') return value ?? null
    report(problem, value.span)
    return null
  }

  /** The param, button or scope that an expression names. Null if there was an error. */
  function checkControl(expression: Expression): { name: string; width: Width } | null {
    if (expression.kind !== 'reference' || expression.index || languageNames.has(expression.name)) return rejectControl(expression.span)
    // That it is in the panel does not make it used, because the sound does not depend on it.
    if (!checkVariable(expression)) return null
    const width = findWidth(expression)
    return width ? { name: expression.name, width } : rejectControl(expression.span)
  }

  function rejectControl(span: Span): null {
    report('A panel can only arrange the params, buttons, scopes and audio files of this code, by the names of their variables', span)
    return null
  }

  /** Goes by the declaration, because the call of a machine can set a param to anything. Null if it creates no control. */
  function findWidth({ name }: Reference): Width | null {
    const declaration = current.source.statements.find((statement) => statement.kind === 'declaration' && statement.name === name)
    const value = declaration?.kind === 'declaration' ? declaration.value : null
    if (value?.kind !== 'call' || !paramCreators.has(value.name)) return null
    if (wideCreators.has(value.name)) return 'row'
    // Those with a range take at least three values.
    return value.name === 'createParam' && value.args.length === 1 ? 'menu' : 'single'
  }

  return { checkPanel, findPanel: (statements: Statement[]) => panels.get(statements) ?? null }
}
