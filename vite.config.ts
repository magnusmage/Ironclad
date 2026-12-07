import { defineConfig } from 'vite';

// Relative base so the same bundle works from GitHub Pages and a DeWEB container
// (impl §8: use relative paths only).
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
  },
  server: {
    port: 5173,
  },
});
