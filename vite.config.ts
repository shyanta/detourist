import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // Works at the root of a domain and in a subfolder.
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1100 }, // MapLibre is most of this.
});
