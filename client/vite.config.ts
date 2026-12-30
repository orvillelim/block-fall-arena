import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // three.js alone is over Vite's default 500 kB warning.
  build: { chunkSizeWarningLimit: 900 },
  server: {
    // The page and the game server share one address, as they will once deployed.
    proxy: {
      '/api': 'http://localhost:8797',
      '/ws': { target: 'ws://localhost:8797', ws: true },
    },
    // Vite only serves files from this folder unless told otherwise.
    fs: { allow: ['.', '../shared'] },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/**/*.browser.test.ts', 'tests/e2e/**'],
        },
      },
      {
        extends: true,
        test: {
          // Two browsers and the real game server. Starts everything itself.
          name: 'e2e',
          include: ['tests/e2e/**/*.e2e.test.ts'],
          // Without a graphics card, a page freezes for seconds when a match opens. With more
          // browsers at once, that gets too close to the 5 seconds after which a player counts as gone.
          fileParallelism: false,
        },
      },
      {
        extends: true,
        test: {
          // Draws real boards, so it needs a browser with WebGL.
          name: 'browser',
          include: ['tests/**/*.browser.test.ts'],
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            viewport: { width: 800, height: 700 },
            instances: [{ browser: 'chromium' }],
            provider: playwright({
              // Software drawing gives the same picture whatever the graphics card.
              launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
              contextOptions: { deviceScaleFactor: 1 },
            }),
            expect: {
              toMatchScreenshot: {
                comparatorName: 'pixelmatch',
                comparatorOptions: { threshold: 0.15, allowedMismatchedPixelRatio: 0.005 },
                resolveScreenshotPath: ({ arg, ext, root, testFileName }) =>
                  `${root}/tests/screenshots/${testFileName.replace('.browser.test.ts', '')}/${arg}${ext}`,
              },
            },
          },
        },
      },
    ],
  },
});
