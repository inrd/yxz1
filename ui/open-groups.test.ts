import { expect, test } from 'bun:test'
import { createOpenGroups } from './open-groups'

function createStorage(saved: string | null = null) {
  return { getItem: () => saved, setItem: (_: string, text: string) => void (saved = text) }
}

test('groups start closed, and stay open for their patch after a reload', () => {
  const storage = createStorage()
  const groups = createOpenGroups(storage)
  expect(groups.isOpen('a', 'kick')).toBe(false)
  groups.setOpen('a', 'kick', true)
  groups.setOpen('a', 'drums.kick', true)
  groups.setOpen('a', 'drums.kick', false)
  for (const { isOpen } of [groups, createOpenGroups(storage)]) {
    expect([isOpen('a', 'kick'), isOpen('a', 'drums.kick'), isOpen('b', 'kick')]).toEqual([true, false, false])
  }
})

test('works without a storage, with a full one, and with what makes no sense', () => {
  const full = {
    getItem: () => null,
    setItem() {
      throw new Error('Full')
    },
  }
  for (const storage of [null, full, createStorage('{'), createStorage('{}'), createStorage('null')]) {
    const groups = createOpenGroups(storage)
    groups.setOpen('a', 'kick', true)
    expect(groups.isOpen('a', 'kick')).toBe(true)
  }
})
