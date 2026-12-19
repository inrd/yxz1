import { defineConfig } from 'vite'
import { markdown } from './scripts/markdown.ts'

// SharedArrayBuffer is only available on cross-origin isolated pages.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig({
  plugins: [markdown()],
  server: { headers },
  preview: { headers },
})
