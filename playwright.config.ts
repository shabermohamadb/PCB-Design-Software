/**
 * FLOZ ECA - Browser and desktop tests
 * `npm run test:e2e` tests the built website; `npm run test:desktop` the desktop app. Set BROWSER_PATH
 * to use an installed Chrome instead of the one from `npx playwright install chromium`.
 */

import { defineConfig } from '@playwright/test';

const PORT = 4180;

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  workers: 3,
  reporter: 'list',
  projects: [
    {
      name: 'web',
      testMatch: '*.web.spec.ts',
      use: {
        baseURL: `http://localhost:${PORT}`,
        viewport: { width: 1440, height: 900 },
        screenshot: 'only-on-failure',
        launchOptions: {
          executablePath: process.env.BROWSER_PATH || undefined,
          // WebGL without a graphics card, for the 3D view
          args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
        },
      },
    },
    // One after the other: a window that is covered by another one stops drawing
    { name: 'desktop', testMatch: '*.desktop.spec.ts', fullyParallel: false },
  ],
  webServer: process.argv.includes('desktop') || process.argv.includes('--project=desktop') ? undefined : {
    command: `npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
  },
});
