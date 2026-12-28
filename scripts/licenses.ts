import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'

const root = resolve(import.meta.dirname, '..')

/** Next to the page, which links to it. */
const outputName = 'licenses.txt'

interface Package {
  name: string
  version: string
  folder: string
  license: string
}

/** The folder of a package, as one that is used in `from` finds it. */
function findPackage(name: string, from: string): string {
  for (let folder = from; ; folder = dirname(folder)) {
    const found = join(folder, 'node_modules', name)
    if (existsSync(join(found, 'package.json'))) return realpathSync(found)
    if (folder === dirname(folder)) throw new Error(`The package ${name}, which ${from} needs, is not installed`)
  }
}

const readPackage = (folder: string) => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))

/** What the license asks to pass on: its text, and a notice if there is one. */
function readLicense(folder: string): string {
  const files = readdirSync(folder).filter((name) => /^(licen[cs]e|copying|notice)(\.(md|txt))?$/i.test(name)).sort()
  if (files.every((name) => /^notice/i.test(name))) throw new Error(`No license text in ${folder}`)
  return files.map((name) => readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n').trim()).join('\n\n')
}

/** All packages that the app in a folder depends on, also indirectly, by their names. Fails if one has no license text. */
export function listPackages(appFolder: string): Package[] {
  const packages = new Map<string, Package>()
  function addDependencies(folder: string): void {
    for (const name of Object.keys(readPackage(folder).dependencies ?? {})) {
      const found = findPackage(name, folder)
      if (packages.has(found)) continue
      packages.set(found, { name, version: readPackage(found).version, folder: found, license: readLicense(found) })
      addDependencies(found)
    }
  }
  addDependencies(realpathSync(appFolder))
  return [...packages.values()].sort((a, b) => (a.name < b.name ? -1 : 1))
}

/** The license of the app, and those of the packages, each text once. */
export function formatLicenses(app: Pick<Package, 'name' | 'version' | 'license'>, packages: readonly Package[]): string {
  const parts = [`${app.name} ${app.version}\n\n${app.license}`, 'It contains the packages below, or parts of them.']
  for (const [license, users] of Map.groupBy(packages, ({ license }) => license)) {
    parts.push(`${users.map(({ name, version }) => `${name} ${version}`).join('\n')}\n\n${license}`)
  }
  return `${parts.join(`\n\n${'='.repeat(80)}\n\n`)}\n`
}

/** The packages among the files of a build that are not in the list. */
export function findUnlisted(files: Iterable<string>, packages: readonly Package[]): string[] {
  const folders = new Set(packages.map(({ folder }) => folder))
  const unlisted = new Set<string>()
  for (const file of files) {
    // The last one, because a package can have packages of its own.
    const folder = /^\0?(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(file)?.[1]
    if (folder && !folders.has(realpathSync(folder))) unlisted.add(folder)
  }
  return [...unlisted]
}

/** Starts with a byte order mark, because a server may not tell the browser that the file is UTF-8. */
function createLicenses(): string {
  const { name, version } = readPackage(root)
  return '\uFEFF' + formatLicenses({ name, version, license: readLicense(root) }, listPackages(root))
}

/** Stops the build if it contains a package that the licenses leave out, such as one that is only there for development. */
export function checkLicenses(): Plugin {
  return {
    name: 'check-licenses',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = Object.values(bundle).flatMap((file) =>
        file.type === 'chunk' ? file.moduleIds : file.originalFileNames.map((path) => resolve(root, path)),
      )
      const unlisted = findUnlisted(files, listPackages(root))
      if (unlisted.length > 0) this.error(`Not among the dependencies in package.json, so without a license in ${outputName}: ${unlisted.join(', ')}`)
    },
  }
}

/** Writes the licenses of the app and of all packages in it to a file next to the page. The dev server has it too. */
export function licenses(): Plugin {
  return {
    name: 'licenses',
    configureServer({ middlewares }) {
      middlewares.use((request, response, next) => {
        if (basename(request.url ?? '') !== outputName) return next()
        response.setHeader('Content-Type', 'text/plain; charset=utf-8')
        response.end(createLicenses())
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: outputName, source: createLicenses() })
    },
  }
}
