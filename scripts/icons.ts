/** Draws the icons of the installed app from the favicon, into `public/`. Needs Chrome or Chromium. */
const favicon = await Bun.file('ui/favicon.svg').text()

/** `scale` is the size of the letter compared to the favicon. Without `isFull`, the corners stay round. */
const icons = [
  { file: 'icon-192.png', size: 192, scale: 1, isFull: false },
  { file: 'icon-512.png', size: 512, scale: 1, isFull: false },
  // Systems cut these into a shape of their own. Of the maskable one, only a circle of 80% is sure to be seen.
  { file: 'icon-maskable-512.png', size: 512, scale: 0.7, isFull: true },
  { file: 'apple-touch-icon.png', size: 180, scale: 0.8, isFull: true },
]

await using view = new Bun.WebView({ width: 600, height: 600, backend: { type: 'chrome', url: false } })
await view.navigate('about:blank')
for (const { file, size, scale, isFull } of icons) {
  const url = await view.evaluate<string>(`(async () => {
    const image = new Image()
    image.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(favicon.replace('<svg ', `<svg width="${size}" height="${size}" `))})
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ${size}
    const context = canvas.getContext('2d')
    if (${isFull}) {
      context.fillStyle = '#17191b'
      context.fillRect(0, 0, ${size}, ${size})
    }
    const drawn = ${size * scale}
    context.drawImage(image, (${size} - drawn) / 2, (${size} - drawn) / 2, drawn, drawn)
    return canvas.toDataURL()
  })()`)
  await Bun.write(`public/${file}`, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
  console.log(`Wrote public/${file}`)
}

// Makes this a module, for the await above.
export {}
