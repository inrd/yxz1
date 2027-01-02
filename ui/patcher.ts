import type { ScopeReader } from '../engine/scope-buffer'
import { findConnections, isIdle, listOutputs, type FindMachine, type SignalKind } from '../graph/connections'
import {
  addInstance,
  connect,
  disconnect,
  duplicateInstance,
  findNameProblem,
  inputNode,
  isSameSocket,
  outputNode,
  placeInstances,
  removeInstance,
  renameInstance,
  replaceMachine,
  type Cable,
  type Graph,
  type Instance,
  type Place,
  type Socket,
} from '../graph/graph'
import type { AudioFiles } from './audio-files'
import { formatCable, getCableDistance, getCableMiddle } from './cable-shape'
import type { Display, Frame } from './display'
import { extendTravel, getEdgeSpeed, startTravel, type Travel } from './edge-scroll'
import type { GraphPlayer } from './graph-player'
import { setUpHelpBox } from './help-box'
import { openMachineField, type ListedMachine } from './machine-field'
import type { MachineInfo } from './machine-info'
import { listEntryItems, type EntryItem } from './machine-usage'
import { emptyLayout, inputLayout, layOutModule, moduleWidth, outputLayout, titleHeight, type ModuleLayout } from './module-layout'
import { findDropTarget, findLanding, findModule, findPort, findPortPlace, isAtPort, isSamePlace, landBelow, stayInPlace, toPixels, toPlace, type Landing, type PlacedModule } from './module-places'
import { createModule, type ModuleView } from './module-view'
import { carryOver, type ParamValue, type ParamValuesByName } from './param-values'
import { canRandomize, isRandomized, setRandomized } from './randomize'
import { tidyModules } from './tidy-modules'

export interface PatcherOptions {
  player: GraphPlayer
  findMachine: FindMachine
  /** Those that can be added. */
  listMachines: () => ListedMachine[]
  /** What the params of a new machine are set to, where that is not the default. */
  getStartValues: (machine: string) => ParamValuesByName
  getScopes: () => ScopeReader | null
  audio: AudioFiles
  isStandardMachine: (name: string) => boolean
  /** Called to open the code of the machine that a module has, or that of a copy if it is a standard one. */
  onEdit: (instance: string) => void
  /** What the code of a machine says about it. Null if it is gone. */
  readMachine: (name: string) => MachineInfo | null
  /** The same about one of its params, or of the machines in it. */
  findParamItem: (machine: string, param: string) => EntryItem
  /** Called to show what the docs say about a machine, or about the patcher. */
  onHelp: (machine: string | null) => void
  /** Stands on the module of the output. */
  outputButton: HTMLElement
  onError: (error: unknown) => void
}

export interface Patcher extends Display {
  /** Shows the graph of the player, also after a machine has changed. The controls of a module keep what they show. */
  update(): void
  /** The same with controls for the values that the graph has now, as after another one was opened. */
  rebuild(): void
  /** Selects a module, for the keyboard too, and brings it into view. */
  focusModule(name: string): void
  /**
   * Adds a machine where the pointer lets go of it, which was pressed somewhere else on the page. Outside of the canvas, that adds nothing.
   * Does nothing while the canvas is not shown.
   */
  dragMachine(machine: string, event: PointerEvent): void
  /** Gives all modules random values, each by its own toggles. */
  randomizeAll(): void
  /** Lines all modules up, about where they are, in a single step. */
  tidyUp(): void
  /** Goes back by a step, or forward again, and lets the canvas have the focus. */
  recall(isUndo: boolean): void
}

/** How close to a cable the pointer has to be to select it, in pixels. */
const cableReach = 6

/** So that a change is on the screen before the page is busy with compiling it, in milliseconds. */
const compileDelay = 20

/** How far the pointer can move between the press and the release of a click, in pixels. */
const clickReach = 4

/** The same for a click on a port, which can also be the beginning of a short drag. */
const portClickReach = 24

/** How far the pointer can slip while the button is let go, in pixels. What was shown before still counts then. */
const slipReach = 12

/** How long ago a cable can have lost its target for that, in milliseconds. */
const slipTime = 200

/** Those that have an undo of their own. */
const textFields = 'input:is([type=text], [type=number])'

/** Where a press is not for the canvas. */
const controls = 'button, input, select, .with-block'

/** Where a new module is held, from its top left corner, so that all of it is in sight once the pointer comes in from the left. In pixels. */
const newGrip: Place = { x: 12, y: titleHeight / 2 }

/** The room below and next to the modules, in pixels. */
const freeSpace = 240

interface ShownModule {
  placed: PlacedModule
  view: ModuleView
  /** What it was made for. With anything else, it has to be made again. */
  source: unknown
}

/** A module that is held. It is wherever the pointer takes it, and only lands when it is dropped. */
interface HeldModule {
  kind: 'module'
  module: ShownModule
  grip: Place
  /** Where it was. */
  start: Place
  others: readonly PlacedModule[]
  /** Null while a new one is outside of the canvas, where it is not added. */
  landing: Landing | null
  /** What to add, if it is not in the graph yet. */
  added: NewMachine | null
}

interface NewMachine {
  machine: string
  values: Instance['values']
}

