import { defineConfig } from 'vite';
import { version } from './package.json';

export default defineConfig(({ command }) => {
  // The site also serves this, so an open app can see if it is outdated. The build time settles
  // that, so an update is noticed even when the version number was not raised.
  const release = { version, built: command === 'build' ? new Date().toISOString() : '' };
  return {
    base: './', // Works at the root of a domain and in a subfolder.
    worker: { format: 'es' },
    build: { chunkSizeWarningLimit: 1100 }, // MapLibre is most of this.
    define: { __RELEASE__: JSON.stringify(release) },
    plugins: [{
      name: 'version-file',
      apply: 'build',
      generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(release) }); },
    }],
  };
});
