// Assembles every engine/patches/*.wat into a .wasm file next to it.
import { join } from 'node:path'
import { assembleWat } from './wat'

const directory = join(import.meta.dir, '../engine/patches')

for await (const name of new Bun.Glob('*.wat').scan(directory)) {
  const path = join(directory, name)
  const bytes = await assembleWat(path)
  await Bun.write(path.replace(/\.wat$/, '.wasm'), bytes)
  console.log(`${name}: ${bytes.length} bytes`)
}
