import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // three.js alone is over Vite's default 500 kB warning.
  build: { chunkSizeWarningLimit: 900 },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/**/*.browser.test.ts'],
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
