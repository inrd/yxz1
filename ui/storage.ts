/**
 * What the browser remembers between visits, apart from the patches, machines, libs and graphs. `code` is from before
 * there were several patches, and only read. `currentMachine` is empty while a patch plays, and
 * `currentLib` while no lib is open. `currentGraph` is the last one that was open, and `open.patcher` tells whether it is. `machine.` and the name of a test source is for the number that its result
 * is generated from. `tempo` is in bpm. `recordingFormat` is a `WavFormat`. `cableOpacity` is in percent.
 */
type Key = 'code' | 'compileWhileTyping' | 'wrapLines' | 'textSize' | 'theme' | 'closeBrackets' | 'indentWithTab' | 'currentPatch' | 'currentMachine' | 'currentLib' | 'currentGraph' | 'tempo' | 'recordingFormat' | 'cableOpacity' | `open.${string}` | `machine.${string}`

const prefix = 'yxz1.'

/** For what has its own way to deal with failures. Null if the browser does not allow storage. */
export function getStorage(): Storage | null {
  try {
    return localStorage
  } catch {
    return null
  }
}

/** The same for what only this tab remembers, until it is closed. */
export function getTabStorage(): Storage | null {
  try {
    return sessionStorage
  } catch {
    return null
  }
}

let hasAskedToKeep = false

/**
 * Asks the browser not to delete what is saved here when space runs low. Some browsers ask the user, so this
 * is for when there is something to lose, and only asks once per visit.
 */
export function keepStorage(): void {
  if (hasAskedToKeep) return
  hasAskedToKeep = true
  // Browsers only have it on secure pages. If they refuse, everything is still saved as before.
  navigator.storage?.persist?.().catch(() => {})
}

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

/** Like `load`, but prefers what this tab saved over what others did. */
export function loadForTab(key: Key): string | null {
  try {
    return sessionStorage.getItem(prefix + key) ?? load(key)
  } catch {
    return null
  }
}

/** Like `save`, but another tab only gets the value if it has none of its own. */
export function saveForTab(key: Key, value: string): void {
  save(key, value)
  try {
    sessionStorage.setItem(prefix + key, value)
  } catch {
    // As above.
  }
}
