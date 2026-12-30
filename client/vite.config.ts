import { defineConfig } from 'vite';

export default defineConfig({
  // three.js alone is over Vite's default 500 kB warning.
  build: { chunkSizeWarningLimit: 900 },
});
