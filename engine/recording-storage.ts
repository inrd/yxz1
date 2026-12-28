/** The browser keeps them for the page, where the user does not see them. */
const folderName = 'recordings'

/** After this time, a file has long been copied to the downloads, in milliseconds. */
const keptTime = 60 * 60 * 1000

/** Only for the page and its workers, on disk, so that a long recording does not fill the memory. */
export async function openRecordingFolder(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle(folderName, { create: true })
}

/**
 * Deletes the files of earlier recordings, also those of pages that were closed meanwhile. A download may still read
 * a new one, and another tab may be writing one.
 */
export async function deleteOldRecordings(): Promise<void> {
  const folder = await openRecordingFolder()
  for await (const [name, handle] of folder.entries()) {
    try {
      const isOld = handle.kind === 'file' && Date.now() - (await (handle as FileSystemFileHandle).getFile()).lastModified > keptTime
      if (isOld) await folder.removeEntry(name)
    } catch {
      // It is still being written.
    }
  }
}
