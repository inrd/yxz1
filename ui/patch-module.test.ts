import { expect, test } from 'bun:test'
import { compile } from '../compiler/compile'
import { createModule } from './patch-module'

const getFirstInputSize = async (source: string) => (await createModule(compile(source).patch!)).firstInputSize

test('tells how much of the input the first one with a name gets, which is nothing for a gate', async () => {
  expect(await getFirstInputSize('out[0] = in[0];')).toBeUndefined()
  expect(await getFirstInputSize('out[0] = in.sound * in.gate;')).toBe(1)
  expect(await getFirstInputSize('out[0] = in.sound[0] + in.sound[1];')).toBe(2)
  for (const name of ['gate', 'gateB', 'clock', 'reset']) expect(await getFirstInputSize(`out[0] = in.${name} * in.sound;`), name).toBe(0)
})
