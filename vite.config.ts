import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  base: './',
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
    host: true
  },
  build: {
    target: 'esnext',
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
});
