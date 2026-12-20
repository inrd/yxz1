/** What the browser remembers between visits. */
type Key = 'code' | 'compileWhileTyping' | `open.${string}`

const prefix = 'yxz1.'

/** Null if nothing was saved, or if the browser does not allow storage. */
export function load(key: Key): string | null {
  try {
    return localStorage.getItem(prefix + key)
  } catch {
    return null
  }
}

/** Does nothing if the browser does not allow storage or it is full. */
export function save(key: Key, value: string): void {
  try {
    localStorage.setItem(prefix + key, value)
  } catch {
    // The page works without it.
  }
}
