/** No one types a longer one, and an imported file may have any. */
const maxLength = 100

/** For people, so that case does not matter and `Patch 10` comes after `Patch 2`. */
const collator = new Intl.Collator('en', { numeric: true })

export function compareNames(a: string, b: string): number {
  return collator.compare(a, b)
}

/** A name as it is saved: on one line, without spaces around it. Empty if nothing is left. */
export function tidyName(name: string): string {
  const line = name.normalize('NFC').replace(/[\s\p{Cc}]+/gu, ' ').trim()
  return Array.from(line).slice(0, maxLength).join('').trim()
}

/** Without the characters that a name in quotes cannot have in the code. */
export function removeQuotes(name: string): string {
  return name.replace(/['"\\]/g, '')
}

/** Whether two names are too much alike to tell patches apart, or their files on some systems. */
export function isSameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

/** Whether a name has every word of a text in it, in any order. An empty text fits every name. */
export function matchesName(name: string, text: string): boolean {
  const lowerName = name.toLowerCase()
  const words = text.normalize('NFC').toLowerCase().split(/\s+/)
  return words.every((word) => lowerName.includes(word))
}

/** The name itself if it is free, or else with the next number that is: `Bass`, `Bass 2`, `Bass 3`. */
export function findFreeName(name: string, taken: readonly string[]): string {
  return findNumberedName(name, (candidate) => !taken.some((other) => isSameName(candidate, other)))
}

/** The name itself if it fits, or else with the next number that does. */
export function findNumberedName(name: string, fits: (name: string) => boolean): string {
  if (fits(name)) return name
  const [, base = name, number = '1'] = /^(.+) (\d{1,9})$/.exec(name) ?? []
  for (let next = Number(number) + 1; ; next++) {
    if (fits(`${base} ${next}`)) return `${base} ${next}`
  }
}

/** A free name for a copy: `Bass copy`, `Bass copy 2`. A copy of a copy is only the next one. */
export function findCopyName(name: string, taken: readonly string[]): string {
  return findFreeName(/ copy(?: \d+)?$/.test(name) ? name : `${name} copy`, taken)
}
