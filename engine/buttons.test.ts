import { expect, test } from 'bun:test'
import { ButtonQueue } from './buttons'

function create() {
  const calls: string[] = []
  const queue = new ButtonQueue((id, value) => calls.push(`${id}=${value}`))
  const finishBlock = () => {
    queue.finishBlock()
    return calls.splice(0)
  }
  return { queue, finishBlock, take: () => calls.splice(0) }
}

test('changes apply at once if there was a block in between', () => {
  const { queue, finishBlock, take } = create()
  queue.set(3, true)
  expect(take()).toEqual(['3=1'])
  expect(finishBlock()).toEqual([])
  queue.set(3, false)
  expect(take()).toEqual(['3=0'])
})

test('each button changes once per block, in the order of the changes', () => {
  const { queue, finishBlock, take } = create()
  for (const isHeld of [true, false, true, false]) queue.set(0, isHeld)
  queue.set(1, true)
  queue.set(1, false)
  expect(take()).toEqual(['0=1', '1=1'])
  expect(finishBlock()).toEqual(['0=0', '1=0'])
  queue.set(0, true)
  expect(take()).toEqual([])
  expect(finishBlock()).toEqual(['0=1'])
  expect(finishBlock()).toEqual(['0=0'])
  expect(finishBlock()).toEqual(['0=1'])
  expect(finishBlock()).toEqual([])
})
