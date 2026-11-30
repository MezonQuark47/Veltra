// Only for `npm run dev:ui` (designing the screens against the mock in
// src/ui/mock.ts). The extension itself is built by build.mjs.
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [react()], server: { port: 5288, strictPort: true } })