/** A cable with one end that stays, and one that is where the pointer is. */
interface HeldCable {
  kind: 'cable'
  fixed: Socket
  isFromOutput: boolean
  /** The one that was picked up. */
  old: Cable | null
  place: Place
  line: CableLine
  target: Socket | null
  /** The target before it lost that, with when and where on the page. */
  lost: { target: Socket; time: number; pointer: Place } | null
  lit: HTMLElement | undefined
}

type Held = (HeldModule | HeldCable) & {
  /** Where the pointer is on the page, for when the canvas scrolls below it. */
  pointer: { x: number; y: number }
  /** Where that was on the canvas at first. */
  origin: Place
  /** Where it has been on the page. */
  travel: { x: Travel; y: Travel }
  /** Whether a click has taken hold of it, so that it follows the pointer without a button until the next click. */
  isCarried: boolean
  /** Ends what the page does for it. */
  end: AbortController
}

type Selection = { module: string } | { cable: Socket } | null

/** Shows a graph as modules and cables in a container, which scrolls, and lets the user change it. */
export function createPatcher(container: HTMLElement, options: PatcherOptions): Patcher {
  const { player, findMachine, onError } = options
  const rack = document.createElement('div')
  rack.className = 'rack'
  rack.tabIndex = 0
  rack.role = 'group'
  rack.ariaLabel = 'Machines and cables'
  const lines = createSvg('svg')
  lines.classList.add('cables')
  rack.append(lines)
  container.replaceChildren(rack)

  const shown = new Map<string, ShownModule>()
  /** Those of `shown`, for finding what is at a point. */
  let modules: PlacedModule[] = []
  let cableLines: Array<{ cable: Cable; line: CableLine }> = []
  let held: Held | null = null
  /** Where things go if the module that is held is dropped: that itself first, and then what makes room for it. */
  let outlines: HTMLElement[] = []
  let rackSize: Place = { x: 0, y: 0 }
  let selection: Selection = null
  /** Where a press would start a cable. */
  let ready: HTMLElement | undefined
  let compileTimer: ReturnType<typeof setTimeout> | undefined
  /** Whether something changed while the user was holding something, which goes first. */
  let isBehind = false

  /** Another graph, whose code may differ. */
  function change(graph: Graph): void {
    player.change(graph)
    update()
    compileSoon()
  }

  function compileSoon(): void {
    clearTimeout(compileTimer)
    compileTimer = setTimeout(() => player.compile().catch(onError), compileDelay)
  }

  function update(): void {
    isBehind = held !== null
    if (isBehind) return
    const { graph } = player
    const { connections, problems } = findConnections(graph, findMachine)
    const idle = new Set(connections.filter(isIdle).map(({ cable }) => cable))
    const nodes = new Set([inputNode, outputNode, ...graph.instances.map(({ name }) => name)])
    for (const [name, { view }] of shown) {
      if (nodes.has(name)) continue
      view.element.remove()
      shown.delete(name)
    }
    showNode(inputNode, 'Input', graph.input, inputLayout)
    showNode(outputNode, 'Output', graph.output, outputLayout)
    const output = shown.get(outputNode)!.view.element
    // Moving it again would take its focus away.
    if (options.outputButton.parentElement !== output) output.append(options.outputButton)
    for (const instance of graph.instances) {
      showInstance(instance, problems.find((problem) => problem.instance === instance.name)?.message ?? null)
    }
    modules = Array.from(shown.values(), ({ placed }) => placed)
    for (const [name, { view }] of shown) {
      view.showCables(graph.cables.filter(({ to }) => to.instance === name).map(({ from, to, amount = 0 }) => ({ param: to.port, kind: findKind(from), amount })))
    }
    for (const { line } of cableLines) line.remove()
    cableLines = graph.cables.map((cable) => {
      const message = problems.find((problem) => problem.cable === cable)?.message ?? null
      // If a machine is missing, its module tells that already.
      const isTold = problems.some(({ instance }) => instance === cable.from.instance || instance === cable.to.instance)
      const line = createCableLine(lines, findKind(cable.from), message, isTold ? null : rack)
      line.setIdle(idle.has(cable))
      return { cable, line }
    })
    drawCables()
    showSelection()
    fitRack()
  }

  function rebuild(): void {
    release(false)
    select(null)
    for (const { view } of shown.values()) view.element.remove()
    shown.clear()
    update()
  }

  const findMachineOf = (module: string) => player.graph.instances.find(({ name }) => name === module)?.machine

  /** Shows the docs about the module that is selected, or in which a control has the focus. */
  function showHelp(focused: Element): void {
    const module = selection && 'module' in selection ? selection.module : focused.closest<HTMLElement>('.patcher-module')?.dataset.name
    const machine = module === undefined ? undefined : findMachineOf(module)
    options.onHelp(machine !== undefined && findMachine(machine) ? machine : null)
  }

  setUpHelpBox(rack, {
    findTarget(element) {
      if (element.closest('.title-button, .randomize-menu')) return null
      return element.closest<HTMLElement>('.amount') ?? element.closest<HTMLElement>('[data-param]') ?? element.closest<HTMLElement>('[data-port], [data-machine]')
    },
    describe: describePart,
    isBusy: () => held !== null,
  })

  /** Describes a param, a port, the amount of a cable or the title of a module. */
  function describePart(part: HTMLElement): EntryItem | null {
    const module = part.closest<HTMLElement>('.patcher-module')!.dataset.name!
    const machine = findMachineOf(module)
    if (part.classList.contains('amount')) {
      return { name: 'amount', comment: 'How far the cable moves this knob, and below 0 the other way round. At 0, it does nothing.', details: '-1 to 1, default 0' }
    }
    const { param, port } = part.dataset
    if (param !== undefined) return options.findParamItem(machine!, param)
    if (port !== undefined) {
      const [side, name = ''] = port.split(' ')
      const info = machine === undefined ? null : options.readMachine(machine)
      const lists = info ? listEntryItems(info) : []
      const items = lists.find(({ title }) => title === (side === 'in' ? 'Inputs' : 'Outputs'))?.items ?? []
      return items.find((item) => item.name === name || item.name === `${side}[${name}]`) ?? { name, comment: '', details: '' }
    }
    if (machine === undefined) {
      const comment = module === inputNode ? 'The test source, or the audio file that plays in its place.' : 'What gets here is heard, once DSP is on.'
      return { name: module === inputNode ? 'Input' : 'Output', comment, details: '' }
    }
    return { name: module === machine ? module : `${module}: ${machine}`, comment: options.readMachine(machine)?.summary ?? '', details: '' }
  }

  /** Opens the code of the module that is selected. */
  function edit(event: KeyboardEvent): void {
    if (!selection || !('module' in selection)) return
    const { module } = selection
    const machine = findMachineOf(module)
    if (machine === undefined || !findMachine(machine)) return
    // The editor gets the focus, and would get the letter too.
    event.preventDefault()
    options.onEdit(module)
  }

  function recall(isUndo: boolean): void {
    if (held || !(isUndo ? player.undo() : player.redo())) return
    rebuild()
    compileSoon()
    rack.focus({ preventScroll: true })
  }

  /** Gives modules other values, and those that change controls that show them. */
  function randomize(names: readonly string[]): void {
    const before = new Set(player.graph.instances)
    if (held || !player.randomize(names)) return
    const focused = document.activeElement?.closest<HTMLElement>('.title-button')
    const focusedModule = focused?.closest<HTMLElement>('.patcher-module')?.dataset.name
    for (const instance of player.graph.instances) {
      if (before.has(instance)) continue
      shown.get(instance.name)!.view.element.remove()
      shown.delete(instance.name)
    }
    update()
    compileSoon()
    // For pressing it again with the keyboard.
    if (focused && !focused.isConnected) {
      const buttons = shown.get(focusedModule!)!.view.element.querySelectorAll<HTMLElement>('.title-button')
      Array.from(buttons).find(({ ariaLabel }) => ariaLabel === focused.ariaLabel)?.focus({ preventScroll: true })
    }
  }

  function tidyUp(): void {
    if (held) return
    const places = tidyModules(modules)
    // Otherwise it would be a step that changes nothing.
    if (modules.some(({ name, place }) => !isSamePlace(places.get(name)!, place))) change(placeInstances(player.graph, places))
  }

  function startRenaming(name: string): void {
    if (name === inputNode || name === outputNode) return
    shown.get(name)?.view.startRenaming({
      findProblem: (newName) => findNameProblem(player.graph, newName, name),
      rename(newName) {
        change(renameInstance(player.graph, name, newName))
        select({ module: newName })
      },
    })
  }

  /** Opens a field below the title of a module to pick another machine for it. */
  function startReplacing(name: string): void {
    const machine = findMachineOf(name)
    if (machine === undefined) return
    select({ module: name })
    const { x, y } = toPixels(shown.get(name)!.placed.place)
    openMachineField(rack, { x, y: y + titleHeight }, options.listMachines().filter((other) => other.name !== machine), {
      label: `Name of the machine to replace "${machine}"`,
      onChoose: (newMachine) => replace(name, newMachine),
      onHelp: options.onHelp,
    })
  }

  /** With the room that is made for the new machine, that is one step. */
  function replace(name: string, machine: string): void {
    const module = shown.get(name)
    // It may be gone meanwhile, as after a change in another tab.
    if (!module || held) return
    const found = findMachine(machine)?.patch
    const { moved } = stayInPlace(modules.filter((other) => other !== module.placed), found ? layOutModule(found) : emptyLayout, module.placed.place)
    // Its controls are for the old machine.
    module.view.element.remove()
    shown.delete(name)
    change(replaceMachine(placeInstances(player.graph, moved), name, machine, getStartValues(machine)))
    select({ module: name })
  }

  /** Adds another module like this one below it. With the room that is made for it, that is one step. */
  function duplicate(name: string): void {
    const original = player.graph.instances.find((instance) => instance.name === name)
    if (!original || held) return
    const { place, moved } = landBelow(modules, shown.get(name)!.placed)
    const { graph, name: newName } = duplicateInstance(placeInstances(player.graph, moved), original, place)
    change(graph)
    focusModule(newName)
  }

  function focusModule(name: string): void {
    if (!shown.has(name)) return
    select({ module: name })
    rack.focus({ preventScroll: true })
    shown.get(name)!.view.element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  function showNode(name: string, title: string, place: Place, layout: ModuleLayout): void {
    show(name, place, layout, layout, () => ({ name: title, machine: '', panel: null, problem: null, values: new Map(), editing: null, onHelp: null, randomizing: null, onReplace: null, onDuplicate: null, onDelete: null }))
  }

  function showInstance({ name, machine, values, ...place }: Instance, problem: string | null): void {
    const found = problem === null ? findMachine(machine)!.patch : null
    const randomParams = (found?.params ?? []).filter(canRandomize)
    show(name, place, found ?? problem, () => (found ? layOutModule(found) : emptyLayout), () => ({
      name,
      machine,
      panel: found?.panel ?? null,
      problem,
      values: carryOver(found?.params ?? [], new Map(Object.entries(values as Record<string, ParamValue>))),
      editing: findMachine(machine) && {
        title: options.isStandardMachine(machine) ? `Edit a copy of "${machine}"` : `Edit "${machine}"`,
        edit: () => options.onEdit(name),
      },
      onHelp: findMachine(machine) && (() => options.onHelp(machine)),
      randomizing: randomParams.length === 0 ? null : {
        params: randomParams,
        isOn: (param) => isRandomized(player.graph.instances.find((instance) => instance.name === name)!, param),
        // Nothing of it is in the code, and the menu shows it already.
        onChange: (params, isOn) => player.change(setRandomized(player.graph, name, params, isOn)),
        randomize: () => randomize([name]),
      },
      onReplace: () => startReplacing(name),
      onDuplicate: () => duplicate(name),
      onDelete: () => remove({ module: name }),
    }))
  }

  function show(
    name: string,
    { x, y }: Place,
    source: unknown,
    layout: ModuleLayout | (() => ModuleLayout),
    describe: () => Pick<Parameters<typeof createModule>[0], 'name' | 'machine' | 'panel' | 'problem' | 'values' | 'editing' | 'onHelp' | 'randomizing' | 'onReplace' | 'onDuplicate' | 'onDelete'>,
  ): void {
    let module = shown.get(name)
    if (module?.source !== source) {
      module?.view.element.remove()
      const newLayout = typeof layout === 'function' ? layout() : layout
      const view = createModule({
        ...describe(),
        layout: newLayout,
        onValue: (param, value, isOwnStep) => player.setValue(name, param, value, isOwnStep),
        onAmount(port, amount) {
          const to = { instance: name, port }
          player.setAmount(to, amount)
          findLine(to)?.setIdle(amount === 0)
        },
        onButton: (param, isHeld) => player.setButton(name, param, isHeld),
        getScopes: options.getScopes,
        audio: options.audio,
        getScopeChannel: (scope) => player.getScopeChannel(name, scope),
      })
      view.element.dataset.name = name
      module = { view, source, placed: { name, place: { x, y }, layout: newLayout } }
      shown.set(name, module)
      lines.before(view.element)
    }
    module!.placed.place = { x, y }
    module!.view.moveTo(toPixels({ x, y }))
  }

  /** Decides on the color of a cable. */
  function findKind({ instance, port }: Socket): SignalKind {
    if (instance === inputNode) return 'sound'
    const machine = findMachine(player.graph.instances.find(({ name }) => name === instance)?.machine ?? '')?.patch
    return (machine && listOutputs(machine).find(({ name }) => name === port)?.kind) ?? 'control'
  }

  function findPlace({ instance, port }: Socket, isOutput: boolean): Place {
    return findPortPlace(shown.get(instance)!.placed, port, isOutput)
  }

  /** By its end, because a cable is another object once its amount has changed. */
  function findLine(to: Socket): CableLine | undefined {
    return cableLines.find(({ cable }) => isSameSocket(cable.to, to))?.line
  }

  function drawCables(): void {
    for (const { cable, line } of cableLines) line.draw(findPlace(cable.from, true), findPlace(cable.to, false))
  }

  /** Leaves room to go on. While something is held, the canvas only grows, or it could scroll away below the pointer. */
  function fitRack(): void {
    let { x: right, y: bottom } = held ? rackSize : { x: 0, y: 0 }
    const landing = (held?.kind === 'module' && held.landing?.moved) || new Map<string, Place>()
    for (const { name, place: current, layout } of modules) {
      const place = landing.get(name) ?? current
      const { x, y } = toPixels(place)
      right = Math.max(right, x + moduleWidth + freeSpace)
      bottom = Math.max(bottom, y + layout.height + freeSpace)
    }
    if (right === rackSize.x && bottom === rackSize.y) return
    rackSize = { x: right, y: bottom }
    rack.style.width = `max(100%, ${right}px)`
    rack.style.height = `max(100%, ${bottom}px)`
  }

  function select(next: Selection): void {
    selection = next
    showSelection()
  }

  function showSelection(): void {
    for (const [name, { view }] of shown) view.element.classList.toggle('selected', selection !== null && 'module' in selection && selection.module === name)
    for (const { cable, line } of cableLines) line.select(selection !== null && 'cable' in selection && isSameSocket(selection.cable, cable.to))
  }

  function remove(target: Selection): void {
    if (!target) return
    select(null)
    if ('cable' in target) change(disconnect(player.graph, target.cable))
    else if (target.module !== inputNode && target.module !== outputNode) change(removeInstance(player.graph, target.module))
  }

  /** Drops a module where it lands, which never changes the code. All that moves is one step. */
  function drop({ module, start }: HeldModule, { place, moved }: Landing): void {
    if (place.x !== start.x || place.y !== start.y || moved.size > 0) {
      const places = new Map([...moved, [module.placed.name, place]])
      player.change(placeInstances(player.graph, places))
      for (const [name, place] of places) showAt(shown.get(name)!, place)
    } else showAt(module, start)
    fitRack()
  }

  /** Shows an outline for each place, with the height that belongs to it. */
  function showOutlines(places: ReadonlyArray<{ place: Place; layout: ModuleLayout }>): void {
    while (outlines.length > places.length) outlines.pop()!.remove()
    while (outlines.length < places.length) {
      const outline = document.createElement('div')
      outline.className = outlines.length === 0 ? 'landing' : 'landing making-room'
      outline.style.width = `${moduleWidth}px`
      outlines.push(outline)
      lines.before(outline)
    }
    for (const [i, { place, layout }] of places.entries()) {
      const { x, y } = toPixels(place)
      const { style } = outlines[i]!
      style.left = `${x}px`
      style.top = `${y}px`
      style.height = `${layout.height}px`
    }
  }

  /** Only shows it there, also between two steps of the grid. */
  function showAt({ placed, view }: ShownModule, place: Place): void {
    placed.place = place
    view.moveTo(toPixels(place))
    for (const { cable, line } of cableLines) {
      if (cable.from.instance === placed.name || cable.to.instance === placed.name) line.draw(findPlace(cable.from, true), findPlace(cable.to, false))
    }
  }

  function addMachine(machine: string, point: Place): void {
    const found = findMachine(machine)?.patch
    const landing = findLanding(modules, found ? layOutModule(found) : emptyLayout, toPlace(point))
    addAt({ machine, values: getStartValues(machine) }, landing)
  }

  /** With the room that is made for it, that is one step. */
  function addAt({ machine, values }: NewMachine, { place, moved }: Landing): void {
    const { graph, name } = addInstance(placeInstances(player.graph, moved), machine, place, values)
    change(graph)
    select({ module: name })
  }

  function getStartValues(machine: string): Instance['values'] {
    return Object.fromEntries(options.getStartValues(machine))
  }

  /** The point on the canvas for one on the page. */
  function locate({ x, y }: Place): Place {
    const { left, top } = rack.getBoundingClientRect()
    return { x: x - left, y: y - top }
  }

  function holdModule(name: string, point: Place): HeldModule {
    select({ module: name })
    const module = shown.get(name)!
    const { place } = module.placed
    const corner = toPixels(place)
    module.view.element.classList.add('dragged')
    return {
      kind: 'module',
      module,
      grip: { x: point.x - corner.x, y: point.y - corner.y },
      start: place,
      others: modules.filter((other) => other !== module.placed),
      landing: { place, moved: new Map() },
      added: null,
    }
  }

  /** Shows a module that is not in the graph yet, with the name that it will have. */
  function holdMachine(machine: string): HeldModule {
    const values = getStartValues(machine)
    const start = { x: 0, y: 0 }
    const { graph, name } = addInstance(player.graph, machine, start, values)
    const problem = findConnections(graph, findMachine).problems.find(({ instance }) => instance === name)?.message ?? null
    showInstance(graph.instances.find((instance) => instance.name === name)!, problem)
    const module = shown.get(name)!
    module.view.element.classList.add('dragged')
    const others = modules
    modules = [...others, module.placed]
    return { kind: 'module', module, grip: newGrip, start, others, landing: null, added: { machine, values } }
  }

  /** It stays on the canvas if it has landed, and goes away otherwise. */
  function dropMachine({ module, others }: HeldModule, added: NewMachine, landing: Landing | null): void {
    if (landing) return addAt(added, landing)
    module.view.element.remove()
    shown.delete(module.placed.name)
    modules = [...others]
    fitRack()
  }

  function holdCable(socket: Socket, isOutput: boolean): HeldCable {
    select(null)
    const old = isOutput ? null : (player.graph.cables.find(({ to }) => isSameSocket(to, socket)) ?? null)
    const fixed = old?.from ?? socket
    const isFromOutput = isOutput || old !== null
    if (old) findLine(old.to)?.hide(true)
    rack.classList.add(isFromOutput ? 'seeks-input' : 'seeks-output')
    const line = createCableLine(lines, isFromOutput ? findKind(fixed) : 'control', null)
    line.hold()
    return { kind: 'cable', fixed, isFromOutput, old, place: findPlace(fixed, isFromOutput), line, target: null, lost: null, lit: undefined }
  }

  /** Takes hold of something. From then on, the whole page is watched, because the pointer can leave the canvas. */
  function hold(thing: HeldModule | HeldCable, { clientX: x, clientY: y, pointerId }: PointerEvent): void {
    const end = new AbortController()
    const { signal } = end
    held = { ...thing, pointer: { x, y }, origin: locate({ x, y }), travel: { x: startTravel(x), y: startTravel(y) }, isCarried: false, end }
    rack.setPointerCapture(pointerId)
    window.addEventListener('pointermove', ({ clientX, clientY }) => followPointer(clientX, clientY), { signal })
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') release(false)
      },
      { signal },
    )
    // The scrollbars belong to the container, so they can be used on the way.
    window.addEventListener(
      'pointerdown',
      ({ target }) => {
        if (held?.isCarried && !container.contains(target as Node)) release(false)
      },
      { signal, capture: true },
    )
    scrollAtEdges(signal)
    followCanvas()
  }

  function followPointer(x: number, y: number): void {
    if (!held) return
    const { pointer, travel } = held
    pointer.x = x
    pointer.y = y
    // A new module comes in from outside, and where it was there says nothing about the edges.
    const isOutside = isNew(held) && !isInView(pointer)
    travel.x = isOutside ? startTravel(x) : extendTravel(travel.x, x)
    travel.y = isOutside ? startTravel(y) : extendTravel(travel.y, y)
    followCanvas()
  }

  /** Puts what is held to where the pointer is, after either of them or the canvas has moved. */
  function followCanvas(): void {
    if (!held) return
    const point = locate(held.pointer)
    if (held.kind === 'cable') return moveCable(held, point)
    const { module, grip, start, others, added } = held
    const isOutside = added !== null && !isInView(held.pointer)
    module.view.element.hidden = isOutside
    if (isOutside) {
      held.landing = null
      return showOutlines([])
    }
    const place = toPlace({ x: point.x - grip.x, y: point.y - grip.y })
    showAt(module, place)
    const landing = findLanding(others, module.placed.layout, place, added ? null : start)
    held.landing = landing
    const inTheWay = others.flatMap(({ name, layout }) => {
      const place = landing.moved.get(name)
      return place ? [{ place, layout }] : []
    })
    showOutlines([{ place: landing.place, layout: module.placed.layout }, ...inTheWay])
    fitRack()
  }

  /** Scrolls as long as something is held near an edge. */
  function scrollAtEdges(signal: AbortSignal): void {
    let lastTime = performance.now()
    /** What is less than a pixel, which the browser would drop. */
    let [restX, restY] = [0, 0]
    const step = (time: number) => {
      if (signal.aborted || !held) return
      const seconds = Math.min(Math.max(time - lastTime, 0), 100) / 1000
      lastTime = time
      const { pointer, travel, isCarried } = held
      const { left, top, right, bottom } = getView()
      // What the cable will connect to must not run away. Beyond the edge there is nothing, so the canvas always scrolls there.
      const isAimed = held.kind === 'cable' && held.target !== null
      // Without a button, the pointer may just be on its way to something else on the page, and a new module is not on the canvas there.
      if (!isAimed && (isInView(pointer) || !(isCarried || isNew(held)))) {
        restX += getEdgeSpeed(pointer.x, travel.x, left, right) * seconds
        restY += getEdgeSpeed(pointer.y, travel.y, top, bottom) * seconds
        const [x, y] = [Math.trunc(restX), Math.trunc(restY)]
        restX -= x
        restY -= y
        if (x !== 0 || y !== 0) {
          container.scrollBy(x, y)
          // The event for it only comes with the next frame, so what is held would lag behind.
          followCanvas()
        }
      }
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }

  function isNew(thing: Held): boolean {
    return thing.kind === 'module' && thing.added !== null
  }

  /** The part of the page that the canvas is seen in, without its scrollbars. */
  function getView(): { left: number; top: number; right: number; bottom: number } {
    const { left, top } = container.getBoundingClientRect()
    return { left, top, right: left + container.clientWidth, bottom: top + container.clientHeight }
  }

  function isInView({ x, y }: Place): boolean {
    const { left, top, right, bottom } = getView()
    return x >= left && x <= right && y >= top && y <= bottom
  }

  function moveCable(cable: Extract<Held, HeldCable>, point: Place): void {
    const { place, line, isFromOutput, fixed } = cable
    // A module goes on beyond the edge, but nobody can see what the cable would connect to there.
    const target = isInView(cable.pointer) ? findDropTarget(modules, point, !isFromOutput, fixed) : null
    // It jumps to what it will connect to.
    const end = target ? findPlace(target, !isFromOutput) : point
    if (isFromOutput) line.draw(place, end)
    else line.draw(end, place)
    if (cable.target && !target) cable.lost = { target: cable.target, time: performance.now(), pointer: { ...cable.pointer } }
    const lit = target ? shown.get(target.instance)!.view.findElement(target.port, !isFromOutput) : undefined
    cable.target = target
    if (lit === cable.lit) return
    cable.lit?.classList.remove('aimed')
    lit?.classList.add('aimed')
    cable.lit = lit
  }

  /** On nothing, one that was pulled off is deleted, but one that was only clicked goes back. */
  function dropCable({ fixed, isFromOutput, old, target, isCarried }: HeldCable & { isCarried: boolean }): void {
    const { graph } = player
    if (old && target && isSameSocket(old.to, target)) return
    const rest = old ? disconnect(graph, old.to) : graph
    if (!target) return old && !isCarried ? change(rest) : undefined
    change(isFromOutput ? connect(rest, fixed, target) : connect(rest, target, fixed))
  }

  /** Lets go of what is held. Without `isDropped`, everything is as before. */
  function release(isDropped: boolean): void {
    const ended = held
    if (!ended) return
    held = null
    ended.end.abort()
    if (ended.kind === 'module') {
      ended.module.view.element.classList.remove('dragged')
      showOutlines([])
      const landing = isDropped ? ended.landing : null
      if (ended.added) dropMachine(ended, ended.added, landing)
      else drop(ended, landing ?? { place: ended.start, moved: new Map() })
      if (isBehind) update()
      return
    }
    rack.classList.remove('seeks-input', 'seeks-output', 'carrying')
    ended.lit?.classList.remove('aimed')
    ended.line.remove()
    if (ended.old) findLine(ended.old.to)?.hide(false)
    if (isDropped) dropCable(ended)
    if (isBehind) update()
  }

  /** Whether the pointer has hardly moved on from a place on the page. */
  function isSlip(from: Place, { x, y }: Place): boolean {
    return Math.hypot(x - from.x, y - from.y) <= slipReach
  }

  /** Follows the pointer to where the button is let go. If it only slips there, what the user saw before is what happens. */
  function followRelease(x: number, y: number): void {
    if (!held) return
    const isSteady = isSlip(held.pointer, { x, y })
    if (held.kind === 'module' ? isSteady : isSteady && held.target) return
    followPointer(x, y)
    if (held.kind === 'module' || held.target || !held.lost) return
    const { target, time, pointer } = held.lost
    if (performance.now() - time <= slipTime && isSlip(pointer, { x, y })) held.target = target
  }

  /** What a press takes hold of a cable at. */
  function findStart({ target, clientX, clientY }: MouseEvent): ReturnType<typeof findPort> {
    if ((target as Element).closest(controls)) return null
    return findPort(modules, locate({ x: clientX, y: clientY }), (instance, port) => player.graph.cables.some(({ to }) => to.instance === instance && to.port === port))
  }

  /** Shows whether a press starts a cable, and at which port. */
  function showStart(start: ReturnType<typeof findPort>): void {
    const element = start ? shown.get(start.instance)!.view.findElement(start.port, start.isOutput) : undefined
    if (element === ready) return
    ready?.classList.remove('ready')
    element?.classList.add('ready')
    ready = element
    rack.classList.toggle('starts-cable', element !== undefined)
  }

  rack.addEventListener('pointermove', (event) => {
    // A pressed button belongs to something else, such as a knob.
    if (!held && event.buttons === 0) showStart(findStart(event))
  })
  rack.addEventListener('pointerleave', () => showStart(null))

  rack.addEventListener('pointerdown', (event) => {
    const target = event.target as Element
    if (event.button !== 0) return
    if (held) {
      if (!held.isCarried) return
      followRelease(event.clientX, event.clientY)
      return release(true)
    }
    if (target.closest(controls)) return select(null)
    const point = locate({ x: event.clientX, y: event.clientY })
    const port = findStart(event)
    showStart(null)
    const title = target.closest<HTMLElement>('.patcher-module > h3')
    if (port) hold(holdCable({ instance: port.instance, port: port.port }, port.isOutput), event)
    else if (title) hold(holdModule(title.parentElement!.dataset.name!, point), event)
    else {
      const near = cableLines.map(({ cable }) => ({ cable, distance: getCableDistance(findPlace(cable.from, true), findPlace(cable.to, false), point) }))
      const nearest = near.filter(({ distance }) => distance <= cableReach).sort((a, b) => a.distance - b.distance)[0]
      select(nearest ? { cable: nearest.cable.to } : null)
    }
    rack.focus({ preventScroll: true })
  })

  /** Whether a cable is let go where it was taken hold of. */
  function isAtOrigin({ fixed, isFromOutput, old, target }: HeldCable, point: Place): boolean {
    if (old) return target !== null && isSameSocket(target, old.to)
    return target === null && isAtPort(modules, fixed, isFromOutput, point)
  }

  rack.addEventListener('pointerup', ({ button, clientX, clientY }) => {
    if (!held || held.isCarried || button !== 0) return
    followRelease(clientX, clientY)
    const { origin, pointer, travel: { x, y } } = held
    const point = locate(pointer)
    // The canvas may have moved instead of the pointer.
    const distance = Math.max(x.max - x.min, y.max - y.min, Math.abs(point.x - origin.x), Math.abs(point.y - origin.y))
    // A module that is only selected stays exactly where it is.
    if (held.kind === 'module') return release(isNew(held) || distance > clickReach)
    if (distance > clickReach && (distance > portClickReach || !isAtOrigin(held, point))) return release(true)
    held.isCarried = true
    // Nothing else takes the next click.
    rack.classList.add('carrying')
  })
  // Also comes after a release, when there is nothing left to do. Otherwise the browser took the pointer away, and what is shown counts.
  rack.addEventListener('lostpointercapture', () => {
    if (held && !held.isCarried) release(held.kind === 'module' || held.target !== null)
  })
  container.addEventListener('scroll', followCanvas)

  rack.addEventListener('dblclick', (event: MouseEvent) => {
    const point = locate({ x: event.clientX, y: event.clientY })
    // Not by the target, which is the canvas for a click that lets go of a cable.
    const module = findModule(modules, point)
    if (module?.isTitle && !(event.target as Element).closest(controls)) return startRenaming(module.name)
    if (module || findStart(event)) return
    openMachineField(rack, point, options.listMachines(), { label: 'Name of the machine to add', onChoose: (machine) => addMachine(machine, point), onHelp: options.onHelp })
  })
  rack.addEventListener('keydown', (event) => {
    const { key, target } = event
    // In a control, most keys belong to that.
    if ((key === 'Delete' || key === 'Backspace') && target === rack && !held) return remove(selection)
    if (key === 'F2' && selection && 'module' in selection && !held) return startRenaming(selection.module)
    if (key === 'F1' && !(event.shiftKey || event.ctrlKey || event.metaKey || event.altKey)) {
      event.preventDefault()
      return showHelp(target as Element)
    }
    const letter = key.toLowerCase()
    if (letter === 'm' && !(event.ctrlKey || event.metaKey || event.altKey) && target === rack && selection && 'module' in selection && !held) {
      // The field gets the focus, and would get the letter too.
      event.preventDefault()
      return startReplacing(selection.module)
    }
    // Holding the key down would fill the canvas.
    if (letter === 'd' && !event.repeat && !(event.ctrlKey || event.metaKey || event.altKey) && target === rack && selection && 'module' in selection) return duplicate(selection.module)
    if (letter === 'e' && !(event.ctrlKey || event.metaKey || event.altKey) && target === rack && !held) return edit(event)
    if (letter === 'r' && !(event.ctrlKey || event.metaKey || event.altKey) && target === rack && selection && 'module' in selection) return randomize([selection.module])
    if (!(event.ctrlKey || event.metaKey) || event.altKey || (letter !== 'z' && letter !== 'y') || (target as Element).matches(textFields)) return
    event.preventDefault()
    recall(letter === 'z' && !event.shiftKey)
  })

  return {
    update,
    rebuild,
    recall,
    randomizeAll: () => randomize(player.graph.instances.map(({ name }) => name)),
    tidyUp,
    focusModule,
    dragMachine(machine, event) {
      if (container.hidden || held) return
      hold(holdMachine(machine), event)
      rack.focus({ preventScroll: true })
    },
    show(frame?: Frame) {
      if (container.hidden) return
      for (const { view } of shown.values()) for (const display of view.displays) display.show(frame)
    },
  }
}

