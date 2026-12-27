import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listFiles } from './service-worker'

let folder = ''

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'service-worker-'))
  mkdirSync(join(folder, 'assets'))
  for (const path of ['index.html', 'sw.js', '.htaccess', 'assets/index.js']) writeFileSync(join(folder, path), 'abc')
})

afterAll(() => rmSync(folder, { recursive: true }))

test('lists what the app needs, with the folder for the page, and neither the worker nor hidden files', () => {
  const hash = 'sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='
  expect(listFiles(folder)).toEqual({ './': hash, 'assets/index.js': hash })
})
