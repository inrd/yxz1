/** Where a key leads to in a vertical list. */
export function findNext(items: readonly HTMLElement[], current: HTMLElement, key: string, wraps = false): HTMLElement | undefined {
  const index = items.indexOf(current)
  switch (key) {
    case 'ArrowDown':
      return items[index + 1] ?? (wraps ? items[0] : undefined)
    case 'ArrowUp':
      return items[index - 1] ?? (wraps ? items.at(-1) : undefined)
    case 'Home':
      return items[0]
    case 'End':
      return items.at(-1)
    default:
      return undefined
  }
}

/** Where a key leads to in a list whose items stand next to each other, in as many rows as they need. */
export function findNextInRows(items: readonly HTMLElement[], current: HTMLElement, key: string): HTMLElement | undefined {
  if (key === 'ArrowRight') return findNext(items, current, 'ArrowDown')
  if (key === 'ArrowLeft') return findNext(items, current, 'ArrowUp')
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return findNext(items, current, key)
  const { top, bottom, left } = current.getBoundingClientRect()
  const others = items
    .map((item) => ({ item, box: item.getBoundingClientRect() }))
    .filter(({ box }) => (key === 'ArrowDown' ? box.top >= bottom : box.bottom <= top))
  // The items are in reading order, so the closest one is in the next row.
  const closest = key === 'ArrowDown' ? others[0] : others.at(-1)
  return others
    .filter(({ box }) => box.top === closest?.box.top)
    .sort((a, b) => Math.abs(a.box.left - left) - Math.abs(b.box.left - left))[0]?.item
}
