import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  publicDir: resolve(import.meta.dirname, '../../public'),
  server: {
    port: 5173,
    fs: {
      allow: [resolve(import.meta.dirname, '../..')],
    },
  },
  build: {
    outDir: resolve(import.meta.dirname, '../../dist'),
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        legacy: resolve(import.meta.dirname, 'legacy.html'),
      },
    },
  },
});
