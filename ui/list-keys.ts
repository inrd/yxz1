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