interface CableLine {
  draw(from: Place, to: Place): void
  select(isSelected: boolean): void
  hide(isHidden: boolean): void
  /** Shows whether it does nothing yet, because its amount is 0. */
  setIdle(isIdle: boolean): void
  /** For the one at the pointer, which is always easy to see. */
  hold(): void
  remove(): void
}

/** `problem` tells why it is not in the code. A mark in the middle of it shows that while it is pointed at or the cable is selected, if there is a parent for one. */
function createCableLine(parent: SVGElement, kind: SignalKind, problem: string | null, markParent: HTMLElement | null = null): CableLine {
  const group = createSvg('g')
  group.classList.add('cable', `carries-${kind}`)
  group.classList.toggle('broken', problem !== null)
  const mark = problem !== null && markParent ? createProblemMark(problem) : null
  if (mark) markParent!.append(mark)
  // The first one is its dark edge.
  const paths = [createSvg('path'), createSvg('path')]
  group.append(...paths)
  parent.append(group)
  return {
    draw(from, to) {
      const path = formatCable(from, to)
      for (const element of paths) element.setAttribute('d', path)
      if (!mark) return
      const { x, y } = getCableMiddle(from, to)
      mark.style.left = `${x}px`
      mark.style.top = `${y}px`
    },
    select(isSelected) {
      group.classList.toggle('selected', isSelected)
      mark?.classList.toggle('selected', isSelected)
      if (mark && isSelected) fitReason(mark)
    },
    hide(isHidden) {
      group.classList.toggle('hidden', isHidden)
      if (mark) mark.hidden = isHidden
    },
    setIdle: (isIdle) => void group.classList.toggle('idle', isIdle),
    hold: () => group.classList.add('held'),
    remove() {
      group.remove()
      mark?.remove()
    },
  }
}

