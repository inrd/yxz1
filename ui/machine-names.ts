/** The names that a text finds: first those that start with it, then those with a word that does, then those that contain it anywhere. */
export function findMachineNames(names: readonly string[], text: string): string[] {
  const wanted = text.trim().toLowerCase()
  const rank = (name: string) => {
    const index = name.toLowerCase().indexOf(wanted)
    if (index <= 0) return index
    return name.toLowerCase().split(/[\s-]+/).some((word) => word.startsWith(wanted)) ? 1 : 2
  }
  return names.filter((name) => rank(name) >= 0).toSorted((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}
