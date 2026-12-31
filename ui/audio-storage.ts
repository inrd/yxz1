import { audioKind } from './audio-library'
import type { KeyValueStorage } from './saved-library'

/** The browser keeps them for the page, where the user does not see them. */
const folderName = 'audio'

/** Held by every page for as long as it is open. */
const lockName = 'yxz1.audio'

/** Keeps the audio files themselves, as they were dropped, each by its id. */
export interface AudioStorage {
  /** Rejects if there is no room, or if the browser does not allow it. */
  write: (id: string, file: Blob) => Promise<void>
  /** Null if it is not there. */
  read: (id: string) => Promise<Blob | null>
}

async function openFolder(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle(folderName, { create: true })
}

/** Settled once `deleteUnusedAudio` is done, which must not take a new file for an unused one. */
let cleaning: Promise<void> = Promise.resolve()

/** On disk, because `localStorage` only has room for a few megabytes. */
export const audioStorage: AudioStorage = {
  async write(id, file) {
    await cleaning.catch(() => {})
    const handle = await (await openFolder()).getFileHandle(id, { create: true })
    // Two files with the same id have the same content.
    if ((await handle.getFile()).size === file.size) return
    const stream = await handle.createWritable()
    try {
      await stream.write(file)
      // Only now does the file get its content, so it is never there in part.
      await stream.close()
    } catch (error) {
      await stream.abort().catch(() => {})
      throw error
    }
  },
  async read(id) {
    try {
      const file = await (await (await openFolder()).getFileHandle(id)).getFile()
      // An empty one is left of a write that failed.
      return file.size > 0 ? file : null
    } catch {
      return null
    }
  },
}

/**
 * Deletes the files whose names were deleted in an earlier visit. A deletion can be undone, so this only does it if no other page is open.
 * Call it once, before anything is written.
 */
export function deleteUnusedAudio(names: KeyValueStorage | null): Promise<void> {
  cleaning = cleanUp(names)
  return cleaning
}

async function cleanUp(names: KeyValueStorage | null): Promise<void> {
  // Without the names, every file would look unused.
  if (!names || !('locks' in navigator)) return
  await navigator.locks.request(lockName, { ifAvailable: true }, async (lock) => {
    if (!lock) return
    const folder = await openFolder()
    for await (const id of folder.keys()) {
      // Also keeps those whose entry cannot be read, as from a later version.
      if (names.getItem(audioKind.prefix + id) === null) await folder.removeEntry(id)
    }
  })
  // Never resolves, so that the lock lasts as long as the page.
  void navigator.locks.request(lockName, { mode: 'shared' }, () => new Promise(() => {})).catch(() => {})
}
