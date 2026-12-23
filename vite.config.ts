import { execFileSync } from 'node:child_process'
import { defineConfig } from 'vite'
import { markdown } from './scripts/markdown.ts'

// SharedArrayBuffer is only available on cross-origin isolated pages.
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
    plugins: [markdown()],
    server: { headers },
    preview: { headers },
  }
})
