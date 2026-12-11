// Dedicated static SPA build for the Capacitor iOS shell.
// Entry is mobile/index.html. It is kept out of the repo root so the web
// publish (TanStack Start + Nitro, vite.config.ts) never finds a root index.html.
// Vite emits it as dist-mobile/mobile/index.html; mobileHtmlToWebDirRoot() moves
// it to dist-mobile/index.html, which Capacitor serves from webDir
// (capacitor.config.ts:6). The web config (`vite.config.ts`) and
// `config/browserPolyfills.ts` are untouched.
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { browserPolyfills } from './config/browserPolyfills';

const MOBILE_HTML = fileURLToPath(new URL('./mobile/index.html', import.meta.url));

// Vite names HTML output by its path relative to root, so the entry is written to
// <outDir>/mobile/index.html. Capacitor needs <outDir>/index.html.
function mobileHtmlToWebDirRoot(): Plugin {
  let outDir = '';
  return {
    name: 'dovepress-mobile-html-to-webdir-root',
    apply: 'build',
    configResolved(config) {
      // Emitted asset URLs are root-absolute (/assets/...) only while base is '/',
      // which is what makes moving the HTML up one directory safe.
      if (config.base !== '/') {
        throw new Error(`[build:mobile] base must be '/', got '${config.base}'`);
      }
      outDir = path.resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      const from = path.join(outDir, 'mobile', 'index.html');
      if (!fs.existsSync(from)) throw new Error(`[build:mobile] expected ${from}`);
      fs.renameSync(from, path.join(outDir, 'index.html'));
      fs.rmdirSync(path.join(outDir, 'mobile')); // throws if anything else was emitted there
    },
  };
}

export default defineConfig({
  plugins: [
    ...browserPolyfills(),
    tailwindcss(),
    react(),
    mobileHtmlToWebDirRoot(),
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
    rollupOptions: { input: MOBILE_HTML },
  },
});
