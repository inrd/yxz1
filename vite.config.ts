import { execFileSync } from 'node:child_process'
import { defineConfig } from 'vite'
import { checkLicenses, licenses } from './scripts/licenses.ts'
import { markdown } from './scripts/markdown.ts'
import { serviceWorker } from './scripts/service-worker.ts'

// SharedArrayBuffer is only available on cross-origin isolated pages. public/.htaccess has the same headers.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

/** The short hash of the current commit, with a mark if there are other changes. */
function readCommit(): string {
  try {
    return execFileSync('git', ['describe', '--always', '--dirty', '--exclude=*'], { encoding: 'utf8', stdio: 'pipe' }).trim()
  } catch {
    return 'unknown commit'
  }
}

export default defineConfig(({ command, isPreview }) => {
  // The dev server follows the files, so a commit from when it started would soon be wrong.
  if (!isPreview) process.env.VITE_COMMIT = command === 'build' ? readCommit() : 'development'
  return {
    // Relative, so that the build works in any folder of a server.
    base: './',
    plugins: [markdown(), licenses(), checkLicenses(), serviceWorker()],
    // What runs in the audio thread or in a worker is bundled separately.
    worker: { plugins: () => [checkLicenses()] },
    // Chromium needs none, and it would be code of another package in the app.
    build: { modulePreload: { polyfill: false } },
    server: { headers },
    preview: { headers },
  }
})
