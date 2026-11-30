// Builds the extension into dist/:
//   popup.html + assets   the UI (popup and approval windows)
//   background.js         the service worker (an ES module)
//   content.js, inpage.js content scripts, each one self-contained file
//                         (content scripts cannot load modules)
// No source maps and no remote code in the output.

import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
// empty dist/ rather than delete it (Windows refuses while anything has it open)
const dist = new URL('./dist/', import.meta.url)
mkdirSync(dist, { recursive: true })
for (const f of readdirSync(dist)) rmSync(new URL(f, dist), { recursive: true, force: true })

const common = { root, configFile: false, logLevel: 'warn', define: { 'process.env.NODE_ENV': '"production"' } }

await build({
  ...common,
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: false,
    modulePreload: false,
    target: 'chrome116',
    rollupOptions: {
      input: { popup: 'popup.html', offscreen: 'offscreen.html', background: 'src/background/index.ts' },
      output: { entryFileNames: (c) => (c.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'), chunkFileNames: 'assets/[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' },
    },
  },
})

for (const [name, entry] of [
  ['content', 'src/content/index.ts'],
  ['inpage', 'src/inpage/index.ts'],
]) {
  await build({
    ...common,
    publicDir: false,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      sourcemap: false,
      target: 'chrome116',
      lib: { entry, formats: ['iife'], name: `veltra_${name}`, fileName: () => `${name}.js` },
    },
  })
}
console.log('built dist/')
