// Dedicated static SPA build for the Capacitor iOS shell.
// Entry is the root `index.html`, which Vite emits as dist-mobile/index.html
// (what Capacitor serves from webDir). The web build gate below verifies
// TanStack Start still ignores it; the web config (`vite.config.ts`) and
// `config/browserPolyfills.ts` are untouched.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';
import { browserPolyfills } from './config/browserPolyfills';

export default defineConfig({
  plugins: [
    ...browserPolyfills(),
    tailwindcss(),
    react(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist-mobile',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 3000,
  },
});