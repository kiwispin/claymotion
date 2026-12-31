import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const portable = mode === 'portable';

  return {
    base: './',
    plugins: portable ? [viteSingleFile()] : [],
    resolve: {
      alias: {
        'three/addons': 'three/examples/jsm'
      }
    },
    build: {
      outDir: portable ? 'dist-portable' : 'dist',
      emptyOutDir: true,
      target: 'es2022',
      chunkSizeWarningLimit: 1800
    }
  };
});
