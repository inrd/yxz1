/** Characters that file names cannot have on some systems, and wide ones that look the same. */
export const fileNameReplacements: ReadonlyMap<string, string> = new Map(Array.from('/\\:*?"<>|', (char) => [char, String.fromCharCode(char.charCodeAt(0) + 0xfee0)]))

export const replaceChars = (text: string, map: ReadonlyMap<string, string>) => Array.from(text, (char) => map.get(char) ?? char).join('')

export function download(name: string, content: Blob): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(content)
  link.download = name
  link.click()
  URL.revokeObjectURL(link.href)
}
