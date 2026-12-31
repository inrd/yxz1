import type { PatchSize } from '../compiler/compile'
import { findFullest, formatShare, getShareLevel, listLimits, type PatchUse } from './patch-limits'

export interface SizeIndicatorOptions {
  /** Opens the menu. */
  button: HTMLButtonElement
  /** A popover. */
  menu: HTMLElement
  /** Goes to one of the machines of the graph. */
  onSelect: (name: string) => void
}

/** How many machines are listed, so that the menu stays small. */
const maxListed = 6

/** Creates what shows how close a patch is to its limits: the fullest one in the button, and all of them in the menu. */
export function createSizeIndicator({ button, menu, onSelect }: SizeIndicatorOptions) {
  const bar = createBar()
  const label = document.createElement('span')
  button.append(bar.element, label)
  const limitList = document.createElement('div')
  limitList.className = 'limits'
  const machineList = document.createElement('div')
  machineList.className = 'machines'
  const note = document.createElement('p')
  note.textContent = 'This is about size only. Whether the computer keeps up is another matter.'
  menu.append(limitList, machineList, note)
  let shown = ''

  function showLimits(use: PatchUse): void {
    const limits = listLimits(use)
    const { name, share } = findFullest(limits)
    bar.show(share ?? 0)
    label.textContent = formatShare(share ?? 0)
    button.title = `Size of the patch. ${(share ?? 0) > 1 ? 'It is over a limit' : 'It is closest to this limit'}: ${name.toLowerCase()}, ${label.textContent}. Click to see all of them.`
    button.ariaLabel = `Size: ${name}, ${label.textContent}`
    limitList.replaceChildren(
      ...limits.flatMap(({ name, share, detail }) => {
        const bar = createBar()
        bar.show(share ?? 0)
        return [createText(name), bar.element, createText(share === null ? '' : formatShare(share), 'share'), createText(detail, 'detail')]
      }),
    )
  }

  function showMachines(machines: PatchSize['machines'], isGraph: boolean): void {
    const largest = machines.toSorted((a, b) => b.share - a.share).slice(0, maxListed)
    machineList.hidden = largest.length === 0
    if (largest.length === 0) return
    const title = document.createElement('b')
    title.textContent = 'Machines with the most code'
    machineList.replaceChildren(
      title,
      ...largest.map(({ name, machine, share }) => {
        const row = document.createElement(isGraph ? 'button' : 'div')
        row.append(createText(name), createText(machine, 'detail'), createText(formatShare(share), 'share'))
        if (isGraph) {
          row.title = 'Go to this module'
          row.addEventListener('click', () => {
            menu.hidePopover()
            onSelect(name)
          })
        }
        return row
      }),
    )
  }

  /** Null hides it, as for something that never compiled. */
  return function show(use: PatchUse | null, isGraph: boolean): void {
    button.hidden = use === null
    if (!use) return menu.hidePopover()
    // This is called for all kinds of changes, and new rows would take the focus away.
    const next = JSON.stringify([listLimits(use), use.patch.machines, isGraph])
    if (next === shown) return
    shown = next
    showLimits(use)
    showMachines(use.patch.machines, isGraph)
  }
}

function createBar() {
  const element = document.createElement('span')
  element.className = 'size-bar'
  return {
    element,
    show(share: number): void {
      element.style.setProperty('--share', String(Math.min(share, 1)))
      element.dataset.level = getShareLevel(share)
    },
  }
}

function createText(text: string, className = ''): HTMLElement {
  const element = document.createElement('span')
  element.className = className
  element.textContent = text
  return element
}
