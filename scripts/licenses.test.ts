import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { findUnlisted, formatLicenses, listPackages } from './licenses'

let folder = ''

function addPackage(path: string, version: string, license: string | null, dependencies: string[] = []): void {
  mkdirSync(join(folder, path), { recursive: true })
  writeFileSync(join(folder, path, 'package.json'), JSON.stringify({ version, dependencies: Object.fromEntries(dependencies.map((name) => [name, '*'])) }))
  if (license !== null) writeFileSync(join(folder, path, 'LICENSE'), `${license}\n`)
}

beforeAll(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'licenses-')))
  addPackage('app', '1.0.0', 'App', ['b', '@scope/a'])
  addPackage('app/node_modules/@scope/a', '1.1.0', 'Same', ['c'])
  addPackage('app/node_modules/b', '1.2.0', 'Same', ['c'])
  addPackage('app/node_modules/c', '1.3.0', 'Other')
  addPackage('app/node_modules/b/node_modules/c', '2.0.0', 'Other', ['b'])
  addPackage('app/node_modules/tool', '3.0.0', 'Tool')
  addPackage('without-text', '1.0.0', 'App', ['d'])
  addPackage('without-text/node_modules/d', '1.0.0', null)
})

afterAll(() => rmSync(folder, { recursive: true }))

test('lists each version of a package that is used directly or by another one', () => {
  const packages = listPackages(join(folder, 'app'))
  expect(packages.map(({ name, version }) => `${name} ${version}`).sort()).toEqual(['@scope/a 1.1.0', 'b 1.2.0', 'c 1.3.0', 'c 2.0.0'])
})

test('writes each text once, below all packages that have it', () => {
  const text = formatLicenses({ name: 'app', version: '1.0.0', license: 'App' }, listPackages(join(folder, 'app')))
  expect(text).toStartWith('app 1.0.0\n\nApp\n')
  expect(text).toContain('\n@scope/a 1.1.0\nb 1.2.0\n\nSame\n')
  expect(text.match(/Other/g)).toHaveLength(1)
})

test('does not accept a package without a license text', () => {
  expect(() => listPackages(join(folder, 'without-text'))).toThrow('No license text')
})

test('finds a package in the build that is not a dependency', () => {
  const packages = listPackages(join(folder, 'app'))
  const modules = join(folder, 'app/node_modules')
  const files = [join(folder, 'app/main.ts'), join(modules, '@scope/a/index.js'), join(modules, 'b/node_modules/c/index.js?url'), '\0virtual']
  expect(findUnlisted(files, packages)).toEqual([])
  expect(findUnlisted([...files, join(modules, 'tool/dist/index.js')], packages)).toEqual([join(modules, 'tool')])
})

test('has a license text for each package of this app', () => {
  const names = listPackages(resolve(import.meta.dirname, '..')).map(({ name }) => name)
  expect(names).toContain('@codemirror/view')
  expect(names).toContain('style-mod')
  expect(names).toContain('@fontsource/monaspace-krypton')
})
