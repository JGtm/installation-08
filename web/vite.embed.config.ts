// SPDX-License-Identifier: AGPL-3.0-only. Additional terms: see NOTICE.md.
// The library build of the 3D scene for a host page (`npm run build:embed`): one ES module with its
// own React inside, one stylesheet (embed.css: no global reset), and the two Basis transcoder files
// under assets/. The app's own build (vite.config.ts, `npm run build`) is a separate output.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

import { basisTranscoder } from './vite.basis.ts'

const webDir = path.dirname(fileURLToPath(import.meta.url))
const srcDir = path.resolve(webDir, 'src')

export default defineConfig({
  plugins: [react(), tailwindcss(), basisTranscoder()],
  resolve: {
    alias: {
      '@': srcDir,
    },
  },
  // A library build leaves `process.env.NODE_ENV` to the host's bundler; the module is loaded as is.
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  // No public/ folder: the app's icons and wordmark are not part of the library.
  publicDir: false,
  build: {
    outDir: 'dist-embed',
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry: path.resolve(srcDir, 'embed/entry.ts'),
      formats: ['es'],
      fileName: () => 'scene3d.js',
      cssFileName: 'scene3d',
    },
  },
})
