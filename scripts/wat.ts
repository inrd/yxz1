import initWabt from 'wabt'

export async function assembleWat(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const wabt = await initWabt()
  const module = wabt.parseWat(path, await Bun.file(path).text())
  try {
    module.resolveNames()
    module.validate()
    return new Uint8Array(module.toBinary({}).buffer)
  } finally {
    module.destroy()
  }
}
