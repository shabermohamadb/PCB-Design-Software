import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
import type { Plugin } from 'vite';

/** What the pages of the desktop app may load: their own files, and data from https services the user has set up */
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self' https: wss: data: blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const contentSecurityPolicy = (): Plugin => ({
  name: 'content-security-policy',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY }, injectTo: 'head-prepend' }],
});

// `vite build` makes the website, which has an address for every view and so needs absolute asset
// paths (VITE_BASE sets them for a site in a subfolder). `--mode desktop` makes the pages of the
// desktop app, which are read from disk.
export default defineConfig(({ mode }) => ({
  base: mode === 'desktop' ? './' : process.env.VITE_BASE || '/',
  plugins: [react(), ...(mode === 'desktop' ? [contentSecurityPolicy()] : [])],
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
