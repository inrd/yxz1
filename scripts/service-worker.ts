import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { transformWithOxc, type Plugin } from 'vite'

const source = resolve(import.meta.dirname, '../ui/service-worker.ts')

/** The name stays the same, because browsers look there for a new version. */
const outputName = 'sw.js'

/**
 * The files in a folder with their hashes, in the form that `integrity` takes. The page stands for the folder
 * itself, which is how it is opened. Hidden files are for the server.
 */
export function listFiles(folder: string): Record<string, string> {
  const paths = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => join(entry.parentPath, entry.name).slice(join(folder, '/').length).replaceAll('\\', '/'))
    .filter((path) => path !== outputName)
    .sort()
  return Object.fromEntries(
    paths.map((path) => [
      path === 'index.html' ? './' : path,
      `sha256-${createHash('sha256').update(readFileSync(join(folder, path))).digest('base64')}`,
    ]),
  )
}

/** Adds the service worker to the build, with the list of all files that are in it, also those from `public/`. */
export function serviceWorker(): Plugin {
  let folder = ''
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved({ root, build }) {
      folder = resolve(root, build.outDir)
    },
    // Only then are all files there.
    async writeBundle() {
      const files = listFiles(folder)
      const id = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16)
      const { code } = await transformWithOxc(readFileSync(source, 'utf8'), source)
      writeFileSync(join(folder, outputName), `const buildFiles = ${JSON.stringify(files, null, 2)}\nconst buildId = '${id}'\n${code}`)
    },
  }
}
