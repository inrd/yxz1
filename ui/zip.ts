/** What goes into a zip. The name can start with folders, as in "audio/kick.wav". */
export interface ZipInput {
  name: string
  content: Blob
}

export interface ZipEntry {
  name: string
  /** Rejects if the content is damaged. */
  read: () => Promise<Blob>
}

const signatures = { local: 0x04034b50, central: 0x02014b50, end: 0x06054b50 }
const sizes = { local: 30, central: 46, end: 22 }
const stored = 0
const deflated = 8
/** Names in UTF-8. */
const utf8Flag = 0x800
const encryptedFlag = 1
/** What every program can read. */
const formatVersion = 20
/** Beyond these, a zip needs an extension of the format. */
const maxBytes = 0xffffffff
const maxEntries = 0xffff

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  return crc
})

/** The CRC-32 of a content, which is read piece by piece. */
async function computeCrc(content: Blob): Promise<number> {
  let crc = 0xffffffff
  const reader = content.stream().getReader()
  for (let { value } = await reader.read(); value; { value } = await reader.read()) {
    for (let i = 0; i < value.length; i++) crc = crcTable[(crc ^ value[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return ~crc >>> 0
}

/**
 * Puts files into a zip without compressing them, because most audio files hardly get smaller. The result refers to their contents,
 * so none of them has to fit into the memory. Rejects with a message for the user if it gets too large for the format.
 */
export async function createZip(files: readonly ZipInput[], date: Date): Promise<Blob> {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)
  const day = (Math.max(date.getFullYear() - 1980, 0) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  const parts: BlobPart[] = []
  const directory: BlobPart[] = []
  let offset = 0
  let directorySize = 0
  for (const { name, content } of files) {
    const nameBytes = new TextEncoder().encode(name)
    const crc = await computeCrc(content)
    /** The fields that both headers of a file have, from the needed version to the length of the extra field. */
    const writeShared = (view: DataView, start: number) => {
      view.setUint16(start, formatVersion, true)
      view.setUint16(start + 2, utf8Flag, true)
      view.setUint16(start + 4, stored, true)
      view.setUint16(start + 6, time, true)
      view.setUint16(start + 8, day, true)
      view.setUint32(start + 10, crc, true)
      view.setUint32(start + 14, content.size, true)
      view.setUint32(start + 18, content.size, true)
      view.setUint16(start + 22, nameBytes.length, true)
    }
    const local = new DataView(new ArrayBuffer(sizes.local))
    local.setUint32(0, signatures.local, true)
    writeShared(local, 4)
    const central = new DataView(new ArrayBuffer(sizes.central))
    central.setUint32(0, signatures.central, true)
    central.setUint16(4, formatVersion, true)
    writeShared(central, 6)
    central.setUint32(42, offset, true)
    parts.push(local, nameBytes, content)
    directory.push(central, nameBytes)
    offset += sizes.local + nameBytes.length + content.size
    directorySize += sizes.central + nameBytes.length
  }
  if (files.length >= maxEntries || offset + directorySize >= maxBytes) throw new Error('This is too large for a zip file, which can have up to 4 GB')
  const end = new DataView(new ArrayBuffer(sizes.end))
  end.setUint32(0, signatures.end, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, directorySize, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...directory, end], { type: 'application/zip' })
}

/**
 * Lists the files in a zip, also in one that another program has made. Their contents are only read when they are asked for. Rejects
 * if it is no zip, or one that needs more than the basic format.
 */
export async function readZip(zip: Blob): Promise<ZipEntry[]> {
  // Behind the end, there can be a comment.
  const tailStart = Math.max(zip.size - sizes.end - 0xffff, 0)
  const tail = await readView(zip, tailStart, zip.size)
  let at = tail.byteLength - sizes.end
  while (at >= 0 && tail.getUint32(at, true) !== signatures.end) at--
  if (at < 0) throw new Error('No end')
  const count = tail.getUint16(at + 10, true)
  const start = tail.getUint32(at + 16, true)
  if (count === maxEntries || start === maxBytes) throw new Error('Too large')
  const directory = await readView(zip, start, start + tail.getUint32(at + 12, true))
  const entries: ZipEntry[] = []
  let position = 0
  for (let i = 0; i < count; i++) {
    if (directory.getUint32(position, true) !== signatures.central) throw new Error('No entry')
    const field16 = (offset: number) => directory.getUint16(position + offset, true)
    const field32 = (offset: number) => directory.getUint32(position + offset, true)
    const [flags, method, crc, size, offset] = [field16(8), field16(10), field32(16), field32(20), field32(42)]
    const nameEnd = position + sizes.central + field16(28)
    const name = new TextDecoder().decode(new Uint8Array(directory.buffer, position + sizes.central, field16(28)))
    position = nameEnd + field16(30) + field16(32)
    // The folders themselves.
    if (name.endsWith('/')) continue
    entries.push({
      name,
      async read() {
        if (flags & encryptedFlag || (method !== stored && method !== deflated)) throw new Error('Unknown method')
        const local = await readView(zip, offset, offset + sizes.local)
        // Its name and its extra field can be longer or shorter than in the directory.
        const from = offset + sizes.local + local.getUint16(26, true) + local.getUint16(28, true)
        const data = zip.slice(from, from + size)
        const content = method === stored ? data : await new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob()
        if ((await computeCrc(content)) !== crc) throw new Error('Damaged')
        return content
      },
    })
  }
  return entries
}

async function readView(blob: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await blob.slice(start, end).arrayBuffer())
}
