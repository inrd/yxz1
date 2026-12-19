import initWabt from 'wabt'

export async function assembleWat(path: string): Promise<Uint8Array<ArrayBuffer>> {
  return assembleWatSource(await Bun.file(path).text(), path)
}

/** The name only appears in error messages. */
export async function assembleWatSource(
  source: string,
  name = 'inline.wat',
): Promise<Uint8Array<ArrayBuffer>> {
  const wabt = await initWabt()
  const module = wabt.parseWat(name, source)
  try {
    module.resolveNames()
    module.validate()
    return new Uint8Array(module.toBinary({}).buffer)
  } finally {
    module.destroy()
  }
}
