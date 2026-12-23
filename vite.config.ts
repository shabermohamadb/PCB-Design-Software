import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

// `vite build` makes the website, which has an address for every view and so needs absolute asset
// paths (VITE_BASE sets them for a site in a subfolder). `--mode desktop` makes the pages of the
// desktop app, which are read from disk.
export default defineConfig(({ mode }) => ({
  base: mode === 'desktop' ? './' : process.env.VITE_BASE || '/',
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@core', replacement: path.resolve(__dirname, './src/core') },
      { find: '@features', replacement: path.resolve(__dirname, './src/features') },
      { find: '@services', replacement: path.resolve(__dirname, './src/services') },
      { find: /^@\//, replacement: path.resolve(__dirname, './src') + '/' },
      { find: '@', replacement: path.resolve(__dirname, './src') },
    ],
  },
  server: {
    port: 5173,
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
  build: {
    target: 'es2022',
    outDir: mode === 'desktop' ? 'dist-desktop' : 'dist',
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          lucide: ['lucide-react'],
          jszip: ['jszip'],
          vendor: ['react', 'react-dom']
        }
      }
    }
  }
}));
