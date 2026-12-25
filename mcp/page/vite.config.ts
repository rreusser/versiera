// Builds the page plots are drawn on into ../dist/page. The packages
// resolve through the repository's workspace links to their built dist/.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('./', import.meta.url)),
  base: './',
  logLevel: 'warn',
  build: {
    outDir: fileURLToPath(new URL('../dist/page', import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      // The page plots are drawn on, and the live page (ticket 2877).
      input: ['index.html', 'live.html'].map(f => fileURLToPath(new URL(f, import.meta.url))),
    },
    target: 'es2022',
    chunkSizeWarningLimit: 8000,
  },
});