/** A mark with the reason in it, which the styles show while it is pointed at or selected. */
function createProblemMark(problem: string): HTMLElement {
  const mark = document.createElement('span')
  mark.className = 'cable-problem'
  mark.role = 'img'
  mark.ariaLabel = problem
  const reason = document.createElement('span')
  reason.className = 'cable-reason'
  reason.textContent = problem
  mark.append('!', reason)
  mark.addEventListener('pointerenter', () => fitReason(mark))
  return mark
}

/** Moves the reason as far as needed for all of it to be in sight: to the left, and above the mark. */
function fitReason(mark: HTMLElement): void {
  const reason = mark.querySelector<HTMLElement>('.cable-reason')!
  reason.style.translate = ''
  // What scrolls the canvas.
  const view = mark.parentElement!.parentElement!
  const { left, top } = view.getBoundingClientRect()
  const { right, bottom, height } = reason.getBoundingClientRect()
  const x = Math.min(left + view.clientWidth - right, 0)
  const y = bottom > top + view.clientHeight ? -(height + reason.offsetTop + 4) : 0
  reason.style.translate = `${x}px ${y}px`
}

function createSvg(name: 'svg' | 'g' | 'path'): SVGElement {
  return document.createElementNS('http://www.w3.org/2000/svg', name)
}
