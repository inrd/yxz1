/** Which groups of params are open, by the id of the patch and the path of the instance. They start closed. */
export interface OpenGroups {
  isOpen: (patchId: string, path: string) => boolean
  setOpen: (patchId: string, path: string, isOpen: boolean) => void
}

const key = 'yxz1.openGroups'

/**
 * Keeps this in a storage, which should be that of the tab: it survives a reload, but nothing of a deleted patch
 * stays behind for good. Without one, it lasts as long as the page.
 */
export function createOpenGroups(storage: Pick<Storage, 'getItem' | 'setItem'> | null): OpenGroups {
  const open = new Set(read())

  function read(): string[] {
    try {
      const saved: unknown = JSON.parse(storage?.getItem(key) ?? '[]')
      return Array.isArray(saved) ? saved.filter((entry) => typeof entry === 'string') : []
    } catch {
      return []
    }
  }

  return {
    isOpen: (patchId, path) => open.has(`${patchId} ${path}`),
    setOpen(patchId, path, isOpen) {
      if (isOpen) open.add(`${patchId} ${path}`)
      else open.delete(`${patchId} ${path}`)
      try {
        storage?.setItem(key, JSON.stringify([...open]))
      } catch {
        // The page works without it.
      }
    },
  }
}
